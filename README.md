# Famiara waitlist

The public landing page for Famiara with a double opt-in waitlist, a launch
email list, and community feature ideas where the top 3 most-voted ideas sit
at the top.

- **Frontend:** plain HTML, CSS and JavaScript in `public/` (no build step)
- **Backend:** Node.js + Express 5 (`server/`)
- **Database:** Supabase by default (`server/supabase-db.js`), with local SQLite (`server/db.js`) as a zero-setup fallback
- **Email:** Resend HTTP API when `RESEND_API_KEY` is set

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

With no `RESEND_API_KEY`, the site runs in **preview mode**: after you enter an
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
- **Launch email:** only confirmed members who have not unsubscribed, and who
  have not already received it, are included. Every launch email has a one-click
  unsubscribe link that works without signing in.

## Sending real email

1. Create a free account at <https://resend.com> and verify a sending domain.
2. Copy `.env.example` to `.env` and fill in:

   ```bash
   APP_URL=https://your-public-site.example
   RESEND_API_KEY=re_xxxxxxxxx
   EMAIL_FROM=Famiara <hello@your-verified-domain.com>
   ```

3. Restart the server. Verification emails are now delivered through Resend,
   and the preview link box disappears.
4. Set `NODE_ENV=production` on your host. Session cookies become `Secure`
   automatically, and preview links are disabled.

Until a domain is verified in Resend, `Famiara <onboarding@resend.dev>` can
only send test emails to your own Resend account address.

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
| `RESEND_API_KEY` | Enables real email delivery | empty (preview mode) |
| `EMAIL_FROM` | Sender shown in emails | `Famiara <onboarding@resend.dev>` |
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
`getLaunchRecipients`, and never write SQL themselves.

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
- Per-IP rate limits apply to waitlist signups, suggestions, and votes, plus a
  30-second resend cooldown per email.
- All user content is rendered with `textContent`, and the page sends a strict
  Content Security Policy.
- Contact email shown on the site and used as reply-to: `appfamiara@gmail.com`.
