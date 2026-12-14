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

## Repo layout

```
app/                 React + TypeScript (Vite) front end → Cloudflare Pages
supabase/migrations  Database schema, RLS, audit trail
supabase/tests       SQL smoke test
docs/                Architecture and decisions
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
- [ ] Setup wizard · Reports · Timesheets · Raw data · Quotes/invoices · Sales page + demo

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

## Deploy

Cloudflare Pages: root `app`, build `npm run build`, output `dist`, env vars
`VITE_SUPABASE_URL`, `VITE_SUPABASE_ANON_KEY`.
