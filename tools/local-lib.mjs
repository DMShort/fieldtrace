// Shared install logic used by the admin CLI, the local server and the
// Windows app launcher: password hashing, schema migration and setting up a
// company from a licence key.
import { readFileSync, readdirSync } from 'node:fs';
import { createHash, randomBytes, scryptSync, timingSafeEqual } from 'node:crypto';
import { join } from 'node:path';
import { verifyToken, MODULE_KEYS } from './licence-lib.mjs';

// ---------------------------------------------------------------------------
// Passwords (scrypt; the local server's own sign-in, not Supabase's)
// ---------------------------------------------------------------------------
export const hashPassword = (pw) => {
  const salt = randomBytes(16);
  return `scrypt$${salt.toString('hex')}$${scryptSync(pw, salt, 32).toString('hex')}`;
};
export const checkPassword = (pw, stored) => {
  const [alg, salt, hash] = String(stored ?? '').split('$');
  if (alg !== 'scrypt' || !salt || !hash) return false;
  const a = scryptSync(pw, Buffer.from(salt, 'hex'), 32); const b = Buffer.from(hash, 'hex');
  return a.length === b.length && timingSafeEqual(a, b);
};

// ---------------------------------------------------------------------------
// Schema
// ---------------------------------------------------------------------------
/** Migrations in `root/supabase/migrations` that this database hasn't applied yet. */
export async function pendingMigrations(client, root) {
  const has = (await client.query(`select to_regclass('ft_meta.applied_migrations') is not null as ok`)).rows[0].ok;
  const applied = has ? new Set((await client.query('select name from ft_meta.applied_migrations')).rows.map((r) => r.name)) : new Set();
  return readdirSync(join(root, 'supabase/migrations')).filter((f) => f.endsWith('.sql') && !applied.has(f)).sort();
}

/** Install or update the schema. Returns the number of migrations applied. */
export async function migrate(client, root, log = console.log, warn = console.warn) {
  const { rows } = await client.query(`select exists(select 1 from pg_namespace where nspname='auth') as has_auth`);
  if (!rows[0].has_auth) {
    log('• Plain PostgreSQL detected — installing Supabase compatibility layer');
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
      if (applied.get(f) !== sum) warn(`! ${f} has changed since it was applied — not re-run`);
      continue;
    }
    await client.query('begin');
    try {
      await client.query(sql);
      await client.query('insert into ft_meta.applied_migrations (name, checksum) values ($1,$2)', [f, sum]);
      await client.query(`do $$ begin if to_regclass('public.deployment') is not null then
        update public.deployment set schema_version = '${f.replace('.sql', '').replace(/'/g, '')}', updated_at = now(); end if; end $$`);
      await client.query('commit');
      log(`• ${f} applied`); n++;
    } catch (e) { await client.query('rollback'); log(`• ${f} FAILED`); throw e; }
  }
  return n;
}

// ---------------------------------------------------------------------------
// Company setup from a licence key
// ---------------------------------------------------------------------------
/** Check a licence key. Returns its payload or throws a readable error. */
export function checkLicence(token, publicKey, { deployment } = {}) {
  const res = verifyToken(String(token ?? '').trim(), publicKey);
  if (!res.valid) throw new Error(res.reason ?? 'That licence key is not valid.');
  if (deployment && res.payload.deployment !== deployment) {
    throw new Error(`This licence key is for a ${res.payload.deployment.replace('_', '-')} install, not the ${deployment === 'local' ? 'Windows app' : deployment}. Ask DS Technical for the right key.`);
  }
  return res.payload;
}

/** Create the company, its modules, seats and licence record. Returns the company id. */
export async function provisionCompany(client, token, payload, { adminEmail, adminName }) {
  const p = payload;
  await client.query('begin');
  try {
    await client.query('update public.deployment set mode = $1, updated_at = now()', [p.deployment]);
    const { rows } = await client.query('select ft.provision_company($1,$2,$3,$4,$5) as id',
      [p.company, adminEmail, adminName, p.modules.filter((m) => MODULE_KEYS.includes(m)), p.valid_until]);
    const company = rows[0].id;
    await client.query(`select set_config('ft.change_reason', $1, true)`, [`Licence ${p.licence_id} installed`]);
    // Seat limit from the licence (applying a new key in the app does the same).
    await client.query('update public.company_modules set seats = $2 where company_id = $1', [company, p.seats ?? null]);
    await client.query('insert into public.licences (company_id, licence_id, token, payload, valid_until) values ($1,$2,$3,$4,$5)',
      [company, p.licence_id, String(token).trim(), p, p.valid_until]);
    await client.query('commit');
    return company;
  } catch (e) { await client.query('rollback'); throw e; }
}

/** Create (or reset the password of) a local sign-in. */
export async function upsertLocalUser(client, email, password) {
  const { rows } = await client.query(
    `insert into auth.users (email, encrypted_password) values (lower($1), $2)
     on conflict (email) do update set encrypted_password = excluded.encrypted_password returning id`,
    [email.trim(), hashPassword(password)]);
  return rows[0].id;
}
