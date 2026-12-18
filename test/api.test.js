import assert from 'node:assert/strict';
import { after, before, test } from 'node:test';
import { createApp } from '../server/app.js';
import { createDatabase } from '../server/db.js';
import { buildLaunchEmail, buildVerificationEmail } from '../server/email-templates.js';

let db;
let server;
let baseUrl;
let messages = [];
let alexCookie;

const silentLogger = { info() {}, error() {} };

before(async () => {
  db = createDatabase(':memory:', { seed: true });
  const mailer = {
    enabled: true,
    async send(message) {
      messages.push(message);
      return { delivered: true, id: 'test-email' };
    },
  };
  const app = createApp({
    db,
    mailer,
    exposeDevLinks: false,
    secureCookies: false,
    logger: silentLogger,
  });

  await new Promise((resolve) => {
    server = app.listen(0, '127.0.0.1', resolve);
  });
  baseUrl = `http://127.0.0.1:${server.address().port}`;
});

after(async () => {
  await new Promise((resolve) => server.close(resolve));
  db.close();
});

async function request(path, { method = 'GET', body, cookie, origin } = {}) {
  const headers = {};
  if (cookie) headers.Cookie = cookie;
  if (body !== undefined) headers['Content-Type'] = 'application/json';
  if (origin) headers.Origin = origin;

  const response = await fetch(`${baseUrl}${path}`, {
    method,
    headers,
    body: body !== undefined ? JSON.stringify(body) : undefined,
    redirect: 'manual',
  });

  let data = null;
  try {
    data = await response.json();
  } catch {
    data = null;
  }
  return { response, data };
}

function extractVerifyPath(message) {
  const match = message.text.match(/https?:\/\/\S+\/verify\?token=[a-f0-9]+/);
  assert.ok(match, 'verification email should contain a verify link');
  const url = new URL(match[0]);
  return `${url.pathname}${url.search}`;
}

async function joinAndConfirm(email) {
  messages = [];
  const joined = await request('/api/waitlist', { method: 'POST', body: { email } });
  assert.equal(joined.response.status, 200);
  assert.equal(joined.data.ok, true);
  assert.equal(joined.data.email, email.toLowerCase());
  assert.equal(joined.data.devVerifyUrl, undefined);
  assert.equal(messages.length, 1);

  const verifyPath = extractVerifyPath(messages[0]);
  const verified = await fetch(`${baseUrl}${verifyPath}`, { redirect: 'manual' });
  assert.equal(verified.status, 302);
  assert.equal(verified.headers.get('location'), '/?verified=1');

  const cookies = verified.headers.getSetCookie();
  assert.equal(cookies.length, 1);
  assert.match(cookies[0], /famiara_session=[a-f0-9]{64}/);
  assert.match(cookies[0], /HttpOnly/);
  assert.match(cookies[0], /SameSite=Lax/);

  return {
    cookie: cookies[0].split(';')[0],
    verifyPath,
  };
}

test('serves the landing page with security headers and seeded starter ideas', async () => {
  const page = await fetch(`${baseUrl}/`);
  assert.equal(page.status, 200);
  assert.match(page.headers.get('content-type'), /text\/html/);
  assert.equal(page.headers.get('x-content-type-options'), 'nosniff');
  assert.equal(page.headers.get('x-frame-options'), 'DENY');
  assert.match(page.headers.get('content-security-policy'), /default-src 'self'/);

  const html = await page.text();
  assert.match(html, /Family life shouldn't feel like a/);
  assert.match(html, /appfamiara@gmail\.com/);

  const { response, data } = await request('/api/bootstrap');
  assert.equal(response.status, 200);
  assert.equal(data.user, null);
  assert.equal(data.emailDeliveryConfigured, true);
  assert.equal(data.devLinksEnabled, false);
  assert.equal(data.suggestions.length, 4);
  assert.ok(
    data.suggestions.every((idea) => idea.isTeam && idea.votes === 0 && idea.hasVoted === false)
  );
  assert.deepEqual(
    { ...data.stats },
    { confirmedCount: 0, suggestionCount: 4, voteCount: 0 }
  );
});

test('rejects invalid email addresses without sending email', async () => {
  messages = [];
  for (const email of ['', 'not-an-email', 'a@b', 'two@@example.com', 'spaces in@example.com']) {
    const { response, data } = await request('/api/waitlist', { method: 'POST', body: { email } });
    assert.equal(response.status, 400, `expected 400 for ${JSON.stringify(email)}`);
    assert.match(data.error, /valid email/i);
  }
  assert.equal(messages.length, 0);
});

test('requires email confirmation before a member is counted or signed in', async () => {
  messages = [];

  const joined = await request('/api/waitlist', {
    method: 'POST',
    body: { email: '  Alex@Example.com  ' },
  });
  assert.equal(joined.response.status, 200);
  assert.deepEqual(joined.data, { ok: true, email: 'alex@example.com' });
  assert.equal(messages.length, 1);
  assert.equal(messages[0].to, 'alex@example.com');
  assert.match(messages[0].subject, /Confirm your email for Famiara/);
  assert.match(messages[0].html, /Confirm my email/);
  assert.match(messages[0].text, /appfamiara@gmail\.com/);

  const verifyPath = extractVerifyPath(messages[0]);
  assert.match(verifyPath, /^\/verify\?token=[a-f0-9]{64}$/);

  const beforeVerify = await request('/api/bootstrap');
  assert.equal(beforeVerify.data.user, null);
  assert.equal(beforeVerify.data.stats.confirmedCount, 0);

  const verified = await fetch(`${baseUrl}${verifyPath}`, { redirect: 'manual' });
  assert.equal(verified.status, 302);
  assert.equal(verified.headers.get('location'), '/?verified=1');
  const cookies = verified.headers.getSetCookie();
  assert.equal(cookies.length, 1);
  alexCookie = cookies[0].split(';')[0];

  const afterVerify = await request('/api/bootstrap', { cookie: alexCookie });
  assert.equal(afterVerify.data.user.email, 'alex@example.com');
  assert.equal(afterVerify.data.stats.confirmedCount, 1);

  const reused = await fetch(`${baseUrl}${verifyPath}`, { redirect: 'manual' });
  assert.equal(reused.status, 302);
  assert.equal(reused.headers.get('location'), '/?verified=0');
  assert.equal(reused.headers.getSetCookie().length, 0);

  const bogus = await fetch(`${baseUrl}/verify?token=deadbeef`, { redirect: 'manual' });
  assert.equal(bogus.status, 302);
  assert.equal(bogus.headers.get('location'), '/?verified=0');

  const noAuth = await request('/api/suggestions', {
    method: 'POST',
    body: { title: 'A valid title', details: 'A valid detail that is long enough.' },
  });
  assert.equal(noAuth.response.status, 401);

  const noAuthVote = await request('/api/suggestions/1/vote', { method: 'POST' });
  assert.equal(noAuthVote.response.status, 401);
});

test('rate-limits immediate resends for the same email', async () => {
  messages = [];
  const first = await request('/api/waitlist', {
    method: 'POST',
    body: { email: 'cooldown@example.com' },
  });
  assert.equal(first.response.status, 200);
  assert.equal(messages.length, 1);

  const second = await request('/api/waitlist', {
    method: 'POST',
    body: { email: 'cooldown@example.com' },
  });
  assert.equal(second.response.status, 429);
  assert.match(second.data.error, /just sent a link/i);
  assert.ok(Number(second.response.headers.get('retry-after')) > 0);
  assert.equal(messages.length, 1);
});

test('validates and stores suggestions from confirmed members', async () => {
  const invalidPayloads = [
    { title: 'A', details: 'A valid detail that is long enough.' },
    { title: 'x'.repeat(81), details: 'A valid detail that is long enough.' },
    { title: 'A valid title', details: 'too short' },
    { title: 'A valid title', details: 'x'.repeat(501) },
    {
      title: 'A valid title',
      details: 'A valid detail that is long enough.',
      displayName: 'A',
    },
  ];

  for (const body of invalidPayloads) {
    const { response, data } = await request('/api/suggestions', {
      method: 'POST',
      body,
      cookie: alexCookie,
    });
    assert.equal(response.status, 400, `expected 400 for ${JSON.stringify(body).slice(0, 80)}`);
    assert.ok(data.error);
  }

  const created = await request('/api/suggestions', {
    method: 'POST',
    cookie: alexCookie,
    body: {
      title: '  Bedtime story   picker ',
      details:
        'Let each kid pick a bedtime story from a shared shelf so bedtime feels calmer for everyone.',
      displayName: '  Alex  ',
    },
  });
  assert.equal(created.response.status, 201);
  assert.equal(created.data.suggestion.title, 'Bedtime story picker');
  assert.equal(created.data.suggestion.authorName, 'Alex');
  assert.equal(created.data.suggestion.isTeam, false);
  assert.equal(created.data.suggestion.votes, 0);
  assert.equal(created.data.suggestion.hasVoted, false);
  assert.equal(created.data.stats.suggestionCount, 5);

  const withoutName = await request('/api/suggestions', {
    method: 'POST',
    cookie: alexCookie,
    body: {
      title: 'Homework handoff notes',
      details: 'A simple note for whoever gets home first so homework does not get missed.',
    },
  });
  assert.equal(withoutName.response.status, 201);
  assert.equal(withoutName.data.suggestion.authorName, 'Famiara member');
  assert.equal(withoutName.data.stats.suggestionCount, 6);
});

test('toggles one vote per member and re-ranks ideas live', async () => {
  const bella = await joinAndConfirm('bella@example.com');
  const bellaCookie = bella.cookie;

  const vote = (id, cookie) =>
    request(`/api/suggestions/${id}/vote`, { method: 'POST', cookie });

  const aliceVote = await vote(4, alexCookie);
  assert.equal(aliceVote.response.status, 200);
  assert.equal(aliceVote.data.suggestion.votes, 1);
  assert.equal(aliceVote.data.suggestion.hasVoted, true);
  assert.equal(aliceVote.data.stats.voteCount, 1);

  let alexBootstrap = await request('/api/bootstrap', { cookie: alexCookie });
  assert.equal(alexBootstrap.data.suggestions[0].id, 4);
  assert.equal(alexBootstrap.data.suggestions[0].hasVoted, true);

  let bellaBootstrap = await request('/api/bootstrap', { cookie: bellaCookie });
  assert.equal(bellaBootstrap.data.suggestions[0].id, 4);
  assert.equal(bellaBootstrap.data.suggestions[0].votes, 1);
  assert.equal(bellaBootstrap.data.suggestions[0].hasVoted, false);

  const bellaVote = await vote(4, bellaCookie);
  assert.equal(bellaVote.data.suggestion.votes, 2);
  assert.equal(bellaVote.data.suggestion.hasVoted, true);

  const toggledOff = await vote(4, alexCookie);
  assert.equal(toggledOff.data.suggestion.votes, 1);
  assert.equal(toggledOff.data.suggestion.hasVoted, false);

  const toggledOn = await vote(4, alexCookie);
  assert.equal(toggledOn.data.suggestion.votes, 2);
  assert.equal(toggledOn.data.suggestion.hasVoted, true);

  const newIdea = await request('/api/suggestions', {
    method: 'POST',
    cookie: alexCookie,
    body: {
      title: 'Weeknight meal wheel',
      details: 'Spin a wheel of family-approved dinners and send the winning groceries to the list.',
    },
  });
  assert.equal(newIdea.response.status, 201);
  const newId = newIdea.data.suggestion.id;

  assert.equal((await vote(newId, bellaCookie)).data.suggestion.votes, 1);
  assert.equal((await vote(newId, alexCookie)).data.suggestion.votes, 2);

  alexBootstrap = await request('/api/bootstrap', { cookie: alexCookie });
  assert.deepEqual(
    alexBootstrap.data.suggestions.slice(0, 3).map((idea) => idea.id),
    [4, newId, 1],
    'ties are broken by oldest idea first'
  );

  const bellaRemovesVote = await vote(4, bellaCookie);
  assert.equal(bellaRemovesVote.response.status, 200);
  assert.equal(bellaRemovesVote.data.suggestion.votes, 1);
  assert.equal(bellaRemovesVote.data.suggestion.hasVoted, false);
  assert.equal(bellaRemovesVote.data.stats.voteCount, 3);

  bellaBootstrap = await request('/api/bootstrap', { cookie: bellaCookie });
  assert.deepEqual(
    bellaBootstrap.data.suggestions.slice(0, 3).map((idea) => idea.id),
    [newId, 4, 1],
    'the most-voted idea sits on top'
  );
  const votesById = Object.fromEntries(
    bellaBootstrap.data.suggestions.map((idea) => [idea.id, idea])
  );
  assert.equal(votesById[newId].hasVoted, true);
  assert.equal(votesById[4].hasVoted, false);
  assert.equal(votesById[1].hasVoted, false);
  assert.equal(votesById[newId].votes, 2);
  assert.equal(votesById[4].votes, 1);
  assert.equal(votesById[1].votes, 0);
  assert.equal(bellaBootstrap.data.stats.confirmedCount, 2);

  const missing = await vote(999999, alexCookie);
  assert.equal(missing.response.status, 404);

  const malformed = await vote('not-a-number', alexCookie);
  assert.equal(malformed.response.status, 400);
});

test('blocks cross-origin state-changing requests', async () => {
  messages = [];
  const { response, data } = await request('/api/waitlist', {
    method: 'POST',
    origin: 'https://evil.example',
    body: { email: 'intruder@example.com' },
  });
  assert.equal(response.status, 403);
  assert.match(data.error, /could not be verified/i);
  assert.equal(messages.length, 0);
  assert.equal(db.findMemberByEmail('intruder@example.com'), null);
});

test('signs out and invalidates the session', async () => {
  const casey = await joinAndConfirm('casey@example.com');

  const signedIn = await request('/api/bootstrap', { cookie: casey.cookie });
  assert.equal(signedIn.data.user.email, 'casey@example.com');

  const signout = await request('/api/auth/signout', {
    method: 'POST',
    cookie: casey.cookie,
  });
  assert.equal(signout.response.status, 204);
  const cleared = signout.response.headers.getSetCookie();
  assert.equal(cleared.length, 1);
  assert.match(cleared[0], /Max-Age=0/);

  const signedOut = await request('/api/bootstrap', { cookie: casey.cookie });
  assert.equal(signedOut.data.user, null);

  const voteAfterSignout = await request('/api/suggestions/1/vote', {
    method: 'POST',
    cookie: casey.cookie,
  });
  assert.equal(voteAfterSignout.response.status, 401);
});

test('builds the launch audience from confirmed members and honors unsubscribe', async () => {
  await joinAndConfirm('dana@example.com');

  messages = [];
  const pending = await request('/api/waitlist', {
    method: 'POST',
    body: { email: 'evan@example.com' },
  });
  assert.equal(pending.response.status, 200);
  assert.equal(messages.length, 1);

  const eligible = () => db.getLaunchRecipients().map((member) => member.email);
  assert.deepEqual(eligible(), [
    'alex@example.com',
    'bella@example.com',
    'casey@example.com',
    'dana@example.com',
  ]);

  const dana = db.findMemberByEmail('dana@example.com');
  const unsubscribe = await request(
    `/unsubscribe?token=${encodeURIComponent(dana.unsubscribe_token)}`
  );
  assert.equal(unsubscribe.response.status, 302);
  assert.equal(unsubscribe.response.headers.get('location'), '/?unsubscribed=1');

  assert.deepEqual(eligible(), [
    'alex@example.com',
    'bella@example.com',
    'casey@example.com',
  ]);
  const updatedDana = db.findMemberByEmail('dana@example.com');
  assert.equal(updatedDana.status, 'confirmed');
  assert.equal(updatedDana.notify_on_launch, 0);
  assert.ok(updatedDana.unsubscribed_at);

  const badToken = await request('/unsubscribe?token=not-a-real-token');
  assert.equal(badToken.response.status, 302);
  assert.equal(badToken.response.headers.get('location'), '/?unsubscribed=0');
});

test('stores one live preview rating per confirmed member', async () => {
  const before = await request('/api/bootstrap');
  assert.equal(before.data.ratings.available, true);
  assert.equal(before.data.ratings.summary.count, 0);
  assert.equal(before.data.ratings.mine, null);

  const unauth = await request('/api/ratings', {
    method: 'POST',
    body: { idea: 5, experience: 4, expectation: 4, excitement: 5 },
  });
  assert.equal(unauth.response.status, 401);

  const frank = await joinAndConfirm('frank@example.com');

  const invalidPayloads = [
    {},
    { idea: 5, experience: 4, expectation: 4 },
    { idea: 0, experience: 4, expectation: 4, excitement: 5 },
    { idea: 6, experience: 4, expectation: 4, excitement: 5 },
    { idea: 3.5, experience: 4, expectation: 4, excitement: 5 },
    { idea: true, experience: 4, expectation: 4, excitement: 5 },
    { idea: 'five', experience: 4, expectation: 4, excitement: 5 },
  ];
  for (const body of invalidPayloads) {
    const { response, data } = await request('/api/ratings', {
      method: 'POST',
      body,
      cookie: frank.cookie,
    });
    assert.equal(response.status, 400, `expected 400 for ${JSON.stringify(body)}`);
    assert.ok(data.error);
  }

  const saved = await request('/api/ratings', {
    method: 'POST',
    cookie: frank.cookie,
    body: { idea: 5, experience: 4, expectation: 4, excitement: 5 },
  });
  assert.equal(saved.response.status, 200);
  assert.equal(saved.data.rating.idea, 5);
  assert.equal(saved.data.rating.experience, 4);
  assert.equal(saved.data.rating.expectation, 4);
  assert.equal(saved.data.rating.excitement, 5);
  assert.equal(saved.data.summary.count, 1);
  assert.deepEqual(saved.data.summary.averages, {
    idea: 5,
    experience: 4,
    expectation: 4,
    excitement: 5,
  });
  assert.equal(saved.data.summary.overall, 4.5);

  const anonymous = await request('/api/bootstrap');
  assert.equal(anonymous.data.ratings.summary.count, 1);
  assert.equal(anonymous.data.ratings.mine, null);
  const frankBoot = await request('/api/bootstrap', { cookie: frank.cookie });
  assert.equal(frankBoot.data.ratings.mine.idea, 5);

  const updated = await request('/api/ratings', {
    method: 'POST',
    cookie: frank.cookie,
    body: { idea: 3, experience: 3, expectation: 3, excitement: 3 },
  });
  assert.equal(updated.response.status, 200);
  assert.equal(updated.data.summary.count, 1, 'saving again updates the existing rating');
  assert.equal(updated.data.summary.overall, 3);
  assert.equal(updated.data.rating.idea, 3);

  const grace = await joinAndConfirm('grace@example.com');
  const second = await request('/api/ratings', {
    method: 'POST',
    cookie: grace.cookie,
    body: { idea: 5, experience: 5, expectation: 5, excitement: 5 },
  });
  assert.equal(second.response.status, 200);
  assert.equal(second.data.summary.count, 2);
  assert.deepEqual(second.data.summary.averages, {
    idea: 4,
    experience: 4,
    expectation: 4,
    excitement: 4,
  });
  assert.equal(second.data.summary.overall, 4);

  const blocked = await request('/api/ratings', {
    method: 'POST',
    origin: 'https://evil.example',
    body: { idea: 1, experience: 1, expectation: 1, excitement: 1 },
    cookie: grace.cookie,
  });
  assert.equal(blocked.response.status, 403);
});

test('email templates carry the right links and escape HTML', () => {
  const verify = buildVerificationEmail({
    verifyUrl: 'https://famiara.example/verify?token=abc&next=1',
    contactEmail: 'appfamiara@gmail.com',
  });
  assert.match(verify.subject, /Confirm your email/);
  assert.match(verify.html, /verify\?token=abc&amp;next=1/);
  assert.match(verify.text, /verify\?token=abc&next=1/);
  assert.match(verify.html, /appfamiara@gmail\.com/);

  const launch = buildLaunchEmail({
    launchUrl: 'https://famiara.example',
    unsubscribeUrl: 'https://famiara.example/unsubscribe?token=xyz',
    contactEmail: 'appfamiara@gmail.com',
  });
  assert.match(launch.subject, /Famiara is here/);
  assert.match(launch.html, /https:\/\/famiara\.example\/unsubscribe\?token=xyz/);
  assert.match(launch.text, /Unsubscribe from launch updates: https:\/\/famiara\.example\/unsubscribe\?token=xyz/);
  assert.match(launch.html, /Open Famiara/);
});
