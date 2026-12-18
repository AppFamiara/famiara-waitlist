import { createHash, randomBytes } from 'node:crypto';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import express from 'express';
import { createDataStore } from './data.js';
import { buildVerificationEmail } from './email-templates.js';
import { CONTACT_EMAIL, createMailer } from './mailer.js';
import { emptyRatingSummary, parseRatingPayload } from './ratings.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const SESSION_COOKIE = 'famiara_session';
const SESSION_TTL_MS = 30 * 24 * 60 * 60 * 1000;
const VERIFY_TTL_MS = 24 * 60 * 60 * 1000;
const RESEND_COOLDOWN_MS = 30 * 1000;

function hashToken(rawToken) {
  return createHash('sha256').update(rawToken).digest('hex');
}

function randomToken(bytes) {
  return randomBytes(bytes).toString('hex');
}

function normalizeEmail(value) {
  if (typeof value !== 'string') return null;
  const email = value.trim().toLowerCase();
  if (email.length > 254) return null;
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(email)) return null;
  return email;
}

function cleanSingleLine(value) {
  if (typeof value !== 'string') return '';
  return value
    .replace(/[\u0000-\u001F\u007F]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function cleanMultiline(value) {
  if (typeof value !== 'string') return '';
  return value
    .replace(/\r\n?/g, '\n')
    .replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/g, '')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

function parseCookies(header = '') {
  const cookies = {};
  for (const part of header.split(';')) {
    const separator = part.indexOf('=');
    if (separator === -1) continue;
    const name = part.slice(0, separator).trim();
    const rawValue = part.slice(separator + 1).trim();
    if (!name) continue;
    try {
      cookies[name] = decodeURIComponent(rawValue);
    } catch {
      cookies[name] = rawValue;
    }
  }
  return cookies;
}

function createRateLimiter({ windowMs, max, message }) {
  const hits = new Map();

  return function rateLimit(req, res, next) {
    const now = Date.now();
    const key = req.ip || req.socket.remoteAddress || 'unknown';
    let entry = hits.get(key);

    if (!entry || entry.resetAt <= now) {
      entry = { count: 0, resetAt: now + windowMs };
      hits.set(key, entry);
    }
    entry.count += 1;

    if (entry.count > max) {
      const retryAfter = Math.ceil((entry.resetAt - now) / 1000);
      res.set('Retry-After', String(retryAfter));
      return res.status(429).json({ error: message });
    }

    if (hits.size > 5000) {
      for (const [hitKey, hit] of hits) {
        if (hit.resetAt <= now) hits.delete(hitKey);
      }
    }
    return next();
  };
}

export function createApp(options = {}) {
  const logger = options.logger ?? console;
  const db =
    options.db ??
    createDataStore({
      env: options.env ?? process.env,
      dbFile: options.dbFile,
      seed: options.seed ?? true,
    }).db;
  const mailer = options.mailer ?? createMailer({ logger });
  const appUrl = (
    options.appUrl ??
    process.env.APP_URL ??
    process.env.RENDER_EXTERNAL_URL ??
    ''
  ).replace(/\/+$/, '');
  const contactEmail = options.contactEmail ?? CONTACT_EMAIL;
  const exposeDevLinks = options.exposeDevLinks ?? process.env.NODE_ENV !== 'production';
  const secureCookies =
    options.secureCookies ??
    (process.env.COOKIE_SECURE === 'true' ||
      (process.env.COOKIE_SECURE !== 'false' && process.env.NODE_ENV === 'production'));
  const publicDir = options.publicDir ?? path.resolve(__dirname, '..', 'public');

  const limits = {
    waitlist: createRateLimiter({
      windowMs: 10 * 60 * 1000,
      max: 20,
      message: 'Too many attempts from this connection. Please try again in a few minutes.',
    }),
    suggestions: createRateLimiter({
      windowMs: 10 * 60 * 1000,
      max: 15,
      message: 'You have shared a lot of ideas in a short time. Please try again in a few minutes.',
    }),
    votes: createRateLimiter({
      windowMs: 10 * 60 * 1000,
      max: 240,
      message: 'That was a lot of clicking. Please try again in a few minutes.',
    }),
    ratings: createRateLimiter({
      windowMs: 10 * 60 * 1000,
      max: 80,
      message: 'That was a lot of rating changes. Please try again in a few minutes.',
    }),
    ...options.rateLimits,
  };

  const app = express();
  app.disable('x-powered-by');
  app.set('trust proxy', 1);

  app.use((req, res, next) => {
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('X-Frame-Options', 'DENY');
    res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
    res.setHeader('Permissions-Policy', 'camera=(), microphone=(), geolocation=()');
    res.setHeader(
      'Content-Security-Policy',
      [
        "default-src 'self'",
        "script-src 'self'",
        "style-src 'self' 'unsafe-inline' https://fonts.googleapis.com",
        'font-src https://fonts.gstatic.com',
        "img-src 'self' data:",
        "connect-src 'self'",
        "base-uri 'self'",
        "form-action 'self'",
        "frame-ancestors 'none'",
      ].join('; ')
    );
    next();
  });

  app.use('/api', express.json({ limit: '16kb' }));

  function baseUrl(req) {
    return appUrl || `${req.protocol}://${req.get('host')}`;
  }

  function getSessionToken(req) {
    return parseCookies(req.headers.cookie)[SESSION_COOKIE] || null;
  }

  async function getMember(req) {
    const rawToken = getSessionToken(req);
    if (!rawToken) return null;
    return db.findSessionByTokenHash(hashToken(rawToken), new Date().toISOString());
  }

  function publicUser(member) {
    return member ? { email: member.email, confirmedAt: member.confirmed_at } : null;
  }

  function sessionCookie(rawToken, { clear = false } = {}) {
    const parts = [
      `${SESSION_COOKIE}=${clear ? '' : rawToken}`,
      'Path=/',
      'HttpOnly',
      'SameSite=Lax',
      `Max-Age=${clear ? 0 : Math.floor(SESSION_TTL_MS / 1000)}`,
    ];
    if (secureCookies) parts.push('Secure');
    return parts.join('; ');
  }

  function requireSameOrigin(req, res, next) {
    const originHeader = req.headers.origin;
    if (!originHeader) return next();

    let originHost;
    try {
      originHost = new URL(originHeader).host;
    } catch {
      return res.status(403).json({ error: 'This request could not be verified.' });
    }

    const allowedHosts = new Set([req.get('host')]);
    if (appUrl) {
      try {
        allowedHosts.add(new URL(appUrl).host);
      } catch {
        // Ignore a malformed APP_URL here; link building still uses the request host.
      }
    }

    if (!allowedHosts.has(originHost)) {
      return res.status(403).json({ error: 'This request could not be verified.' });
    }
    return next();
  }

  async function requireMember(req, res, next) {
    const member = await getMember(req);
    if (!member) {
      return res.status(401).json({
        error: 'Confirm your waitlist email first to suggest ideas, vote and rate the preview.',
      });
    }
    req.member = member;
    return next();
  }

  app.get('/api/bootstrap', async (req, res) => {
    const member = await getMember(req);
    const memberId = member?.id ?? -1;
    const [stats, suggestions, ratingSummary, memberRating] = await Promise.all([
      db.getStats(),
      db.listSuggestions(memberId),
      db.getRatingSummary(),
      member ? db.getMemberRating(member.id) : Promise.resolve(null),
    ]);
    res.set('Cache-Control', 'no-store');
    res.json({
      user: publicUser(member),
      stats,
      suggestions,
      ratings: {
        available: Boolean(ratingSummary),
        summary: ratingSummary ?? emptyRatingSummary(),
        mine: memberRating ?? null,
      },
      emailDeliveryConfigured: Boolean(mailer.enabled),
      devLinksEnabled: Boolean(exposeDevLinks && !mailer.enabled),
    });
  });

  app.get('/api/suggestions', async (req, res) => {
    const member = await getMember(req);
    const [suggestions, stats] = await Promise.all([
      db.listSuggestions(member?.id ?? -1),
      db.getStats(),
    ]);
    res.set('Cache-Control', 'no-store');
    res.json({ suggestions, stats });
  });

  app.post('/api/waitlist', requireSameOrigin, limits.waitlist, async (req, res) => {
    res.set('Cache-Control', 'no-store');
    const email = normalizeEmail(req.body?.email);
    if (!email) {
      return res.status(400).json({ error: 'Please enter a valid email address.' });
    }

    if (!mailer.enabled && !exposeDevLinks) {
      return res.status(503).json({
        error: "Email delivery isn't set up yet. Please try again shortly.",
      });
    }

    const now = new Date();
    const nowIso = now.toISOString();
    let member = await db.findMemberByEmail(email);

    if (member) {
      const lastSentAt = await db.latestVerificationTokenCreatedAt(member.id);
      if (lastSentAt && now.getTime() - Date.parse(lastSentAt) < RESEND_COOLDOWN_MS) {
        const waitSeconds = Math.ceil(
          (RESEND_COOLDOWN_MS - (now.getTime() - Date.parse(lastSentAt))) / 1000
        );
        res.set('Retry-After', String(waitSeconds));
        return res.status(429).json({
          error: `We just sent a link to that email. Give it about ${waitSeconds} seconds, then try again.`,
        });
      }
    } else {
      member = await db.createMember({
        email,
        unsubscribeToken: randomToken(24),
        now: nowIso,
      });
    }

    const rawVerifyToken = randomToken(32);
    const tokenHash = hashToken(rawVerifyToken);
    const expiresAt = new Date(now.getTime() + VERIFY_TTL_MS).toISOString();
    await db.createVerificationToken({
      memberId: member.id,
      tokenHash,
      expiresAt,
      now: nowIso,
    });

    const verifyUrl = `${baseUrl(req)}/verify?token=${encodeURIComponent(rawVerifyToken)}`;
    const message = buildVerificationEmail({ verifyUrl, contactEmail });

    try {
      await mailer.send({ to: email, ...message });
    } catch (error) {
      await db.deleteVerificationToken(tokenHash);
      logger.error(`Failed to send verification email: ${error.message}`);
      return res.status(502).json({
        error: "We couldn't send the email just now. Please try again in a moment.",
      });
    }

    const payload = { ok: true, email };
    if (exposeDevLinks && !mailer.enabled) {
      payload.devVerifyUrl = verifyUrl;
    }
    return res.json(payload);
  });

  app.get('/verify', async (req, res) => {
    res.set('Cache-Control', 'no-store');
    const rawToken = typeof req.query.token === 'string' ? req.query.token : '';
    if (!rawToken || rawToken.length > 256) {
      logger.info(
        `[verify] rejected: token ${rawToken ? `length ${rawToken.length}` : 'missing'}, query keys: ${Object.keys(req.query).join(',') || 'none'}`
      );
      return res.redirect(302, '/?verified=0');
    }

    const now = new Date();
    const nowIso = now.toISOString();
    const member = await db.consumeVerificationToken(hashToken(rawToken), nowIso);
    if (!member) {
      logger.info(`[verify] rejected: token length ${rawToken.length}, no matching active token`);
      return res.redirect(302, '/?verified=0');
    }
    logger.info(`[verify] confirmed member #${member.id}`);

    const rawSession = randomToken(32);
    await db.createSession({
      memberId: member.id,
      tokenHash: hashToken(rawSession),
      expiresAt: new Date(now.getTime() + SESSION_TTL_MS).toISOString(),
      now: nowIso,
    });
    res.setHeader('Set-Cookie', sessionCookie(rawSession));
    return res.redirect(302, '/?verified=1');
  });

  app.post('/api/auth/signout', requireSameOrigin, async (req, res) => {
    const rawToken = getSessionToken(req);
    if (rawToken) await db.deleteSession(hashToken(rawToken));
    res.setHeader('Set-Cookie', sessionCookie('', { clear: true }));
    res.status(204).end();
  });

  app.post('/api/suggestions', requireSameOrigin, requireMember, limits.suggestions, async (req, res) => {
    res.set('Cache-Control', 'no-store');
    const title = cleanSingleLine(req.body?.title);
    const details = cleanMultiline(req.body?.details);
    const displayName = cleanSingleLine(req.body?.displayName);

    if (title.length < 4 || title.length > 80) {
      return res.status(400).json({
        error: 'Give your idea a short title between 4 and 80 characters.',
      });
    }
    if (details.length < 10 || details.length > 500) {
      return res.status(400).json({
        error: 'Add a little more detail — between 10 and 500 characters works best.',
      });
    }
    if (displayName && (displayName.length < 2 || displayName.length > 40)) {
      return res.status(400).json({
        error: 'Your display name should be between 2 and 40 characters, or leave it blank.',
      });
    }

    const suggestion = await db.createSuggestion({
      memberId: req.member.id,
      authorName: displayName || 'Famiara member',
      title,
      details,
      createdAt: new Date().toISOString(),
    });

    return res.status(201).json({ suggestion, stats: await db.getStats() });
  });

  app.post(
    '/api/suggestions/:id/vote',
    requireSameOrigin,
    requireMember,
    limits.votes,
    async (req, res) => {
      res.set('Cache-Control', 'no-store');
      const id = Number(req.params.id);
      if (!Number.isSafeInteger(id) || id <= 0) {
        return res.status(400).json({ error: 'That idea could not be found.' });
      }

      const suggestion = await db.toggleVote(id, req.member.id, new Date().toISOString());
      if (!suggestion) {
        return res.status(404).json({ error: 'That idea could no longer be found.' });
      }
      return res.json({ suggestion, stats: await db.getStats() });
    }
  );

  app.post('/api/ratings', requireSameOrigin, requireMember, limits.ratings, async (req, res) => {
    res.set('Cache-Control', 'no-store');
    const parsed = parseRatingPayload(req.body);
    if (parsed.error) {
      return res.status(400).json({ error: parsed.error });
    }

    try {
      const saved = await db.saveRating({
        memberId: req.member.id,
        ...parsed.value,
        now: new Date().toISOString(),
      });
      return res.json({ rating: saved.rating, summary: saved.summary });
    } catch (error) {
      if (error?.code === 'RATINGS_UNAVAILABLE') {
        return res.status(503).json({
          error: 'The preview meter is still warming up. Please try again in a moment.',
        });
      }
      throw error;
    }
  });

  app.get('/unsubscribe', async (req, res) => {
    res.set('Cache-Control', 'no-store');
    const token = typeof req.query.token === 'string' ? req.query.token : '';
    if (
      !token ||
      token.length > 128 ||
      !(await db.unsubscribeByToken(token, new Date().toISOString()))
    ) {
      return res.redirect(302, '/?unsubscribed=0');
    }
    return res.redirect(302, '/?unsubscribed=1');
  });

  app.use('/api', (req, res) => {
    res.status(404).json({ error: 'Not found.' });
  });

  app.use(
    express.static(publicDir, {
      extensions: ['html'],
      setHeaders(res, filePath) {
        if (filePath.endsWith('.html')) {
          res.setHeader('Cache-Control', 'no-cache');
        }
      },
    })
  );

  app.use((req, res) => {
    res.status(404).type('text/plain').send('Not found');
  });

  app.use((error, req, res, next) => {
    if (res.headersSent) return next(error);
    if (error?.type === 'entity.parse.failed') {
      return res.status(400).json({ error: 'Invalid request body.' });
    }
    if (error?.type === 'entity.too.large') {
      return res.status(413).json({ error: 'That request is too large.' });
    }
    logger.error(error);
    return res.status(500).json({ error: 'Something went wrong. Please try again.' });
  });

  return app;
}
