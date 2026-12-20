# Fieldtrace for Windows (local only)

**Status: built (Dec 2026).** GitHub Actions builds the installer on every
change to the launcher or local server, installs it on a clean Windows machine
and runs an unattended test twice (first run, then a restart). Download the
installer from the run's **Artifacts** (Actions → Windows app → latest run).
Tag a commit `v1.2.3` to publish it as a GitHub release.

## What the customer gets

One installer, `Fieldtrace-Setup-<version>.exe` (about 47 MB), for Windows 10/11
(64-bit). It installs to `C:\Program Files\Fieldtrace` and keeps all records in
`C:\ProgramData\Fieldtrace`, which updates and uninstalling never touch.

Start menu: **Fieldtrace**, **Fieldtrace backups** (opens the folder),
**Back up Fieldtrace now**. Optional desktop icon.

## How it works

| Piece | What it is |
|---|---|
| `fieldtrace.exe` | The Node.js runtime with the Fieldtrace icon, set to open no console window (`build/patch-exe.mjs`) |
| `desktop/launcher.mjs` | Starts everything, opens the window, backs up and stops everything when the window closes |
| Database | PostgreSQL 16 (EDB's Windows binaries), on `127.0.0.1` only, random port, random password |
| Server | `tools/dev-server.mjs`: the same local server the tests run on. Sign-in, REST, files and the app pages on `http://127.0.0.1:54380` |
| Window | Microsoft Edge in app mode with its own profile, so it looks like a normal program window |
| Schema | The same migrations as hosted (`tools/local-lib.mjs` → `migrate`) |

**First run:** creates the database and installs the schema, then shows a
setup page with fields for the licence key (deployment must be `local`), the
first admin's name, email and password, and the backup folder.

**Every start:** applies any new migrations, taking a backup first. So updating
means installing the new version over the old one.

**Closing:** when the window has gone (the Edge process ends, or the app stops
checking in for 5 minutes), the launcher takes the day's backup and stops the
server and database.

**Backups:** one database dump per day plus a copy of the files folder. The
newest 14 are kept. Choose a USB, network or synced folder at setup;
`settings.json` holds it. Restore (with Fieldtrace closed):

```
"C:\Program Files\Fieldtrace\fieldtrace.exe" "C:\Program Files\Fieldtrace\server\desktop\launcher.mjs" --restore "D:\Backups\fieldtrace-20270102-1700.dump"
```

A safety backup is taken before anything is replaced.

**No email:** the Windows app sends nothing. Adding a person gives the manager
a set-password link to open on the PC with that person. "Forgotten password?"
on a person's page makes a new link. Only managers can make links, and only
admins can make them for admins. Each one is recorded in the audit trail
(migration 33).

**Logs:** `C:\ProgramData\Fieldtrace\logs`, containing `fieldtrace.log`,
`server.log` and `postgres.log`.

## Limits to tell customers

- One PC. For several PCs or phones in the field, choose self-hosted or hosted.
- Backups are theirs: point the backup folder somewhere off the PC.
- The installer isn't code-signed yet, so Windows SmartScreen shows "Windows
  protected your PC" → **More info** → **Run anyway**. A code-signing
  certificate removes this.

## Testing

- Linux, against the launcher: `app/tests/e2e/local_app.sh`. It covers the
  setup page, sign-in screen, set-password links and audit record.
- Unattended: `node desktop/launcher.mjs --smoke file.json --data-dir <dir> --no-window`
  where the file holds `{licence, name, email, password}`. CI runs this on Windows.
