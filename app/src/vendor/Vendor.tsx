// DS Technical vendor console: customers (hosted accounts), licence keys for self-hosted / Windows installs,
// sales enquiries and a log of what was done. Only vendor admins can open it (checked on the server too).
import { useState } from 'react';
import { supabase, MODULES, type ModuleKey } from '../lib/supabase';
import { useSession } from '../lib/session';
import { useLoad, friendlyError } from '../lib/data';
import { fmtDate, fmtDateTime, today } from '../lib/format';
import { sendInvite } from '../lib/invite';
import { verifyLicence } from '../lib/licence';
import { Badge, Empty, ErrorNote, Field, Modal, PageHeader, Tabs } from '../components/ui';

interface Customer {
  id: string; name: string; created_at: string; is_demo: boolean; setup_done: boolean; admin_email: string | null; admin_member: string | null;
  admin_signed_in: boolean; members: number; signed_in: number; last_activity: string | null;
  modules: Record<string, { active: boolean; valid_until: string | null; seats: number | null }>;
}
const addYears = (d: string, n: number) => { const x = new Date(`${d}T12:00:00`); x.setFullYear(x.getFullYear() + n); return x.toISOString().slice(0, 10); };
const addDaysISO = (d: string, n: number) => { const x = new Date(`${d}T12:00:00`); x.setDate(x.getDate() + n); return x.toISOString().slice(0, 10); };

export default function Vendor({ standalone = false }: { standalone?: boolean }) {
  const [tab, setTab] = useState<'customers' | 'licences' | 'enquiries' | 'log'>('customers');
  const { signOut } = useSession();
  const body = (
    <section className="vendor">
      <PageHeader title="Vendor console" sub="DS Technical — customers, licence keys and enquiries" />
      <div className="tabbar"><Tabs value={tab} onChange={setTab} tabs={[{ key: 'customers', label: 'Customers' }, { key: 'licences', label: 'Licence keys' },
        { key: 'enquiries', label: 'Enquiries' }, { key: 'log', label: 'Log' }]} /></div>
      {tab === 'customers' && <Customers />}
      {tab === 'licences' && <Licences />}
      {tab === 'enquiries' && <Enquiries />}
      {tab === 'log' && <Log />}
    </section>
  );
  if (!standalone) return body;
  return (
    <div className="vendor-standalone">
      <header className="topbar"><div className="brand"><span className="mark">◆</span> Fieldtrace</div><div className="company">DS Technical</div>
        <button className="ghost" onClick={() => void signOut()}>Sign out</button></header>
      <main className="content">{body}</main>
    </div>
  );
}

// ── Customers ──────────────────────────────────────────────────────────────────────────────────────
function Customers() {
  const list = useLoad(() => supabase.rpc('vendor_companies'), []);
  const [modal, setModal] = useState<null | 'new' | Customer>(null);
  const [msg, setMsg] = useState<string | null>(null);
  const rows = (list.data ?? []) as Customer[];
  return (
    <div className="card">
      <div className="pagehead"><h3>Hosted customers</h3><button onClick={() => setModal('new')}>+ New customer</button></div>
      {msg && <p className="notice">{msg}</p>}
      <ErrorNote msg={list.error} />
      {rows.length === 0 ? <Empty>No companies yet.</Empty> : (
        <div className="tbl-wrap"><table className="tbl">
          <thead><tr><th>Company</th><th>Admin</th><th>People</th><th>Modules</th><th>Last activity</th></tr></thead>
          <tbody>{rows.map((c) => (
            <tr key={c.id} className="clickable" onClick={() => setModal(c)}>
              <td><strong>{c.name}</strong>{c.is_demo && <> <Badge tone="accent">demo</Badge></>}{!c.setup_done && !c.is_demo && <> <Badge tone="amber">setup not finished</Badge></>}
                <div className="muted small">since {fmtDate(c.created_at)}</div></td>
              <td>{c.admin_email ?? '—'}<div className="small">{c.admin_signed_in ? <span className="ok-text">signed in</span> : <span className="muted">not signed in yet</span>}</div></td>
              <td>{c.signed_in}/{c.members}</td>
              <td><ModuleChips m={c.modules} /></td>
              <td className="nowrap">{c.last_activity ? fmtDateTime(c.last_activity) : '—'}</td>
            </tr>))}</tbody>
        </table></div>)}
      {modal === 'new' && <NewCustomer onClose={() => setModal(null)} onDone={(m) => { setModal(null); setMsg(m); list.reload(); }} />}
      {modal && modal !== 'new' && <ManageCustomer c={modal} onClose={() => setModal(null)} onChanged={() => list.reload()} />}
    </div>
  );
}

function ModuleChips({ m }: { m: Customer['modules'] }) {
  return <div className="chips">{MODULES.map((x) => {
    const r = m[x.key];
    if (!r) return null;
    const expired = r.valid_until && r.valid_until < today();
    return <span key={x.key} className={`modchip ${!r.active ? 'off' : expired ? 'expired' : ''}`} title={r.valid_until ? `to ${fmtDate(r.valid_until)}` : 'no end date'}>
      {x.name}{r.valid_until && <small> · {expired ? 'expired' : fmtDate(r.valid_until)}</small>}</span>;
  })}</div>;
}

function NewCustomer({ onClose, onDone }: { onClose: () => void; onDone: (msg: string) => void }) {
  const [f, setF] = useState({ name: '', admin_name: '', admin_email: '', valid_until: addDaysISO(today(), 30), seats: '' });
  const [mods, setMods] = useState<ModuleKey[]>([]);
  const [invite, setInvite] = useState(true);
  const [err, setErr] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  async function create() {
    setBusy(true); setErr(null);
    const { data, error } = await supabase.rpc('vendor_create_company', { p_name: f.name, p_admin_email: f.admin_email, p_admin_name: f.admin_name,
      p_modules: mods, p_valid_until: f.valid_until || null, p_seats: f.seats ? Number(f.seats) : null });
    if (error) { setErr(friendlyError(error.message)); setBusy(false); return; }
    let note = `${f.name} created.`;
    if (invite) {
      try { const r = await sendInvite((data as { admin_member: string }).admin_member, true);
        note += r.status === 'exists' ? ` ${f.admin_email} already has an account — they can sign in now.` : ` Invite emailed to ${f.admin_email}.`;
        if (r.dev_link) note += ` (Local test link: ${r.dev_link})`;
      } catch (e) { note += ` The invite email didn't send (${(e as Error).message}) — use "Send invite" on the customer.`; }
    }
    onDone(note);
  }
  return (
    <Modal title="New hosted customer" onClose={onClose} footer={<><button className="ghost" onClick={onClose}>Cancel</button>
      <button disabled={busy || !f.name.trim() || !f.admin_name.trim() || !f.admin_email.trim()} onClick={create}>{busy ? 'Creating…' : 'Create account'}</button></>}>
      <p className="muted small">Creates the company with its admin. The admin gets an email to set a password, then runs the first-time setup.</p>
      <Field label="Company name"><input autoFocus value={f.name} onChange={(e) => setF({ ...f, name: e.target.value })} /></Field>
      <div className="grid2">
        <Field label="Admin name"><input value={f.admin_name} onChange={(e) => setF({ ...f, admin_name: e.target.value })} /></Field>
        <Field label="Admin email"><input type="email" value={f.admin_email} onChange={(e) => setF({ ...f, admin_email: e.target.value })} /></Field>
        <Field label="Paid / trial until" hint="Everything goes read-only after this date."><input type="date" value={f.valid_until} onChange={(e) => setF({ ...f, valid_until: e.target.value })} /></Field>
        <Field label="Seats (optional)"><input inputMode="numeric" value={f.seats} onChange={(e) => setF({ ...f, seats: e.target.value.replace(/\D/g, '') })} /></Field>
      </div>
      <ModulePick mods={mods} setMods={setMods} />
      <label className="chk"><input type="checkbox" checked={invite} onChange={(e) => setInvite(e.target.checked)} /> Email the admin an invite now</label>
      <ErrorNote msg={err} />
    </Modal>
  );
}

function ModulePick({ mods, setMods }: { mods: ModuleKey[]; setMods: (m: ModuleKey[]) => void }) {
  return (
    <fieldset className="modpick"><legend>Modules</legend>
      <label className="chk"><input type="checkbox" checked disabled /> Reports (base)</label>
      {MODULES.filter((m) => !m.base).map((m) => (
        <label key={m.key} className="chk"><input type="checkbox" checked={mods.includes(m.key)}
          onChange={(e) => setMods(e.target.checked ? [...mods, m.key] : mods.filter((x) => x !== m.key))} /> {m.name}</label>))}
    </fieldset>
  );
}

function ManageCustomer({ c, onClose, onChanged }: { c: Customer; onClose: () => void; onChanged: () => void }) {
  const [rows, setRows] = useState(() => MODULES.map((m) => ({ key: m.key, name: m.name, base: !!m.base,
    active: c.modules[m.key]?.active ?? !!m.base, valid_until: c.modules[m.key]?.valid_until ?? '', seats: c.modules[m.key]?.seats?.toString() ?? '' })));
  const [reason, setReason] = useState('');
  const [err, setErr] = useState<string | null>(null);
  const [note, setNote] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const changed = rows.filter((r) => {
    const o = c.modules[r.key];
    return (o?.active ?? r.base) !== r.active || (o?.valid_until ?? '') !== r.valid_until || (o?.seats?.toString() ?? '') !== r.seats;
  });
  const upd = (k: string, v: Partial<(typeof rows)[number]>) => setRows(rows.map((r) => (r.key === k ? { ...r, ...v } : r)));
  async function save() {
    setBusy(true); setErr(null);
    for (const r of changed) {
      const { error } = await supabase.rpc('vendor_set_module', { p_company: c.id, p_module: r.key, p_active: r.active,
        p_valid_until: r.valid_until || null, p_seats: r.seats ? Number(r.seats) : null, p_reason: reason });
      if (error) { setErr(friendlyError(error.message)); setBusy(false); return; }
    }
    setBusy(false); onChanged(); onClose();
  }
  async function invite() {
    setErr(null); setNote(null);
    try { const r = await sendInvite(c.admin_member!, true); setNote(r.status === 'exists' ? `${c.admin_email} already has an account.` : `Invite emailed to ${c.admin_email}.${r.dev_link ? ` (Local test link: ${r.dev_link})` : ''}`); onChanged(); }
    catch (e) { setErr((e as Error).message); }
  }
  return (
    <Modal title={c.name} onClose={onClose} footer={<><button className="ghost" onClick={onClose}>Close</button>
      <button disabled={busy || !changed.length || !reason.trim()} onClick={save}>Save {changed.length || ''} change{changed.length === 1 ? '' : 's'}</button></>}>
      <p className="muted small">Admin: {c.admin_email ?? '—'} · {c.signed_in}/{c.members} people signed in{c.last_activity && ` · last activity ${fmtDateTime(c.last_activity)}`}</p>
      {c.admin_member && !c.admin_signed_in && <p><button className="ghost small" onClick={invite}>Send invite to {c.admin_email}</button></p>}
      {note && <p className="notice">{note}</p>}
      <table className="tbl vmods">
        <thead><tr><th>Module</th><th>On</th><th>Until</th><th>Seats</th></tr></thead>
        <tbody>{rows.map((r) => (
          <tr key={r.key}>
            <td>{r.name}{r.base && <span className="muted small"> (base)</span>}</td>
            <td><input type="checkbox" checked={r.active} onChange={(e) => upd(r.key, { active: e.target.checked })} aria-label={`${r.name} on`} /></td>
            <td><input type="date" value={r.valid_until} onChange={(e) => upd(r.key, { valid_until: e.target.value })} aria-label={`${r.name} until`} /></td>
            <td><input inputMode="numeric" className="num" value={r.seats} onChange={(e) => upd(r.key, { seats: e.target.value.replace(/\D/g, '') })} aria-label={`${r.name} seats`} /></td>
          </tr>))}</tbody>
      </table>
      <div className="actions"><button className="ghost small" onClick={() => setRows(rows.map((r) => (r.active ? { ...r, valid_until: addYears(r.valid_until && r.valid_until > today() ? r.valid_until : today(), 1) } : r)))}>+1 year on active modules</button></div>
      <Field label="Reason (kept in the log)"><input value={reason} onChange={(e) => setReason(e.target.value)} placeholder='e.g. "Paid invoice INV-0042 to 31/12/2027", "Trial extended"' /></Field>
      <ErrorNote msg={err} />
    </Modal>
  );
}

// ── Licence keys ────────────────────────────────────────────────────────────────────────────────────
interface Issued { id: string; licence_id: string; company_name: string; deployment: string; modules: string[]; seats: number | null; valid_until: string; issued_at: string; token: string; notes: string | null; issued_by: string; created_at: string }

const b64u = (b: Uint8Array) => btoa(String.fromCharCode(...b)).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
function pemToDer(pem: string) {
  const b = atob(pem.replace(/-----[^-]+-----/g, '').replace(/\s+/g, ''));
  return Uint8Array.from(b, (c) => c.charCodeAt(0));
}

function Licences() {
  const list = useLoad(() => supabase.from('issued_licences').select('*').order('created_at', { ascending: false }), []);
  const [key, setKey] = useState<CryptoKey | null>(null);
  const [keyName, setKeyName] = useState('');
  const [f, setF] = useState({ company: '', deployment: 'self_hosted', valid_until: addYears(today(), 1), seats: '', notes: '' });
  const [mods, setMods] = useState<ModuleKey[]>([]);
  const [made, setMade] = useState<string | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  async function loadKey(file: File) {
    setErr(null);
    try {
      const k = await crypto.subtle.importKey('pkcs8', pemToDer(await file.text()), { name: 'Ed25519' }, false, ['sign']);
      setKey(k); setKeyName(file.name);
    } catch { setErr("That isn't the Fieldtrace signing key (licence-signing-key.pem), or this browser can't use it."); }
  }
  async function issue() {
    if (!key) return;
    setBusy(true); setErr(null); setMade(null);
    const payload = {
      licence_id: `FTL-${new Date().getFullYear()}-${crypto.randomUUID().slice(0, 8).toUpperCase()}`,
      company: f.company.trim(), deployment: f.deployment, modules: ['reports', ...mods],
      seats: f.seats ? Number(f.seats) : null, valid_until: f.valid_until, issued_at: today(),
    };
    const body = `FT1.${b64u(new TextEncoder().encode(JSON.stringify(payload)))}`;
    const sig = new Uint8Array(await crypto.subtle.sign({ name: 'Ed25519' }, key, new TextEncoder().encode(body)));
    const token = `${body}.${b64u(sig)}`;
    // The key must match the public key built into the app, or customers' installs would reject it.
    const check = await verifyLicence(token);
    if (!check.valid) { setErr(`Not issued: ${check.reason} Is this the right signing key?`); setBusy(false); return; }
    const { error } = await supabase.from('issued_licences').insert({ licence_id: payload.licence_id, company_name: payload.company, deployment: payload.deployment,
      modules: payload.modules, seats: payload.seats, valid_until: payload.valid_until, issued_at: payload.issued_at, token, notes: f.notes.trim() || null });
    setBusy(false);
    if (error) { setErr(friendlyError(error.message)); return; }
    setMade(token); list.reload();
  }
  function download(t: string, name: string) {
    const a = document.createElement('a'); a.href = URL.createObjectURL(new Blob([t + '\n'], { type: 'text/plain' }));
    a.download = `${name.replace(/[^A-Za-z0-9 _.-]/g, '')} licence.txt`; a.click();
  }
  const rows = (list.data ?? []) as Issued[];
  return (<>
    <div className="card">
      <h3>Issue a licence key</h3>
      <p className="muted small">For self-hosted and Windows installs. Your signing key is read in this browser tab only — it is never uploaded or saved. Hosted customers don't need keys (use Customers).</p>
      <div className="keyload">
        <label className="btn ghost small">{key ? `✓ ${keyName}` : 'Load signing key…'}<input type="file" accept=".pem,.key,.txt" hidden onChange={(e) => e.target.files?.[0] && loadKey(e.target.files[0])} /></label>
        {key && <button className="ghost small" onClick={() => { setKey(null); setKeyName(''); }}>Forget key</button>}
        <span className="muted small">Usually <code>%USERPROFILE%\.fieldtrace\licence-signing-key.pem</code></span>
      </div>
      <div className="grid2">
        <Field label="Company (as it should appear)"><input value={f.company} onChange={(e) => setF({ ...f, company: e.target.value })} /></Field>
        <Field label="Installation"><select value={f.deployment} onChange={(e) => setF({ ...f, deployment: e.target.value })}>
          <option value="self_hosted">Self-hosted (their server / Supabase)</option><option value="local">Windows app (local database)</option></select></Field>
        <Field label="Valid until"><input type="date" value={f.valid_until} onChange={(e) => setF({ ...f, valid_until: e.target.value })} /></Field>
        <Field label="Seats (optional)"><input inputMode="numeric" value={f.seats} onChange={(e) => setF({ ...f, seats: e.target.value.replace(/\D/g, '') })} /></Field>
      </div>
      <ModulePick mods={mods} setMods={setMods} />
      <Field label="Notes (only you see these)"><input value={f.notes} onChange={(e) => setF({ ...f, notes: e.target.value })} placeholder="e.g. Invoice INV-0051, renewal" /></Field>
      <button disabled={!key || busy || !f.company.trim() || !f.valid_until} onClick={issue}>{busy ? 'Signing…' : 'Issue key'}</button>
      <ErrorNote msg={err} />
      {made && <div className="keyout">
        <p className="ok-text">✓ Key issued and checked against the app's public key.</p>
        <textarea readOnly rows={4} value={made} onFocus={(e) => e.target.select()} />
        <div className="actions"><button className="ghost small" onClick={() => navigator.clipboard?.writeText(made)}>Copy</button>
          <button className="ghost small" onClick={() => download(made, f.company)}>Download .txt</button></div>
      </div>}
    </div>
    <div className="card">
      <h3>Issued keys</h3>
      {rows.length === 0 ? <Empty>None issued yet.</Empty> : (
        <div className="tbl-wrap"><table className="tbl">
          <thead><tr><th>Licence</th><th>Company</th><th>Install</th><th>Modules</th><th>Until</th><th></th></tr></thead>
          <tbody>{rows.map((r) => (
            <tr key={r.id}>
              <td className="nowrap"><code>{r.licence_id}</code><div className="muted small">{fmtDate(r.issued_at)} · {r.issued_by}</div></td>
              <td>{r.company_name}{r.notes && <div className="muted small">{r.notes}</div>}</td>
              <td>{r.deployment === 'local' ? 'Windows' : 'Self-hosted'}</td>
              <td className="small">{r.modules.join(', ')}{r.seats && ` · ${r.seats} seats`}</td>
              <td className="nowrap">{r.valid_until < today() ? <Badge tone="bad">expired {fmtDate(r.valid_until)}</Badge> : fmtDate(r.valid_until)}</td>
              <td><button className="ghost small" onClick={() => download(r.token, r.company_name)}>Key</button></td>
            </tr>))}</tbody>
        </table></div>)}
    </div>
  </>);
}

// ── Enquiries ───────────────────────────────────────────────────────────────────────────────────────
interface Enq { id: string; created_at: string; name: string; company: string | null; email: string; phone: string | null; team_size: string | null; hosting: string; modules: string[]; message: string | null; status: string; note: string | null }
const ENQ_BADGE: Record<string, 'accent' | 'amber' | 'ok' | 'neutral'> = { new: 'accent', contacted: 'amber', won: 'ok', closed: 'neutral' };

function Enquiries() {
  const list = useLoad(() => supabase.from('sales_enquiries').select('*').order('created_at', { ascending: false }), []);
  const rows = (list.data ?? []) as Enq[];
  async function set(id: string, v: Partial<Enq>) { await supabase.from('sales_enquiries').update(v).eq('id', id); list.reload(); }
  return (
    <div className="card">
      <h3>Enquiries from the sales page</h3>
      {rows.length === 0 ? <Empty>No enquiries yet.</Empty> : (
        <ul className="plain enq">{rows.map((e) => (
          <li key={e.id} className={`enq-item ${e.status}`}>
            <div className="enq-head"><strong>{e.name}</strong>{e.company && ` · ${e.company}`} <Badge tone={ENQ_BADGE[e.status]}>{e.status}</Badge>
              <span className="grow" /><span className="muted small">{fmtDateTime(e.created_at)}</span></div>
            <div className="small"><a href={`mailto:${e.email}`}>{e.email}</a>{e.phone && <> · <a href={`tel:${e.phone}`}>{e.phone}</a></>}
              {e.team_size && ` · ${e.team_size} techs`} · {({ hosted: 'Hosted', self_hosted: 'Own server', local: 'Windows app', unsure: 'Hosting not sure' } as Record<string, string>)[e.hosting]}
              {e.modules.length > 0 && ` · ${e.modules.join(', ')}`}</div>
            {e.message && <p className="pre">{e.message}</p>}
            <div className="actions">
              <select value={e.status} onChange={(x) => set(e.id, { status: x.target.value })} aria-label="Status">
                <option value="new">New</option><option value="contacted">Contacted</option><option value="won">Won</option><option value="closed">Closed</option></select>
              <input defaultValue={e.note ?? ''} placeholder="Note" onBlur={(x) => x.target.value !== (e.note ?? '') && set(e.id, { note: x.target.value || null })} />
            </div>
          </li>))}</ul>)}
    </div>
  );
}

function Log() {
  const list = useLoad(() => supabase.from('vendor_log').select('*').order('id', { ascending: false }).limit(200), []);
  const rows = (list.data ?? []) as { id: number; at: string; by_email: string; action: string; detail: Record<string, unknown> }[];
  const say = (r: (typeof rows)[number]) => {
    const d = r.detail ?? {};
    if (r.action === 'create_company') return `Created ${d.name} (admin ${d.admin}, modules ${((d.modules as string[]) ?? []).join(', ') || 'base only'}, until ${d.valid_until ?? '—'})`;
    if (r.action === 'set_module') return `${d.module}: ${d.active ? 'on' : 'off'}${d.valid_until ? ` until ${fmtDate(String(d.valid_until))}` : ''}${d.seats ? `, ${d.seats} seats` : ''} — ${d.reason}`;
    if (r.action === 'invite') return `Invite emailed to ${d.email}`;
    return r.action;
  };
  return (
    <div className="card"><h3>What's been done</h3>
      {rows.length === 0 ? <Empty>Nothing yet.</Empty> : <ul className="history">{rows.map((r) => (
        <li key={r.id}><span className="muted small">{fmtDateTime(r.at)}</span> <strong>{r.by_email}</strong> {say(r)}</li>))}</ul>}
    </div>
  );
}
