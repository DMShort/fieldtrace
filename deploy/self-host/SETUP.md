# Fieldtrace — Self-hosted setup

For the customer's IT contact (or DS Technical doing it for them). About an
hour start to finish.

You'll need:

- Your **Fieldtrace licence key** (a text file from DS Technical, starts `FT1.`)
- A computer with **Node.js 20+** and **Git** to run the installer commands
- The Fieldtrace release files (download link from DS Technical)

---

## 1. Choose where the database runs

### Option A — Supabase cloud, in your own account (easiest)

1. Sign up at supabase.com and create a project. Choose **Sydney
   (ap-southeast-2)** so data stays in Australia.
2. Choose a paid plan if you want point-in-time backups.
3. Note down from *Project Settings*:
   - **Database → Connection string (URI, session pooler)** → your `DB_URL`
   - **API → Project URL** and **anon public key** (for the app)
   - **API → service_role key** (installer only; keep it secret)

### Option B — Your own server (Supabase in Docker)

1. A Linux server (2 CPU, 4 GB RAM minimum) with Docker.
2. Follow Supabase's official self-hosting guide (Docker). Set strong
   passwords and JWT secret in its `.env`.
3. Put it behind HTTPS (your reverse proxy / certificate).
4. Your `DB_URL` is `postgres://postgres:<password>@<server>:5432/postgres`,
   the Project URL is your HTTPS address, and the anon/service keys are in
   the Supabase `.env`.

> Plain PostgreSQL without Supabase isn't supported for self-hosting — the
> app needs Supabase's sign-in and file storage.

## 2. Install the database schema

```bash
cd fieldtrace/tools && npm install && cd ..
node tools/fieldtrace-admin.mjs migrate --db-url "DB_URL"
```

It prints each step and finishes with *✔ N migration(s) applied*. Running it
again is safe.

## 3. Create your company from the licence

```bash
node tools/fieldtrace-admin.mjs provision \
  --db-url "DB_URL" \
  --licence licence.txt \
  --admin-email you@yourcompany.com.au \
  --admin-name "Your Name" \
  --supabase-url "PROJECT_URL" \
  --service-key "SERVICE_ROLE_KEY"
```

This checks the licence, creates the company, switches on your licensed
modules and emails the admin an invite.

In Supabase → *Authentication → URL configuration*, set the **Site URL** to
the address you'll host the app at (step 4), so the invite link lands there.

## 4. Host the app

Create `config.json`:

```json
{
  "mode": "self_hosted",
  "supabaseUrl": "PROJECT_URL",
  "supabaseAnonKey": "ANON_KEY",
  "companyName": "Your Company"
}
```

Then either:

- **Docker:** `docker run -d -p 8080:80 -v $PWD/config.json:/usr/share/nginx/html/config.json:ro fieldtrace-app`
  (image from DS Technical, or build it with `deploy/docker/Dockerfile`), or
- **Any web server** (IIS, nginx, Cloudflare Pages…): copy the `app/dist`
  folder from the release, add `config.json` beside `index.html`, and send
  unknown paths to `index.html`.

Without a `config.json`, the app asks each user for the Project URL and anon
key on first open.

## 5. First sign-in

Open the app, sign in with the invite, and run through **Company setup**
(technicians, clients, equipment, rates…).

## Updating

1. Get the new release from DS Technical.
2. `node tools/fieldtrace-admin.mjs migrate --db-url "DB_URL"` (only new
   changes are applied).
3. Replace the app files / pull the new Docker image.

## Renewing or adding modules

Paste the new key in **Admin → Licence**. If the licence lapses, everything
stays readable but no new records can be added until it's renewed.

## Your responsibilities when self-hosting

- **Backups:** turn on Supabase backups, or schedule `pg_dump` on your own
  server, and test a restore.
- **Security:** keep the service role key, database password and JWT secret
  private; keep the server patched.
- **Audit trail checks:** run
  `node tools/fieldtrace-admin.mjs verify-chain --db-url "DB_URL" --company <id>`
  monthly and keep the output with your quality records.
