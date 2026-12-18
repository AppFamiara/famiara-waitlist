import { mkdirSync } from 'node:fs';
import { dirname } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { formatRating, summarizeRatings } from './ratings.js';

const SEED_IDEAS = [
  {
    title: 'A shared family calendar everyone actually checks',
    details:
      'One calm view of practices, appointments, school days and who is picking up whom.',
    authorName: 'Famiara team',
  },
  {
    title: 'Kid-friendly routine checklists',
    details:
      "Morning and bedtime steps kids can tick off themselves, with fewer reminders from you.",
    authorName: 'Famiara team',
  },
  {
    title: "Meals and groceries in one place",
    details:
      "Plan the week's dinners, turn them into a shopping list, and stop answering 'what's for dinner?'",
    authorName: 'Famiara team',
  },
  {
    title: 'A private family message board',
    details:
      'Leave notes, wins and reminders for the whole household without another noisy group chat.',
    authorName: 'Famiara team',
  },
];

const SCHEMA = `
  CREATE TABLE IF NOT EXISTS members (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    email TEXT NOT NULL UNIQUE,
    status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'confirmed')),
    notify_on_launch INTEGER NOT NULL DEFAULT 1,
    unsubscribe_token TEXT NOT NULL UNIQUE,
    created_at TEXT NOT NULL,
    confirmed_at TEXT,
    launch_notified_at TEXT,
    unsubscribed_at TEXT
  );

  CREATE TABLE IF NOT EXISTS verification_tokens (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    member_id INTEGER NOT NULL REFERENCES members(id) ON DELETE CASCADE,
    token_hash TEXT NOT NULL UNIQUE,
    expires_at TEXT NOT NULL,
    used_at TEXT,
    created_at TEXT NOT NULL
  );

  CREATE TABLE IF NOT EXISTS sessions (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    member_id INTEGER NOT NULL REFERENCES members(id) ON DELETE CASCADE,
    token_hash TEXT NOT NULL UNIQUE,
    expires_at TEXT NOT NULL,
    created_at TEXT NOT NULL
  );

  CREATE TABLE IF NOT EXISTS suggestions (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    member_id INTEGER REFERENCES members(id) ON DELETE SET NULL,
    author_name TEXT NOT NULL,
    is_team INTEGER NOT NULL DEFAULT 0,
    title TEXT NOT NULL,
    details TEXT NOT NULL,
    created_at TEXT NOT NULL
  );

  CREATE TABLE IF NOT EXISTS suggestion_votes (
    suggestion_id INTEGER NOT NULL REFERENCES suggestions(id) ON DELETE CASCADE,
    member_id INTEGER NOT NULL REFERENCES members(id) ON DELETE CASCADE,
    created_at TEXT NOT NULL,
    PRIMARY KEY (suggestion_id, member_id)
  );

  CREATE TABLE IF NOT EXISTS preview_ratings (
    member_id INTEGER PRIMARY KEY REFERENCES members(id) ON DELETE CASCADE,
    idea INTEGER NOT NULL CHECK (idea BETWEEN 1 AND 5),
    experience INTEGER NOT NULL CHECK (experience BETWEEN 1 AND 5),
    expectation INTEGER NOT NULL CHECK (expectation BETWEEN 1 AND 5),
    excitement INTEGER NOT NULL CHECK (excitement BETWEEN 1 AND 5),
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL
  );

  CREATE INDEX IF NOT EXISTS idx_verification_tokens_member ON verification_tokens(member_id);
  CREATE INDEX IF NOT EXISTS idx_sessions_member ON sessions(member_id);
  CREATE INDEX IF NOT EXISTS idx_suggestion_votes_suggestion ON suggestion_votes(suggestion_id);
`;

export function createDatabase(filename, { seed = true } = {}) {
  if (filename !== ':memory:') {
    mkdirSync(dirname(filename), { recursive: true });
  }

  const db = new DatabaseSync(filename);
  db.exec('PRAGMA foreign_keys = ON;');
  if (filename !== ':memory:') {
    db.exec('PRAGMA journal_mode = WAL;');
  }
  db.exec(SCHEMA);

  function transaction(fn) {
    db.exec('BEGIN IMMEDIATE');
    try {
      const result = fn();
      db.exec('COMMIT');
      return result;
    } catch (error) {
      db.exec('ROLLBACK');
      throw error;
    }
  }

  const stmts = {
    insertMember: db.prepare(
      'INSERT INTO members (email, unsubscribe_token, created_at) VALUES (?, ?, ?)'
    ),
    findMemberByEmail: db.prepare('SELECT * FROM members WHERE email = ?'),
    findMemberById: db.prepare('SELECT * FROM members WHERE id = ?'),
    confirmMember: db.prepare(
      `UPDATE members
       SET status = 'confirmed', confirmed_at = COALESCE(confirmed_at, ?)
       WHERE id = ?`
    ),
    insertVerificationToken: db.prepare(
      `INSERT INTO verification_tokens (member_id, token_hash, expires_at, created_at)
       VALUES (?, ?, ?, ?)`
    ),
    deleteVerificationToken: db.prepare('DELETE FROM verification_tokens WHERE token_hash = ?'),
    latestVerificationToken: db.prepare(
      `SELECT created_at FROM verification_tokens
       WHERE member_id = ? ORDER BY id DESC LIMIT 1`
    ),
    findVerificationToken: db.prepare(
      `SELECT vt.id, vt.member_id, vt.expires_at, vt.used_at
       FROM verification_tokens vt WHERE vt.token_hash = ?`
    ),
    markVerificationTokenUsed: db.prepare(
      'UPDATE verification_tokens SET used_at = ? WHERE id = ?'
    ),
    markOtherVerificationTokensUsed: db.prepare(
      `UPDATE verification_tokens SET used_at = ?
       WHERE member_id = ? AND id != ? AND used_at IS NULL`
    ),
    insertSession: db.prepare(
      'INSERT INTO sessions (member_id, token_hash, expires_at, created_at) VALUES (?, ?, ?, ?)'
    ),
    findSession: db.prepare(
      `SELECT s.id AS session_id, s.expires_at AS session_expires_at, m.*
       FROM sessions s JOIN members m ON m.id = s.member_id
       WHERE s.token_hash = ?`
    ),
    deleteSession: db.prepare('DELETE FROM sessions WHERE token_hash = ?'),
    deleteMemberSessions: db.prepare('DELETE FROM sessions WHERE member_id = ?'),
    insertSuggestion: db.prepare(
      `INSERT INTO suggestions (member_id, author_name, is_team, title, details, created_at)
       VALUES (?, ?, ?, ?, ?, ?)`
    ),
    findSuggestionRow: db.prepare('SELECT * FROM suggestions WHERE id = ?'),
    countSuggestions: db.prepare('SELECT COUNT(*) AS count FROM suggestions'),
    findVote: db.prepare(
      'SELECT 1 AS found FROM suggestion_votes WHERE suggestion_id = ? AND member_id = ?'
    ),
    insertVote: db.prepare(
      'INSERT INTO suggestion_votes (suggestion_id, member_id, created_at) VALUES (?, ?, ?)'
    ),
    deleteVote: db.prepare(
      'DELETE FROM suggestion_votes WHERE suggestion_id = ? AND member_id = ?'
    ),
    countVotesFor: db.prepare(
      'SELECT COUNT(*) AS count FROM suggestion_votes WHERE suggestion_id = ?'
    ),
    countConfirmedMembers: db.prepare(
      "SELECT COUNT(*) AS count FROM members WHERE status = 'confirmed'"
    ),
    countVotes: db.prepare('SELECT COUNT(*) AS count FROM suggestion_votes'),
    launchRecipients: db.prepare(
      `SELECT id, email, unsubscribe_token, created_at, confirmed_at
       FROM members
       WHERE status = 'confirmed'
         AND notify_on_launch = 1
         AND unsubscribed_at IS NULL
         AND launch_notified_at IS NULL
       ORDER BY id ASC`
    ),
    markLaunchNotified: db.prepare('UPDATE members SET launch_notified_at = ? WHERE id = ?'),
    unsubscribe: db.prepare(
      `UPDATE members
       SET notify_on_launch = 0, unsubscribed_at = COALESCE(unsubscribed_at, ?)
       WHERE unsubscribe_token = ?`
    ),
    unsubscribeTokenExists: db.prepare('SELECT 1 AS found FROM members WHERE unsubscribe_token = ?'),
    findRating: db.prepare('SELECT * FROM preview_ratings WHERE member_id = ?'),
    allRatings: db.prepare('SELECT idea, experience, expectation, excitement FROM preview_ratings'),
    upsertRating: db.prepare(
      `INSERT INTO preview_ratings (member_id, idea, experience, expectation, excitement, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?)
       ON CONFLICT(member_id) DO UPDATE SET
         idea = excluded.idea,
         experience = excluded.experience,
         expectation = excluded.expectation,
         excitement = excluded.excitement,
         updated_at = excluded.updated_at`
    ),
  };

  if (seed) {
    const { count } = stmts.countSuggestions.get();
    if (count === 0) {
      const base = Date.now() - SEED_IDEAS.length * 60_000;
      transaction(() => {
        SEED_IDEAS.forEach((idea, index) => {
          const createdAt = new Date(base + index * 60_000).toISOString();
          stmts.insertSuggestion.run(null, idea.authorName, 1, idea.title, idea.details, createdAt);
        });
      });
    }
  }

  function mapSuggestion(row) {
    return {
      id: row.id,
      title: row.title,
      details: row.details,
      authorName: row.authorName,
      isTeam: Boolean(row.isTeam),
      createdAt: row.createdAt,
      votes: Number(row.votes),
      hasVoted: Boolean(row.hasVoted),
    };
  }

  function listSuggestions(memberId = -1) {
    const rows = db
      .prepare(
        `SELECT
           s.id,
           s.title,
           s.details,
           s.author_name AS authorName,
           s.is_team AS isTeam,
           s.created_at AS createdAt,
           (SELECT COUNT(*) FROM suggestion_votes v WHERE v.suggestion_id = s.id) AS votes,
           EXISTS(
             SELECT 1 FROM suggestion_votes mine
             WHERE mine.suggestion_id = s.id AND mine.member_id = ?
           ) AS hasVoted
         FROM suggestions s
         ORDER BY votes DESC, s.created_at ASC, s.id ASC`
      )
      .all(memberId);
    return rows.map(mapSuggestion);
  }

  function getSuggestion(id, memberId = -1) {
    const row = db
      .prepare(
        `SELECT
           s.id,
           s.title,
           s.details,
           s.author_name AS authorName,
           s.is_team AS isTeam,
           s.created_at AS createdAt,
           (SELECT COUNT(*) FROM suggestion_votes v WHERE v.suggestion_id = s.id) AS votes,
           EXISTS(
             SELECT 1 FROM suggestion_votes mine
             WHERE mine.suggestion_id = s.id AND mine.member_id = ?
           ) AS hasVoted
         FROM suggestions s
         WHERE s.id = ?`
      )
      .get(memberId, id);
    return row ? mapSuggestion(row) : null;
  }

  function getRatingSummary() {
    return summarizeRatings(stmts.allRatings.all());
  }

  function getMemberRating(memberId) {
    if (!(Number(memberId) > 0)) return null;
    return formatRating(stmts.findRating.get(memberId));
  }

  return {
    close() {
      db.close();
    },

    findMemberByEmail(email) {
      return stmts.findMemberByEmail.get(email) ?? null;
    },

    findMemberById(id) {
      return stmts.findMemberById.get(id) ?? null;
    },

    createMember({ email, unsubscribeToken, now }) {
      const result = stmts.insertMember.run(email, unsubscribeToken, now);
      return stmts.findMemberById.get(Number(result.lastInsertRowid));
    },

    latestVerificationTokenCreatedAt(memberId) {
      return stmts.latestVerificationToken.get(memberId)?.created_at ?? null;
    },

    createVerificationToken({ memberId, tokenHash, expiresAt, now }) {
      stmts.insertVerificationToken.run(memberId, tokenHash, expiresAt, now);
    },

    deleteVerificationToken(tokenHash) {
      stmts.deleteVerificationToken.run(tokenHash);
    },

    consumeVerificationToken(tokenHash, now) {
      const token = stmts.findVerificationToken.get(tokenHash);
      if (!token || token.used_at || token.expires_at <= now) {
        return null;
      }

      return transaction(() => {
        stmts.markVerificationTokenUsed.run(now, token.id);
        stmts.markOtherVerificationTokensUsed.run(now, token.member_id, token.id);
        stmts.confirmMember.run(now, token.member_id);
        return stmts.findMemberById.get(token.member_id);
      });
    },

    createSession({ memberId, tokenHash, expiresAt, now }) {
      stmts.insertSession.run(memberId, tokenHash, expiresAt, now);
    },

    findSessionByTokenHash(tokenHash, now) {
      const row = stmts.findSession.get(tokenHash);
      if (!row || row.session_expires_at <= now || row.status !== 'confirmed') {
        return null;
      }
      return row;
    },

    deleteSession(tokenHash) {
      stmts.deleteSession.run(tokenHash);
    },

    listSuggestions,

    getSuggestion,

    createSuggestion({ memberId, authorName, title, details, isTeam = false, createdAt }) {
      const result = stmts.insertSuggestion.run(
        memberId,
        authorName,
        isTeam ? 1 : 0,
        title,
        details,
        createdAt
      );
      return getSuggestion(Number(result.lastInsertRowid), memberId ?? -1);
    },

    toggleVote(suggestionId, memberId, now) {
      return transaction(() => {
        const existing = stmts.findSuggestionRow.get(suggestionId);
        if (!existing) return null;

        const vote = stmts.findVote.get(suggestionId, memberId);
        if (vote) {
          stmts.deleteVote.run(suggestionId, memberId);
        } else {
          stmts.insertVote.run(suggestionId, memberId, now);
        }
        return getSuggestion(suggestionId, memberId);
      });
    },

    getStats() {
      return {
        confirmedCount: Number(stmts.countConfirmedMembers.get().count),
        suggestionCount: Number(stmts.countSuggestions.get().count),
        voteCount: Number(stmts.countVotes.get().count),
      };
    },

    getLaunchRecipients() {
      return stmts.launchRecipients.all();
    },

    markLaunchNotified(memberId, now) {
      stmts.markLaunchNotified.run(now, memberId);
    },

    unsubscribeByToken(token, now) {
      const result = stmts.unsubscribe.run(now, token);
      return Number(result.changes) > 0;
    },

    unsubscribeTokenExists(token) {
      return Boolean(stmts.unsubscribeTokenExists.get(token));
    },

    getRatingSummary,

    getMemberRating,

    saveRating({ memberId, idea, experience, expectation, excitement, now }) {
      stmts.upsertRating.run(memberId, idea, experience, expectation, excitement, now, now);
      return { rating: getMemberRating(memberId), summary: getRatingSummary() };
    },
  };
}
