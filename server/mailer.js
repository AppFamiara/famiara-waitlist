export const CONTACT_EMAIL = 'appfamiara@gmail.com';

const BREVO_API_URL = 'https://api.brevo.com/v3/smtp/email';
const RESEND_API_URL = 'https://api.resend.com/emails';

function splitSender(value) {
  const match = /^\s*(.*?)\s*<([^>]+)>\s*$/.exec(value);
  if (match) return { name: match[1] || undefined, email: match[2] };
  return { name: undefined, email: value.trim() };
}

function rejectionDetail(response) {
  return response
    .json()
    .then((payload) => payload?.message || payload?.error || '')
    .catch(() => '');
}

export function createMailer({
  apiKey,
  brevoApiKey,
  from,
  replyTo = CONTACT_EMAIL,
  logger = console,
  fetchImpl = fetch,
} = {}) {
  const resendKey = apiKey ?? process.env.RESEND_API_KEY ?? '';
  const brevoKey = brevoApiKey ?? process.env.BREVO_API_KEY ?? '';
  const provider = brevoKey ? 'brevo' : resendKey ? 'resend' : null;
  const enabled = Boolean(provider);
  const defaultFrom =
    provider === 'brevo' ? `Famiara <${CONTACT_EMAIL}>` : 'Famiara <onboarding@resend.dev>';
  const sender = from || process.env.EMAIL_FROM || defaultFrom;

  async function sendWithBrevo(message) {
    const parsed = splitSender(sender);
    const response = await fetchImpl(BREVO_API_URL, {
      method: 'POST',
      headers: {
        'api-key': brevoKey,
        'Content-Type': 'application/json',
        Accept: 'application/json',
      },
      body: JSON.stringify({
        sender: parsed.name ? { name: parsed.name, email: parsed.email } : { email: parsed.email },
        to: [{ email: message.to }],
        replyTo: { email: replyTo },
        subject: message.subject,
        htmlContent: message.html,
        textContent: message.text,
      }),
    });

    if (!response.ok) {
      const detail = await rejectionDetail(response);
      throw new Error(`Brevo rejected the email (${response.status})${detail ? `: ${detail}` : ''}`);
    }

    const payload = await response.json().catch(() => ({}));
    return { delivered: true, id: payload.messageId ?? null };
  }

  async function sendWithResend(message) {
    const response = await fetchImpl(RESEND_API_URL, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${resendKey}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        from: sender,
        to: [message.to],
        reply_to: replyTo,
        subject: message.subject,
        html: message.html,
        text: message.text,
      }),
    });

    if (!response.ok) {
      const detail = await rejectionDetail(response);
      throw new Error(`Resend rejected the email (${response.status})${detail ? `: ${detail}` : ''}`);
    }

    const payload = await response.json().catch(() => ({}));
    return { delivered: true, id: payload.id ?? null };
  }

  async function send(message) {
    if (!enabled) {
      logger.info(`[mail:dev] "${message.subject}" for ${message.to} (no email service key set)`);
      return { delivered: false };
    }
    return provider === 'brevo' ? sendWithBrevo(message) : sendWithResend(message);
  }

  return { enabled, provider, from: sender, replyTo, send };
}
