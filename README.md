# Fieldtrace

Reporting and job management for NDT and inspection companies — quote to
invoice, field notes and photos to final report, with a tamper-evident audit
trail on every record.

Sold per company. Separate product from DS Tools.

## Modules

| Module | Licence |
|---|---|
| Reports (base: jobs, clients, technicians, quals/VoCs/eye tests, audit) | Always |
| Raw data worksheets | Add-on |
| Timesheets | Add-on |
| Quotes & invoices | Add-on |
| Equipment & consumables | Add-on |

See [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md) for the full design and build order.

## Where the data lives — three options

| Option | Data held by | Guide |
|---|---|---|
| **Hosted** | DS Technical (Supabase, Sydney) | below |
| **Self-hosted** | Customer — their Supabase account or their own server | [deploy/self-host/SETUP.md](deploy/self-host/SETUP.md) |
| **Local (Windows)** | Customer, on one PC | [desktop/README.md](desktop/README.md) (planned) |

Same app, same schema and audit trail in all three. Details:
[docs/DEPLOYMENT.md](docs/DEPLOYMENT.md).

## Repo layout

```
app/                 React + TypeScript (Vite) front end, runtime config.json
supabase/migrations  Database schema, RLS, audit trail, licences
supabase/tests       Smoke test (runs on plain Postgres: supabase/tests/run.sh)
supabase/seed        Demo company (fictional data)
db/compat/           Supabase compatibility layer for plain Postgres (Windows app)
tools/               fieldtrace-admin CLI (licences, migrate, provision, verify-chain), local dev server
deploy/              Self-host guide, Docker image for the app
desktop/             Windows app design (Tauri + bundled Postgres) — planned
docs/                Architecture, deployment options
```

## Status — Stage 1 (foundation)

- [x] Companies, licensed modules, members and roles
- [x] Row level security: each company sees only its own data
- [x] Append-only, hash-chained audit log on every tracked table
- [x] No hard deletes (void with reason); locked records need a reason to change
- [x] Qualifications, VoCs, eye tests, manual suspend/reinstate
- [x] Live technician authorisations from expiry dates + `ft.can_sign()`
- [x] Jobs with per-company job numbers (`FT-{YY}-{####}`)
- [x] Equipment, calibrations, assignments, consumables (module-gated)
- [x] Vendor-only `ft.provision_company()`
- [x] App shell: sign in, company switcher, module gating, technician authorisation view
- [x] Three deployment modes: runtime config, Connect screen, mode-aware licensing
- [x] Signed licence keys (Ed25519) + admin CLI; expired licence = read-only
- [x] Migration runner + self-host kit; schema proven on plain PostgreSQL
- [x] Stage 2 screens: dashboard (expiries, open jobs, calibration), technicians with
      qualifications / VoCs / eye tests / suspensions, clients & sites, jobs with team,
      status and history, audit trail viewer with integrity check, first-time setup wizard
- [x] Void-with-reason everywhere (nothing is deleted); role-based screens
- [x] Local dev server + demo company — see [docs/DEVELOPMENT.md](docs/DEVELOPMENT.md)
- [x] **Job packs** — manager builds the pack from a technique library (standard, procedure, acceptance,
      extent); technicians change technique, add supplementary/extra scope or change scope on site,
      always with a reason, flagged to the manager to adjust the quote or follow up
- [x] **Worksheets (raw data)** — UT thickness and MT/PT/VT results sheets with required test conditions and
      limits (light levels, UV, temperature, dwell/development, lift test, cal check…), consumables with batch
      and expiry, equipment with calibration checks; completion checks the technician's authorisation
- [x] **Reports** — one combined job report (or one per technique) from completed worksheets;
      submit → review/return → issue → revise, enforced by the database; issued copies frozen with a
      fingerprint; clean A4 client copy (report only) to print or save as PDF
- [x] Technique → sub-technique catalogue (25 results sheets): MT and PT (colour contrast / fluorescent);
      UT (thickness, welds, nozzles, nodes, T-sections, castings, forgings); ET (welds, tubes, forgings, castings);
      PAUT welds; TOFD welds; VACBOX; VT welds; MFL tank floors; Weld inspection (fit-up, new welds,
      welder qualification, QA / document review)
- [x] Flexible result items — each row can be a weld (joint, pipe NPS/OD/schedule/WT or plate, welder, WPS, weld date),
      pipe, plate, area/structure, bolts or component; sheet defaults for new rows; details shown on the client copy
- [x] Equipment & consumables register — calibration history, assign/return, quarantine with reasons, batches with expiry
- [x] Company test-condition limits — tighten, add or (flagged) loosen per field, with reasons, audited
- [ ] Photos · RT / PAUT corrosion mapping / ACFM sheets · Timesheets · Quotes & invoices · Sales page + demo · Timesheets · Raw data · Quotes/invoices · File uploads · Sales page + demo

## Running locally

```bash
# database (needs the Supabase CLI and Docker)
supabase start
supabase db reset          # applies migrations

# app
cd app
cp .env.example .env.local # fill in URL + anon key from `supabase status`
npm install
npm run dev
```

Create a customer (service role / SQL editor only):

```sql
select ft.provision_company('Acme NDT', 'admin@acme.com.au', 'Alice Admin',
                            '{timesheets,equipment}', '2027-12-31');
```

The admin then signs in with that email and is linked to the company
automatically.

## Licence keys (vendor only)

```bash
cd tools && npm install && cd ..
node tools/fieldtrace-admin.mjs keygen      # once — private key goes to ~/.fieldtrace/, NEVER commit it
git add licence-public-key.txt               # public key: safe to commit, baked into the app build
node tools/fieldtrace-admin.mjs issue --company "Acme NDT" --deployment self_hosted \
     --modules timesheets,equipment --valid-until 2027-12-31 --seats 10 --out acme.lic
```

Back up `~/.fieldtrace/licence-signing-key.pem` offline. If it's lost you
can't renew anyone; if it leaks, anyone can make keys.

## Tests

```bash
PGADMIN=postgres://postgres@localhost:5432 supabase/tests/run.sh   # database: security, audit chain, licences, report workflow
cd app && npm test                                                  # readings parsing / numbering
PGADMIN=postgres://postgres@localhost:5432 tools/dev-reset.sh      # fresh demo database, then start the dev server
PGADMIN=postgres://postgres@localhost:5432 app/tests/e2e/run_all.sh  # every browser test, each on fresh demo data
```

## Deploy (hosted)

Cloudflare Pages: root `app`, build `npm run build`, output `dist`, env vars
`VITE_SUPABASE_URL`, `VITE_SUPABASE_ANON_KEY`.
