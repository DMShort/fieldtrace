# Fieldtrace Desktop (Windows, local only)

**Status: designed, not built yet.** Planned after the Reports module, so it
wraps finished screens. Design summary is in `docs/DEPLOYMENT.md`.

## What it is

One installer (`Fieldtrace-Setup.msi`) that runs Fieldtrace on a single
Windows 10/11 PC with no internet needed (except to activate updates).

## Pieces

| Piece | Choice | Why |
|---|---|---|
| Window/shell | Tauri 2 (Rust + WebView2) | ~10 MB shell, native installer and auto-update, you already have Rust installed |
| Database | PostgreSQL 16 portable binaries, started by the app on `127.0.0.1:<random port>` | Exactly the same migrations, audit trail and rules as hosted — no second engine |
| API | PostgREST Windows binary | The app talks to it the same way it talks to Supabase |
| Sign-in | Small auth service inside the Tauri (Rust) side: local users, Argon2id passwords, issues JWTs signed with a per-install secret | `auth.uid()` and every security rule work unchanged |
| Schema install | `db/compat/auth_compat.sql` then `supabase/migrations/*` (same runner logic as `tools/fieldtrace-admin.mjs migrate`) | Proven on plain Postgres by `supabase/tests/run.sh` |
| Files | `%ProgramData%\Fieldtrace\files` behind the app's storage interface | Photos, cert scans, issued PDFs |
| Backups | Scheduled `pg_dump` + files to a chosen folder; restore from the app | Customer's data, customer's backups |
| Licence | Same signed key as self-hosted, deployment `local` | Same checks |

## Start-up sequence

1. Tauri starts → checks `%ProgramData%\Fieldtrace\data`; first run: `initdb`, random passwords, JWT secret stored with Windows DPAPI.
2. Starts Postgres (local socket/127.0.0.1 only, never the network) → applies any new migrations.
3. Starts PostgREST + auth service on random localhost ports.
4. Loads the app with an in-memory `config.json` (`mode: "local"`).
5. First run: create the admin user → paste licence key → setup wizard.

## Limits to tell customers

- One PC. For several PCs or phones in the field, choose self-hosted or hosted.
- Their backups, their responsibility.
