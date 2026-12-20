#!/usr/bin/env node
// Fieldtrace admin CLI.
//
// Vendor (DS Technical) commands:
//   keygen                         create the licence signing key (once; keep it safe)
//   issue  --company "Acme NDT" --deployment self_hosted|local|hosted
//          --modules timesheets,equipment --valid-until 2027-12-31 [--seats 10]
//   decode <key-or-file>           show what a licence key contains
//
// Install / operations commands (vendor or customer IT):
//   migrate   --db-url postgres://...            install or update the database schema
//   provision --db-url ... --licence <key-or-file> --admin-email a@b --admin-name "Name"
//             [--supabase-url https://x.supabase.co --service-key ... --app-url https://fieldtrace.yourco.com.au]
//             (sends the admin invite; --app-url makes the link open your hosted app)
//   verify-chain --db-url ... --company <uuid>   check the audit trail hash chain
import { readFileSync, writeFileSync, existsSync, mkdirSync, readdirSync } from 'node:fs';
import { createHash, randomUUID } from 'node:crypto';
import { homedir } from 'node:os';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { generateKeys, issue, decode, verifyToken, MODULE_KEYS } from './licence-lib.mjs';

const here = dirname(fileURLToPath(import.meta.url));
const root = join(here, '..');
const PUBLIC_KEY_FILE = join(root, 'licence-public-key.txt');
const DEFAULT_PRIVATE = join(homedir(), '.fieldtrace', 'licence-signing-key.pem');

const [cmd, ...rest] = process.argv.slice(2);
const args = {};
const positional = [];
for (let i = 0; i < rest.length; i++) {
  if (rest[i].startsWith('--')) args[rest[i].slice(2)] = rest[i + 1]?.startsWith('--') || rest[i + 1] === undefined ? true : rest[++i];
  else positional.push(rest[i]);
}
const need = (k) => { if (!args[k]) die(`Missing --${k}`); return args[k]; };
function die(msg) { console.error(`✖ ${msg}`); process.exit(1); }
const readKeyArg = (v) => (existsSync(v) ? readFileSync(v, 'utf8') : v).trim();
const publicKey = () => {
  if (!existsSync(PUBLIC_KEY_FILE)) die('licence-public-key.txt not found — run keygen first');
  return readFileSync(PUBLIC_KEY_FILE, 'utf8').trim();
};

async function db() {
  const { default: pg } = await import('pg');
  const client = new pg.Client({ connectionString: need('db-url') });
  await client.connect();
  return client;
}

const commands = {
  keygen() {
    const out = args.out ?? DEFAULT_PRIVATE;
    if (existsSync(out) && !args.force) die(`${out} already exists. Re-keying invalidates every issued licence. Use --force if you really mean it.`);
    const { privatePem, publicRaw } = generateKeys();
    mkdirSync(dirname(out), { recursive: true });
    writeFileSync(out, privatePem, { mode: 0o600 });
    writeFileSync(PUBLIC_KEY_FILE, publicRaw + '\n');
    console.log(`✔ Private signing key: ${out}  (NEVER commit or share; back it up offline)`);
    console.log(`✔ Public key written to licence-public-key.txt (safe to commit; the app reads it at build time)`);
  },

  issue() {
    const priv = readFileSync(args.key ?? DEFAULT_PRIVATE, 'utf8');
    const modules = (args.modules && args.modules !== true ? String(args.modules).split(',') : []).map((s) => s.trim()).filter(Boolean);
    const payload = {
      licence_id: args.id ?? `FTL-${new Date().getFullYear()}-${randomUUID().slice(0, 8).toUpperCase()}`,
      company: need('company'),
      deployment: need('deployment'),
      modules: ['reports', ...modules.filter((m) => m !== 'reports')],
      seats: args.seats ? Number(args.seats) : null,
      valid_until: need('valid-until'),
      issued_at: new Date().toISOString().slice(0, 10),
    };
    const token = issue(payload, priv);
    if (args.out) writeFileSync(args.out, token + '\n');
    console.log(token);
    console.error(`\n✔ ${payload.licence_id} for ${payload.company} — ${payload.deployment}, modules: ${payload.modules.join(', ')}, valid until ${payload.valid_until}`);
  },

  decode() {
    const token = readKeyArg(positional[0] ?? need('licence'));
    const res = existsSync(PUBLIC_KEY_FILE) ? verifyToken(token, publicKey()) : { valid: null, payload: decode(token) };
    console.log(JSON.stringify(res.payload ?? decode(token), null, 2));
    console.log(res.valid === true ? '✔ Signature valid' : res.valid === false ? `✖ ${res.reason}` : '(no public key to verify)');
  },

  async migrate() {
    const client = await db();
    try {
      const { rows } = await client.query(`select exists(select 1 from pg_namespace where nspname='auth') as has_auth`);
      if (!rows[0].has_auth) {
        console.log('• Plain PostgreSQL detected — installing Supabase compatibility layer');
        await client.query(readFileSync(join(root, 'db/compat/auth_compat.sql'), 'utf8'));
      }
      await client.query(`create schema if not exists ft_meta;
        create table if not exists ft_meta.applied_migrations (
          name text primary key, checksum text not null, applied_at timestamptz not null default now())`);
      const applied = new Map((await client.query('select name, checksum from ft_meta.applied_migrations')).rows.map((r) => [r.name, r.checksum]));
      const dir = join(root, 'supabase/migrations');
      const files = readdirSync(dir).filter((f) => f.endsWith('.sql')).sort();
      let n = 0;
      for (const f of files) {
        const sql = readFileSync(join(dir, f), 'utf8');
        const sum = createHash('sha256').update(sql).digest('hex');
        if (applied.has(f)) {
          if (applied.get(f) !== sum) console.warn(`! ${f} has changed since it was applied — not re-run`);
          continue;
        }
        process.stdout.write(`• ${f} … `);
        await client.query('begin');
        try {
          await client.query(sql);
          await client.query('insert into ft_meta.applied_migrations (name, checksum) values ($1,$2)', [f, sum]);
          await client.query(`do $$ begin if to_regclass('public.deployment') is not null then
            update public.deployment set schema_version = '${f.replace('.sql', '').replace(/'/g, '')}', updated_at = now(); end if; end $$`);
          await client.query('commit');
          console.log('done'); n++;
        } catch (e) { await client.query('rollback'); console.log('FAILED'); throw e; }
      }
      console.log(n ? `✔ ${n} migration(s) applied` : '✔ Database already up to date');
    } finally { await client.end(); }
  },

  async provision() {
    const token = readKeyArg(need('licence'));
    const res = verifyToken(token, publicKey());
    if (!res.valid) die(res.reason);
    const p = res.payload;
    if (p.deployment === 'hosted' && !args['allow-hosted']) die('Hosted licences are provisioned on the DS Technical database (add --allow-hosted if that is what you are doing).');
    const client = await db();
    try {
      await client.query('begin');
      await client.query('update public.deployment set mode = $1, updated_at = now()', [p.deployment]);
      const { rows } = await client.query('select ft.provision_company($1,$2,$3,$4,$5) as id',
        [p.company, need('admin-email'), need('admin-name'), p.modules.filter((m) => MODULE_KEYS.includes(m)), p.valid_until]);
      const company = rows[0].id;
      await client.query(`select set_config('ft.change_reason', $1, true)`, [`Licence ${p.licence_id} installed`]);
      // Seat limit from the licence (applying a new key in the app does the same).
      await client.query('update public.company_modules set seats = $2 where company_id = $1', [company, p.seats ?? null]);
      await client.query('insert into public.licences (company_id, licence_id, token, payload, valid_until) values ($1,$2,$3,$4,$5)',
        [company, p.licence_id, token, p, p.valid_until]);
      await client.query('commit');
      console.log(`✔ Company "${p.company}" created (${company}), mode ${p.deployment}, ${p.seats ? `${p.seats} seats` : 'no seat limit'}`);
    } catch (e) { await client.query('rollback'); throw e; } finally { await client.end(); }

    if (args['supabase-url'] && args['service-key']) {
      // --app-url: where the app is hosted, so the invite link opens the set-password page there.
      const redirect = args['app-url'] ? `?redirect_to=${encodeURIComponent(`${args['app-url'].replace(/\/$/, '')}/set-password`)}` : '';
      const r = await fetch(`${args['supabase-url'].replace(/\/$/, '')}/auth/v1/invite${redirect}`, {
        method: 'POST',
        headers: { apikey: args['service-key'], Authorization: `Bearer ${args['service-key']}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({ email: args['admin-email'] }),
      });
      console.log(r.ok ? `✔ Invite emailed to ${args['admin-email']}` : `! Invite failed (${r.status}): ${await r.text()}`);
    } else {
      console.log(`• Next: invite ${args['admin-email']} from Supabase → Authentication → Users → Invite (or pass --supabase-url and --service-key).`);
    }
  },

  async 'verify-chain'() {
    const client = await db();
    try {
      const { rows } = await client.query('select * from audit.verify_chain($1)', [need('company')]);
      const { rows: c } = await client.query('select count(*)::int as n from audit.log where company_id = $1', [args.company]);
      if (rows.length) { console.log(`✖ Audit chain broken at entry ${rows[0].broken_at}`); process.exit(2); }
      console.log(`✔ Audit chain intact (${c[0].n} entries)`);
    } finally { await client.end(); }
  },
};

if (!commands[cmd]) {
  console.log(readFileSync(fileURLToPath(import.meta.url), 'utf8').split('\n').filter((l) => l.startsWith('//')).map((l) => l.slice(3)).join('\n'));
  process.exit(cmd ? 1 : 0);
}
Promise.resolve(commands[cmd]()).catch((e) => die(e.message));
