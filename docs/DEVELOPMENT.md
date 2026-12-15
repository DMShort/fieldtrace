# Developing Fieldtrace locally

No Docker or Supabase project needed. You need Node 20+ and PostgreSQL 16
(on Windows: the EDB installer, or `winget install PostgreSQL.PostgreSQL.16`).

```bash
# once
cd tools && npm install && cd ..
cd app && npm install && cd ..
createdb fieldtrace_dev

# fresh demo database (migrations + demo company + sign-ins)
DBURL=postgres://postgres:YOURPASSWORD@localhost:5432/fieldtrace_dev tools/dev-setup.sh

# run
cd app && npm run build && cd ..
node tools/dev-server.mjs --db-url "$DBURL" --static app/dist
# open http://127.0.0.1:54321
```

Demo sign-ins (password `fieldtrace`):

| Email | Role |
|---|---|
| admin@demo.fieldtrace | Admin |
| manager@demo.fieldtrace | Manager + reviewer (Level 3) |
| tech@demo.fieldtrace | Technician |

For live reloading while editing, run `npm run dev` in `app/` and save a
`app/public/config.json` pointing at the dev server:

```json
{ "mode": "hosted", "supabaseUrl": "http://127.0.0.1:54321", "supabaseAnonKey": "fieldtrace-local-anon-key" }
```

(`config.json` is git-ignored; don't commit it.)

## What the dev server is

`tools/dev-server.mjs` stands in for Supabase: the REST calls and password
sign-in the app uses, on plain PostgreSQL, with every request running as the
signed-in user so security rules, triggers and the audit trail behave the
same as on Supabase. It's also the starting point for the Windows app's
built-in backend. It listens on 127.0.0.1 only and isn't for production.

Not supported locally yet: file uploads (Supabase Storage), emailed sign-in
links and invites.

## Resetting the demo

```bash
PGADMIN=postgres://postgres:YOURPASSWORD@localhost:5432 tools/dev-reset.sh fieldtrace_dev
```

## Tests

```bash
PGADMIN=postgres://... supabase/tests/run.sh   # schema, security rules, audit chain, licences, job packs → reports
cd app && npm test                              # templates, paste parsing, limit hints
PGADMIN=postgres://... app/tests/e2e/run_all.sh   # all browser tests, resetting the demo DB between them (dev server running)
```
