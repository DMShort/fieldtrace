// Fieldtrace for Windows — the launcher.
//
// Starts the built-in PostgreSQL database and the local server, opens the app
// in its own window (Microsoft Edge in app mode), and when the window has been
// closed it takes the day's backup and stops everything again.
//
// First run: creates the database, installs the schema, then shows a setup
// page where the licence key and the first admin's sign-in are entered.
// Every start: applies any new migrations (after a backup) so updating is just
// installing the new version over the old one.
//
// Installed layout (Windows):
//   <app>\fieldtrace.exe            Node.js runtime (no console window)
//   <app>\pgsql\bin\                PostgreSQL binaries
//   <app>\server\desktop\launcher.mjs   this file
//   <app>\server\tools\  supabase\  db\  app\dist\  licence-public-key.txt
// Data: %ProgramData%\Fieldtrace  (database, files, backups, logs, settings)
//
// Options (mostly for support and testing):
//   --data-dir <dir>       where the data lives
//   --pg-bin <dir>         PostgreSQL bin folder
//   --no-window            don't open a window; run until stopped (Ctrl+C)
//   --smoke <file.json>    unattended test: set up if needed from the file
//                          {licence, name, email, password}, start, sign in,
//                          read the company, back up, stop. Exit code 0 = pass.
//   --backup-now           take a backup and exit
//   --restore <file.dump>  replace the database with a backup (Fieldtrace must be closed)
//   --public-key-file <f>  licence public key (testing)
import http from 'node:http';
import net from 'node:net';
import { spawn, spawnSync } from 'node:child_process';
import { createRequire } from 'node:module';
import { randomBytes } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, writeFileSync, readdirSync, rmSync, statSync, cpSync, renameSync, openSync, closeSync, appendFileSync } from 'node:fs';
import { join, resolve, dirname, basename } from 'node:path';
import { fileURLToPath } from 'node:url';
import { homedir, platform } from 'node:os';

const WIN = platform() === 'win32';
const here = dirname(fileURLToPath(import.meta.url));
const ROOT = resolve(here, '..');
const require = createRequire(join(ROOT, 'tools', 'package.json'));
const pg = require('pg');
const { migrate, pendingMigrations, checkLicence, provisionCompany, upsertLocalUser } = await import(new URL('../tools/local-lib.mjs', import.meta.url));

const argv = process.argv.slice(2);
const opt = (k, d) => { const i = argv.indexOf(`--${k}`); return i >= 0 ? argv[i + 1] : d; };
const flag = (k) => argv.includes(`--${k}`);

const DATA = resolve(opt('data-dir', WIN ? join(process.env.ProgramData ?? 'C:\\ProgramData', 'Fieldtrace') : join(homedir(), '.fieldtrace-local')));
const PG_BIN = resolve(opt('pg-bin', WIN ? join(ROOT, '..', 'pgsql', 'bin') : '/usr/lib/postgresql/16/bin'));
const PUBLIC_KEY = readFileSync(opt('public-key-file', join(ROOT, 'licence-public-key.txt')), 'utf8').trim();
const EXE = (n) => join(PG_BIN, WIN ? `${n}.exe` : n);
const P = {
  pgdata: join(DATA, 'pgdata'), files: join(DATA, 'files'), logs: join(DATA, 'logs'),
  settings: join(DATA, 'settings.json'), secrets: join(DATA, 'secrets.json'), running: join(DATA, 'running.json'),
};
const DB_NAME = 'fieldtrace';
const KEEP_BACKUPS = 14;
const IDLE_MINUTES = 5;  // no word from the app window for this long = it has been closed

// ---------------------------------------------------------------------------
// Logging: the Windows build has no console, so everything goes to a file.
// ---------------------------------------------------------------------------
for (const d of [DATA, P.files, P.logs]) mkdirSync(d, { recursive: true });
const LOG = join(P.logs, 'fieldtrace.log');
try { if (statSync(LOG).size > 5e6) renameSync(LOG, `${LOG}.old`); } catch { /* none yet */ }
const write = (lvl, args) => {
  const line = `${new Date().toISOString()} ${lvl} ${args.map((a) => (a instanceof Error ? a.stack : typeof a === 'string' ? a : JSON.stringify(a))).join(' ')}\n`;
  try { appendFileSync(LOG, line); } catch { /* ignore */ }
  if (!WIN || process.stdout.isTTY) process.stdout.write(line);
};
const log = (...a) => write('INFO', a);
const warn = (...a) => write('WARN', a);
process.on('uncaughtException', (e) => warn('uncaught', e));
process.on('unhandledRejection', (e) => warn('unhandled', e));

// ---------------------------------------------------------------------------
// Settings and secrets
// ---------------------------------------------------------------------------
const readJson = (f, d) => { try { return JSON.parse(readFileSync(f, 'utf8')); } catch { return d; } };
const writeJson = (f, v) => writeFileSync(f, JSON.stringify(v, null, 2), { mode: 0o600 });
const settings = { port: 54380, backupDir: join(DATA, 'backups'), ...readJson(P.settings, {}) };
const saveSettings = () => writeJson(P.settings, settings);
let secrets = readJson(P.secrets, null);
if (!secrets) {
  secrets = { dbPassword: randomBytes(24).toString('hex'), jwtSecret: randomBytes(32).toString('hex') };
  writeJson(P.secrets, secrets);
}
const serviceKey = randomBytes(24).toString('hex');

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const portFree = (port) => new Promise((ok) => {
  const s = net.createServer().once('error', () => ok(false)).once('listening', () => s.close(() => ok(true)));
  s.listen(port, '127.0.0.1');
});
async function freePort(from) { for (let p = from; p < from + 200; p++) if (await portFree(p)) return p; throw new Error('No free local port found'); }
const alive = (pid) => { try { process.kill(pid, 0); return true; } catch (e) { return e.code === 'EPERM'; } };
async function getJson(url) {
  try { const r = await fetch(url, { signal: AbortSignal.timeout(2000) }); return r.ok ? await r.json() : null; } catch { return null; }
}
const run = (cmd, args, extra = {}) => {
  const r = spawnSync(cmd, args, { windowsHide: true, encoding: 'utf8', env: { ...process.env, PGPASSWORD: secrets.dbPassword }, ...extra });
  if (r.status !== 0) throw new Error(`${basename(cmd)} failed: ${(r.stderr || r.stdout || r.error?.message || '').trim()}`);
  return r.stdout;
};
const stamp = () => new Date().toISOString().slice(0, 16).replace(/[-:]/g, '').replace('T', '-');

// ---------------------------------------------------------------------------
// Database
// ---------------------------------------------------------------------------
let pgPort = 0;
let postgres = null;
const dbUrl = (db = DB_NAME) => `postgres://postgres:${secrets.dbPassword}@127.0.0.1:${pgPort}/${db}`;

function initDatabase() {
  if (existsSync(join(P.pgdata, 'PG_VERSION'))) return false;
  log('First run: creating the database');
  const pw = join(DATA, `.pw-${randomBytes(4).toString('hex')}`);
  writeFileSync(pw, secrets.dbPassword, { mode: 0o600 });
  try {
    run(EXE('initdb'), ['-D', P.pgdata, '-U', 'postgres', '--auth=scram-sha-256', `--pwfile=${pw}`, '-E', 'UTF8', '--no-locale']);
  } finally { rmSync(pw, { force: true }); }
  return true;
}

async function startDatabase() {
  // A database left running by a previous launcher that didn't close cleanly.
  if (existsSync(join(P.pgdata, 'postmaster.pid'))) {
    spawnSync(EXE('pg_ctl'), ['stop', '-D', P.pgdata, '-m', 'fast', '-w', '-t', '30'], { windowsHide: true });
  }
  pgPort = await freePort(54390);
  // TCP on 127.0.0.1 only — never reachable from the network.
  const pgArgs = ['-D', P.pgdata, '-p', String(pgPort), '-c', 'listen_addresses=127.0.0.1', '-c', 'max_connections=40',
    ...(WIN ? [] : ['-c', 'unix_socket_directories=']),];
  const out = openSync(join(P.logs, 'postgres.log'), 'a');
  postgres = spawn(EXE('postgres'), pgArgs, { windowsHide: true, stdio: ['ignore', out, out] });
  closeSync(out);
  let exited = null;
  postgres.once('exit', (code) => { exited = code; });
  let up = false;
  for (let i = 0; i < 120 && !up; i++) {
    await sleep(500);
    if (exited !== null) break;
    try { const c = new pg.Client({ connectionString: dbUrl('postgres') }); await c.connect(); await c.end(); up = true; } catch { /* starting */ }
  }
  if (!up) {
    // Started from an administrator (elevated) process, PostgreSQL refuses to run; pg_ctl starts it
    // with reduced rights instead. Rare: shortcuts run Fieldtrace as the signed-in user.
    warn(`postgres exited (${exited}); starting it with pg_ctl`);
    postgres = null;
    const ctlLog = join(P.logs, 'postgres-ctl.log');
    // No pipes: the database inherits pg_ctl's output handles and would keep a pipe open forever.
    const ctlOut = openSync(join(P.logs, 'pg_ctl.log'), 'a');
    const r = spawnSync(EXE('pg_ctl'), ['start', '-D', P.pgdata, '-l', ctlLog, '-o', pgArgs.slice(2).join(' '), '-w', '-t', '90'],
      { windowsHide: true, stdio: ['ignore', ctlOut, ctlOut] });
    closeSync(ctlOut);
    if (r.status !== 0) {
      let tail = ''; try { tail = readFileSync(ctlLog, 'utf8').split('\n').slice(-15).join('\n'); } catch { /* no log */ }
      throw new Error(`pg_ctl could not start the database (${r.status ?? r.error?.message})\n${tail}`);
    }
  }
  const c = new pg.Client({ connectionString: dbUrl('postgres') });
  await c.connect();
  if (!(await c.query('select 1 from pg_database where datname = $1', [DB_NAME])).rowCount) await c.query(`create database ${DB_NAME}`);
  await c.end();
  log(`Database running on 127.0.0.1:${pgPort}`);
}

function stopDatabase() {
  const r = spawnSync(EXE('pg_ctl'), ['stop', '-D', P.pgdata, '-m', 'fast', '-w', '-t', '60'], { windowsHide: true, encoding: 'utf8' });
  if (r.status !== 0 && postgres) postgres.kill();
  log('Database stopped');
}

async function withDb(fn) {
  const c = new pg.Client({ connectionString: dbUrl() });
  await c.connect();
  try { return await fn(c); } finally { await c.end(); }
}

// ---------------------------------------------------------------------------
// Backups: a database dump per day plus a copy of the files folder. Files are
// never replaced or deleted in Fieldtrace, so copying new ones is enough.
// ---------------------------------------------------------------------------
function backup(why) {
  const dir = settings.backupDir;
  mkdirSync(dir, { recursive: true });
  const file = join(dir, `fieldtrace-${stamp()}${why ? `-${why}` : ''}.dump`);
  run(EXE('pg_dump'), ['-h', '127.0.0.1', '-p', String(pgPort), '-U', 'postgres', '-Fc', '-f', file, DB_NAME]);
  cpSync(P.files, join(dir, 'files'), { recursive: true, force: false, errorOnExist: false });
  const dumps = readdirSync(dir).filter((f) => /^fieldtrace-.*\.dump$/.test(f)).sort();
  for (const old of dumps.slice(0, Math.max(0, dumps.length - KEEP_BACKUPS))) rmSync(join(dir, old), { force: true });
  settings.lastBackup = new Date().toISOString();
  saveSettings();
  log(`Backup saved: ${file}`);
  return file;
}
const backedUpToday = () => settings.lastBackup?.slice(0, 10) === new Date().toISOString().slice(0, 10);

async function restore(file) {
  if (!existsSync(file)) throw new Error(`${file} not found`);
  log(`Restoring ${file}`);
  backup('before-restore');
  const c = new pg.Client({ connectionString: dbUrl('postgres') });
  await c.connect();
  await c.query(`drop database if exists ${DB_NAME} with (force)`);
  await c.query(`create database ${DB_NAME}`);
  await c.end();
  run(EXE('pg_restore'), ['-h', '127.0.0.1', '-p', String(pgPort), '-U', 'postgres', '-d', DB_NAME, '--no-owner', file]);
  const files = join(dirname(file), 'files');
  if (existsSync(files)) cpSync(files, P.files, { recursive: true, force: false, errorOnExist: false });
  log('Restore complete');
}

// ---------------------------------------------------------------------------
// First-run setup page
// ---------------------------------------------------------------------------
async function setupCompany({ licence, name, email, password, backupDir }) {
  if (!name?.trim()) throw new Error('Enter your name.');
  if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email ?? '')) throw new Error('Enter a valid email address.');
  if (String(password ?? '').length < 8) throw new Error('Choose a password of at least 8 characters.');
  const payload = checkLicence(licence, PUBLIC_KEY, { deployment: 'local' });
  if (backupDir?.trim()) {
    try { mkdirSync(backupDir.trim(), { recursive: true }); } catch { throw new Error(`Can't use ${backupDir} for backups — check the folder.`); }
    settings.backupDir = resolve(backupDir.trim()); saveSettings();
  }
  await withDb(async (c) => {
    await provisionCompany(c, licence, payload, { adminEmail: email.trim().toLowerCase(), adminName: name.trim() });
    await upsertLocalUser(c, email, password);
  });
  log(`Company "${payload.company}" set up; admin ${email}`);
  return payload;
}

function runSetupServer(port) {
  return new Promise((done) => {
    const page = readFileSync(join(here, 'setup.html'), 'utf8').replace('{{BACKUP_DIR}}', settings.backupDir.replace(/&/g, '&amp;').replace(/"/g, '&quot;'));
    const server = http.createServer(async (req, res) => {
      if (req.url === '/setup' && req.method === 'POST') {
        let body = ''; for await (const ch of req) body += ch;
        try {
          const p = await setupCompany(JSON.parse(body || '{}'));
          res.writeHead(200, { 'Content-Type': 'application/json' }).end(JSON.stringify({ ok: true, company: p.company }));
          setTimeout(() => server.close(() => done()), 200);
        } catch (e) {
          res.writeHead(400, { 'Content-Type': 'application/json' }).end(JSON.stringify({ error: e.message }));
        }
        return;
      }
      if (req.url.startsWith('/auth/v1/health')) return res.writeHead(503).end();
      res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store' }).end(page);
    }).listen(port, '127.0.0.1', () => log(`Setup page on http://127.0.0.1:${port}/`));
  });
}

// ---------------------------------------------------------------------------
// The local server (tools/dev-server.mjs) as a child process
// ---------------------------------------------------------------------------
let server = null;
async function startServer() {
  const out = openSync(join(P.logs, 'server.log'), 'a');
  server = spawn(process.execPath, [join(ROOT, 'tools', 'dev-server.mjs'), '--db-url', dbUrl(), '--port', String(settings.port),
    '--static', join(ROOT, 'app', 'dist'), '--files', P.files], {
    windowsHide: true, stdio: ['ignore', out, out],
    env: { ...process.env, FT_JWT_SECRET: secrets.jwtSecret, FT_SERVICE_KEY: serviceKey },
  });
  server.once('exit', (code) => { if (!stopping) { warn(`server exited (${code})`); shutdown(1); } });
  for (let i = 0; i < 60; i++) { if (await getJson(`${appUrl()}/auth/v1/health`)) return; await sleep(250); }
  throw new Error('The local server did not start — see server.log');
}
const appUrl = () => `http://127.0.0.1:${settings.port}`;

// ---------------------------------------------------------------------------
// The window
// ---------------------------------------------------------------------------
function findEdge() {
  const c = [process.env['ProgramFiles(x86)'], process.env.ProgramFiles, process.env.LOCALAPPDATA]
    .filter(Boolean).map((d) => join(d, 'Microsoft', 'Edge', 'Application', 'msedge.exe'));
  return c.find(existsSync);
}
function openWindow(url) {
  if (!WIN) { log(`Open ${url} in a browser`); return null; }
  const edge = findEdge();
  if (!edge) { spawn('cmd', ['/c', 'start', '', url], { windowsHide: true, detached: true, stdio: 'ignore' }).unref(); return null; }
  const profile = join(process.env.LOCALAPPDATA ?? DATA, 'Fieldtrace', 'window');
  return spawn(edge, [`--app=${url}`, `--user-data-dir=${profile}`, '--no-first-run', '--no-default-browser-check',
    '--disable-background-mode', '--window-size=1440,900'], { windowsHide: false, stdio: 'ignore' });
}

// ---------------------------------------------------------------------------
// Stop everything
// ---------------------------------------------------------------------------
let stopping = false;
async function shutdown(code = 0, { forceBackup = false } = {}) {
  if (stopping) return; stopping = true;
  log('Closing Fieldtrace');
  try { server?.kill(); } catch { /* gone */ }
  try { if (pgPort && (forceBackup || !backedUpToday())) backup(); } catch (e) { warn('Backup failed', e); }
  try { stopDatabase(); } catch (e) { warn('Stopping the database failed', e); }
  rmSync(P.running, { force: true });
  process.exit(code);
}
process.on('SIGINT', () => shutdown(0));
process.on('SIGTERM', () => shutdown(0));

// ---------------------------------------------------------------------------
// Main
// ---------------------------------------------------------------------------
async function main() {
  log(`Fieldtrace launcher starting (data: ${DATA})`);

  // Already running? Just open another window onto it.
  const prev = readJson(P.running, null);
  if (prev?.pid && alive(prev.pid) && (await getJson(`http://127.0.0.1:${prev.port}/auth/v1/health`))) {
    if (opt('restore')) throw new Error('Close Fieldtrace before restoring a backup.');
    log('Already running — opening a window');
    if (!flag('no-window') && !opt('smoke')) openWindow(`http://127.0.0.1:${prev.port}/`);
    process.exit(0);
  }

  const firstRun = initDatabase();
  await startDatabase();

  if (opt('restore')) { await restore(resolve(opt('restore'))); stopDatabase(); process.exit(0); }
  if (flag('backup-now')) { backup('manual'); stopDatabase(); process.exit(0); }

  const pending = await withDb((c) => pendingMigrations(c, ROOT));
  const hasCompany = !firstRun && await withDb(async (c) =>
    (await c.query(`select to_regclass('public.companies') is not null as ok`)).rows[0].ok
    && (await c.query('select count(*)::int as n from public.companies')).rows[0].n > 0);
  if (pending.length) {
    if (hasCompany) backup('before-update');
    log(`Applying ${pending.length} database update(s)`);
    await withDb((c) => migrate(c, ROOT, log, warn));
  }

  if (!(await portFree(settings.port))) { settings.port = await freePort(settings.port + 1); saveSettings(); }
  writeJson(P.running, { pid: process.pid, port: settings.port });

  const smoke = opt('smoke') ? readJson(opt('smoke'), null) : null;
  let win = null;
  if (!hasCompany) {
    if (smoke) await setupCompany(smoke);
    else {
      if (!flag('no-window')) win = openWindow(`${appUrl()}/`);
      await runSetupServer(settings.port);
    }
  }

  await startServer();
  log(`Fieldtrace running at ${appUrl()}/`);

  if (smoke) return smokeTest(smoke);
  if (!win && !flag('no-window')) win = openWindow(`${appUrl()}/`);
  if (flag('no-window')) return;
  watchWindow(win);
}

// Close down when the window has gone: the Edge process has ended, or (if it
// handed over to another Edge process) the app has stopped checking in.
function watchWindow(win) {
  let winOpen = !!win;
  win?.once('exit', () => { winOpen = false; log('Window closed'); });
  let last = Date.now(), since = Date.now();
  setInterval(async () => {
    const now = Date.now();
    if (now - last > 60_000) since = now;   // the PC was asleep: give the window time to check in again
    last = now;
    const st = await getJson(`${appUrl()}/local/v1/status`);
    const lastPing = Math.max(st?.lastPing ?? 0, since);
    if (!winOpen && now - lastPing > (win ? 15_000 : IDLE_MINUTES * 60_000)) shutdown(0);
    else if (now - lastPing > IDLE_MINUTES * 60_000 * 2) shutdown(0);
  }, 10_000);
}

async function smokeTest(s) {
  try {
    const anon = 'fieldtrace-local-anon-key';
    const r = await fetch(`${appUrl()}/auth/v1/token?grant_type=password`, {
      method: 'POST', headers: { apikey: anon, 'Content-Type': 'application/json' },
      body: JSON.stringify({ email: s.email, password: s.password }),
    });
    const tok = await r.json();
    if (!tok.access_token) throw new Error(`sign-in failed: ${JSON.stringify(tok)}`);
    const cfg = await getJson(`${appUrl()}/config.json`);
    if (cfg?.mode !== 'local') throw new Error(`config mode is ${cfg?.mode}`);
    // First sign-in links the admin to their company (as the app does).
    const h = { apikey: anon, Authorization: `Bearer ${tok.access_token}`, 'Content-Type': 'application/json' };
    await fetch(`${appUrl()}/rest/v1/rpc/claim_invites`, { method: 'POST', headers: h, body: '{}' });
    const companies = await (await fetch(`${appUrl()}/rest/v1/companies?select=name`, { headers: h })).json();
    if (!Array.isArray(companies) || !companies.length) throw new Error(`no company visible: ${JSON.stringify(companies)}`);
    const index = await fetch(`${appUrl()}/`).then((x) => x.text());
    if (!index.includes('<div id="root">')) throw new Error('app page not served');
    // A refresh token issued now must still work after a restart.
    writeFileSync(join(DATA, 'smoke-refresh.txt'), tok.refresh_token);
    const prevRefresh = existsSync(join(DATA, 'smoke-refresh-prev.txt')) ? readFileSync(join(DATA, 'smoke-refresh-prev.txt'), 'utf8') : null;
    if (prevRefresh) {
      const rr = await (await fetch(`${appUrl()}/auth/v1/token?grant_type=refresh_token`, { method: 'POST', headers: { apikey: anon, 'Content-Type': 'application/json' }, body: JSON.stringify({ refresh_token: prevRefresh }) })).json();
      if (!rr.access_token) throw new Error('refresh token from the previous run was not accepted');
      log('SMOKE: refresh token survived a restart');
    }
    renameSync(join(DATA, 'smoke-refresh.txt'), join(DATA, 'smoke-refresh-prev.txt'));
    log(`SMOKE PASS: signed in as ${s.email}, company "${companies[0].name}"`);
    await shutdown(0, { forceBackup: true });
  } catch (e) {
    warn('SMOKE FAIL', e);
    await shutdown(1);
  }
}

main().catch((e) => { warn('Fieldtrace could not start', e); shutdown(1); });
