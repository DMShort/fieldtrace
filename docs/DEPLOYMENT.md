# Fieldtrace — Deployment options

A customer chooses where their data lives. **The app, the database schema and
the audit trail are the same in all three options**, so features land
everywhere at once and a customer can move between options later (export →
import).

| | **Hosted** | **Self-hosted** | **Local (Windows)** |
|---|---|---|---|
| Who holds the data | DS Technical (your Supabase) | Customer | Customer, on one PC |
| Where | Supabase cloud (AU region, Sydney) | Customer's own Supabase account, or their own server running Supabase in Docker | Windows app with a built-in database |
| Users | Any number, any device | Any number, any device on their network/internet | People signing in on that PC |
| Field use on phones | Yes | Yes (if reachable from the field) | No — office PC only |
| Updates | Automatic | Customer runs the updater (one command) | App auto-updates |
| Backups | Yours (Supabase PITR) | Customer's responsibility | Customer's — built-in backup to a folder/USB/NAS |
| Licence enforced by | Database (`company_modules`) | Signed licence key, checked by the app | Signed licence key, checked by the app |
| Your support load | Highest | Medium | Lowest |

Multi-PC office network without the cloud = **self-hosted** on an office
server, not the local option.

---

## Test backend (Supabase, Dec 2026)

- Project: **ISO-DRAWER** (`pdubrlbjakmtyqkoeugl`, London region). It also holds
  the DS Tools tables, so Fieldtrace shares it for testing only; move to its own
  Sydney project before any real company data.
- Migrations 1–20 applied through the Supabase connector, recorded as
  `ft_<file name>`. A fingerprint of every function, view, policy, trigger,
  column and default rule matched the locally tested build exactly.
- Shared-project safety: the void-stamp triggers only attach to tables with a
  `company_id`, and the `company-files` storage policies never error on other
  apps' file paths (`ft.file_company`).
- Demo company "Coastline NDT (Demo)" seeded. Sign-ins are created in the
  Supabase dashboard (Authentication → Add user); the matching member row is
  linked automatically on first sign-in (`claim_invites`).
- App: `app/.env.local` holds the URL and publishable key (not committed).
  `cd app && npm install && npm run dev`.

## Hosting the app on Cloudflare Pages

**Live (Dec 2026):** Pages project `fieldtrace` on the DS Technical Cloudflare account →
https://fieldtrace-32d.pages.dev (sales page and demo: `/welcome`). It builds automatically on every push to `main`.

| Setting | Value |
|---|---|
| Repository / branch | `DMShort/fieldtrace`, `main` |
| Root directory | `app` |
| Build command / output | `npm run build` / `dist` |
| Variables | `VITE_SUPABASE_URL`, `VITE_SUPABASE_ANON_KEY` (the **publishable** key, never the secret key), `NODE_VERSION=22`; optional `VITE_DEMO=0` hides the demo buttons |

`app/public/_redirects` sends every path to the app; `app/public/_headers` keeps the service worker and page uncached so
phones pick up new versions. The licence public key (`licence-public-key.txt`, made with `tools/fieldtrace-admin.mjs keygen`)
is baked in at build time; the private key lives only on the vendor PC (`E:\fieldtrace\.secrets\`, git-ignored) — back it up offline.

Still to do in Supabase (shared project, so leave the Site URL alone):
- Authentication → URL Configuration → Redirect URLs: add `https://fieldtrace-32d.pages.dev/**` (invite and password-reset links).
- Authentication → Emails → SMTP: a real sender (Resend, Brevo…) so customer invites are delivered.
- Authentication → Users → Add user: the vendor sign-in (`david.short60@outlook.com`) for the vendor console.

## Public demo

- Demo sign-ins (password `fieldtrace`): `admin@`, `manager@`, `tech@`, `casey@`, `riley@demo.fieldtrace`. The sales page buttons sign straight in.
- `ft.reset_demo()` rebuilds the demo every night at 02:00 Perth (pg_cron job `fieldtrace-demo-reset`): removes only the demo
  company's records, puts the demo passwords back, and seeds fresh data dated from today. The audit log is never deleted.
- Demo visitors' uploaded photos stay in storage after a reset; clear old demo folders in `company-files` now and then.
- The public demo (`companies.public_demo`) can't send invite emails.

If a push to `main` doesn't build on its own, check that the Cloudflare GitHub app still has access to the repo
(Cloudflare → Workers & Pages → fieldtrace → Settings → Builds).

## Sending documents to clients

Reports, quotes and invoices go to clients as a private link (`/d/<token>`) to the issued copy. Fieldtrace never
sends or reads these emails. "Write email" opens the user's own email app (a mailto link) with the link and their
message filled in, so the email comes from the company's own address and mail system. Fieldtrace stores the issued
copy, the link (only a hash of its token) and a record of who the email was addressed to. It counts each time the
link is opened.

Each company chooses whether client links are allowed (Company → Sharing with clients; admins only, audited).
With links off, nothing is viewable from outside: no new links, and links already sent stop working at once.
Documents then go as PDFs (Print / Save as PDF) attached to the company's own email.

One edge function, `shared-file`, serves the logo, accreditation mark and photos on a shared document. It returns
only files the issued copy refers to, while the link is live. Deploy it with JWT verification **off**, because the
link token is the permission. No email provider or secrets are needed.

## How one codebase covers all three

```
                ┌──────────── same React app ────────────┐
                │  reads /config.json at start-up:        │
                │  { mode, supabaseUrl, anonKey }         │
                └───────────────┬─────────────────────────┘
                                │ supabase-js (REST + auth)
        ┌───────────────────────┼──────────────────────────┐
        ▼                       ▼                          ▼
  Hosted: your Supabase   Self-hosted: their      Local: Tauri app starts
  project                 Supabase (cloud or      Postgres + PostgREST +
                          Docker on their server) a tiny auth service on
                                                  127.0.0.1, then shows
                                                  the same app
        └──────── same SQL migrations, same audit trail ───────┘
```

- **Runtime config, not build-time.** The built app reads `/config.json`, so
  self-hosters point the standard build at their own database without
  rebuilding. If there's no config, the app shows a *Connect to your
  database* screen.
- **Portable SQL.** Migrations only rely on Postgres plus two Supabase pieces
  (`auth.users`, `auth.uid()`). `db/compat/auth_compat.sql` supplies those on
  plain Postgres, so the same migrations run in the Windows app. The smoke
  test runs on plain Postgres 16 to prove this.
- **Files** (photos, cert scans, issued PDFs): Supabase Storage for hosted
  and self-hosted; a local folder in the Windows app, behind a small
  storage interface in the app.

## Licensing per option

Licence keys are signed by you (Ed25519) with a private key that never
leaves your machine. The app has the public key built in and checks the
signature, so a key can't be edited (e.g. adding modules or extending the
date) without breaking it.

A key carries: licence ID, company name, deployment option, modules, seats,
valid-until date, issue date.

- **Hosted:** the key is just a record. Modules are switched in your database
  and enforced by the database itself.
- **Self-hosted / local:** the customer pastes the key in *Admin → Licence*.
  The app checks it, then turns on the matching modules. Renewal = a new key.
  After expiry: **read-only, never locked out** — their records must stay
  retrievable.

Honest limit: on self-hosted and local, the customer controls the database and
the app code is in their hands, so licence checks deter casual misuse but
can't be made unbreakable. The protection is commercial (terms, updates and
support only for licensed customers), not technical.

## Traceability per option

The audit trail and hash chain work identically. The difference is who could
tamper with it:

- **Hosted:** only you have database superuser access, so the customer's
  records are protected even from the customer's own admins.
- **Self-hosted / local:** the customer's DBA could rewrite the whole chain
  and recompute the hashes. To make that detectable, the app saves regular
  *chain checkpoints* (the chain's latest hash, signed and dated) that the
  company files in its quality records or includes in an audit pack. A later
  rewrite won't match them. Nothing about this goes on client reports.
  (Optional later: checkpoints also lodged with you.)
- For NATA-accredited customers, say in the sales material that hosted gives
  the strongest independence of records.

## Local Windows app — design

- **Shell:** Tauri (Rust, small installer, uses the WebView2 that ships with
  Windows 10/11). Signed installer (`.msi`) with auto-update.
- **Database:** real PostgreSQL (portable Windows binaries) started by the
  app on a private localhost port, data in
  `%ProgramData%\Fieldtrace\data`. Same migrations — no second database
  engine to keep in step.
- **API:** PostgREST (one Windows binary) so the app talks to it exactly as it
  talks to Supabase.
- **Sign-in:** a small built-in auth service (in the Tauri Rust side) with
  local users and passwords (Argon2), issuing the same kind of token Supabase
  does, so `auth.uid()` and every security rule work unchanged.
- **Backups:** scheduled `pg_dump` to a chosen folder + "Back up now"; restore
  from the app.
- **Moving to hosted/self-hosted later:** export → import into a Supabase
  project.
- **Not included:** phones/tablets in the field (it's one PC). Customers who
  need field capture choose hosted or self-hosted.

## Self-hosted — customer setup (summary)

Full steps in `deploy/self-host/SETUP.md`.

1. **Database:** create a Supabase project in their own account (choose
   Sydney), *or* run Supabase on their own server with Docker.
2. **Install schema:** `node tools/fieldtrace-admin.mjs migrate --db-url …`
3. **Create their company from the licence:**
   `node tools/fieldtrace-admin.mjs provision --db-url … --licence licence.txt --admin-email … --admin-name …`
4. **Host the app:** any static host (Cloudflare Pages, IIS, nginx) or the
   provided Docker image, with a `config.json` pointing at their Supabase.
5. **Sign in** as the admin → first-time setup wizard (same as hosted).
6. **Updates:** pull the new release, run `migrate` again (it only applies
   what's new), redeploy the app.

## Build order (slots into ARCHITECTURE.md §9)

- **Now (this stage):** runtime config + connect screen, licence keys + admin
  CLI, portable SQL layer, migration runner, self-host kit, app Docker image.
- **After the reports module:** Windows app (Tauri + bundled Postgres) — best
  built once the main screens exist, since it wraps them.
- **Before first self-host sale:** export/import between options, chain
  checkpoints and the audit pack export.

## Business notes

- The GitHub repo is **public**. With self-hosted and local options, anyone
  could build and run Fieldtrace without paying. Make the repo **private**
  before customers exist (or choose a licence that allows source to be seen
  but not used commercially without a key, e.g. BSL/FSL). Never commit the
  licence signing key.
- Price self-hosted and local as licence + annual updates/support; hosted as
  a subscription that includes hosting, backups and updates.
- If you host the data, your privacy policy and insurance need to cover it.
  Self-hosted and local move that responsibility to the customer. Spell this
  out in the terms.
