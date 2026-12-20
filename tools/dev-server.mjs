#!/usr/bin/env node
// Fieldtrace local API — a small stand-in for Supabase on plain PostgreSQL.
//
// Serves the parts of the Supabase REST (PostgREST) and Auth (GoTrue) APIs
// that Fieldtrace uses, so the app can run against a local database:
//   • development and testing without Docker or a Supabase project
//   • the starting point for the Windows app's built-in backend
//
// Every request runs in its own transaction as the `authenticated` (or `anon`)
// role with the caller's token claims set, so row level security, triggers and
// the audit trail behave exactly as on Supabase.
//
// Usage:
//   node tools/dev-server.mjs --db-url postgres://... [--port 54321] [--static app/dist] [--files ./.fieldtrace-files]
//   node tools/dev-server.mjs --db-url ... add-user email@x.com password
//
// NOT for internet-facing use. Listens on 127.0.0.1 only.
import http from 'node:http';
import { createHash, createHmac, randomBytes, randomUUID } from 'node:crypto';
import { readFileSync, existsSync, statSync, mkdirSync, writeFileSync } from 'node:fs';
import { join, extname, resolve, dirname } from 'node:path';
import pg from 'pg';
import { hashPassword, checkPassword } from './local-lib.mjs';

const argv = process.argv.slice(2);
const opt = (k, d) => { const i = argv.indexOf(`--${k}`); return i >= 0 ? argv[i + 1] : d; };
const DB_URL = opt('db-url', process.env.DATABASE_URL);
const PORT = Number(opt('port', 54321));
const STATIC = opt('static');
const FILES = resolve(opt('files', process.env.FT_FILES ?? join(process.cwd(), '.fieldtrace-files')));
const SECRET = opt('jwt-secret', process.env.FT_JWT_SECRET ?? randomBytes(32).toString('hex'));
export const ANON_KEY = 'fieldtrace-local-anon-key';
if (!DB_URL) { console.error('--db-url required'); process.exit(1); }

const pool = new pg.Pool({ connectionString: DB_URL, max: 10 });
// Connections closed by the database (e.g. a reset) are dropped and replaced, not fatal.
pool.on('error', (e) => console.warn(`[db] idle connection closed: ${e.message}`));
// A database reset (dev-reset.sh) drops connections mid-query; log it rather than exiting.
process.on('uncaughtException', (e) => console.warn(`[server] ${e.message}`));
process.on('unhandledRejection', (e) => console.warn(`[server] ${e instanceof Error ? e.message : e}`));
pg.types.setTypeParser(1082, (v) => v); // date stays 'YYYY-MM-DD'

// ---------------------------------------------------------------------------
// Passwords and tokens
// ---------------------------------------------------------------------------
const b64u = (o) => Buffer.from(typeof o === 'string' ? o : JSON.stringify(o)).toString('base64url');
const signJwt = (claims) => { const h = b64u({ alg: 'HS256', typ: 'JWT' }); const p = b64u(claims); return `${h}.${p}.${createHmac('sha256', SECRET).update(`${h}.${p}`).digest('base64url')}`; };
const verifyJwt = (tok) => {
  const [h, p, s] = String(tok ?? '').split('.');
  if (!s || createHmac('sha256', SECRET).update(`${h}.${p}`).digest('base64url') !== s) return null;
  const c = JSON.parse(Buffer.from(p, 'base64url').toString());
  return c.exp * 1000 > Date.now() ? c : null;
};
// Refresh tokens are kept (hashed) in the database so people stay signed in
// when the server restarts — the Windows app stops it every time it closes.
const TTL = 3600;
const REFRESH_DAYS = 30;
const tokenHash = (t) => createHash('sha256').update(String(t)).digest('hex');
const refreshReady = pool.query(`create table if not exists auth.local_refresh_tokens (
    token_hash text primary key, user_id uuid not null references auth.users(id) on delete cascade,
    expires_at timestamptz not null)`).catch((e) => console.warn(`[auth] refresh token table: ${e.message}`));
async function takeRefreshToken(t) {
  await refreshReady;
  const { rows } = await pool.query('delete from auth.local_refresh_tokens where token_hash = $1 returning user_id, expires_at > now() as live', [tokenHash(t)]);
  return rows[0]?.live ? rows[0].user_id : null;
}
async function session(user) {
  const now = Math.floor(Date.now() / 1000);
  const access_token = signJwt({ sub: user.id, email: user.email, role: 'authenticated', aud: 'authenticated', iat: now, exp: now + TTL });
  const refresh_token = randomBytes(24).toString('hex');
  await refreshReady;
  await pool.query(`insert into auth.local_refresh_tokens (token_hash, user_id, expires_at) values ($1, $2, now() + make_interval(days => ${REFRESH_DAYS}))`, [tokenHash(refresh_token), user.id]);
  return { access_token, token_type: 'bearer', expires_in: TTL, expires_at: now + TTL, refresh_token, user: userJson(user) };
}
const userJson = (u) => ({ id: u.id, aud: 'authenticated', role: 'authenticated', email: u.email, app_metadata: { provider: 'email' }, user_metadata: {}, created_at: u.created_at });

// ---------------------------------------------------------------------------
// HTTP helpers
// ---------------------------------------------------------------------------
const send = (res, status, body, headers = {}) => {
  res.writeHead(status, { 'Content-Type': 'application/json', ...cors, ...headers });
  res.end(body === undefined ? '' : typeof body === 'string' ? body : JSON.stringify(body));
};
const cors = { 'Access-Control-Allow-Origin': '*', 'Access-Control-Allow-Headers': '*', 'Access-Control-Allow-Methods': 'GET,POST,PUT,PATCH,DELETE,OPTIONS', 'Access-Control-Expose-Headers': 'Content-Range' };
const readBody = (req) => new Promise((ok) => { let d = ''; req.on('data', (c) => (d += c)); req.on('end', () => { try { ok(d ? JSON.parse(d) : {}); } catch { ok({}); } }); });
const ident = (s) => { if (!/^[a-z_][a-z0-9_]*$/.test(s)) throw httpErr(400, 'PGRST100', `Bad identifier: ${s}`); return `"${s}"`; };
const httpErr = (status, code, message) => Object.assign(new Error(message), { status, code });

// ---------------------------------------------------------------------------
// Auth endpoints
// ---------------------------------------------------------------------------
async function auth(req, res, path, url) {
  if (path === '/health') return send(res, 200, { name: 'fieldtrace-local-auth', version: '0.1' });
  const body = req.method === 'POST' || req.method === 'PUT' ? await readBody(req) : {};
  if (path === '/token') {
    const grant = url.searchParams.get('grant_type');
    let user;
    if (grant === 'password') {
      const { rows } = await pool.query('select * from auth.users where lower(email) = lower($1) and not disabled', [body.email]);
      user = rows[0];
      if (!user || !checkPassword(body.password ?? '', user.encrypted_password)) return send(res, 400, { error: 'invalid_grant', error_description: 'Invalid login credentials', code: 'invalid_credentials', msg: 'Invalid login credentials' });
      await pool.query('update auth.users set last_sign_in_at = now() where id = $1', [user.id]);
    } else if (grant === 'refresh_token') {
      const id = await takeRefreshToken(body.refresh_token);
      user = id && (await pool.query('select * from auth.users where id = $1', [id])).rows[0];
      if (!user) return send(res, 400, { error: 'invalid_grant', error_description: 'Invalid refresh token' });
    } else return send(res, 400, { error: 'unsupported_grant_type' });
    return send(res, 200, await session(user));
  }
  const claims = verifyJwt((req.headers.authorization ?? '').replace(/^Bearer /i, ''));
  if (path === '/invite' && req.method === 'POST') {
    // Local stand-in for Supabase's admin invite (used by `fieldtrace-admin provision --supabase-url --service-key`).
    // The service key is the local one: FT_SERVICE_KEY, default "local-service-key".
    if ((req.headers.authorization ?? '').replace(/^Bearer /i, '') !== (process.env.FT_SERVICE_KEY ?? 'local-service-key')) return send(res, 401, { msg: 'Invalid service key' });
    const email = String(body.email ?? '').trim().toLowerCase();
    if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email)) return send(res, 422, { msg: 'Invalid email' });
    const existing = (await pool.query('select * from auth.users where lower(email) = $1', [email])).rows[0];
    const user = existing ?? (await pool.query('insert into auth.users (email, encrypted_password) values ($1, $2) returning *', [email, hashPassword(randomBytes(24).toString('hex'))])).rows[0];
    console.log(`[auth] invite link for ${email}: ${await linkFor(user, body.redirect_to ?? url.searchParams.get('redirect_to'), 'invite')}`);
    return send(res, 200, { id: user.id, email });
  }
  if (path === '/recover') {
    // Local: no email — the reset link is printed here instead.
    const { rows } = await pool.query('select * from auth.users where lower(email) = lower($1)', [body.email]);
    if (rows[0]) console.log(`[auth] password reset link for ${rows[0].email}: ${await linkFor(rows[0], url.searchParams.get('redirect_to'), 'recovery')}`);
    return send(res, 200, {});
  }
  if (path === '/user' && req.method === 'PUT') {
    if (!claims) return send(res, 401, { code: 401, msg: 'Invalid token' });
    if (body.password !== undefined) {
      if (String(body.password).length < 8) return send(res, 422, { code: 'weak_password', msg: 'Password should be at least 8 characters.' });
      await pool.query('update auth.users set encrypted_password = $2 where id = $1', [claims.sub, hashPassword(String(body.password))]);
    }
    const { rows } = await pool.query('select * from auth.users where id = $1', [claims.sub]);
    return send(res, 200, userJson(rows[0]));
  }
  if (path === '/user') {
    if (!claims) return send(res, 401, { code: 401, msg: 'Invalid token' });
    const { rows } = await pool.query('select * from auth.users where id = $1', [claims.sub]);
    return rows[0] ? send(res, 200, userJson(rows[0])) : send(res, 404, { msg: 'User not found' });
  }
  if (path === '/logout') return send(res, 204);
  if (path === '/otp' || path === '/magiclink') { console.log(`[auth] sign-in link requested for ${body.email} (no email sent locally)`); return send(res, 200, {}); }
  return send(res, 404, { msg: 'Not supported by the local server' });
}

// A sign-in link like the ones Supabase emails (implicit flow: tokens in the URL hash).
async function linkFor(user, redirectTo, type) {
  const s = await session(user);
  const base = redirectTo || `http://127.0.0.1:${PORT}/set-password`;
  return `${base}#access_token=${s.access_token}&refresh_token=${s.refresh_token}&expires_in=${s.expires_in}&expires_at=${s.expires_at}&token_type=bearer&type=${type}`;
}

// ---------------------------------------------------------------------------
// Edge functions (local versions)
// ---------------------------------------------------------------------------
async function functions(req, res, path) {
  if (path === '/shared-file' && req.method === 'GET') return sharedFile(req, res);
  if (path !== '/invite-member' || req.method !== 'POST') return send(res, 404, { error: 'Not supported by the local server' });
  if (!verifyJwt((req.headers.authorization ?? '').replace(/^Bearer /i, ''))) return send(res, 401, { error: 'Sign in first.' });
  const body = await readBody(req);
  let email;
  if (body.reset) {
    // Windows app: a manager issues a set-password link for someone already signed up.
    try {
      await withRole(req, async (c) => { email = (await c.query('select public.local_password_link($1) as e', [body.member_id])).rows[0].e; });
    } catch (e) { return send(res, 403, { error: e.message }); }
    const user = (await pool.query('select * from auth.users where lower(email) = lower($1)', [email])).rows[0];
    return send(res, 200, { status: 'reset', dev_link: await linkFor(user, body.redirect_to, 'recovery') });
  }
  const fn = body.vendor ? 'public.vendor_mark_invited' : 'public.mark_invited';
  try {
    await withRole(req, async (c) => { email = (await c.query(`select ${fn}($1) as e`, [body.member_id])).rows[0].e; });
  } catch (e) { return send(res, 403, { error: e.message }); }
  const existing = (await pool.query('select * from auth.users where lower(email) = lower($1)', [email])).rows[0];
  if (existing) {
    // Windows app: there is no email, so a manager hands out a set-password link instead.
    const local = (await pool.query('select mode from public.deployment')).rows[0]?.mode === 'local';
    if (!local) return send(res, 200, { status: 'exists' });
    return send(res, 200, { status: 'exists', dev_link: await linkFor(existing, body.redirect_to, 'recovery') });
  }
  const { rows } = await pool.query('insert into auth.users (email, encrypted_password) values (lower($1), $2) returning *', [email, hashPassword(randomBytes(24).toString('hex'))]);
  const link = await linkFor(rows[0], body.redirect_to, 'invite');
  console.log(`[auth] invite link for ${email}: ${link}`);
  return send(res, 200, { status: 'sent', dev_link: link });
}

// Files on a document shared with a client by link (local version of the shared-file edge function).
async function sharedFile(req, res) {
  const q = new URL(req.url, 'http://x').searchParams, token = q.get('t') ?? '', name = q.get('p') ?? '';
  let ok = false;
  try { await withRole({ headers: {} }, async (c) => { ok = (await c.query('select public.shared_document_file_ok($1, $2) as ok', [token, name])).rows[0].ok; }); } catch { ok = false; }
  const file = join(FILES, 'company-files', name);
  if (!ok || !file.startsWith(FILES) || !existsSync(file)) return send(res, 404, 'Not found', { 'Content-Type': 'text/plain' });
  res.writeHead(200, { 'Content-Type': FILE_MIME[extname(file).toLowerCase()] ?? 'application/octet-stream', 'Cache-Control': 'private, max-age=300', ...cors });
  return res.end(readFileSync(file));
}

// ---------------------------------------------------------------------------
// REST (PostgREST subset)
// ---------------------------------------------------------------------------
const fkCache = new Map();
async function relation(client, from, to) {
  const key = `${from}->${to}`;
  if (fkCache.has(key)) return fkCache.get(key);
  const q = `select c.conrelid::regclass::text as src, a.attname as col, c.confrelid::regclass::text as dst, af.attname as refcol
               from pg_constraint c
               join pg_attribute a on a.attrelid = c.conrelid and a.attnum = c.conkey[1]
               join pg_attribute af on af.attrelid = c.confrelid and af.attnum = c.confkey[1]
              where c.contype = 'f' and array_length(c.conkey,1) = 1
                and ((c.conrelid = $1::regclass and c.confrelid = $2::regclass) or (c.conrelid = $2::regclass and c.confrelid = $1::regclass))`;
  const { rows } = await client.query(q, [`public.${from}`, `public.${to}`]);
  const strip = (s) => s.replace(/^public\./, '');
  const r = rows.find((x) => strip(x.src) === from) ?? rows[0];
  const out = !r ? null : strip(r.src) === from
    ? { kind: 'one', col: r.col, refcol: r.refcol }      // from.col -> to.refcol
    : { kind: 'many', col: r.col, refcol: r.refcol };    // to.col -> from.refcol
  fkCache.set(key, out);
  return out;
}

// "target!fk_column(...)" picks which foreign key to follow when there are several.
async function hinted(client, from, to, col) {
  const has = async (t) => (await client.query(
    `select 1 from information_schema.columns where table_schema='public' and table_name=$1 and column_name=$2`, [t, col])).rowCount > 0;
  if (await has(from)) return { kind: 'one', col, refcol: 'id' };
  if (await has(to)) return { kind: 'many', col, refcol: 'id' };
  return null;
}

// Parses "a,b,alias:table(c,d),table2(*)" into SQL select items.
async function selectList(client, table, alias, sel) {
  const items = []; let depth = 0; let cur = '';
  for (const ch of sel ?? '*') {
    if (ch === '(') depth++; if (ch === ')') depth--;
    if (ch === ',' && depth === 0) { items.push(cur); cur = ''; } else cur += ch;
  }
  if (cur) items.push(cur);
  const out = [];
  for (const raw of items.map((s) => s.trim()).filter(Boolean)) {
    const m = raw.match(/^(?:([a-z_][a-z0-9_]*):)?([a-z_][a-z0-9_]*)(?:!([a-z_][a-z0-9_]*))?\((.*)\)$/s);
    if (!m) {
      if (raw === '*') { out.push(`${alias}.*`); continue; }
      const [name, as] = raw.split(':').reverse();
      out.push(`${alias}.${ident(name)}${as ? ` as ${ident(as)}` : ''}`);
      continue;
    }
    const [, as, target, hint, inner] = m;
    const rel = hint && hint !== 'inner' ? await hinted(client, table, target, hint) : await relation(client, table, target);
    if (!rel) throw httpErr(400, 'PGRST200', `No relationship between ${table} and ${target}`);
    const sub = `t_${randomUUID().slice(0, 6)}`;
    const cols = await selectList(client, target, sub, inner);
    const name = ident(as ?? target);
    out.push(rel.kind === 'one'
      ? `(select to_jsonb(x) from (select ${cols} from public.${ident(target)} ${sub} where ${sub}.${ident(rel.refcol)} = ${alias}.${ident(rel.col)}) x) as ${name}`
      : `(select coalesce(jsonb_agg(x), '[]') from (select ${cols} from public.${ident(target)} ${sub} where ${sub}.${ident(rel.col)} = ${alias}.${ident(rel.refcol)}) x) as ${name}`);
  }
  return out.join(', ');
}

const RESERVED = new Set(['select', 'order', 'limit', 'offset', 'on_conflict', 'columns']);
function filters(url, alias, params) {
  const where = [];
  for (const [k, v] of url.searchParams) {
    if (RESERVED.has(k)) continue;
    const col = `${alias}.${ident(k)}`;
    const not = v.startsWith('not.'); const expr = not ? v.slice(4) : v;
    const dot = expr.indexOf('.'); const op = expr.slice(0, dot); const val = expr.slice(dot + 1);
    let sql;
    const p = (x) => { params.push(x); return `$${params.length}`; };
    switch (op) {
      case 'eq': sql = `${col} = ${p(val)}`; break;
      case 'neq': sql = `${col} <> ${p(val)}`; break;
      case 'gt': sql = `${col} > ${p(val)}`; break;
      case 'gte': sql = `${col} >= ${p(val)}`; break;
      case 'lt': sql = `${col} < ${p(val)}`; break;
      case 'lte': sql = `${col} <= ${p(val)}`; break;
      case 'like': sql = `${col}::text like ${p(val.replace(/\*/g, '%'))}`; break;
      case 'ilike': sql = `${col}::text ilike ${p(val.replace(/\*/g, '%'))}`; break;
      case 'is': sql = `${col} is ${{ null: 'null', true: 'true', false: 'false' }[val] ?? 'null'}`; break;
      case 'in': sql = `${col}::text = any(${p(val.replace(/^\(|\)$/g, '').split(',').map((s) => s.replace(/^"|"$/g, '')))}::text[])`; break;
      case 'cs': sql = `${col} @> ${p(val.startsWith('{') ? val : `{${val}}`)}`; break;
      default: throw httpErr(400, 'PGRST100', `Filter "${op}" not supported locally`);
    }
    where.push(not ? `not (${sql})` : sql);
  }
  return where.length ? ` where ${where.join(' and ')}` : '';
}
function orderBy(url, alias) {
  const o = url.searchParams.get('order'); if (!o) return '';
  return ' order by ' + o.split(',').map((part) => {
    const [col, ...mods] = part.split('.');
    return `${alias}.${ident(col)} ${mods.includes('desc') ? 'desc' : 'asc'}${mods.includes('nullsfirst') ? ' nulls first' : mods.includes('nullslast') ? ' nulls last' : ''}`;
  }).join(', ');
}

async function rest(req, res, path, url, client) {
  const wantsObject = (req.headers.accept ?? '').includes('vnd.pgrst.object');
  const prefer = req.headers.prefer ?? '';
  const returnRep = prefer.includes('return=representation');
  const params = [];
  const finish = async (sql, cte = '') => {
    const { rows } = await client.query(`${cte ? `with ${cte} ` : ''}select coalesce(json_agg(r), '[]')::text as j from (${sql}) r`, params);
    const arr = JSON.parse(rows[0].j);
    if (wantsObject) {
      if (arr.length !== 1) throw httpErr(406, 'PGRST116', `JSON object requested, multiple (or no) rows returned`, arr.length);
      return send(res, 200, arr[0]);
    }
    return send(res, 200, arr, { 'Content-Range': `0-${Math.max(arr.length - 1, 0)}/*` });
  };

  if (path.startsWith('/rpc/')) {
    const fn = path.slice(5);
    const body = await readBody(req);
    const { rows: [proc] } = await client.query(
      `select p.proretset, p.prorettype::regtype::text as ret, p.proargnames, array(select unnest(p.proargtypes)::regtype::text) as types
         from pg_proc p join pg_namespace n on n.oid = p.pronamespace where n.nspname = 'public' and p.proname = $1 limit 1`, [fn]);
    if (!proc) throw httpErr(404, 'PGRST202', `Function public.${fn} not found`);
    const args = Object.entries(body).map(([k, v]) => {
      const i = (proc.proargnames ?? []).indexOf(k);
      const t = proc.types[i] ?? 'text';
      // Arrays for array parameters go as Postgres arrays (as PostgREST does); other objects as JSON.
      params.push(Array.isArray(v) && t.endsWith('[]') ? v : v !== null && typeof v === 'object' ? JSON.stringify(v) : v);
      return `${ident(k)} := $${params.length}::${t}`;
    }).join(', ');
    const call = `public.${ident(fn)}(${args})`;
    if (proc.proretset || proc.ret === 'record') return finish(`select * from ${call}`);
    const { rows } = await client.query(`select to_json(${call})::text as v`, params);
    return proc.ret === 'void' ? send(res, 204) : send(res, 200, rows[0].v ?? 'null');
  }

  const table = path.slice(1);
  ident(table);
  const T = `public.${ident(table)}`;
  if (req.method === 'GET' || req.method === 'HEAD') {
    const cols = await selectList(client, table, 'b', url.searchParams.get('select'));
    const limit = url.searchParams.get('limit'); const offset = url.searchParams.get('offset');
    return finish(`select ${cols} from ${T} b${filters(url, 'b', params)}${orderBy(url, 'b')}${limit ? ` limit ${Number(limit)}` : ''}${offset ? ` offset ${Number(offset)}` : ''}`);
  }
  if (req.method === 'POST') {
    const body = await readBody(req);
    const rows = Array.isArray(body) ? body : [body];
    const keys = [...new Set(rows.flatMap((r) => Object.keys(r)))].map(ident).join(', ');
    params.push(JSON.stringify(rows));
    const ins = `insert into ${T} (${keys}) select ${keys} from jsonb_populate_recordset(null::${T}, $1::jsonb)`;
    if (!returnRep) { await client.query(ins, params); return send(res, 201); }
    const cols = await selectList(client, table, 'b', url.searchParams.get('select'));
    return finish(`select ${cols} from b`, `b as (${ins} returning *)`);
  }
  if (req.method === 'PATCH') {
    const body = await readBody(req);
    const keys = Object.keys(body).map(ident);
    params.push(JSON.stringify(body));
    const where = filters(url, T, params);
    const upd = `update ${T} set (${keys.join(', ')}) = (select ${keys.join(', ')} from jsonb_populate_record(null::${T}, $1::jsonb))${where}`;
    if (!returnRep) { await client.query(upd, params); return send(res, 204); }
    const cols = await selectList(client, table, 'b', url.searchParams.get('select'));
    return finish(`select ${cols} from b`, `b as (${upd} returning *)`);
  }
  if (req.method === 'DELETE') {
    await client.query(`delete from ${T}${filters(url, T, params)}`, params);
    return send(res, 204);
  }
  throw httpErr(405, 'PGRST000', 'Method not allowed');
}

async function withRole(req, fn) {
  const claims = verifyJwt((req.headers.authorization ?? '').replace(/^Bearer /i, ''));
  const client = await pool.connect();
  try {
    await client.query('begin');
    await client.query(`set local role ${claims ? 'authenticated' : 'anon'}`);
    await client.query(`select set_config('request.jwt.claims', $1, true), set_config('request.headers', $2, true)`,
      [JSON.stringify(claims ?? { role: 'anon' }), JSON.stringify({ 'x-app-version': req.headers['x-app-version'] ?? null, 'x-ft-recorded-at': req.headers['x-ft-recorded-at'] ?? null })]);
    await fn(client);
    await client.query('commit');
  } catch (e) {
    await client.query('rollback').catch(() => {});
    throw e;
  } finally { client.release(); }
}

// ---------------------------------------------------------------------------
// Storage (Supabase Storage subset): one private bucket, files on disk.
// Same rule as the Supabase policies: members of the company whose id starts the
// path can read and add files; nothing is ever replaced or deleted.
// ---------------------------------------------------------------------------
const FILE_MIME = { '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.png': 'image/png', '.webp': 'image/webp', '.heic': 'image/heic', '.pdf': 'application/pdf' };
const readRaw = (req) => new Promise((ok, bad) => { const parts = []; let n = 0;
  req.on('data', (c) => { n += c.length; if (n > 26214400) { bad(httpErr(413, '413', 'File is larger than 25 MB')); req.destroy(); } else parts.push(c); });
  req.on('end', () => ok(Buffer.concat(parts))); });
async function storage(req, res, path) {
  const m = path.match(/^\/object\/(?:authenticated\/)?([a-z0-9-]+)\/(.+)$/);
  if (!m) return send(res, 404, { statusCode: '404', error: 'not_found', message: 'Not supported by the local server' });
  const [, bucket, key] = m;
  const name = decodeURIComponent(key);
  if (bucket !== 'company-files' || name.includes('..') || name.startsWith('/')) return send(res, 400, { statusCode: '400', error: 'invalid', message: 'Invalid path' });
  if (!verifyJwt((req.headers.authorization ?? '').replace(/^Bearer /i, ''))) return send(res, 403, { statusCode: '403', error: 'Unauthorized', message: 'Sign in first' });
  let allowed = false;
  await withRole(req, async (c) => { allowed = (await c.query('select coalesce(ft.is_member(ft.file_company($1, $2)), false) as ok', [bucket, name])).rows[0].ok; });
  if (!allowed) return send(res, 403, { statusCode: '403', error: 'Unauthorized', message: 'new row violates row-level security policy' });
  const file = join(FILES, bucket, name);
  if (!file.startsWith(FILES)) return send(res, 400, { statusCode: '400', error: 'invalid', message: 'Invalid path' });
  if (req.method === 'POST' || req.method === 'PUT') {
    if (existsSync(file)) return send(res, 409, { statusCode: '409', error: 'Duplicate', message: 'The resource already exists' });
    const body = await readRaw(req);
    mkdirSync(dirname(file), { recursive: true });
    writeFileSync(file, body, { flag: 'wx' });
    return send(res, 200, { Key: `${bucket}/${name}`, Id: randomUUID() });
  }
  if (req.method === 'GET') {
    if (!existsSync(file)) return send(res, 404, { statusCode: '404', error: 'not_found', message: 'Object not found' });
    res.writeHead(200, { 'Content-Type': FILE_MIME[extname(file).toLowerCase()] ?? 'application/octet-stream', 'Cache-Control': 'no-store', ...cors });
    return res.end(readFileSync(file));
  }
  return send(res, 405, { statusCode: '405', error: 'method', message: 'Not allowed' });
}

// ---------------------------------------------------------------------------
// Static app (optional) + server
// ---------------------------------------------------------------------------
const MIME = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.svg': 'image/svg+xml', '.json': 'application/json', '.png': 'image/png', '.webmanifest': 'application/manifest+json' };
async function serveStatic(req, res, url) {
  const root = resolve(STATIC);
  if (url.pathname === '/config.json') {
    // The app runs in whatever mode the database was installed as.
    const { rows } = await pool.query('select mode from public.deployment');
    return send(res, 200, { mode: rows[0]?.mode ?? 'local', supabaseUrl: `http://127.0.0.1:${PORT}`, supabaseAnonKey: ANON_KEY }, { 'Cache-Control': 'no-store' });
  }
  let file = resolve(join(root, decodeURIComponent(url.pathname)));
  if (!file.startsWith(root) || !existsSync(file) || statSync(file).isDirectory()) file = join(root, 'index.html');
  res.writeHead(200, { 'Content-Type': MIME[extname(file)] ?? 'application/octet-stream' });
  res.end(readFileSync(file));
}

async function addUser(email, password) {
  const { rows } = await pool.query(
    `insert into auth.users (email, encrypted_password) values (lower($1), $2)
     on conflict (email) do update set encrypted_password = excluded.encrypted_password returning id`, [email, hashPassword(password)]);
  console.log(`✔ user ${email} (${rows[0].id})`);
  await pool.end();
}

let lastPing = 0;
if (argv.includes('add-user')) {
  const i = argv.indexOf('add-user');
  await addUser(argv[i + 1], argv[i + 2]);
} else {
  http.createServer(async (req, res) => {
    const url = new URL(req.url, `http://localhost:${PORT}`);
    if (req.method === 'OPTIONS') return send(res, 204);
    try {
      // The Windows app window checks in so the launcher knows when it has been closed.
      if (url.pathname === '/local/v1/ping') { lastPing = Date.now(); return send(res, 204); }
      if (url.pathname === '/local/v1/status') return send(res, 200, { lastPing, now: Date.now() });
      if (url.pathname.startsWith('/auth/v1')) return await auth(req, res, url.pathname.slice(8), url);
      if (url.pathname.startsWith('/rest/v1')) return await withRole(req, (c) => rest(req, res, url.pathname.slice(8), url, c));
      if (url.pathname.startsWith('/storage/v1')) return await storage(req, res, url.pathname.slice(11));
      if (url.pathname.startsWith('/functions/v1')) return await functions(req, res, url.pathname.slice(13));
      if (STATIC) return await serveStatic(req, res, url);
      send(res, 404, { message: 'Not found' });
    } catch (e) {
      const status = e.status ?? (e.code === '42501' ? 403 : e.code === 'P0001' ? 400 : e.code === '23505' ? 409 : 400);
      if (!e.status) console.warn(`[${req.method} ${url.pathname}] ${e.code ?? ''} ${e.message}`);
      send(res, status, { code: e.code ?? 'PGRST000', message: e.message, details: e.detail ?? null, hint: e.hint ?? null });
    }
  }).listen(PORT, '127.0.0.1', () => console.log(`Fieldtrace local API on http://127.0.0.1:${PORT}  (anon key: ${ANON_KEY})${STATIC ? `, app at http://127.0.0.1:${PORT}/` : ''}`));
}
