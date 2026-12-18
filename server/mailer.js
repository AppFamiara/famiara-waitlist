export const CONTACT_EMAIL = 'appfamiara@gmail.com';

export function createMailer({
  apiKey = process.env.RESEND_API_KEY,
  from = process.env.EMAIL_FROM || `Famiara <onboarding@resend.dev>`,
  replyTo = CONTACT_EMAIL,
  logger = console,
  fetchImpl = fetch,
} = {}) {
  const enabled = Boolean(apiKey);

  async function send({ to, subject, html, text }) {
    if (!enabled) {
      logger.info(`[mail:dev] "${subject}" for ${to} (no RESEND_API_KEY set)`);
      return { delivered: false };
    }

    const response = await fetchImpl('https://api.resend.com/emails', {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${apiKey}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        from,
        to: [to],
        reply_to: replyTo,
        subject,
        html,
        text,
      }),
    });

    if (!response.ok) {
      let detail = '';
      try {
        const payload = await response.json();
        detail = payload?.message || payload?.error || '';
      } catch {
        detail = await response.text().catch(() => '');
      }
      throw new Error(`Resend rejected the email (${response.status})${detail ? `: ${detail}` : ''}`);
    }

    const payload = await response.json().catch(() => ({}));
    return { delivered: true, id: payload.id ?? null };
  }

  return { enabled, from, replyTo, send };
}
