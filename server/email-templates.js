const COLORS = {
  cream: '#F5EFE3',
  paper: '#FFFCF6',
  ink: '#24271F',
  muted: '#666557',
  olive: '#2E3A2B',
  terracotta: '#A84528',
  line: '#E5DAC8',
};

function escapeHtml(value) {
  return String(value)
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&#39;');
}

function layout({ preheader, heading, bodyHtml, ctaLabel, ctaUrl, afterHtml, footerHtml }) {
  return `<!doctype html>
<html lang="en">
  <head>
    <meta charset="utf-8" />
    <meta name="viewport" content="width=device-width, initial-scale=1" />
    <title>${escapeHtml(heading)}</title>
  </head>
  <body style="margin:0;padding:0;background:${COLORS.cream};color:${COLORS.ink};font-family:Arial,Helvetica,sans-serif;">
    <div style="display:none;max-height:0;overflow:hidden;opacity:0;">${escapeHtml(preheader)}</div>
    <table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="background:${COLORS.cream};padding:32px 14px;">
      <tr>
        <td align="center">
          <table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="max-width:560px;background:${COLORS.paper};border:1px solid ${COLORS.line};border-radius:24px;overflow:hidden;">
            <tr>
              <td style="padding:30px 36px 0;font-family:Georgia,'Times New Roman',serif;font-size:26px;font-weight:700;letter-spacing:-0.5px;color:${COLORS.olive};">
                famiara<span style="color:${COLORS.terracotta};">.</span>
              </td>
            </tr>
            <tr>
              <td style="padding:26px 36px 0;">
                <h1 style="margin:0 0 16px;font-family:Georgia,'Times New Roman',serif;font-size:34px;line-height:1.14;font-weight:500;letter-spacing:-0.8px;color:${COLORS.ink};">
                  ${escapeHtml(heading)}
                </h1>
                <div style="font-size:16px;line-height:1.65;color:${COLORS.ink};">
                  ${bodyHtml}
                </div>
              </td>
            </tr>
            <tr>
              <td style="padding:28px 36px 8px;">
                <a href="${escapeHtml(ctaUrl)}" style="display:inline-block;background:${COLORS.terracotta};color:#FFF9F0;text-decoration:none;font-size:15px;font-weight:700;letter-spacing:0.2px;padding:15px 26px;border-radius:999px;">
                  ${escapeHtml(ctaLabel)}
                </a>
              </td>
            </tr>
            <tr>
              <td style="padding:18px 36px 30px;font-size:14px;line-height:1.6;color:${COLORS.muted};">
                ${afterHtml}
              </td>
            </tr>
            <tr>
              <td style="padding:20px 36px;border-top:1px solid ${COLORS.line};font-size:13px;line-height:1.6;color:${COLORS.muted};">
                ${footerHtml}
              </td>
            </tr>
          </table>
        </td>
      </tr>
    </table>
  </body>
</html>`;
}

function textFooter(contactEmail) {
  return `Questions or just want to say hello? Reply to this email or write to ${contactEmail}.`;
}

export function buildVerificationEmail({ verifyUrl, contactEmail }) {
  const safeContact = escapeHtml(contactEmail);
  const subject = 'Confirm your email for Famiara';
  const preheader = 'One click and your seat is saved.';
  const heading = 'Your seat at the table is almost saved.';

  const html = layout({
    preheader,
    heading,
    bodyHtml: `
      <p style="margin:0 0 12px;">Hi there,</p>
      <p style="margin:0 0 12px;">Confirm your email to join the Famiara waitlist. Once you're in, you can share ideas for the app, vote on what we build next, and we'll write to you the moment Famiara launches.</p>
      <p style="margin:0;">It takes one click:</p>
    `,
    ctaLabel: 'Confirm my email',
    ctaUrl: verifyUrl,
    afterHtml: `
      <p style="margin:0 0 10px;">This link works for 24 hours. If the button doesn't work, copy and paste this address into your browser:</p>
      <p style="margin:0;word-break:break-all;color:${COLORS.terracotta};">${escapeHtml(verifyUrl)}</p>
    `,
    footerHtml: `
      <p style="margin:0 0 6px;">Didn't ask to join Famiara? You can safely ignore this email and nothing will happen.</p>
      <p style="margin:0;">${textFooter(safeContact)}</p>
    `,
  });

  const text = `Famiara — ${heading}

Confirm your email to join the Famiara waitlist. Once you're in, you can share ideas for the app, vote on what we build next, and we'll write to you the moment Famiara launches.

Confirm your email:
${verifyUrl}

This link works for 24 hours. If you didn't ask to join Famiara, you can safely ignore this email.

${textFooter(contactEmail)}
`;

  return { subject, html, text };
}

export function buildLaunchEmail({ launchUrl, unsubscribeUrl, contactEmail }) {
  const safeContact = escapeHtml(contactEmail);
  const subject = 'Famiara is here — family life, a little lighter';
  const preheader = 'The doors are open. Welcome home.';
  const heading = 'The calmer home is open.';

  const html = layout({
    preheader,
    heading,
    bodyHtml: `
      <p style="margin:0 0 12px;">Hi there,</p>
      <p style="margin:0 0 12px;">You asked us to tell you when Famiara launches, and today is the day. Famiara is now ready for your family: one calm place for routines, plans, reminders and everything that keeps home moving.</p>
      <p style="margin:0;">Your early support helped shape this. Come take a look around:</p>
    `,
    ctaLabel: 'Open Famiara',
    ctaUrl: launchUrl,
    afterHtml: `
      <p style="margin:0 0 10px;">If the button doesn't work, copy and paste this address into your browser:</p>
      <p style="margin:0;word-break:break-all;color:${COLORS.terracotta};">${escapeHtml(launchUrl)}</p>
    `,
    footerHtml: `
      <p style="margin:0 0 6px;">You're receiving this because you confirmed your email on the Famiara waitlist.</p>
      <p style="margin:0 0 6px;">${textFooter(safeContact)}</p>
      <p style="margin:8px 0 0;"><a href="${escapeHtml(unsubscribeUrl)}" style="color:${COLORS.muted};text-decoration:underline;">Unsubscribe from launch updates</a></p>
    `,
  });

  const text = `Famiara — ${heading}

You asked us to tell you when Famiara launches, and today is the day. Famiara is now ready for your family: one calm place for routines, plans, reminders and everything that keeps home moving.

Your early support helped shape this. Come take a look around:
${launchUrl}

${textFooter(contactEmail)}

You're receiving this because you confirmed your email on the Famiara waitlist.
Unsubscribe from launch updates: ${unsubscribeUrl}
`;

  return { subject, html, text };
}
