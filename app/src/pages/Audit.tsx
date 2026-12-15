import { useState } from 'react';
import { supabase } from '../lib/supabase';
import { useSession } from '../lib/session';
import { useLoad } from '../lib/data';
import { fmtDateTime } from '../lib/format';
import { Badge, Empty, ErrorNote, Modal, PageHeader } from '../components/ui';

interface Entry { id: number; table_name: string; record_id: string; action: string; changed_fields: string[] | null; old_row: Record<string, unknown> | null; new_row: Record<string, unknown>; reason: string | null; at: string; user_name: string | null; app_version: string | null; recorded_at?: string | null }

const TABLES: Record<string, string> = {
  jobs: 'Jobs', job_members: 'Job team', clients: 'Clients', sites: 'Sites', company_members: 'People', qualifications: 'Qualifications',
  vocs: 'VoCs', eye_tests: 'Eye tests', authorisation_overrides: 'Suspensions', equipment: 'Equipment', calibrations: 'Calibrations',
  equipment_assignments: 'Equipment assignments', consumables: 'Consumables', companies: 'Company', licences: 'Licences',
};
const PAGE = 100;

// Internal record of every change. For the company and its auditors, never for clients.
export default function Audit() {
  const { current, hasRole } = useSession();
  const cid = current!.company_id;
  const [table, setTable] = useState('');
  const [before, setBefore] = useState<number | null>(null);
  const [open, setOpen] = useState<Entry | null>(null);
  const [check, setCheck] = useState<null | { ok: boolean; entries: number; broken_at: number | null }>(null);
  const [checkErr, setCheckErr] = useState<string | null>(null);

  const rows = useLoad(() => {
    let q = supabase.from('audit_entries').select('id, table_name, record_id, action, changed_fields, old_row, new_row, reason, at, user_name, app_version, recorded_at')
      .eq('company_id', cid).order('id', { ascending: false }).limit(PAGE);
    if (table) q = q.eq('table_name', table);
    if (before) q = q.lt('id', before);
    return q;
  }, [cid, table, before]);
  const list = (rows.data ?? []) as Entry[];
  // Turn ids in the history into names people recognise.
  const lookups = useLoad(async () => {
    const [m, j, c, s] = await Promise.all([
      supabase.from('company_members').select('id, full_name').eq('company_id', cid),
      supabase.from('jobs').select('id, job_number').eq('company_id', cid),
      supabase.from('clients').select('id, name').eq('company_id', cid),
      supabase.from('sites').select('id, name').eq('company_id', cid),
    ]);
    const map: Record<string, string> = {};
    for (const r of (m.data ?? []) as { id: string; full_name: string }[]) map[r.id] = r.full_name;
    for (const r of (j.data ?? []) as { id: string; job_number: string }[]) map[r.id] = r.job_number;
    for (const r of (c.data ?? []) as { id: string; name: string }[]) map[r.id] = r.name;
    for (const r of (s.data ?? []) as { id: string; name: string }[]) map[r.id] = r.name;
    return { data: map, error: null };
  }, [cid, list.length]);
  const names = (lookups.data ?? {}) as Record<string, string>;
  const label = (e: Entry) => String(e.new_row.job_number ?? e.new_row.full_name ?? e.new_row.name ?? e.new_row.title
    ?? (e.table_name === 'job_members' ? `${names[e.new_row.member_id as string] ?? ''} on ${names[e.new_row.job_id as string] ?? 'job'}` : null)
    ?? (e.new_row.member_id ? `${names[e.new_row.member_id as string] ?? ''} ${e.new_row.method_code ?? ''}`.trim() : null)
    ?? e.new_row.serial_no ?? e.new_row.licence_id ?? e.record_id.slice(0, 8));
  const show = (k: string, v: unknown) => {
    if (v === null || v === undefined || v === '') return '—';
    if (typeof v === 'string' && names[v]) return names[v];
    if (k === 'id' || k.endsWith('_id')) return names[String(v)] ?? String(v).slice(0, 8);
    return typeof v === 'object' ? JSON.stringify(v) : String(v);
  };

  async function verify() {
    setCheckErr(null);
    const { data, error } = await supabase.rpc('verify_audit_chain', { p_company: cid });
    if (error) setCheckErr(error.message); else setCheck((data as typeof check[])[0] ?? null);
  }

  return (
    <section>
      <PageHeader title="Audit trail" sub="Every change by every user, with the reason where one was given. Internal to your company — never shown on client reports."
        actions={hasRole('admin', 'manager', 'reviewer') && <button className="ghost" onClick={verify}>Check integrity</button>} />
      {check && (check.ok
        ? <p className="card okline">✔ Audit trail intact — all {check.entries} entries check out against their chained fingerprints.</p>
        : <p className="card badline">✖ The audit trail has been altered outside Fieldtrace at entry {check.broken_at}. Contact DS Technical support.</p>)}
      <ErrorNote msg={checkErr} />
      <div className="toolbar">
        <select value={table} onChange={(e) => { setTable(e.target.value); setBefore(null); }}>
          <option value="">All records</option>{Object.entries(TABLES).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
        </select>
      </div>
      {!rows.loading && list.length === 0 && <Empty>No entries.</Empty>}
      <table className="tbl audit">
        <thead><tr><th>When</th><th>Who</th><th>Record</th><th>What</th><th>Reason</th></tr></thead>
        <tbody>
          {list.map((e) => (
            <tr key={e.id} onClick={() => setOpen(e)} className="clickable">
              <td className="nowrap">{fmtDateTime(e.at)}{e.recorded_at && <div className="muted small">made offline {fmtDateTime(e.recorded_at)}</div>}</td>
              <td>{e.user_name ?? <span className="muted">System</span>}</td>
              <td>{TABLES[e.table_name] ?? e.table_name}<div className="muted small">{label(e)}</div></td>
              <td><Badge tone={e.action === 'INSERT' ? 'ok' : e.action === 'VOID' ? 'bad' : 'amber'}>{e.action === 'INSERT' ? 'Created' : e.action === 'VOID' ? 'Voided' : 'Changed'}</Badge>
                {e.changed_fields && <div className="muted small">{e.changed_fields.filter((f) => f !== 'updated_at').join(', ')}</div>}</td>
              <td>{e.reason ?? ''}</td>
            </tr>
          ))}
        </tbody>
      </table>
      {list.length === PAGE && <button className="ghost" onClick={() => setBefore(list[list.length - 1].id)}>Older entries</button>}
      {before && <button className="ghost" onClick={() => setBefore(null)}>Back to newest</button>}

      {open && (
        <Modal title={`${TABLES[open.table_name] ?? open.table_name} — ${label(open)}`} onClose={() => setOpen(null)}>
          <p className="muted small">{fmtDateTime(open.at)} · {open.user_name ?? 'System'} · entry #{open.id}{open.app_version && ` · app ${open.app_version}`}{open.recorded_at && ` · made offline on the device at ${fmtDateTime(open.recorded_at)}, received ${fmtDateTime(open.at)}`}</p>
          {open.reason && <p><strong>Reason:</strong> {open.reason}</p>}
          <table className="tbl diff">
            <thead><tr><th>Field</th><th>Before</th><th>After</th></tr></thead>
            <tbody>
              {Object.keys(open.new_row)
                .filter((k) => open.action === 'INSERT' ? open.new_row[k] !== null && open.new_row[k] !== '' : (open.changed_fields ?? []).includes(k))
                .filter((k) => !['id', 'company_id', 'updated_at', 'created_at'].includes(k)).map((k) => (
                <tr key={k}><td>{k.replace(/_id$/, '').replace(/_/g, ' ')}</td><td className="old">{show(k, open.old_row?.[k])}</td><td className="new">{show(k, open.new_row[k])}</td></tr>
              ))}
            </tbody>
          </table>
        </Modal>
      )}
    </section>
  );
}

