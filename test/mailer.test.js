import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createMailer } from '../server/mailer.js';

const silentLogger = { info() {}, error() {} };
const message = {
  to: 'member@example.com',
  subject: 'Confirm your email for Famiara',
  html: '<p>Confirm</p>',
  text: 'Confirm',
};

function fakeFetch(status, payload) {
  const calls = [];
  const fetchImpl = async (url, init) => {
    calls.push({ url, init, body: JSON.parse(init.body) });
    return {
      ok: status >= 200 && status < 300,
      status,
      json: async () => payload,
      text: async () => JSON.stringify(payload),
    };
  };
  return { calls, fetchImpl };
}

test('sends through Brevo when BREVO_API_KEY is set, even if Resend is also configured', async () => {
  const { calls, fetchImpl } = fakeFetch(201, { messageId: '<abc@brevo>' });
  const mailer = createMailer({
    brevoApiKey: 'brevo-test-key',
    apiKey: 'resend-test-key',
    logger: silentLogger,
    fetchImpl,
  });

  assert.equal(mailer.enabled, true);
  assert.equal(mailer.provider, 'brevo');
  assert.equal(mailer.from, 'Famiara <appfamiara@gmail.com>');

  const result = await mailer.send(message);
  assert.deepEqual(result, { delivered: true, id: '<abc@brevo>' });

  assert.equal(calls.length, 1);
  assert.equal(calls[0].url, 'https://api.brevo.com/v3/smtp/email');
  assert.equal(calls[0].init.method, 'POST');
  assert.equal(calls[0].init.headers['api-key'], 'brevo-test-key');
  assert.deepEqual(calls[0].body, {
    sender: { name: 'Famiara', email: 'appfamiara@gmail.com' },
    to: [{ email: 'member@example.com' }],
    replyTo: { email: 'appfamiara@gmail.com' },
    subject: message.subject,
    htmlContent: message.html,
    textContent: message.text,
  });
});

test('surfaces Brevo rejection details', async () => {
  const { fetchImpl } = fakeFetch(401, { message: 'Key not found' });
  const mailer = createMailer({
    brevoApiKey: 'bad-key',
    apiKey: '',
    logger: silentLogger,
    fetchImpl,
  });

  await assert.rejects(mailer.send(message), /Brevo rejected the email \(401\): Key not found/);
});

test('falls back to Resend when only RESEND_API_KEY is set', async () => {
  const { calls, fetchImpl } = fakeFetch(200, { id: 'resend-id' });
  const mailer = createMailer({
    brevoApiKey: '',
    apiKey: 'resend-test-key',
    logger: silentLogger,
    fetchImpl,
  });

  assert.equal(mailer.provider, 'resend');
  assert.equal(mailer.from, 'Famiara <onboarding@resend.dev>');

  const result = await mailer.send(message);
  assert.deepEqual(result, { delivered: true, id: 'resend-id' });
  assert.equal(calls[0].url, 'https://api.resend.com/emails');
  assert.equal(calls[0].init.headers.Authorization, 'Bearer resend-test-key');
  assert.equal(calls[0].body.reply_to, 'appfamiara@gmail.com');
});

test('runs in preview mode without any email key', async () => {
  const { calls, fetchImpl } = fakeFetch(200, {});
  const mailer = createMailer({
    brevoApiKey: '',
    apiKey: '',
    logger: silentLogger,
    fetchImpl,
  });

  assert.equal(mailer.enabled, false);
  assert.equal(mailer.provider, null);
  assert.deepEqual(await mailer.send(message), { delivered: false });
  assert.equal(calls.length, 0);
});
