# Famiara waitlist

The public landing page for Famiara with a double opt-in waitlist, a launch
email list, community feature ideas where the top 3 most-voted ideas sit at the
top, a live preview rating meter, and a pricing preview.

- **Frontend:** plain HTML, CSS and JavaScript in `public/` (no build step)
- **Backend:** Node.js + Express 5 (`server/`)
- **Database:** Supabase by default (`server/supabase-db.js`), with local SQLite (`server/db.js`) as a zero-setup fallback
- **Email:** Brevo HTTP API when `BREVO_API_KEY` is set, with Resend (`RESEND_API_KEY`) as a fallback

## Database (Supabase)

The site uses your Supabase project automatically when `SUPABASE_URL` and
`SUPABASE_SECRET_KEY` are set in `.env`. If either is missing, it falls back to
a local SQLite file so you can still run it with zero setup.

1. Open your project at <https://supabase.com/dashboard>.
2. Go to **SQL Editor** → **New query**.
3. Paste the entire contents of `supabase/schema.sql` and click **Run**.
   It creates the tables, the ranking view, three helper functions, security
   rules, and the 4 starter ideas. It is safe to run again later.
4. In **Project Settings → API keys**, copy the **secret** key
   (`sb_secret_...`) into `.env` as `SUPABASE_SECRET_KEY`, along with
   `SUPABASE_URL=https://your-project-ref.supabase.co`.
5. Restart the server. The startup log prints `Data: Supabase (https://...)`
   when it is connected.

The secret key stays on the server only. Every table has row-level security
enabled with no public policies, and the helper functions are executable only
by `service_role`, so the browser-facing publishable key cannot read or change
any waitlist data. To switch back to local SQLite at any time, set
`DB_BACKEND=sqlite` in `.env`.

## Run it locally

1. Install dependencies (already done if `node_modules/` exists):

   ```bash
   npm install
   ```

2. Start the site:

   ```bash
   npm run dev
   ```

3. Open <http://localhost:3000>.

With no email key set, the site runs in **preview mode**: after you enter an
email, the dialog shows a "Preview mode" box with the confirmation link. Click
it to confirm the email and you are signed in as that member.

Run the automated tests any time with:

```bash
npm test
```

## How the flows work

- **Join the waitlist:** the email is stored as pending until the person clicks
  the confirmation link (valid 24 hours, single use). Only then are they
  counted, signed in, and able to suggest or vote.
- **Ideas and voting:** confirmed members submit ideas and vote. Each member
  gets one vote per idea; clicking again takes the vote back. Ideas are ranked
  by votes, with the oldest idea winning ties, and the top 3 are shown as
  featured cards.
- **Voting or suggesting before joining:** the intended action is remembered
  for an hour, and finishes automatically after the email is confirmed.
- **Preview meter (rating):** confirmed members give Famiara one overall star
  rating from 1 to 5 (the idea, experience, expectation and excitement folded
  into a single score). Each member has one rating that they can update at any
  time; the section shows the live community average and the number of ratings.
  Rating while signed out remembers the stars and saves them automatically
  after email confirmation.
- **Pricing preview:** three preview plans — Free (€0), Plus (€4.99/month) and
  Premium (€6.99/month, marked "Best value") — stored directly in
  `public/index.html`. All plan buttons open the waitlist dialog.
- **Launch email:** only confirmed members who have not unsubscribed, and who
  have not already received it, are included. Every launch email has a one-click
  unsubscribe link that works without signing in.

## Your data and future changes

When `SUPABASE_URL` and `SUPABASE_SECRET_KEY` are set, every piece of user
data — members, sessions, ideas, votes, preview ratings, launch status — lives
in Supabase. The server itself is stateless, so you can edit the site, push
changes, and redeploy as often as you like without losing anyone's feedback,
waitlist signup or votes. Changes made in Supabase Studio (deleting a test
member, editing an idea) also show up on the site immediately.

Note: the preview ratings table (`preview_ratings`) was added after the first
schema run. If ratings show "still being switched on" on the live site, paste
the current `supabase/schema.sql` into the Supabase SQL Editor once more and
click **Run** — it only creates what is missing, and it upgrades an older
four-score `preview_ratings` table into the single `rating` column by folding
any existing scores into one star average.

## Sending real email

Email is delivered through **Brevo** (free plan: 300 emails/day, no credit card,
no custom domain required). Resend is still supported as a fallback when
`BREVO_API_KEY` is empty.

1. Create a free account at <https://www.brevo.com>.
2. Add and verify a sender email under **Senders, Domains & Deductibility →
   Senders** (for Famiara this is `appfamiara@gmail.com`).
3. Create an API key under **SMTP & API → API Keys** and fill in `.env`:

   ```bash
   APP_URL=https://your-public-site.example
   BREVO_API_KEY=xkeysib-xxxxxxxxx
   ```

   `EMAIL_FROM` defaults to `Famiara <appfamiara@gmail.com>` when Brevo is used.
4. Restart the server. Verification emails are now delivered through Brevo,
   and the preview link box disappears.
5. Set `NODE_ENV=production` on your host. Session cookies become `Secure`
   automatically, and preview links are disabled.

Brevo's free plan sends from your verified Gmail address, so you don't need to
own a domain. If you later buy one (e.g. `famiara.app`), verify it in Brevo or
Resend and set `EMAIL_FROM` to an address on that domain for a more polished
sender.

## Sending the launch email

When Famiara is ready to launch, set the public URLs in `.env`:

```bash
APP_URL=https://your-public-site.example
LAUNCH_URL=https://famiara.app   # where the "Open Famiara" button goes
```

Then preview who would receive it (sends nothing):

```bash
npm run launch:email
```

And when it looks right, send for real:

```bash
npm run launch:email -- --send
```

Each successful send is recorded so nobody gets the launch email twice. Anyone
who unsubscribed or never confirmed is skipped.

## Environment variables

| Variable | Purpose | Default |
| --- | --- | --- |
| `APP_URL` | Public site URL used in links and same-origin checks | none |
| `LAUNCH_URL` | "Open Famiara" link in the launch email | `APP_URL` |
| `PORT` | Local server port | `3000` |
| `SUPABASE_URL` | Supabase project URL | empty |
| `SUPABASE_SECRET_KEY` | Supabase secret key (server-only) | empty |
| `DB_BACKEND` | Force `supabase` or `sqlite` | auto: Supabase if both keys set |
| `DB_FILE` | SQLite file location (SQLite only) | `data/famiara.db` |
| `BREVO_API_KEY` | Enables real email delivery through Brevo (preferred) | empty |
| `RESEND_API_KEY` | Fallback email provider when Brevo is not set | empty (preview mode if neither set) |
| `EMAIL_FROM` | Sender shown in emails | `Famiara <appfamiara@gmail.com>` (Brevo) / `Famiara <onboarding@resend.dev>` (Resend) |
| `COOKIE_SECURE` | Force `Secure` session cookies | on in production |
| `NODE_ENV` | Set to `production` when deployed | unset |

## Deploying

The site is one Node process. It works on any host that runs Node 22.5+
(Render, Railway, Fly.io, a VPS). When using Supabase, no disk is needed — just
set the environment variables above in your host's dashboard. If you run on
SQLite instead, persist the `data/` folder on a disk so the database survives
restarts. HTTPS is required for `Secure` cookies in production.

## How the data layer is organized

All database access goes through one repository interface. Routes
(`server/app.js`) and the launch-email script (`server/scripts/send-launch.js`)
only call methods like `findMemberByEmail`, `createSuggestion`, `toggleVote`,
`saveRating`, `getRatingSummary`, `getLaunchRecipients`, and never write SQL
themselves. Shared rating math and validation live in `server/ratings.js`.

- `server/data.js` picks the backend (`resolveBackend`) and constructs it.
- `server/supabase-db.js` is the Supabase implementation, built on
  `@supabase/supabase-js` with the secret key. Vote toggling, token consumption,
  and stats run as atomic Postgres functions in `supabase/schema.sql`.
- `server/db.js` is the SQLite implementation using built-in `node:sqlite`,
  kept as a fallback and used by the automated tests.

## Security notes

- Verification and session tokens are random 256-bit values; only their SHA-256
  hashes are stored.
- Session cookies are `HttpOnly`, `SameSite=Lax`, and `Secure` in production.
- State-changing API requests from other origins are rejected.
- Per-IP rate limits apply to waitlist signups, suggestions, votes and rating
  saves, plus a 30-second resend cooldown per email.
- All user content is rendered with `textContent`, and the page sends a strict
  Content Security Policy.
- Contact email shown on the site and used as reply-to: `appfamiara@gmail.com`.
