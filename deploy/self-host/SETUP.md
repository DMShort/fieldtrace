# Fieldtrace: self-hosted setup

This is for the customer's IT contact, or for DS Technical doing it for them. It takes about an hour start to finish.

You'll need:

- Your **Fieldtrace licence key**: a text file from DS Technical that starts with `FT1.`
- A computer with **Node.js 20+** and **Git**, to run the installer commands
- The **Supabase CLI** (`npm i -g supabase`), to install the two server functions
- The Fieldtrace release files (download link from DS Technical)
- An **email sender** (SMTP) for sign-in emails such as invites and password resets. Resend, Brevo, Microsoft 365
  and Google Workspace all work. Supabase's built-in sender only reaches its own team members.

Fieldtrace never sends report or invoice emails itself. Your staff send those from their own email app. The SMTP
sender is only for invites and password resets.

---

## 1. Choose where the database runs

### Option A: Supabase cloud, in your own account (easiest)

1. Sign up at supabase.com and create a project. Choose **Sydney (ap-southeast-2)** so your data stays in
   Australia.
2. Choose a paid plan if you want point-in-time backups.
3. Note down these values from *Project Settings*:
   - **Database → Connection string (URI, session pooler)**: this is your `DB_URL`
   - **API → Project URL** and **anon public key**: these go in the app
   - **API → service_role key**: the installer needs it once. Keep it secret.

### Option B: Your own server (Supabase in Docker)

1. You need a Linux server (2 CPU and 4 GB RAM minimum) with Docker.
2. Follow Supabase's official self-hosting guide (Docker). Set strong passwords and a strong JWT secret in its
   `.env`.
3. Put it behind HTTPS, using your reverse proxy and certificate.
4. Your `DB_URL` is `postgres://postgres:<password>@<server>:5432/postgres`. The Project URL is your HTTPS
   address. The anon and service keys are in the Supabase `.env`.

> Self-hosting doesn't support plain PostgreSQL without Supabase, because the app needs Supabase's sign-in and file
> storage.

## 2. Set up sign-in (before anything sends an email)

In Supabase, under **Authentication**:

- **SMTP settings:** add your email sender. Use a "from" address on your own domain, e.g.
  `fieldtrace@yourcompany.com.au`.
- **URL configuration:**
  - **Site URL:** the address you'll host the app at (step 6), e.g. `https://fieldtrace.yourcompany.com.au`.
  - **Redirect URLs:** add `https://fieldtrace.yourcompany.com.au/**`.

Do this first. The next steps send the admin's invite, and the link in it uses these settings.

## 3. Install the database schema

```bash
cd fieldtrace/tools && npm install && cd ..
node tools/fieldtrace-admin.mjs migrate --db-url "DB_URL"
```

The installer prints each step and finishes with *✔ N migration(s) applied*. It's safe to run again, which is
also how you update (see below). It also creates the private file store (`company-files`) for photos and scans.

## 4. Install the two server functions

```bash
supabase login                      # Option A only
supabase link --project-ref <your-project-ref>
supabase functions deploy invite-member
supabase functions deploy shared-file --no-verify-jwt
```

- **invite-member** lets admins and managers invite staff from the app.
- **shared-file** shows the logo, accreditation mark and photos when a client opens a link you've sent them. It
  serves only files that the sent document uses, and only while the link is live. It runs without a sign-in
  because the client has no account; the link itself is the permission.

On **Option B**, copy `supabase/functions/invite-member` and `supabase/functions/shared-file` into your Supabase
`volumes/functions/` folder and restart the functions container. Then turn off JWT checking for `shared-file`, as
described in Supabase's self-hosting guide.

Neither function needs any secrets beyond the ones Supabase provides.

## 5. Create your company from the licence

```bash
node tools/fieldtrace-admin.mjs provision \
  --db-url "DB_URL" \
  --licence licence.txt \
  --admin-email you@yourcompany.com.au \
  --admin-name "Your Name" \
  --supabase-url "PROJECT_URL" \
  --service-key "SERVICE_ROLE_KEY" \
  --app-url "https://fieldtrace.yourcompany.com.au"
```

This command:

- checks the licence
- creates the company
- switches on your licensed modules
- sets your seat limit (the number of active people allowed)
- emails the admin an invite that opens the app at `--app-url`

## 6. Host the app

Create `config.json`:

```json
{
  "mode": "self_hosted",
  "supabaseUrl": "PROJECT_URL",
  "supabaseAnonKey": "ANON_KEY",
  "companyName": "Your Company"
}
```

Then use either of these:

- **Docker:** `docker run -d -p 8080:80 -v $PWD/config.json:/usr/share/nginx/html/config.json:ro fieldtrace-app`.
  Get the image from DS Technical, or build it from the release folder with
  `docker build -f deploy/docker/Dockerfile -t fieldtrace-app .`. Put it behind your HTTPS proxy.
- **Any web server** (IIS, nginx, Cloudflare Pages…): copy the `app/dist` folder from the release and add
  `config.json` beside `index.html`. Then:
  - Send unknown paths (e.g. `/jobs/…`, `/d/…`) to `index.html`.
  - Serve `index.html`, `sw.js`, `manifest.webmanifest` and `config.json` with `Cache-Control: no-cache`.
    Otherwise browsers and phones keep running the old version after an update. `deploy/docker/nginx.conf` has
    the exact rules.

Without a `config.json`, the app asks each person for the Project URL and anon key the first time they open it.

## 7. First sign-in

Open the invite, choose a password, and run through **Company setup**. A *Getting started* checklist on the
dashboard covers the rest: certificates, clients and sites, equipment, rates and your first job.

## Updating

1. Get the new release from DS Technical.
2. Run `node tools/fieldtrace-admin.mjs migrate --db-url "DB_URL"`. Only new changes are applied.
3. If the release notes say the server functions changed, re-run the step 4 commands.
4. Replace the app files, or pull the new Docker image. Phones and tablets pick up the new version the next time
   they open the app.

## Renewing, adding modules or adding seats

Paste the new key from DS Technical in **Admin → Licence**. It takes effect straight away. If the licence lapses,
everything stays readable, but no new records can be added until it's renewed.

If all your seats are in use, deactivate anyone who has left (**Technicians → person → Active**) to free their
seat.

## Your responsibilities when self-hosting

- **Backups:** turn on Supabase backups, or schedule `pg_dump` on your own server. Back up the `company-files`
  storage too, and test a restore.
- **Security:** keep the service role key, database password and JWT secret private, and keep the server patched.
- **Audit trail checks:** run this monthly and keep the output with your quality records:
  `node tools/fieldtrace-admin.mjs verify-chain --db-url "DB_URL" --company <id>`
  Your company id is printed when you provision. You can also find it with
  `psql "DB_URL" -c "select id, name from public.companies"`.
