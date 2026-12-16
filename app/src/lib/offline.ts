// Offline field mode.
//
// Every request the app makes goes through `offlineFetch` (passed to supabase-js as its fetch).
//  • Reads (table GETs, read-only RPCs, file downloads) are saved on the device as they load, so a job
//    opened once — or prepared with "Get ready for offline" — can be opened again with no signal.
//  • Field writes (results rows, worksheet content, equipment/consumables, photos) made with no signal
//    go into an outbox on the device and are sent in order when the connection comes back. Each is
//    sent with the time it was actually made (x-ft-recorded-at), which the audit trail keeps.
//  • Anything else (submitting, reviewing, issuing…) needs a connection and says so.
// Nothing in the outbox is ever silently dropped: if the server refuses an item (e.g. the worksheet was
// locked meanwhile), it is kept with the reason until someone looks at it.
import { useSyncExternalStore } from 'react';

const DB = 'fieldtrace-offline';
const VER = 1;
type Store = 'cache' | 'outbox' | 'failed';

let dbp: Promise<IDBDatabase> | null = null;
function db() {
  if (!dbp) dbp = new Promise((ok, bad) => {
    const r = indexedDB.open(DB, VER);
    r.onupgradeneeded = () => {
      const d = r.result;
      if (!d.objectStoreNames.contains('cache')) d.createObjectStore('cache');
      if (!d.objectStoreNames.contains('outbox')) d.createObjectStore('outbox', { keyPath: 'seq', autoIncrement: true });
      if (!d.objectStoreNames.contains('failed')) d.createObjectStore('failed', { keyPath: 'seq' });
    };
    r.onsuccess = () => ok(r.result);
    r.onerror = () => bad(r.error);
  });
  return dbp;
}
function req<T>(r: IDBRequest<T>) { return new Promise<T>((ok, bad) => { r.onsuccess = () => ok(r.result); r.onerror = () => bad(r.error); }); }
async function tx<T>(store: Store, mode: IDBTransactionMode, fn: (s: IDBObjectStore) => IDBRequest<T>) {
  const d = await db();
  return req(fn(d.transaction(store, mode).objectStore(store)));
}
const idb = {
  get: <T>(s: Store, k: IDBValidKey) => tx<T>(s, 'readonly', (o) => o.get(k) as IDBRequest<T>),
  put: (s: Store, v: unknown, k?: IDBValidKey) => tx(s, 'readwrite', (o) => o.put(v, k)),
  del: (s: Store, k: IDBValidKey) => tx(s, 'readwrite', (o) => o.delete(k)),
  all: <T>(s: Store) => tx<T[]>(s, 'readonly', (o) => o.getAll() as IDBRequest<T[]>),
  keys: (s: Store) => tx<IDBValidKey[]>(s, 'readonly', (o) => o.getAllKeys()),
};

// --- What may be cached / queued ----------------------------------------------------------------------
const READ_RPCS = new Set(['effective_rules', 'worksheet_rules', 'worksheet_problems', 'worksheet_log', 'timesheet_days', 'eligible_reviewers', 'review_queue',
  'report_problems', 'billable_time']);
/** Tables a technician fills in on site. Writes to these are queued with no signal. */
export const FIELD_TABLES = new Set(['worksheet_rows', 'worksheets', 'worksheet_equipment', 'worksheet_consumables', 'attachments']);
/** Lists that can show a row added offline straight away (no joined fields needed). */
const APPEND_TABLES = new Set(['worksheet_rows', 'attachments']);
/** Timesheet clock taps: queued with no signal and sent with the time on the device. */
const CLOCK_RPCS = new Set(['start_activity_at', 'stop_activity_at']);

interface Cached { body: string | Blob; type: string; status: number; at: number }
interface OutItem { seq?: number; at: string; method: string; url: string; headers: Record<string, string>; body: string | ArrayBuffer | null; label: string; error?: string }

// --- Status for the UI --------------------------------------------------------------------------------------
export interface SyncStatus { online: boolean; pending: number; failed: OutItem[]; syncing: boolean; lastSync: number | null }
let status: SyncStatus = { online: typeof navigator === 'undefined' ? true : navigator.onLine, pending: 0, failed: [], syncing: false, lastSync: null };
const subs = new Set<() => void>();
function set(p: Partial<SyncStatus>) { status = { ...status, ...p }; subs.forEach((f) => f()); }
export function useSyncStatus() {
  return useSyncExternalStore((f) => { subs.add(f); return () => subs.delete(f); }, () => status);
}
async function refreshCounts() {
  try { set({ pending: (await idb.keys('outbox')).length, failed: await idb.all<OutItem>('failed') }); } catch { /* no IndexedDB */ }
}

// --- The fetch -----------------------------------------------------------------------------------------------
let realFetch: typeof fetch = (...a) => fetch(...a);
let getToken: () => Promise<string | null> = async () => null;
let apiBase = '';

export function initOffline(base: string, tokenFn: () => Promise<string | null>) {
  apiBase = base.replace(/\/$/, '');
  getToken = tokenFn;
  realFetch = window.fetch.bind(window);
  window.addEventListener('online', () => { set({ online: true }); void flush(); });
  window.addEventListener('offline', () => set({ online: false }));
  void refreshCounts().then(() => flush());
  setInterval(() => { if (status.pending) void flush(); }, 30_000);
}

const isNetErr = (e: unknown) => e instanceof TypeError || (e instanceof DOMException && e.name !== 'AbortError');
const json = (b: unknown, s = 200, extra: Record<string, string> = {}) =>
  new Response(b === null ? null : JSON.stringify(b), { status: s, headers: { 'content-type': 'application/json', ...extra } });
const offlineError = (msg: string) => json({ message: msg, code: 'OFFLINE' }, 503, { 'x-ft-offline': '1' });

function headersOf(h: HeadersInit | undefined) {
  const out: Record<string, string> = {};
  new Headers(h).forEach((v, k) => { out[k] = v; });
  return out;
}

function parse(url: string) {
  const u = new URL(url, location.href);
  const rest = u.pathname.match(/\/rest\/v1\/(rpc\/)?([^/?]+)/);
  const sto = u.pathname.match(/\/storage\/v1\/object\/(?:authenticated\/)?([^/]+)\/(.+)$/);
  return { u, table: rest && !rest[1] ? rest[2] : null, rpc: rest && rest[1] ? rest[2] : null, storage: sto ? { bucket: sto[1], path: decodeURIComponent(sto[2]) } : null };
}

// Requests in flight in this window (the "Get ready for offline" helper watches it in its hidden pages).
const w = (typeof window !== 'undefined' ? window : {}) as { __ftInflight?: number };
export async function offlineFetch(input: RequestInfo | URL, init: RequestInit = {}): Promise<Response> {
  w.__ftInflight = (w.__ftInflight ?? 0) + 1;
  try { return await doFetch(input, init); } finally { w.__ftInflight = (w.__ftInflight ?? 1) - 1; }
}
async function doFetch(input: RequestInfo | URL, init: RequestInit): Promise<Response> {
  const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
  const method = (init.method ?? (input instanceof Request ? input.method : 'GET')).toUpperCase();
  if (!apiBase || !url.startsWith(apiBase)) return realFetch(input, init);
  const p = parse(url);
  if (!p.table && !p.rpc && !p.storage) return realFetch(input, init);   // sign-in etc. untouched
  const isRead = method === 'GET' && (p.table || p.storage) || (method === 'POST' && p.rpc && READ_RPCS.has(p.rpc));
  const bodyText = typeof init.body === 'string' ? init.body : '';
  const key = isRead ? `${method} ${url}${method === 'POST' ? ' ' + bodyText : ''}` : '';
  const hdr = headersOf(init.headers);

  // Reads: network first, saved copy when there's no signal.
  if (isRead) {
    try {
      const res = await realFetch(input, init);
      if (res.ok) {
        const clone = res.clone();
        const type = res.headers.get('content-type') ?? '';
        const body = p.storage ? await clone.blob() : await clone.text();
        void idb.put('cache', { body, type, status: res.status, at: Date.now() } satisfies Cached, key).catch(() => {});
        if (!status.online) set({ online: true });
      }
      return res;
    } catch (e) {
      if (!isNetErr(e)) throw e;
      set({ online: false });
      if (p.storage) {   // a photo still waiting to upload
        const q = (await idb.all<OutItem>('outbox')).find((o) => o.method !== 'GET' && parse(o.url).storage?.path === p.storage!.path);
        if (q?.body instanceof ArrayBuffer) return new Response(q.body, { status: 200, headers: { 'content-type': q.headers['content-type'] ?? 'application/octet-stream' } });
      }
      const c = await idb.get<Cached>('cache', key).catch(() => undefined);
      if (c) return new Response(c.body, { status: c.status, headers: { 'content-type': c.type, 'x-ft-offline': '1' } });
      return offlineError("You're offline and this hasn't been saved on this device yet. Open it once with signal (or use “Get ready for offline” on the job).");
    }
  }

  const queueable = (p.table && FIELD_TABLES.has(p.table) && ['POST', 'PATCH'].includes(method)) || (p.storage && method === 'POST')
    || (p.rpc && CLOCK_RPCS.has(p.rpc) && method === 'POST');
  if (!queueable) {
    try { return await realFetch(input, init); } catch (e) {
      if (!isNetErr(e)) throw e;
      set({ online: false });
      return offlineError("You're offline. This step needs a connection — your field results are kept on this device and will sync.");
    }
  }

  // Field writes. If earlier changes are still waiting, queue behind them so the order is kept.
  let body: string | ArrayBuffer | null = bodyText || null;
  if (init.body instanceof ArrayBuffer) body = init.body;
  else if (init.body instanceof Blob) body = await init.body.arrayBuffer();
  else if (ArrayBuffer.isView(init.body)) body = (init.body as Uint8Array).slice().buffer;
  if (p.table && method === 'POST' && typeof body === 'string') body = withIds(body);   // so later edits can find the row
  const sendInit: RequestInit = body !== bodyText && body !== null ? { ...init, body } : init;
  if (!status.pending) {
    try {
      const res = await realFetch(url, sendInit);
      if (!status.online) set({ online: true });
      return res;
    } catch (e) {
      if (!isNetErr(e)) throw e;
      set({ online: false });
    }
  }
  const at = new Date().toISOString();
  if (p.rpc && typeof body === 'string') {   // clock tap: the device time is the time of the tap
    try { const b = JSON.parse(body); if (!b.p_at) b.p_at = at; body = JSON.stringify(b); } catch { /* */ }
  }
  const item: OutItem = { at, method, url, headers: hdr, body, label: describe(p, method, body) };
  await idb.put('outbox', item);
  if (p.rpc) await patchClock(p.rpc, body as string, at); else await patchCache(p, method, body);
  await refreshCounts();
  return synthetic(p, method, body, hdr);
}

function withIds(body: string) {
  try {
    const v = JSON.parse(body);
    const add = (r: Record<string, unknown>) => (r.id ? r : { id: crypto.randomUUID(), ...r });
    return JSON.stringify(Array.isArray(v) ? v.map(add) : add(v));
  } catch { return body; }
}

function describe(p: ReturnType<typeof parse>, method: string, body: unknown) {
  if (p.storage) return 'Photo / file upload';
  if (p.rpc === 'start_activity_at') { let a = ''; try { a = String(JSON.parse(String(body)).p_activity).replace('_', ' '); } catch { /* */ } return `Timesheet: started ${a}`; }
  if (p.rpc === 'stop_activity_at') return 'Timesheet: stopped the clock';
  const what = ({ worksheet_rows: 'result row', worksheets: 'worksheet details', worksheet_equipment: 'equipment', worksheet_consumables: 'consumable', attachments: 'photo details' } as Record<string, string>)[p.table!] ?? p.table!;
  let n = 1; try { const v = JSON.parse(String(body)); if (Array.isArray(v)) n = v.length; } catch { /* */ }
  return `${method === 'POST' ? 'Added' : 'Changed'} ${n > 1 ? `${n} ${what}s` : what}`;
}

function synthetic(p: ReturnType<typeof parse>, method: string, body: unknown, h: Record<string, string>) {
  if (p.rpc) return p.rpc === 'start_activity_at' ? json(crypto.randomUUID()) : new Response(null, { status: 204 });
  if (p.storage) return json({ Key: `${p.storage.bucket}/${p.storage.path}`, Id: p.storage.path }, 200);
  const rep = (h['prefer'] ?? '').includes('return=representation');
  if (!rep) return new Response(null, { status: method === 'POST' ? 201 : 204 });
  let rows: unknown = []; try { rows = JSON.parse(String(body)); } catch { /* */ }
  const arr = Array.isArray(rows) ? rows : [rows];
  return (h['accept'] ?? '').includes('vnd.pgrst.object') ? json(arr[0] ?? null, method === 'POST' ? 201 : 200) : json(arr, method === 'POST' ? 201 : 200);
}

/** Make saved lists show an offline change straight away. */
async function patchCache(p: ReturnType<typeof parse>, method: string, body: unknown) {
  if (!p.table || typeof body !== 'string') return;
  let v: unknown; try { v = JSON.parse(body); } catch { return; }
  const keys = (await idb.keys('cache')).map(String).filter((k) => k.startsWith('GET ') && parse(k.slice(4)).table === p.table);
  const filtersOf = (u: URL) => [...u.searchParams].filter(([k, val]) => !['select', 'order', 'limit', 'offset'].includes(k) && /^(eq|is)\./.test(val));
  const matches = (row: Record<string, unknown>, f: [string, string][]) => f.every(([k, val]) =>
    val.startsWith('eq.') ? String(row[k]) === val.slice(3) : val === 'is.null' ? row[k] == null : true);
  for (const k of keys) {
    const c = await idb.get<Cached>('cache', k); if (!c || typeof c.body !== 'string') continue;
    let data: unknown; try { data = JSON.parse(c.body); } catch { continue; }
    const f = filtersOf(new URL(k.slice(4)));
    let changed = false;
    if (method === 'PATCH') {
      const target = new URL(p.u.href).searchParams.get('id')?.replace(/^eq\./, '');
      const fix = (r: Record<string, unknown>) => (r && r.id === target ? (changed = true, { ...r, ...(v as object) }) : r);
      if (Array.isArray(data)) data = data.map(fix).filter((r) => !(r.id === target && !matches(r, f)));
      else if (data && typeof data === 'object') data = fix(data as Record<string, unknown>);
    } else if (method === 'POST' && APPEND_TABLES.has(p.table) && Array.isArray(data)) {
      const add = (Array.isArray(v) ? v : [v]).filter((r) => matches(r as Record<string, unknown>, f))
        .map((r) => ({ voided_at: null, created_at: new Date().toISOString(), ...(r as object), _offline: true }));
      if (add.length) { data = [...data, ...add]; changed = true; }
    }
    if (changed) await idb.put('cache', { ...c, body: JSON.stringify(data) }, k);
  }
}

/** Show a clock tap made offline in the saved timesheet lists: close what's running, add the new entry. */
async function patchClock(rpc: string, body: string, at: string) {
  let b: { p_activity?: string; p_job?: string | null; p_notes?: string | null; p_at?: string } = {};
  try { b = JSON.parse(body); } catch { return; }
  const when = b.p_at ?? at;
  const keys = (await idb.keys('cache')).map(String).filter((k) => k.startsWith('GET ') && parse(k.slice(4)).table === 'time_entries');
  for (const k of keys) {
    const c = await idb.get<Cached>('cache', k); if (!c || typeof c.body !== 'string') continue;
    let data: Record<string, unknown>[]; try { data = JSON.parse(c.body); } catch { continue; }
    if (!Array.isArray(data)) continue;
    const u = new URL(k.slice(4));
    const runningOnly = u.searchParams.get('ended_at') === 'is.null';
    const member = u.searchParams.get('member_id')?.replace(/^eq\./, '');
    data = data.map((r) => (r.ended_at == null ? { ...r, ended_at: when } : r));
    if (runningOnly) data = data.filter((r) => r.ended_at == null);
    if (rpc === 'start_activity_at' && member) {
      data.push({ id: crypto.randomUUID(), member_id: member, activity: b.p_activity, job_id: b.p_job ?? null, notes: b.p_notes ?? null,
        started_at: when, ended_at: null, status: 'open', source: 'timer', voided_at: null, _offline: true });
    }
    await idb.put('cache', { ...c, body: JSON.stringify(data) }, k);
  }
}

// --- Sending the outbox ---------------------------------------------------------------------------------------
let flushing: Promise<void> | null = null;
export function flush() {
  if (!flushing) flushing = doFlush().finally(() => { flushing = null; });
  return flushing;
}
async function doFlush() {
  let items: OutItem[];
  try { items = await idb.all<OutItem>('outbox'); } catch { return; }
  if (!items.length) return;
  set({ syncing: true });
  let sent = 0;
  try {
    const token = await getToken();
    for (const it of items) {
      const headers: Record<string, string> = { ...it.headers, 'x-ft-recorded-at': it.at };
      if (token) headers['authorization'] = `Bearer ${token}`;
      let res: Response;
      try { res = await realFetch(it.url, { method: it.method, headers, body: it.body }); } catch { set({ online: false }); break; }
      set({ online: true });
      if (res.status === 401) break;                          // signed out — wait for sign-in
      // Already there (sent before but the reply was lost) counts as sent.
      const dup = res.status === 409 && (await res.clone().json().catch(() => ({}))).code === '23505';
      if (res.ok || dup) { await idb.del('outbox', it.seq!); sent++; continue; }
      let msg = `${res.status}`; try { const b = await res.json(); msg = b.message ?? b.error ?? msg; } catch { /* */ }
      await idb.put('failed', { ...it, error: msg });
      await idb.del('outbox', it.seq!);
    }
  } finally {
    await refreshCounts();
    set({ syncing: false, lastSync: sent ? Date.now() : status.lastSync });
    if (sent) window.dispatchEvent(new Event('ft-synced'));
  }
}

/** Put a refused item back in the outbox (after fixing the cause) or discard it. */
export async function retryFailed(seq: number) {
  const it = await idb.get<OutItem>('failed', seq); if (!it) return;
  const { seq: _s, error: _e, ...rest } = it; void _s; void _e;
  await idb.put('outbox', rest); await idb.del('failed', seq); await refreshCounts(); void flush();
}
export async function discardFailed(seq: number) { await idb.del('failed', seq); await refreshCounts(); }

/** Remove everything saved on this device (sign-out on a shared device). Refuses while changes wait to send. */
export async function clearOffline() {
  if ((await idb.keys('outbox')).length) throw new Error('Changes are still waiting to sync from this device.');
  await tx('cache', 'readwrite', (o) => o.clear());
}

/** Open each page of a job in the background so it is all saved on the device. */
export async function prepareJob(paths: string[], onStep: (done: number, total: number) => void) {
  let done = 0;
  for (const path of paths) {
    await new Promise<void>((ok) => {
      const f = document.createElement('iframe');
      f.style.cssText = 'position:absolute;width:1024px;height:800px;left:-5000px;top:0;visibility:hidden';
      f.src = path;
      // Done when nothing has been loading for 1.5 s (max 20 s per page).
      let idle = 0, poll: ReturnType<typeof setInterval>;
      const finish = () => { clearInterval(poll); clearTimeout(cap); f.remove(); ok(); };
      const cap = setTimeout(finish, 20_000);
      f.onload = () => {
        poll = setInterval(() => {
          const n = (f.contentWindow as unknown as { __ftInflight?: number } | null)?.__ftInflight;
          idle = n === 0 ? idle + 250 : 0;
          if (idle >= 1500) finish();
        }, 250);
      };
      document.body.appendChild(f);
    });
    onStep(++done, paths.length);
  }
}
