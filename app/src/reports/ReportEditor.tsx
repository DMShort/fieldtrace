import { useEffect, useMemo, useRef, useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import { supabase } from '../lib/supabase';
import { useSession } from '../lib/session';
import { useLoad, friendlyError, voidRecord } from '../lib/data';
import { fmtDate } from '../lib/format';
import { Badge, Empty, ErrorNote, Field, Modal, PageHeader } from '../components/ui';
import { nextLocations, num, parsePaste, readingStatus, templateFor, type ReportTemplate } from './templates';
import type { Reading, Report, ReportEquipment } from './types';
import { ReportStatusBadge } from './Reports';
import Workflow from './Workflow';

export default function ReportEditor() {
  const { id } = useParams();
  const { current } = useSession();
  const report = useLoad(() => supabase.from('reports')
    .select('*, job:jobs(job_number, title, client_id, site_id, client:clients(name), site:sites(name)), technician:company_members!technician_id(full_name), reviewer:company_members!reviewer_id(full_name)')
    .eq('id', id!).maybeSingle(), [id]);
  const readings = useLoad(() => supabase.from('report_readings').select('*').eq('report_id', id!).is('voided_at', null).order('seq'), [id]);
  const equipment = useLoad(() => supabase.from('report_equipment').select('*, equipment:equipment(category, make, model, serial_no, asset_no)').eq('report_id', id!).is('voided_at', null).order('created_at'), [id]);
  const [tick, setTick] = useState(0); // bumps the sign-check panel after edits
  const r = report.data as Report | null;

  if (report.loading && !r) return <p className="muted">Loading…</p>;
  if (!r) return <Empty>Report not found. <Link to="/reports">Back to reports</Link></Empty>;
  const t = templateFor(r.template);
  const locked = !!r.locked_at || !!r.voided_at;
  const changed = () => setTick((x) => x + 1);
  const reloadAll = () => { report.reload(); readings.reload(); equipment.reload(); changed(); };

  return (
    <section className="report-editor">
      <p className="crumbs"><Link to="/reports">Reports</Link> › <Link to={`/jobs/${r.job_id}`}>{r.job?.job_number}</Link> ›</p>
      <PageHeader title={`${r.report_number} — ${r.title}`}
        sub={<>{t.name} · {r.job?.client?.name}{r.job?.site && ` · ${r.job.site.name}`} <ReportStatusBadge s={r.status} rev={r.revision} /></>} />

      <Workflow report={r} tick={tick} onChange={reloadAll} />

      {locked && r.status !== 'issued' && <p className="banner">Signed by {r.technician?.full_name} on {fmtDate(r.technician_signed_at)} — locked. A reviewer can return it to draft if changes are needed.</p>}
      {r.status === 'issued' && <p className="banner">Issued. To change it, open a new revision; the issued copy stays exactly as sent.</p>}

      <HeaderForm report={r} template={t} locked={locked} onSaved={() => { report.reload(); changed(); }} />
      <EquipmentPanel report={r} rows={(equipment.data ?? []) as ReportEquipment[]} locked={locked} companyId={current!.company_id} onChange={() => { equipment.reload(); changed(); }} />
      <ReadingsGrid report={r} rows={(readings.data ?? []) as Reading[]} locked={locked} onChange={() => { readings.reload(); changed(); }} />
    </section>
  );
}

// Header fields --------------------------------------------------------------------------

function HeaderForm({ report, template, locked, onSaved }: { report: Report; template: ReportTemplate; locked: boolean; onSaved: () => void }) {
  const [c, setC] = useState<Record<string, unknown>>(report.content ?? {});
  const [title, setTitle] = useState(report.title);
  const [err, setErr] = useState<string | null>(null);
  const [saved, setSaved] = useState<string | null>(null);
  useEffect(() => { setC(report.content ?? {}); setTitle(report.title); }, [report.id, report.updated_at]); // eslint-disable-line react-hooks/exhaustive-deps
  const sections = [...new Set(template.fields.map((f) => f.section))];

  async function save(next: Record<string, unknown>, nextTitle = title) {
    if (locked) return;
    if (JSON.stringify(next) === JSON.stringify(report.content) && nextTitle === report.title) return;
    const { error } = await supabase.from('reports').update({ content: next, title: nextTitle.trim() || report.title }).eq('id', report.id);
    if (error) setErr(friendlyError(error.message)); else { setErr(null); setSaved(new Date().toLocaleTimeString('en-AU', { hour: '2-digit', minute: '2-digit' })); onSaved(); }
  }
  const set = (k: string, v: unknown) => setC((x) => ({ ...x, [k]: v }));

  return (
    <div className="card">
      <div className="pagehead"><h3>Report details</h3>{saved && <span className="muted small">Saved {saved}</span>}</div>
      <Field label="Report title"><input value={title} disabled={locked} onChange={(e) => setTitle(e.target.value)} onBlur={() => save(c, title)} /></Field>
      {sections.map((s) => (
        <fieldset key={s} className="fs">
          <legend>{s}</legend>
          <div className="grid3">
            {template.fields.filter((f) => f.section === s).map((f) => {
              const v = c[f.key] ?? '';
              const common = { disabled: locked, onBlur: () => save(c), placeholder: f.placeholder };
              return (
                <div key={f.key} className={f.wide ? 'span3' : ''}>
                  <Field label={f.unit ? `${f.label} (${f.unit})` : f.label}>
                    {f.type === 'textarea' ? <textarea rows={3} value={String(v)} onChange={(e) => set(f.key, e.target.value)} {...common} />
                      : f.type === 'select' ? <select value={String(v)} onChange={(e) => { const n = { ...c, [f.key]: e.target.value }; setC(n); save(n); }} disabled={locked}>
                          <option value="">—</option>{f.options!.map((o) => <option key={o}>{o}</option>)}</select>
                      : <input type={f.type === 'date' ? 'date' : 'text'} inputMode={f.type === 'number' ? 'decimal' : undefined} value={String(v)}
                          onChange={(e) => set(f.key, f.type === 'number' ? e.target.value.replace(',', '.') : e.target.value)} {...common} />}
                  </Field>
                </div>
              );
            })}
          </div>
        </fieldset>
      ))}
      <ErrorNote msg={err} />
    </div>
  );
}

// Equipment ------------------------------------------------------------------------------

interface EqOption { id: string; category: string; make: string | null; model: string | null; serial_no: string; asset_no: string | null; usable: boolean; cal_due_on: string | null; held_by: string | null; method_codes: string[] }

function EquipmentPanel({ report, rows, locked, companyId, onChange }: { report: Report; rows: ReportEquipment[]; locked: boolean; companyId: string; onChange: () => void }) {
  const { hasModule, current } = useSession();
  const [open, setOpen] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const [text, setText] = useState('');
  const registered = hasModule('equipment');
  const opts = useLoad(() => registered
    ? supabase.from('equipment_status_now').select('id, category, make, model, serial_no, asset_no, usable, cal_due_on, held_by, method_codes').eq('company_id', companyId).is('voided_at', null).order('category')
    : Promise.resolve({ data: [], error: null }), [companyId, registered]);
  const used = new Set(rows.map((x) => x.equipment_id));
  const list = ((opts.data ?? []) as EqOption[]).filter((o) => !used.has(o.id))
    .sort((a, b) => Number(b.held_by === current!.id) - Number(a.held_by === current!.id) || Number(b.method_codes.includes(report.method_code)) - Number(a.method_codes.includes(report.method_code)));

  async function add(equipment_id: string | null, description: string | null) {
    const { error } = await supabase.from('report_equipment').insert({ company_id: companyId, report_id: report.id, equipment_id, description });
    if (error) setErr(friendlyError(error.message)); else { setErr(null); setText(''); onChange(); }
  }
  async function remove(rowId: string) {
    const { error } = await voidRecord('report_equipment', rowId, 'Removed while drafting');
    if (error) setErr(friendlyError(error.message)); else onChange();
  }
  const label = (e: ReportEquipment) => {
    const s = (e.snapshot ?? e.equipment) as Record<string, string | null> | null;
    return s ? `${s.category} — ${[s.make, s.model].filter(Boolean).join(' ')} S/N ${s.serial_no}${s.asset_no ? ` (${s.asset_no})` : ''}` : e.description;
  };

  return (
    <div className="card">
      <div className="pagehead"><h3>Equipment used</h3>{!locked && registered && <button className="ghost small" onClick={() => setOpen(true)}>+ Add equipment</button>}</div>
      {rows.length === 0 && <p className="muted">None listed yet.</p>}
      <ul className="plain">{rows.map((e) => (
        <li key={e.id} className="line"><span>{label(e)}{e.snapshot?.cal_due_on ? <span className="muted small"> · cal due {fmtDate(String(e.snapshot.cal_due_on))}</span> : null}</span>
          {!locked && <button className="ghost small danger" onClick={() => remove(e.id)}>Remove</button>}</li>))}</ul>
      {!registered && !locked && (
        <div className="inline-add"><input value={text} onChange={(e) => setText(e.target.value)} placeholder="e.g. Thickness gauge, Make Model, S/N 1234, cal due 01/03/2027" />
          <button className="ghost" disabled={!text.trim()} onClick={() => add(null, text.trim())}>Add</button></div>
      )}
      <ErrorNote msg={err} />
      {open && (
        <Modal title="Add equipment" onClose={() => setOpen(false)}>
          <p className="muted small">Items assigned to you are listed first. Out-of-calibration or quarantined items can't be used.</p>
          <ul className="plain">{list.map((o) => (
            <li key={o.id} className="line">
              <span>{o.category} — {[o.make, o.model].filter(Boolean).join(' ')} <span className="muted small">S/N {o.serial_no}{o.asset_no && ` · ${o.asset_no}`}{o.held_by === current!.id && ' · assigned to you'}</span></span>
              {o.usable ? <button className="small" onClick={() => { add(o.id, null); setOpen(false); }}>Use</button>
                : <Badge tone="bad">{o.cal_due_on ? `Cal expired ${fmtDate(o.cal_due_on)}` : 'Not in service'}</Badge>}
            </li>))}</ul>
          {list.length === 0 && <p className="muted">No more equipment in the register.</p>}
        </Modal>
      )}
    </div>
  );
}

// Readings -------------------------------------------------------------------------------

function ReadingsGrid({ report, rows, locked, onChange }: { report: Report; rows: Reading[]; locked: boolean; onChange: () => void }) {
  const [err, setErr] = useState<string | null>(null);
  const [paste, setPaste] = useState(false);
  const [busy, setBusy] = useState(false);
  const nominal = num(report.content?.nominal);
  const min = num(report.content?.min_allowed);
  const gridRef = useRef<HTMLTableSectionElement>(null);

  const stats = useMemo(() => {
    const vals = rows.map((x) => (x.value === null ? null : Number(x.value))).filter((v): v is number => v !== null);
    return {
      n: rows.length, recorded: vals.length,
      min: vals.length ? Math.min(...vals) : null, max: vals.length ? Math.max(...vals) : null,
      avg: vals.length ? vals.reduce((a, b) => a + b, 0) / vals.length : null,
      belowMin: rows.filter((x) => readingStatus(x.value === null ? null : Number(x.value), num(x.nominal) ?? nominal, num(x.min_allowed) ?? min) === 'below_min').length,
    };
  }, [rows, nominal, min]);

  async function addRows(items: { location: string | null; value: number | null; comment: string | null }[]) {
    setBusy(true);
    let last = rows.length ? rows[rows.length - 1].location : null;
    const seq0 = rows.length ? Math.max(...rows.map((x) => x.seq)) : 0;
    const payload = items.map((it, i) => {
      const location = it.location ?? nextLocations(last, 1)[0];
      last = location;
      return { company_id: report.company_id, report_id: report.id, seq: seq0 + i + 1, location, value: it.value, comment: it.comment };
    });
    const { error } = await supabase.from('report_readings').insert(payload);
    setBusy(false);
    if (error) setErr(friendlyError(error.message)); else { setErr(null); onChange(); }
  }

  async function save(row: Reading, patch: Partial<Reading>) {
    const same = Object.entries(patch).every(([k, v]) => String((row as unknown as Record<string, unknown>)[k] ?? '') === String(v ?? ''));
    if (same) return;
    const { error } = await supabase.from('report_readings').update(patch).eq('id', row.id);
    if (error) setErr(friendlyError(error.message)); else { setErr(null); onChange(); }
  }

  async function remove(row: Reading) {
    const { error } = await voidRecord('report_readings', row.id, 'Row removed while drafting');
    if (error) setErr(friendlyError(error.message)); else onChange();
  }

  // Enter moves to the same column on the next row (fast entry with gloves on).
  function onKey(e: React.KeyboardEvent<HTMLInputElement>) {
    if (e.key !== 'Enter') return;
    e.preventDefault();
    const el = e.currentTarget; const col = el.dataset.col; const idx = Number(el.dataset.row);
    const next = gridRef.current?.querySelector<HTMLInputElement>(`input[data-col="${col}"][data-row="${idx + 1}"]`);
    if (next) next.focus(); else el.blur();
  }

  const fmt = (v: number | null) => (v === null ? '—' : v.toFixed(2));

  return (
    <div className="card">
      <div className="pagehead">
        <h3>Thickness readings (mm)</h3>
        {!locked && <div className="actions">
          <button className="ghost small" disabled={busy} onClick={() => addRows(Array.from({ length: 5 }, () => ({ location: null, value: null, comment: null })))}>+ 5 rows</button>
          <button className="ghost small" disabled={busy} onClick={() => addRows([{ location: null, value: null, comment: null }])}>+ 1 row</button>
          <button className="ghost small" onClick={() => setPaste(true)}>Paste from spreadsheet</button>
        </div>}
      </div>
      <div className="summary">
        <span>Points <b>{stats.n}</b></span>
        <span>Min <b className={stats.belowMin ? 'bad' : ''}>{fmt(stats.min)}</b></span>
        <span>Max <b>{fmt(stats.max)}</b></span>
        <span>Average <b>{fmt(stats.avg)}</b></span>
        <span>Nominal <b>{fmt(nominal)}</b></span>
        <span>Min allowable <b>{fmt(min)}</b></span>
        {stats.belowMin > 0 && <Badge tone="bad">{stats.belowMin} below minimum</Badge>}
        {min === null && <span className="muted small">Set nominal and minimum allowable above to flag low readings.</span>}
      </div>
      {rows.length === 0 ? <Empty>No readings yet. Add rows or paste them from a spreadsheet or gauge export.</Empty> : (
        <table className="tbl grid">
          <thead><tr><th>#</th><th>Location</th><th>Reading</th><th>Status</th><th>Comment</th><th></th></tr></thead>
          <tbody ref={gridRef}>
            {rows.map((row, i) => {
              const st = readingStatus(row.value === null ? null : Number(row.value), num(row.nominal) ?? nominal, num(row.min_allowed) ?? min);
              return (
                <tr key={row.id} className={st === 'below_min' ? 'lowrow' : ''}>
                  <td className="muted">{i + 1}</td>
                  <td><input data-row={i} data-col="loc" defaultValue={row.location} disabled={locked} onKeyDown={onKey}
                    onBlur={(e) => e.target.value.trim() && save(row, { location: e.target.value.trim() })} /></td>
                  <td><input data-row={i} data-col="val" className="num" inputMode="decimal" defaultValue={row.value ?? ''} disabled={locked} onKeyDown={onKey}
                    onBlur={(e) => { setErr(null); const v = num(e.target.value); if (e.target.value.trim() && v === null) { setErr(`"${e.target.value}" isn't a number — put notes in the comment.`); return; } save(row, { value: v }); }} /></td>
                  <td>{st === 'below_min' ? <Badge tone="bad">Below min</Badge> : st === 'below_nominal' ? <Badge tone="amber">Below nominal</Badge> : st === 'ok' ? <Badge tone="ok">OK</Badge> : <span className="muted">—</span>}</td>
                  <td><input data-row={i} data-col="cmt" defaultValue={row.comment ?? ''} disabled={locked} onKeyDown={onKey}
                    onBlur={(e) => save(row, { comment: e.target.value.trim() || null })} placeholder={row.value === null ? 'Reason if no reading' : ''} /></td>
                  <td>{!locked && <button className="icon" title="Remove row" onClick={() => remove(row)}>✕</button>}</td>
                </tr>
              );
            })}
          </tbody>
        </table>
      )}
      <ErrorNote msg={err} />
      {paste && <PasteModal onClose={() => setPaste(false)} onAdd={(items) => { setPaste(false); addRows(items); }} />}
    </div>
  );
}

function PasteModal({ onClose, onAdd }: { onClose: () => void; onAdd: (items: ReturnType<typeof parsePaste>) => void }) {
  const [text, setText] = useState('');
  const items = parsePaste(text);
  return (
    <Modal title="Paste readings" onClose={onClose}
      footer={<><button className="ghost" onClick={onClose}>Cancel</button><button disabled={!items.length} onClick={() => onAdd(items)}>Add {items.length} reading{items.length === 1 ? '' : 's'}</button></>}>
      <p className="muted small">Copy columns from Excel, Google Sheets or a gauge export: <b>location, reading, comment</b> — or just a column of readings (locations are numbered on from the last row).</p>
      <textarea autoFocus rows={8} value={text} onChange={(e) => setText(e.target.value)} placeholder={'A1\t11.92\nA2\t11.88\nA3\t\tNo access'} />
      {items.length > 0 && <p className="small">{items.filter((x) => x.value !== null).length} values, {items.filter((x) => x.value === null).length} without a value.</p>}
    </Modal>
  );
}
