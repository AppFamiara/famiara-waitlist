import { createDataStore } from '../data.js';
import { buildLaunchEmail } from '../email-templates.js';
import { CONTACT_EMAIL, createMailer } from '../mailer.js';

const args = new Set(process.argv.slice(2));
const shouldSend = args.has('--send') && !args.has('--dry-run');
const appUrl = (process.env.APP_URL || '').replace(/\/+$/, '');
const launchUrl = (process.env.LAUNCH_URL || appUrl || 'http://localhost:3000').replace(/\/+$/, '');

function maskEmail(email) {
  const [local, domain] = String(email).split('@');
  const visible = local.slice(0, 2);
  return `${visible}${'*'.repeat(Math.max(2, local.length - visible.length))}@${domain}`;
}

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

async function main() {
  const store = createDataStore({ env: process.env, seed: false });
  const db = store.db;

  try {
    const recipients = await db.getLaunchRecipients();
    console.log(`Data: ${store.label}`);
    console.log(`Confirmed members waiting for launch news: ${recipients.length}`);

    if (recipients.length === 0) {
      console.log('Nobody to email yet. Run again after people confirm their waitlist emails.');
      return 0;
    }

    if (!shouldSend) {
      console.log('\nDRY RUN — no emails were sent.');
      console.log(`From: ${process.env.EMAIL_FROM || 'Famiara <onboarding@resend.dev>'}`);
      console.log(`Launch link: ${launchUrl}`);
      console.log(`Unsubscribe link base: ${appUrl || '(set APP_URL before sending)'}`);
      console.log('\nRecipients:');
      for (const recipient of recipients.slice(0, 5)) {
        console.log(`  - ${maskEmail(recipient.email)} (confirmed ${recipient.confirmed_at})`);
      }
      if (recipients.length > 5) console.log(`  ...and ${recipients.length - 5} more`);
      console.log('\nWhen everything looks right, send for real with:');
      console.log('  npm run launch:email -- --send');
      return 0;
    }

    if (!process.env.RESEND_API_KEY) {
      console.error('\nRESEND_API_KEY is missing. Add it to .env before sending.');
      return 1;
    }
    if (!appUrl) {
      console.error('\nAPP_URL is missing. Set it to your public site URL so unsubscribe links work.');
      return 1;
    }

    const mailer = createMailer({ apiKey: process.env.RESEND_API_KEY });
    let sent = 0;
    let failed = 0;

    for (const recipient of recipients) {
      const unsubscribeUrl = `${appUrl}/unsubscribe?token=${encodeURIComponent(recipient.unsubscribe_token)}`;
      const message = buildLaunchEmail({
        launchUrl,
        unsubscribeUrl,
        contactEmail: CONTACT_EMAIL,
      });

      try {
        await mailer.send({ to: recipient.email, ...message });
        await db.markLaunchNotified(recipient.id, new Date().toISOString());
        sent += 1;
        console.log(`Sent to ${maskEmail(recipient.email)}`);
        await sleep(600);
      } catch (error) {
        failed += 1;
        console.error(`Failed for ${maskEmail(recipient.email)}: ${error.message}`);
      }
    }

    console.log(`\nDone. Sent: ${sent}. Failed: ${failed}.`);
    return failed > 0 ? 1 : 0;
  } finally {
    await db.close();
  }
}

main()
  .then((code) => {
    process.exitCode = code;
  })
  .catch((error) => {
    console.error(error);
    process.exitCode = 1;
  });
