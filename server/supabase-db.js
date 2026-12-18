import { createClient } from '@supabase/supabase-js';
import { emptyRatingSummary, formatRating, summarizeRatings } from './ratings.js';

const SUGGESTION_COLUMNS = 'id,title,details,author_name,is_team,created_at,votes';

function isMissingPreviewRatings(error) {
  if (!error) return false;
  if (error.code === '42P01' || error.code === 'PGRST205') return true;
  const message = String(error.message || '');
  return /preview_ratings/i.test(message) && /(does not exist|not find|could not find|schema cache)/i.test(message);
}

function dbError(context, error) {
  const detail = error?.message || 'unknown error';
  return new Error(`Supabase ${context} failed: ${detail}`);
}

function unwrap({ data, error }, context) {
  if (error) throw dbError(context, error);
  return data;
}

function formatSuggestion(row, hasVoted) {
  return {
    id: Number(row.id),
    title: row.title,
    details: row.details,
    authorName: row.author_name,
    isTeam: Boolean(row.is_team),
    createdAt: row.created_at,
    votes: Number(row.votes ?? 0),
    hasVoted: Boolean(hasVoted),
  };
}

function formatToggledSuggestion(row) {
  return {
    id: Number(row.id),
    title: row.title,
    details: row.details,
    authorName: row.authorName,
    isTeam: Boolean(row.isTeam),
    createdAt: row.createdAt,
    votes: Number(row.votes),
    hasVoted: Boolean(row.hasVoted),
  };
}

export function createSupabaseRepository({ url, secretKey, client } = {}) {
  if (!client && (!url || !secretKey)) {
    throw new Error('Supabase needs both SUPABASE_URL and SUPABASE_SECRET_KEY.');
  }

  const supabase =
    client ??
    createClient(url, secretKey, {
      auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false },
    });

  async function findMemberByEmail(email) {
    const result = await supabase.from('members').select('*').eq('email', email).maybeSingle();
    if (result.error) throw dbError('find member', result.error);
    return result.data ?? null;
  }

  async function getSuggestion(id, memberId = -1) {
    const rows = unwrap(
      await supabase.from('suggestion_ranking').select(SUGGESTION_COLUMNS).eq('id', id).limit(1),
      'load idea'
    );
    const row = rows[0];
    if (!row) return null;

    let hasVoted = false;
    if (Number(memberId) > 0) {
      const votes = unwrap(
        await supabase
          .from('suggestion_votes')
          .select('suggestion_id')
          .eq('suggestion_id', id)
          .eq('member_id', memberId)
          .limit(1),
        'load vote'
      );
      hasVoted = votes.length > 0;
    }
    return formatSuggestion(row, hasVoted);
  }

  async function listSuggestions(memberId = -1) {
    const rows = unwrap(
      await supabase
        .from('suggestion_ranking')
        .select(SUGGESTION_COLUMNS)
        .order('votes', { ascending: false })
        .order('created_at', { ascending: true })
        .order('id', { ascending: true }),
      'list ideas'
    );

    let votedIds = new Set();
    if (Number(memberId) > 0) {
      const votes = unwrap(
        await supabase
          .from('suggestion_votes')
          .select('suggestion_id')
          .eq('member_id', memberId),
        'load votes'
      );
      votedIds = new Set(votes.map((vote) => Number(vote.suggestion_id)));
    }

    return rows.map((row) => formatSuggestion(row, votedIds.has(Number(row.id))));
  }

  async function getRatingSummary() {
    const result = await supabase
      .from('preview_ratings')
      .select('idea,experience,expectation,excitement');
    if (result.error) {
      if (isMissingPreviewRatings(result.error)) return null;
      throw dbError('load ratings', result.error);
    }
    return summarizeRatings(result.data ?? []);
  }

  async function getMemberRating(memberId) {
    if (!(Number(memberId) > 0)) return null;
    const result = await supabase
      .from('preview_ratings')
      .select('idea,experience,expectation,excitement,updated_at')
      .eq('member_id', memberId)
      .maybeSingle();
    if (result.error) {
      if (isMissingPreviewRatings(result.error)) return null;
      throw dbError('load rating', result.error);
    }
    return formatRating(result.data);
  }

  async function saveRating({ memberId, idea, experience, expectation, excitement, now }) {
    const result = await supabase
      .from('preview_ratings')
      .upsert(
        {
          member_id: memberId,
          idea,
          experience,
          expectation,
          excitement,
          updated_at: now,
        },
        { onConflict: 'member_id' }
      )
      .select('idea,experience,expectation,excitement,updated_at')
      .single();
    if (result.error) {
      if (isMissingPreviewRatings(result.error)) {
        const error = new Error('Preview ratings are not available yet.');
        error.code = 'RATINGS_UNAVAILABLE';
        throw error;
      }
      throw dbError('save rating', result.error);
    }
    return {
      rating: formatRating(result.data),
      summary: (await getRatingSummary()) ?? emptyRatingSummary(),
    };
  }

  return {
    async close() {},

    findMemberByEmail,

    async findMemberById(id) {
      const result = await supabase.from('members').select('*').eq('id', id).maybeSingle();
      if (result.error) throw dbError('find member', result.error);
      return result.data ?? null;
    },

    async createMember({ email, unsubscribeToken, now }) {
      const result = await supabase
        .from('members')
        .insert({ email, unsubscribe_token: unsubscribeToken, created_at: now })
        .select('*')
        .single();
      if (result.error) {
        if (result.error.code === '23505') {
          const existing = await findMemberByEmail(email);
          if (existing) return existing;
        }
        throw dbError('create member', result.error);
      }
      return result.data;
    },

    async latestVerificationTokenCreatedAt(memberId) {
      const rows = unwrap(
        await supabase
          .from('verification_tokens')
          .select('created_at')
          .eq('member_id', memberId)
          .order('created_at', { ascending: false })
          .order('id', { ascending: false })
          .limit(1),
        'load latest verification token'
      );
      return rows[0]?.created_at ?? null;
    },

    async createVerificationToken({ memberId, tokenHash, expiresAt, now }) {
      const { error } = await supabase.from('verification_tokens').insert({
        member_id: memberId,
        token_hash: tokenHash,
        expires_at: expiresAt,
        created_at: now,
      });
      if (error) throw dbError('create verification token', error);
    },

    async deleteVerificationToken(tokenHash) {
      const { error } = await supabase
        .from('verification_tokens')
        .delete()
        .eq('token_hash', tokenHash);
      if (error) throw dbError('delete verification token', error);
    },

    async consumeVerificationToken(tokenHash, now) {
      const data = unwrap(
        await supabase.rpc('consume_verification_token', {
          p_token_hash: tokenHash,
          p_now: now,
        }),
        'confirm email'
      );
      const member = Array.isArray(data) ? data[0] : data;
      return member ?? null;
    },

    async createSession({ memberId, tokenHash, expiresAt, now }) {
      const { error } = await supabase.from('sessions').insert({
        member_id: memberId,
        token_hash: tokenHash,
        expires_at: expiresAt,
        created_at: now,
      });
      if (error) throw dbError('create session', error);
    },

    async findSessionByTokenHash(tokenHash, now) {
      const rows = unwrap(
        await supabase
          .from('sessions')
          .select('expires_at, members(*)')
          .eq('token_hash', tokenHash)
          .limit(1),
        'find session'
      );
      const row = rows[0];
      if (!row) return null;
      if (Date.parse(row.expires_at) <= Date.parse(now)) return null;

      const member = Array.isArray(row.members) ? row.members[0] : row.members;
      if (!member || member.status !== 'confirmed') return null;
      return member;
    },

    async deleteSession(tokenHash) {
      const { error } = await supabase.from('sessions').delete().eq('token_hash', tokenHash);
      if (error) throw dbError('delete session', error);
    },

    listSuggestions,

    getSuggestion,

    async createSuggestion({ memberId, authorName, title, details, isTeam = false, createdAt }) {
      const created = unwrap(
        await supabase
          .from('suggestions')
          .insert({
            member_id: memberId ?? null,
            author_name: authorName,
            is_team: Boolean(isTeam),
            title,
            details,
            created_at: createdAt,
          })
          .select('id')
          .single(),
        'create idea'
      );
      return getSuggestion(Number(created.id), memberId ?? -1);
    },

    async toggleVote(suggestionId, memberId, now) {
      const data = unwrap(
        await supabase.rpc('toggle_suggestion_vote', {
          p_suggestion_id: suggestionId,
          p_member_id: memberId,
          p_now: now,
        }),
        'toggle vote'
      );
      return data ? formatToggledSuggestion(data) : null;
    },

    async getStats() {
      const data = unwrap(await supabase.rpc('waitlist_stats'), 'load stats');
      return {
        confirmedCount: Number(data?.confirmedCount ?? 0),
        suggestionCount: Number(data?.suggestionCount ?? 0),
        voteCount: Number(data?.voteCount ?? 0),
      };
    },

    async getLaunchRecipients() {
      return unwrap(
        await supabase
          .from('members')
          .select('id,email,unsubscribe_token,created_at,confirmed_at')
          .eq('status', 'confirmed')
          .eq('notify_on_launch', true)
          .is('unsubscribed_at', null)
          .is('launch_notified_at', null)
          .order('id', { ascending: true }),
        'load launch recipients'
      );
    },

    async markLaunchNotified(memberId, now) {
      const { error } = await supabase
        .from('members')
        .update({ launch_notified_at: now })
        .eq('id', memberId);
      if (error) throw dbError('mark launch notified', error);
    },

    async unsubscribeByToken(token, now) {
      const rows = unwrap(
        await supabase
          .from('members')
          .select('id,unsubscribed_at')
          .eq('unsubscribe_token', token)
          .limit(1),
        'find unsubscribe token'
      );
      const member = rows[0];
      if (!member) return false;

      const update = { notify_on_launch: false };
      if (!member.unsubscribed_at) update.unsubscribed_at = now;

      const { error } = await supabase.from('members').update(update).eq('id', member.id);
      if (error) throw dbError('unsubscribe', error);
      return true;
    },

    async unsubscribeTokenExists(token) {
      const rows = unwrap(
        await supabase.from('members').select('id').eq('unsubscribe_token', token).limit(1),
        'check unsubscribe token'
      );
      return rows.length > 0;
    },

    getRatingSummary,

    getMemberRating,

    saveRating,
  };
}
