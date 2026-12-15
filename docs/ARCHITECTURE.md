# Fieldtrace — Architecture

Fieldtrace is reporting and job-management software for NDT and inspection
companies. It is sold per company (never to individuals), alongside but
separate from DS Tools.

Scope, end to end:

```
Quote ─► Job (job number) ─► Field notes + photos ─► Raw data worksheets
                         │                                   │
                         ├─► Timesheets (travel/onsite/report)│
                         │                                   ▼
                         └──────────────────────────► Report ─► Invoice
```

Everything hangs off one **job number** (the correlation number), so a
quote, its timesheets, raw data, reports and invoice can always be traced to
each other.

---

## 1. Modules and licensing

| Module key    | Name                     | Licence       | Depends on |
|---------------|--------------------------|---------------|------------|
| `reports`     | Reporting (base)         | Always on     | —          |
| `raw_data`    | Raw data / worksheets    | Optional      | reports    |
| `timesheets`  | Timesheets               | Optional      | —          |
| `commercial`  | Quoting and invoicing    | Optional      | —          |
| `equipment`   | Equipment and consumables| Optional      | —          |

Always in the base (needed by reports anyway): company setup, users and
roles, clients and sites, technicians with qualifications, VoCs and eye tests,
jobs and job numbers, the audit trail.

How a module is switched on or off:

- `company_modules` row per company per module, with `active`, `seats`,
  `valid_until`.
- The app hides menus for inactive modules (`useModules()` in the client).
- **The database also enforces it**: write policies on module tables call
  `ft.has_module(company_id, 'timesheets')`. A company that stops paying
  keeps read access to its own history (records must stay retrievable) but
  can't create new records in that module.

Each module works on its own; when two are on together they link through the
job number (e.g. timesheet hours flow into an invoice draft only when both
`timesheets` and `commercial` are active).

## 2. Tenancy and accounts

- Hosting: Supabase (Postgres, Auth, Storage) + Cloudflare Pages front end,
  auto-deployed from GitHub — same pattern as DS Tools, separate project and
  separate Supabase instance.
- **One database, many companies.** Every business table carries
  `company_id`. Row Level Security on every table limits rows to companies the
  signed-in user belongs to (`ft.is_member(company_id)`).
- Company accounts are created **only by the vendor** (Dave) after purchase:
  a `provision_company` function (service role only) creates the company,
  licences the modules, and invites the company admin.
- The admin then runs the **first-time setup wizard**:
  1. Company details, logo, ABN, report header/footer
  2. Technicians (invite by email) + their quals, VoCs, eye tests
  3. Clients and sites
  4. Equipment and consumables (if licensed)
  5. Quote/invoice settings, rates, GST, numbering (if licensed)
  6. Timesheet rules — ordinary hours, OT tiers, weekend/public holiday
     rates (if licensed)
  7. Job number format (e.g. `FT-{YY}-{####}`)
- Roles per company: `admin`, `manager`, `reviewer` (Level 3 / signatory),
  `technician`, `office` (quotes/invoices, no technical sign-off).

The public website has a sales page and a **demo** that runs on a sandbox
company with fake data and is reset nightly. No real access without a paid
account.

## 3. Traceability (the core promise)

Designed against ISO/IEC 17025 cl. 7.5 / 8.4 expectations (the basis of NATA
accreditation): records are retained, changes are traceable to the original,
and each change shows who, when, what changed — and why, once signed.

1. **Append-only audit log.** A generic trigger (`ft.audit_row()`) on every
   business table writes the old and new row (JSON), the changed fields, the
   user, timestamp, and the client app/version to `audit.log`. Nobody —
   including company admins — can update or delete audit rows; only the
   trigger can insert.
2. **Tamper evidence.** Each audit row stores a SHA-256 hash of its content
   plus the previous row's hash for that company (a hash chain). A verify
   function re-walks the chain; any edit made directly in the database breaks
   it.
3. **No hard deletes** on records. Delete = `voided_at`, `voided_by`,
   `void_reason`. The row stays.
4. **Reason for change.** Once a worksheet or report is signed, any further
   edit requires a reason (`ft.set_change_reason('…')` sets it for the
   transaction; the trigger refuses the edit without one). Drafts don't need
   reasons but are still logged.
5. **Revisions.** Issuing an amended report creates Rev 1, Rev 2… A copy of
   each issued revision is kept exactly as sent and never overwritten; its
   hash is stored internally so it can be proven unchanged later.
6. **Server time only.** Timestamps come from the database (`now()`), never
   from the device, so dates and times can't be faked from a phone. Device
   time is kept alongside for field entries made offline.
7. **Signatures.** Technician sign, reviewer sign, client acceptance — each is
   a record (who, when, which revision, the content hash they signed).
8. **Client reports vs company records.** The report issued to a client is
   **just the report**: the normal report content, report number, revision,
   date and signatures, laid out as the company's own report. No audit
   trail, edit history, hashes, QR codes or system IDs on it.
   Everything else — edit history, raw-data changes, who changed what and
   why, qualification and equipment status at the time, chain checks — stays
   inside Fieldtrace for the company's own use and for audits (NATA, client
   or certification-body audits, internal QA).
9. **Audit pack.** For an audit, a manager can export a pack for a job,
   report, technician or date range: the issued report(s), all revisions, the
   full change history with reasons, linked raw data, technician
   qualifications/VoCs/eye tests and equipment calibration as they stood on
   the day, and a chain-integrity statement. Exported only on request, for
   auditors — never sent to clients automatically.

## 4. People, qualifications and technique permissions

- `qualifications`: per technician — scheme (ISO 9712 / AINDT, PCN, ASNT,
  CSWIP…), method (UT, MT, PT, ET, RT, MFL, VT…), level, sector, cert number,
  issue/expiry, scan of the cert.
- `vocs`: verification of competency — client/site, technique or procedure,
  assessed by, date, expiry.
- `eye_tests`: near vision (e.g. Jaeger/N-chart) and colour vision, date,
  examiner, result, expiry (ISO 9712 requires near-vision checks at least
  annually).
- `technician_authorisations` (view): works out live what each technician may
  sign for **from the dates**, so a cert stops counting the moment it expires
  — no nightly job that could fail. A manager can also suspend or reinstate
  manually (`qualification_overrides`, logged with a reason).
- Report creation checks: the signing technician must hold a current
  qualification for that method (and current VoC where the client requires
  one) **and** a current eye test. Expiry warnings at 60/30/7 days.

## 5. Equipment and consumables

- Equipment: type, make, model, serial, asset no., cal cert (file), cal date,
  cal due, status. Out-of-cal or quarantined items can't be selected on a
  report.
- Assignment to technicians (`equipment_assignments` with from/to dates) so a
  technician's report pre-fills their kit — and the history shows who had
  which unit on which day.
- Consumables: product, batch/lot, expiry, certs (e.g. sulphur/halogen
  certificates for PT/MT consumables), linked to reports by batch.
- Reference blocks/calibration standards treated as equipment.

## 6. Timesheets (built)

- One-tap activities: **Travel**, **On site**, **Reporting** (need a job),
  **Standby** (job optional), **Break**, **Admin**, **Training**. Starting one
  stops the running one; only one timer per person (unique index).
- Manual entries for missed time; a finish before the start rolls to the next
  day (night shift). Overlapping time is refused.
- Week workflow: technician **submits** → manager **approves** or **returns
  with a reason** (kept in the audit trail). Submitted/approved time is locked;
  nobody approves their own week. Changes only through `submit_week` /
  `review_week`.
- `pay_rules` per company: ordinary hours per weekday, weekday OT first-tier
  hours and rates, Saturday tiers, Sunday and public holiday rates, whether
  travel is paid, week start day. `public_holidays` list per company.
- `timesheet_days()` splits each person's day (company time zone, cut at local
  midnight, breaks unpaid) into ordinary / OT first / OT after / Saturday /
  Sunday / public holiday hours.
- Exports: payroll CSV (per person per day) and job-hours CSV (job / person /
  activity). Hours by technician and activity show on each job.
- Still to come: charge-out rates per activity for invoicing (with the
  Quotes & invoices module), weekly OT thresholds, allowances (LAFHA, meals),
  Xero/MYOB export.

## 7. Job packs, worksheets and reports

```
Quote ─► Job ─► JOB PACK  (manager, from the technique library)
                  │  on site the technician can: change technique (e.g. MT→PT on stainless),
                  │  add a supplementary / extra item, change scope or mark not done —
                  │  each with a reason, flagged to the manager (quote / client follow-up)
                  ▼
              WORKSHEETS  one per pack item: test conditions, consumables, equipment, results
                  │  completing checks: authorised today · required conditions within limits ·
                  │  consumables in date · equipment in calibration → locked
                  ▼
              REPORT  one combined job report (default) or one per technique
                  submit → review (qualified in every technique, not one of the testers) → issue → revise
```

Techniques and sub-techniques are listed in `app/src/reports/templates.ts`
(`TECHNIQUES` and `TEMPLATES`). Each sub-technique is one results sheet. To add
one: add its entry there (fields, test conditions, results columns), then add
its default rules in a new migration. A unit test fails if a rule names a field
the sheet doesn't have, or if a sheet has no rules.

Required test conditions and their limits live in `template_rules` (defaults follow
ISO 3059 / ISO 9934 / ISO 3452 / ISO 17637 practice); a company can add its own,
tighter rules to match its procedures.

Licensing note: job packs and worksheets are part of the base Reports module,
because reports are built from them. The optional **Raw data** module is
repositioned for the heavier NATA-lab features: instrument verification
records, calibration-check logs, measurement uncertainty, and a worksheet
change-history view per cell.

## 7a. Reports and raw data (original notes)

- Report templates per method (UT thickness, UT weld, MT, PT, VT, ET, MFL
  tank floor…) built from configurable sections: header, scope, technique
  sheet, equipment (pulled from assignment), consumables, results table,
  photos, sketches, sign-off.
- Raw data worksheets are structured tables (readings captured once), with
  each cell edit audited. Reports pull from worksheets rather than retyping.
- Field mode works offline on phone/tablet (PWA, local queue) and syncs; the
  sync keeps device timestamps but the server timestamps on arrival.
- Output to the client: the report only (PDF, and editable .docx for
  companies that want it), in the company's own layout — see §3 item 8.
- Internally kept with each issue: the exact copy sent, its hash, the
  revision, who issued it and to whom.
- Later: hooks to import from DS Tools (WeldView, Tank, ISO Drawer, Bolt Map)
  — kept as optional imports, not dependencies.

## 8. Quotes and invoices

- Quote → accepted → job created with job number → invoice draft built from
  approved timesheets, rates and consumables → issued invoice (numbered,
  locked, PDF).
- GST handling for AU; export to Xero later.

## 9. Build order

1. **Foundation** — schema for companies, licences, members, roles, audit
   log + hash chain, RLS, provisioning function. App shell, sign-in, module
   gating.
2. **People** — technicians, quals, VoCs, eye tests, live authorisations,
   expiry warnings.
3. **Clients, sites, jobs** — job numbers.
4. **Reports (base product)** — one method end to end (UT thickness is the
   simplest), PDF issue, revisions, sign-off, audit trail viewer.
5. **Setup wizard + vendor provisioning.**
6. **Equipment & consumables.**
7. **Timesheets.** ✔
8. **Raw data worksheets.**
9. **Quotes & invoices.**
   Audit pack export (alongside reports, before first sale).
10. Sales page + demo company on the DS Technical site.

## 10. Before selling (non-code)

- Terms of service, privacy policy (AU Privacy Act — you'll hold client and
  employee personal data), data-retention and export terms.
- Cyber + PI insurance that covers SaaS (raise with EngInsure).
- Backups (Supabase PITR on a paid plan), support terms, uptime expectations.
- Check the SRG employment contract for conflict/restraint clauses — this
  product is sold to NDT companies, i.e. SRG's competitors.
- Trademark and domain check for "Fieldtrace".
