import WorksheetRawData from '../rawdata/WorksheetRawData';
import { GridPanel } from '../thickness/GridEditor';
import { useEffect, useMemo, useRef, useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import { supabase } from '../lib/supabase';
import { useSession } from '../lib/session';
import { useLoad, friendlyError, voidRecord } from '../lib/data';
import { fmtDate, fmtDateTime } from '../lib/format';
import { Badge, Empty, ErrorNote, Field, Modal, PageHeader } from '../components/ui';
import { isBadResult, nextLocations, num, parsePaste, readingStatus, ruleHint, templateFor, type TemplateRule, type WorksheetTemplate } from './templates';
import type { Row, Worksheet, WsConsumable, WsEquipment } from './types';
import { PhotosPanel } from '../components/Attachments';
import { ITEM_TYPES, applyDetail, itemSummary, itemType, visibleFields, type ItemType } from './items';

// Results for one job-pack item, filled in on site.
export default function WorksheetEditor() {
  const { id } = useParams();
  const { hasModule } = useSession();
  const ws = useLoad(() => supabase.from('worksheets')
    .select('*, job:jobs(job_number, title, client:clients(name), site:sites(name)), item:job_pack_items(scope, seq), technician:company_members!technician_id(full_name), reviser:company_members!revised_by(full_name)')
    .eq('id', id!).maybeSingle(), [id]);
  const rows = useLoad(() => supabase.from('worksheet_rows').select('id, seq, data, voided_at').eq('worksheet_id', id!).is('voided_at', null).order('seq'), [id]);
  const eq = useLoad(() => supabase.from('worksheet_equipment').select('*, equipment:equipment(category, make, model, serial_no, asset_no)').eq('worksheet_id', id!).is('voided_at', null).order('created_at'), [id]);
  const cons = useLoad(() => supabase.from('worksheet_consumables').select('*, consumable:consumables(product, manufacturer, batch_no, expires_on)').eq('worksheet_id', id!).is('voided_at', null).order('created_at'), [id]);
  const w = ws.data as Worksheet | null;
  // The limits for this sheet: its procedure's where set, then the company's, then the defaults.
  const allRules = useLoad(() => w ? supabase.rpc('worksheet_rules', { p_ws: w.id }) : Promise.resolve({ data: [], error: null }), [w?.id]);
  const rules = { data: ((allRules.data ?? []) as TemplateRule[]).filter((r) => r.template === w?.template) };
  const [tick, setTick] = useState(0);
  if (ws.loading && !w) return <p className="muted">Loading…</p>;
  if (!w) return <Empty>Worksheet not found. <Link to="/jobs">Back to jobs</Link></Empty>;
  const t = templateFor(w.template);
  const locked = !!w.locked_at || !!w.voided_at;
  const changed = () => setTick((x) => x + 1);

  return (
    <section className="report-editor">
      <p className="crumbs"><Link to="/jobs">Jobs</Link> › <Link to={`/jobs/${w.job_id}`}>{w.job?.job_number}</Link> ›</p>
      <PageHeader title={`${w.method_code} — ${w.item?.scope ?? ''}`}
        sub={<>{t.name} · {w.job?.client?.name}{w.job?.site && ` · ${w.job.site.name}`} {w.entry === 'office' ? <Badge>Results entered in the office</Badge> : <Badge tone="accent">Raw data sheet</Badge>} {w.status === 'completed' ? <Badge tone="ok">Submitted for reporting</Badge> : <Badge>Draft</Badge>}{w.revision > 0 && <Badge tone="accent">{w.entry === 'office' ? 'Results' : 'Raw data'} Rev {w.revision}</Badge>}</>} />
      <Complete ws={w} tick={tick} onChange={() => { ws.reload(); changed(); }} />
      <Header ws={w} template={t} rules={(rules.data ?? []) as TemplateRule[]} locked={locked} onSaved={() => { ws.reload(); changed(); }} />
      <EquipmentPanel ws={w} rows={(eq.data ?? []) as WsEquipment[]} locked={locked} onChange={() => { eq.reload(); changed(); }} />
      {hasModule('raw_data') && <WorksheetRawData ws={w} template={t} locked={locked} tick={tick} onChange={() => { ws.reload(); changed(); }} />}
      <ConsumablesPanel ws={w} rows={(cons.data ?? []) as WsConsumable[]} locked={locked} required={((rules.data ?? []) as TemplateRule[]).some((r) => r.key === '_consumables')} onChange={() => { cons.reload(); changed(); }} />
      {t.kind === 'thickness'
        ? <ThicknessGrid ws={w} rows={(rows.data ?? []) as Row[]} locked={locked} onChange={() => { rows.reload(); changed(); }} onWorksheetChange={() => { ws.reload(); rows.reload(); changed(); }} />
        : <ResultsGrid ws={w} template={t} rows={(rows.data ?? []) as Row[]} locked={locked} onChange={() => { rows.reload(); changed(); }} onWorksheetChange={() => { ws.reload(); rows.reload(); changed(); }} />}
      <PhotosPanel ws={w} rows={(rows.data ?? []) as Row[]} locked={locked} />
      <EditLog ws={w} template={t} tick={tick} />
    </section>
  );
}

// Complete / reopen ------------------------------------------------------------------------

function Complete({ ws, tick, onChange }: { ws: Worksheet; tick: number; onChange: () => void }) {
  const { current, hasRole } = useSession();
  const [problems, setProblems] = useState<string[] | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [reopen, setReopen] = useState(false);
  const [reason, setReason] = useState('');
  useEffect(() => {
    if (ws.status !== 'draft') { setProblems(null); return; }
    supabase.rpc('worksheet_problems', { p_ws: ws.id }).then(({ data, error }) => {
      if (error) setErr(error.message); else setProblems(((data ?? []) as { problem: string }[]).map((x) => x.problem));
    });
  }, [ws.id, ws.status, tick]);
  async function call(fn: string, args: Record<string, unknown>) {
    setErr(null);
    const { error } = await supabase.rpc(fn, args);
    if (error) setErr(friendlyError(error.message)); else { setReopen(false); setReason(''); onChange(); }
  }
  const canReopen = ws.technician_id === current!.id || hasRole('admin', 'manager', 'reviewer');
  return (
    <div className={`card workflow ${ws.status === 'completed' ? 'wf-issued' : ''}`}>
      {ws.revision > 0 && ws.status === 'draft' && (
        <p className="rev-note">Raw data Rev {ws.revision} — reopened{ws.reviser && ` by ${ws.reviser.full_name}`} {fmtDateTime(ws.revised_at)}. Reason: <strong>{ws.revision_reason}</strong></p>
      )}
      {ws.status === 'draft' ? (
        <>
          {problems === null ? <p className="muted">Checking…</p> : problems.length ? (
            <><p><strong>Before you can submit these results for reporting:</strong></p><ul className="problems">{problems.map((p) => <li key={p}>{p}</li>)}</ul></>
          ) : <p className="okline-text">✔ Everything's recorded. Submitting locks these results under your name; any change after that becomes a new raw data revision.</p>}
          <button disabled={!problems || problems.length > 0} onClick={() => call('complete_worksheet', { p_ws: ws.id })}>Submit for reporting</button>
        </>
      ) : (
        <>
          <p>Submitted for reporting by <strong>{ws.technician?.full_name}</strong> {fmtDateTime(ws.completed_at)} — locked{ws.revision > 0 && ` (raw data Rev ${ws.revision})`}.</p>
          {canReopen && <button className="ghost" onClick={() => setReopen(true)}>Edit — new raw data revision…</button>}
        </>
      )}
      <ErrorNote msg={err} />
      {reopen && (
        <Modal title={`Raw data revision ${ws.revision + 1}`} onClose={() => setReopen(false)}
          footer={<><button className="ghost" onClick={() => setReopen(false)}>Cancel</button><button disabled={!reason.trim()} onClick={() => call('reopen_worksheet', { p_ws: ws.id, p_reason: reason })}>Open revision</button></>}>
          <p className="muted">Reopens these results as raw data Rev {ws.revision + 1}. Every change from here is logged under Rev {ws.revision + 1} with your reason. If the results are in a report that's been submitted or issued, that report has to be returned or revised first.</p>
          <Field label="Reason"><input autoFocus value={reason} onChange={(e) => setReason(e.target.value)} placeholder="e.g. Add re-test of W2 after repair" /></Field>
        </Modal>
      )}
    </div>
  );
}

// Header and test conditions ----------------------------------------------------------------

function Header({ ws, template, rules, locked, onSaved }: { ws: Worksheet; template: WorksheetTemplate; rules: TemplateRule[]; locked: boolean; onSaved: () => void }) {
  const [c, setC] = useState<Record<string, unknown>>(ws.content ?? {});
  const [err, setErr] = useState<string | null>(null);
  const [saved, setSaved] = useState<string | null>(null);
  useEffect(() => { setC(ws.content ?? {}); }, [ws.id, ws.updated_at]); // eslint-disable-line react-hooks/exhaustive-deps
  const sections = ['Technique', 'Item', 'Test conditions', 'Results'] as const;

  async function save(edited: Record<string, unknown>) {
    const next = { ...edited, row_defaults: ws.content?.row_defaults, grid: ws.content?.grid };
    if (next.row_defaults === undefined) delete next.row_defaults;
    if (next.grid === undefined) delete next.grid;
    if (locked || JSON.stringify(next) === JSON.stringify(ws.content)) return;
    const { error } = await supabase.from('worksheets').update({ content: next }).eq('id', ws.id);
    if (error) setErr(friendlyError(error.message)); else { setErr(null); setSaved(new Date().toLocaleTimeString('en-AU', { hour: '2-digit', minute: '2-digit' })); onSaved(); }
  }
  const set = (k: string, v: unknown) => setC((x) => ({ ...x, [k]: v }));

  return (
    <div className="card">
      <div className="pagehead"><h3>Details and test conditions</h3>{saved && <span className="muted small">Saved {saved}</span>}</div>
      {sections.map((s) => {
        const fields = template.fields.filter((f) => f.section === s);
        if (!fields.length) return null;
        return (
          <fieldset key={s} className="fs">
            <legend>{s}</legend>
            <div className="grid3">
              {fields.map((f) => {
                const v = c[f.key] ?? '';
                const hint = ruleHint(rules, f.key, c);
                const label = f.unit ? `${f.label} (${f.unit})` : f.label;
                return (
                  <div key={f.key} className={`${f.wide ? 'span3' : ''} ${hint?.text === 'Not needed for this set-up' ? 'dim' : ''}`}>
                    <label className="field"><span>{label}{hint?.text.startsWith('Required') && <b className="req"> *</b>}</span>
                      {f.type === 'textarea' ? <textarea rows={3} value={String(v)} disabled={locked} placeholder={f.placeholder} onChange={(e) => set(f.key, e.target.value)} onBlur={() => save(c)} />
                        : f.type === 'select' ? <select value={String(v)} disabled={locked} onChange={(e) => { const n = { ...c, [f.key]: e.target.value }; setC(n); save(n); }}>
                            <option value="">—</option>{f.options!.map((o) => <option key={o}>{o}</option>)}</select>
                        : <input type={f.type === 'date' ? 'date' : 'text'} inputMode={f.type === 'number' ? 'decimal' : undefined} value={String(v)} disabled={locked}
                            placeholder={f.placeholder} className={hint?.bad ? 'badinput' : ''}
                            onChange={(e) => set(f.key, f.type === 'number' ? e.target.value.replace(',', '.') : e.target.value)} onBlur={() => save(c)} />}
                      {hint && hint.text && <small className={hint.bad ? 'error' : 'muted'}>{hint.bad ? `Out of range — ${hint.text}` : hint.text}</small>}
                    </label>
                  </div>
                );
              })}
            </div>
          </fieldset>
        );
      })}
      <ErrorNote msg={err} />
    </div>
  );
}

// Equipment ------------------------------------------------------------------------------------

interface EqOption { id: string; category: string; make: string | null; model: string | null; serial_no: string; asset_no: string | null; usable: boolean; cal_due_on: string | null; held_by: string | null; method_codes: string[] }

function EquipmentPanel({ ws, rows, locked, onChange }: { ws: Worksheet; rows: WsEquipment[]; locked: boolean; onChange: () => void }) {
  const { hasModule, current } = useSession();
  const [open, setOpen] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const [text, setText] = useState('');
  const registered = hasModule('equipment');
  const opts = useLoad(() => registered && open
    ? supabase.from('equipment_status_now').select('id, category, make, model, serial_no, asset_no, usable, cal_due_on, held_by, method_codes').eq('company_id', ws.company_id).is('voided_at', null).order('category')
    : Promise.resolve({ data: [], error: null }), [ws.company_id, registered, open]);
  const used = new Set(rows.map((x) => x.equipment_id));
  const list = ((opts.data ?? []) as EqOption[]).filter((o) => !used.has(o.id))
    .sort((a, b) => Number(b.held_by === current!.id) - Number(a.held_by === current!.id) || Number(b.method_codes.includes(ws.method_code)) - Number(a.method_codes.includes(ws.method_code)));
  async function add(equipment_id: string | null, description: string | null) {
    const { error } = await supabase.from('worksheet_equipment').insert({ company_id: ws.company_id, worksheet_id: ws.id, equipment_id, description });
    if (error) setErr(friendlyError(error.message)); else { setErr(null); setText(''); setOpen(false); onChange(); }
  }
  const label = (e: WsEquipment) => {
    const s = (e.snapshot ?? e.equipment) as Record<string, string | null> | null;
    return s && s.serial_no ? `${s.category} — ${[s.make, s.model].filter(Boolean).join(' ')} S/N ${s.serial_no}${s.asset_no ? ` (${s.asset_no})` : ''}` : e.description;
  };
  return (
    <div className="card">
      <div className="pagehead"><h3>Equipment</h3>{!locked && registered && <button className="ghost small" onClick={() => setOpen(true)}>+ From register</button>}</div>
      {rows.length === 0 && <p className="muted">None listed yet — include the light meter if you used one.</p>}
      <ul className="plain">{rows.map((e) => (
        <li key={e.id} className="line"><span>{label(e)}{e.snapshot?.cal_due_on ? <span className="muted small"> · cal due {fmtDate(String(e.snapshot.cal_due_on))}</span> : null}</span>
          {!locked && <button className="ghost small danger" onClick={async () => { await voidRecord('worksheet_equipment', e.id, 'Removed while drafting'); onChange(); }}>Remove</button>}</li>))}</ul>
      {!locked && (
        <div className="inline-add"><input value={text} onChange={(e) => setText(e.target.value)} placeholder="Or type it: item, make/model, S/N, cal due" />
          <button className="ghost" disabled={!text.trim()} onClick={() => add(null, text.trim())}>Add</button></div>
      )}
      <ErrorNote msg={err} />
      {open && (
        <Modal title="Add equipment" onClose={() => setOpen(false)}>
          <p className="muted small">Your assigned kit is listed first. Out-of-calibration or quarantined items can't be used.</p>
          <ul className="plain">{list.map((o) => (
            <li key={o.id} className="line">
              <span>{o.category} — {[o.make, o.model].filter(Boolean).join(' ')} <span className="muted small">S/N {o.serial_no}{o.asset_no && ` · ${o.asset_no}`}{o.held_by === current!.id && ' · assigned to you'}</span></span>
              {o.usable ? <button className="small" onClick={() => add(o.id, null)}>Use</button>
                : <Badge tone="bad">{o.cal_due_on ? `Cal expired ${fmtDate(o.cal_due_on)}` : 'Not in service'}</Badge>}
            </li>))}</ul>
          {list.length === 0 && <p className="muted">No more equipment in the register.</p>}
        </Modal>
      )}
    </div>
  );
}

// Consumables ----------------------------------------------------------------------------------

interface ConsOption { id: string; product: string; manufacturer: string | null; batch_no: string; expires_on: string | null; method_codes: string[] }

function ConsumablesPanel({ ws, rows, locked, required, onChange }: { ws: Worksheet; rows: WsConsumable[]; locked: boolean; required: boolean; onChange: () => void }) {
  const { hasModule } = useSession();
  const [open, setOpen] = useState(false);
  const [f, setF] = useState({ description: '', batch_no: '', expires_on: '' });
  const [err, setErr] = useState<string | null>(null);
  const registered = hasModule('equipment');
  const opts = useLoad(() => registered && open
    ? supabase.from('consumables').select('id, product, manufacturer, batch_no, expires_on, method_codes').eq('company_id', ws.company_id).is('voided_at', null).order('product')
    : Promise.resolve({ data: [], error: null }), [ws.company_id, registered, open]);
  const today = new Date().toLocaleDateString('en-CA');
  const used = new Set(rows.map((x) => x.consumable_id));
  async function add(row: Record<string, unknown>) {
    const { error } = await supabase.from('worksheet_consumables').insert({ company_id: ws.company_id, worksheet_id: ws.id, ...row });
    if (error) setErr(friendlyError(error.message)); else { setErr(null); setF({ description: '', batch_no: '', expires_on: '' }); setOpen(false); onChange(); }
  }
  const show = (c: WsConsumable) => {
    const s = (c.snapshot ?? (c.consumable ? { product: c.consumable.product, batch_no: c.consumable.batch_no, expires_on: c.consumable.expires_on } : { product: c.description, batch_no: c.batch_no, expires_on: c.expires_on })) as Record<string, string | null>;
    const expired = s.expires_on && s.expires_on < today;
    return <span>{s.product} <span className="muted small">batch {s.batch_no ?? '—'}{s.expires_on && ` · exp ${fmtDate(s.expires_on)}`}</span> {expired && !c.snapshot && <Badge tone="bad">Expired</Badge>}</span>;
  };
  if (!required && rows.length === 0 && locked) return null;
  return (
    <div className="card">
      <div className="pagehead"><h3>Consumables {required && <span className="muted small">(required)</span>}</h3>{!locked && registered && <button className="ghost small" onClick={() => setOpen(true)}>+ From register</button>}</div>
      {rows.length === 0 && <p className="muted">{required ? 'List every product used with its batch number — penetrant, remover, developer, particles, contrast paint…' : 'None listed (optional for this technique).'}</p>}
      <ul className="plain">{rows.map((c) => (
        <li key={c.id} className="line">{show(c)}{!locked && <button className="ghost small danger" onClick={async () => { await voidRecord('worksheet_consumables', c.id, 'Removed while drafting'); onChange(); }}>Remove</button>}</li>))}</ul>
      {!locked && (
        <div className="inline-add cons">
          <input value={f.description} onChange={(e) => setF({ ...f, description: e.target.value })} placeholder="Or type it: product" />
          <input value={f.batch_no} onChange={(e) => setF({ ...f, batch_no: e.target.value })} placeholder="Batch no." />
          <input type="date" value={f.expires_on} onChange={(e) => setF({ ...f, expires_on: e.target.value })} title="Expiry" />
          <button className="ghost" disabled={!f.description.trim() || !f.batch_no.trim()} onClick={() => add({ description: f.description.trim(), batch_no: f.batch_no.trim(), expires_on: f.expires_on || null })}>Add</button>
        </div>
      )}
      <ErrorNote msg={err} />
      {open && (
        <Modal title="Add consumable" onClose={() => setOpen(false)}>
          <ul className="plain">{((opts.data ?? []) as ConsOption[]).filter((o) => !used.has(o.id))
            .sort((a, b) => Number(b.method_codes.includes(ws.method_code)) - Number(a.method_codes.includes(ws.method_code)))
            .map((o) => {
              const expired = o.expires_on && o.expires_on < today;
              return (
                <li key={o.id} className="line"><span>{o.product} <span className="muted small">{o.manufacturer} · batch {o.batch_no}{o.expires_on && ` · exp ${fmtDate(o.expires_on)}`}</span></span>
                  {expired ? <Badge tone="bad">Expired</Badge> : <button className="small" onClick={() => add({ consumable_id: o.id })}>Use</button>}</li>
              );
            })}</ul>
          {((opts.data ?? []) as ConsOption[]).length === 0 && <p className="muted">No consumables in the register yet.</p>}
        </Modal>
      )}
    </div>
  );
}

// Shared grid helpers ----------------------------------------------------------------------------

function useGridNav() {
  const ref = useRef<HTMLTableSectionElement>(null);
  function onKey(e: React.KeyboardEvent<HTMLInputElement | HTMLSelectElement>) {
    if (e.key !== 'Enter') return;
    e.preventDefault();
    const el = e.currentTarget; const col = el.dataset.col; const idx = Number(el.dataset.row);
    const next = ref.current?.querySelector<HTMLInputElement>(`[data-col="${col}"][data-row="${idx + 1}"]`);
    if (next) next.focus(); else el.blur();
  }
  return { ref, onKey };
}

async function insertRows(ws: Worksheet, existing: Row[], items: Record<string, unknown>[]) {
  const seq0 = existing.length ? Math.max(...existing.map((x) => x.seq)) : 0;
  return supabase.from('worksheet_rows').insert(items.map((data, i) => ({ company_id: ws.company_id, worksheet_id: ws.id, seq: seq0 + i + 1, data })));
}

async function saveCell(row: Row, key: string, value: unknown) {
  if (String(row.data[key] ?? '') === String(value ?? '')) return { error: null };
  const data = { ...row.data, [key]: value };
  if (value === null || value === '') delete data[key];
  return supabase.from('worksheet_rows').update({ data }).eq('id', row.id);
}

// Thickness readings ------------------------------------------------------------------------------

function ThicknessGrid({ ws, rows, locked, onChange, onWorksheetChange }: { ws: Worksheet; rows: Row[]; locked: boolean; onChange: () => void; onWorksheetChange: () => void }) {
  const [err, setErr] = useState<string | null>(null);
  const [paste, setPaste] = useState(false);
  const [busy, setBusy] = useState(false);
  const nominal = num(ws.content?.nominal); const min = num(ws.content?.min_allowed);
  const { ref, onKey } = useGridNav();
  const stats = useMemo(() => {
    const vals = rows.map((x) => num(x.data.value)).filter((v): v is number => v !== null);
    return { n: rows.length, min: vals.length ? Math.min(...vals) : null, max: vals.length ? Math.max(...vals) : null,
      avg: vals.length ? vals.reduce((a, b) => a + b, 0) / vals.length : null,
      belowMin: rows.filter((x) => readingStatus(num(x.data.value), nominal, min) === 'below_min').length };
  }, [rows, nominal, min]);
  async function add(items: { location: string | null; value: number | null; comment: string | null }[]) {
    setBusy(true);
    const listed = rows.filter((x) => x.data.gr == null);   // grid cells are named by the grid
    let last = listed.length ? String(listed[listed.length - 1].data.location ?? '') : null;
    const data = items.map((it) => { const location = it.location ?? nextLocations(last, 1)[0]; last = location;
      return Object.fromEntries(Object.entries({ location, value: it.value, comment: it.comment }).filter(([, v]) => v !== null)); });
    const { error } = await insertRows(ws, rows, data);
    setBusy(false); if (error) setErr(friendlyError(error.message)); else { setErr(null); onChange(); }
  }
  async function cell(row: Row, key: string, value: unknown) {
    const { error } = await saveCell(row, key, value);
    if (error) setErr(friendlyError(error.message)); else onChange();
  }
  const f2 = (v: number | null) => (v === null ? '—' : v.toFixed(2));
  return (
    <div className="card">
      <div className="pagehead"><h3>Thickness readings (mm)</h3>
        {!locked && <div className="actions">
          <button className="ghost small" disabled={busy} onClick={() => add(Array.from({ length: 5 }, () => ({ location: null, value: null, comment: null })))}>+ 5 rows</button>
          <button className="ghost small" disabled={busy} onClick={() => add([{ location: null, value: null, comment: null }])}>+ 1 row</button>
          <button className="ghost small" onClick={() => setPaste(true)}>Paste from spreadsheet</button>
        </div>}</div>
      <div className="summary">
        <span>Points <b>{stats.n}</b></span><span>Min <b className={stats.belowMin ? 'bad' : ''}>{f2(stats.min)}</b></span><span>Max <b>{f2(stats.max)}</b></span>
        <span>Average <b>{f2(stats.avg)}</b></span><span>Nominal <b>{f2(nominal)}</b></span><span>Min allowable <b>{f2(min)}</b></span>
        {stats.belowMin > 0 && <Badge tone="bad">{stats.belowMin} below minimum</Badge>}
      </div>
      <GridPanel ws={ws} rows={rows} locked={locked} onChange={onChange} onWorksheetChange={onWorksheetChange} />
      <h4 className="tg-listhead">Reading list</h4>
      {rows.length === 0 ? <Empty>No readings yet. Fill in the grid, add rows, or paste them from a spreadsheet or gauge export.</Empty> : (
        <table className="tbl grid">
          <thead><tr><th>#</th><th>Location</th><th>Reading</th><th>Status</th><th>Comment</th><th></th></tr></thead>
          <tbody ref={ref}>{rows.map((row, i) => {
            const st = readingStatus(num(row.data.value), nominal, min);
            return (
              <tr key={`${row.id}:${String(row.data.value ?? '')}:${String(row.data.location ?? '')}`} className={st === 'below_min' ? 'lowrow' : ''}>
                <td className="muted">{i + 1}</td>
                <td><input data-row={i} data-col="location" defaultValue={String(row.data.location ?? '')} disabled={locked} onKeyDown={onKey} onBlur={(e) => e.target.value.trim() && cell(row, 'location', e.target.value.trim())} /></td>
                <td><input data-row={i} data-col="value" className="num" inputMode="decimal" defaultValue={row.data.value == null ? '' : String(row.data.value)} disabled={locked} onKeyDown={onKey}
                  onBlur={(e) => { setErr(null); const v = num(e.target.value); if (e.target.value.trim() && v === null) { setErr(`"${e.target.value}" isn't a number — put notes in the comment.`); return; } cell(row, 'value', v); }} /></td>
                <td>{st === 'below_min' ? <Badge tone="bad">Below min</Badge> : st === 'below_nominal' ? <Badge tone="amber">Below nominal</Badge> : st === 'ok' ? <Badge tone="ok">OK</Badge> : <span className="muted">—</span>}</td>
                <td><input data-row={i} data-col="comment" defaultValue={String(row.data.comment ?? '')} disabled={locked} onKeyDown={onKey} onBlur={(e) => cell(row, 'comment', e.target.value.trim() || null)} placeholder={row.data.value == null ? 'Reason if no reading' : ''} /></td>
                <td>{!locked && <button className="icon" title="Remove row" onClick={async () => { await voidRecord('worksheet_rows', row.id, 'Row removed while drafting'); onChange(); }}>✕</button>}</td>
              </tr>);
          })}</tbody>
        </table>
      )}
      <ErrorNote msg={err} />
      {paste && <PasteModal onClose={() => setPaste(false)} onAdd={(items) => { setPaste(false); add(items); }} />}
    </div>
  );
}

function PasteModal({ onClose, onAdd }: { onClose: () => void; onAdd: (items: ReturnType<typeof parsePaste>) => void }) {
  const [text, setText] = useState('');
  const items = parsePaste(text);
  return (
    <Modal title="Paste readings" onClose={onClose}
      footer={<><button className="ghost" onClick={onClose}>Cancel</button><button disabled={!items.length} onClick={() => onAdd(items)}>Add {items.length} reading{items.length === 1 ? '' : 's'}</button></>}>
      <p className="muted small">Copy columns from Excel, Google Sheets or a gauge export: <b>location, reading, comment</b> — or just a column of readings.</p>
      <textarea autoFocus rows={8} value={text} onChange={(e) => setText(e.target.value)} placeholder={'A1\t11.92\nA2\t11.88\nA3\t\tNo access'} />
      {items.length > 0 && <p className="small">{items.filter((x) => x.value !== null).length} values, {items.filter((x) => x.value === null).length} without a value.</p>}
    </Modal>
  );
}

// Indication results (MT / PT / VT) -------------------------------------------------------------

function ResultsGrid({ ws, template, rows, locked, onChange, onWorksheetChange }: { ws: Worksheet; template: WorksheetTemplate; rows: Row[]; locked: boolean; onChange: () => void; onWorksheetChange: () => void }) {
  const [err, setErr] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [details, setDetails] = useState<Row | null>(null);
  const { ref, onKey } = useGridNav();
  const rejects = rows.filter((r) => isBadResult(r.data.result)).length;
  const types = ITEM_TYPES.filter((t) => template.itemTypes.includes(t.key));
  const defaults = (ws.content?.row_defaults ?? {}) as Record<string, unknown>;
  async function add(n: number) {
    setBusy(true);
    const { error } = await insertRows(ws, rows, Array.from({ length: n }, () => ({ ...defaults })));
    setBusy(false); if (error) setErr(friendlyError(error.message)); else onChange();
  }
  async function cell(row: Row, key: string, value: unknown) {
    const { error } = await saveCell(row, key, value);
    if (error) setErr(friendlyError(error.message)); else onChange();
  }
  async function saveData(row: Row, data: Record<string, unknown>) {
    const { error } = await supabase.from('worksheet_rows').update({ data }).eq('id', row.id);
    if (error) setErr(friendlyError(error.message)); else { setDetails(null); onChange(); }
  }
  const [idCol, ...restCols] = template.columns;
  return (
    <div className="card">
      <div className="pagehead"><h3>Results</h3>
        {!locked && <div className="actions">
          <button className="ghost small" disabled={busy} onClick={() => add(5)}>+ 5 rows</button>
          <button className="ghost small" disabled={busy} onClick={() => add(1)}>+ 1 row</button>
        </div>}</div>
      {types.length > 0 && !locked && <RowDefaults ws={ws} types={types} rows={rows} onChange={onWorksheetChange} />}
      <div className="summary"><span>Items <b>{rows.length}</b></span><span>Accepted <b>{rows.filter((r) => r.data.result === 'Accept').length}</b></span>
        <span>Rejected <b className={rejects ? 'bad' : ''}>{rejects}</b></span>{rejects > 0 && <Badge tone="bad">{rejects} reject{rejects > 1 ? 's' : ''}{template.key === 'mfl_floor' ? ' / repair' : ''}</Badge>}</div>
      {rows.length === 0 ? <Empty>No results yet. Add a row per weld, item or area tested.</Empty> : (
        <table className="tbl grid">
          <thead><tr><th>#</th><th style={{ width: idCol.width }}>{idCol.label}</th>{types.length > 0 && <th>Type / details</th>}{restCols.map((c) => <th key={c.key} style={{ width: c.width }}>{c.label}</th>)}<th></th></tr></thead>
          <tbody ref={ref}>{rows.map((row, i) => (
            <tr key={row.id} className={isBadResult(row.data.result) ? 'lowrow' : ''}>
              <td className="muted">{i + 1}</td>
              <GridCell c={idCol} row={row} i={i} locked={locked} onKey={onKey} cell={cell} />
              {types.length > 0 && (
                <td className="details-cell">
                  <button className="linklike" disabled={locked} onClick={() => setDetails(row)}>
                    {itemType(row.data.item_type)?.label ?? <span className="muted">Add details</span>}
                  </button>
                  {itemSummary(row.data) && <div className="muted small">{itemSummary(row.data).replace(/^(Weld|Pipe|Plate) · /, '')}</div>}
                </td>
              )}
              {restCols.map((c) => <GridCell key={c.key} c={c} row={row} i={i} locked={locked} onKey={onKey} cell={cell} />)}
              <td>{!locked && <button className="icon" title="Remove row" onClick={async () => { await voidRecord('worksheet_rows', row.id, 'Row removed while drafting'); onChange(); }}>✕</button>}</td>
            </tr>))}</tbody>
        </table>
      )}
      <ErrorNote msg={err} />
      {details && <DetailsModal title={`Details — ${String(details.data[idCol.key] ?? `row ${rows.indexOf(details) + 1}`)}`} types={types} data={details.data}
        onClose={() => setDetails(null)} onSave={(d) => saveData(details, d)} />}
    </div>
  );
}

function GridCell({ c, row, i, locked, onKey, cell }: { c: WorksheetTemplate['columns'][number]; row: Row; i: number; locked: boolean;
  onKey: (e: React.KeyboardEvent<HTMLInputElement | HTMLSelectElement>) => void; cell: (row: Row, key: string, value: unknown) => void }) {
  return (
    <td>{c.type === 'select'
      ? <select data-row={i} data-col={c.key} value={String(row.data[c.key] ?? '')} disabled={locked} onKeyDown={onKey} onChange={(e) => cell(row, c.key, e.target.value || null)}>
          <option value="">—</option>{c.options!.map((o) => <option key={o}>{o}</option>)}</select>
      : <input data-row={i} data-col={c.key} defaultValue={String(row.data[c.key] ?? '')} disabled={locked} inputMode={c.type === 'number' ? 'decimal' : undefined}
          className={c.type === 'number' ? 'num' : ''} onKeyDown={onKey} onBlur={(e) => cell(row, c.key, e.target.value.trim() || null)} />}
    </td>
  );
}

// The item type and its details — used for one row, and for the defaults new rows copy.
function DetailFields({ types, data, onChange }: { types: ItemType[]; data: Record<string, unknown>; onChange: (d: Record<string, unknown>) => void }) {
  const type = itemType(data.item_type);
  return (
    <>
      <div className="chips typechips">{types.map((t) => (
        <button key={t.key} type="button" className={`chip-btn ${data.item_type === t.key ? 'on' : ''}`} onClick={() => onChange(applyDetail(data, 'item_type', t.key))}>{t.label}</button>
      ))}</div>
      {type && (
        <div className="grid3">
          {visibleFields(type, data).map((f) => (
            <Field key={f.key} label={f.unit ? `${f.label} (${f.unit})` : f.label}>
              {f.type === 'select'
                ? <select value={String(data[f.key] ?? '')} onChange={(e) => onChange(applyDetail(data, f.key, e.target.value))}><option value="">—</option>{f.options!.map((o) => <option key={o}>{o}</option>)}</select>
                : <input type={f.type === 'date' ? 'date' : 'text'} inputMode={f.type === 'number' ? 'decimal' : undefined} value={String(data[f.key] ?? '')} placeholder={f.placeholder}
                    onChange={(e) => onChange(applyDetail(data, f.key, f.type === 'number' ? e.target.value.replace(',', '.') : e.target.value))} />}
            </Field>
          ))}
        </div>
      )}
    </>
  );
}

function DetailsModal({ title, types, data, onClose, onSave }: { title: string; types: ItemType[]; data: Record<string, unknown>; onClose: () => void; onSave: (d: Record<string, unknown>) => void }) {
  const [d, setD] = useState<Record<string, unknown>>(data);
  return (
    <Modal title={title} onClose={onClose} footer={<><button className="ghost" onClick={onClose}>Cancel</button><button onClick={() => onSave(d)}>Save</button></>}>
      <DetailFields types={types} data={d} onChange={setD} />
      {itemSummary(d) && <p className="muted small">On the report: {itemSummary(d)}</p>}
    </Modal>
  );
}

// Set the type and shared details once (e.g. Weld, WPS-012, welder W12, 6" Sch 40); new rows start with them.
function RowDefaults({ ws, types, rows, onChange }: { ws: Worksheet; types: ItemType[]; rows: Row[]; onChange: () => void }) {
  const saved = (ws.content?.row_defaults ?? {}) as Record<string, unknown>;
  const [open, setOpen] = useState(!saved.item_type && rows.length === 0);
  const [d, setD] = useState<Record<string, unknown>>(saved);
  const [err, setErr] = useState<string | null>(null);
  useEffect(() => { setD(saved); }, [ws.updated_at]); // eslint-disable-line react-hooks/exhaustive-deps
  async function save() {
    const { error } = await supabase.from('worksheets').update({ content: { ...ws.content, row_defaults: d } }).eq('id', ws.id);
    if (error) setErr(friendlyError(error.message)); else { setErr(null); setOpen(false); onChange(); }
  }
  async function applyToBlank() {
    const targets = rows.filter((r) => !r.data.item_type);
    for (const r of targets) await supabase.from('worksheet_rows').update({ data: { ...d, ...r.data } }).eq('id', r.id);
    onChange();
  }
  const summary = itemSummary(saved);
  return (
    <div className="defaults">
      {!open ? (
        <p className="small"><span className="muted">New rows start as:</span> {summary || (itemType(saved.item_type)?.label ?? <span className="muted">no details</span>)}{' '}
          <button className="linklike" onClick={() => setOpen(true)}>change</button></p>
      ) : (
        <div className="card inner">
          <p className="small"><strong>Defaults for new rows</strong> <span className="muted">— what most rows have in common. Edit any row's details afterwards.</span></p>
          <DetailFields types={types} data={d} onChange={setD} />
          <div className="actions">
            <button className="small" onClick={save}>Save defaults</button>
            {rows.some((r) => !r.data.item_type) && <button className="ghost small" onClick={async () => { await save(); await applyToBlank(); }}>Save and fill rows without details</button>}
            <button className="ghost small" onClick={() => { setD(saved); setOpen(false); }}>Cancel</button>
          </div>
          <ErrorNote msg={err} />
        </div>
      )}
    </div>
  );
}

// Edit log -------------------------------------------------------------------------------------
// Every change to these results — the sheet, its rows, equipment and consumables — from the
// audit trail. Before submission there are no revisions; after it, each reopen is a raw data revision.

interface LogEntry { id: number; at: string; user_name: string | null; table_name: string; action: string; changed_fields: string[] | null; old_row: Record<string, unknown> | null; new_row: Record<string, unknown>; reason: string | null; phase: string }

const show = (v: unknown) => (v === null || v === undefined || v === '' ? '—' : typeof v === 'object' ? JSON.stringify(v) : String(v));

function diffKeys(a: Record<string, unknown> = {}, b: Record<string, unknown> = {}) {
  return [...new Set([...Object.keys(a), ...Object.keys(b)])].filter((k) => JSON.stringify(a[k]) !== JSON.stringify(b[k]));
}

/** "Thickness gauge Example Instruments TG-5 s/n TG5-40912" */
export const equipName = (q: Record<string, unknown> | null | undefined) => q ? [q.category, q.make, q.model].filter(Boolean).join(' ') + (q.serial_no ? ` s/n ${q.serial_no}` : '') : '';

export function describe(e: LogEntry, label: (k: string) => string, equipment?: Map<string, string>): string[] {
  const n = e.new_row, o = e.old_row ?? {};
  const ch = (from: Record<string, unknown>, to: Record<string, unknown>) => diffKeys(from, to).map((k) => `${label(k)}: ${show(from[k])} → ${show(to[k])}`);
  if (e.table_name === 'worksheets') {
    if (e.action === 'INSERT') return ['Results started'];
    const out: string[] = [];
    const f = e.changed_fields ?? [];
    if (f.includes('revision')) out.push(`Reopened as raw data Rev ${show(n.revision)}`);
    else if (f.includes('status') && n.status === 'completed') out.push('Submitted for reporting');
    else if (f.includes('status') && n.status === 'draft') out.push('Reopened');
    if (f.includes('content')) out.push(...ch((o.content ?? {}) as Record<string, unknown>, (n.content ?? {}) as Record<string, unknown>).filter((x) => !x.startsWith('Row defaults')));
    if (e.action === 'VOID') out.push('Results removed');
    return out.length ? out : [];
  }
  if (e.table_name === 'attachments') {
    const cap = show(n.caption ?? n.file_name);
    if (e.action === 'INSERT') return [`Photo added: ${cap}`];
    if (e.action === 'VOID') return [`Photo removed: ${cap}`];
    const f = e.changed_fields ?? [];
    return [
      ...(f.includes('caption') ? [`Photo caption: ${show(o.caption)} → ${show(n.caption)}`] : []),
      ...(f.includes('row_id') ? [`Photo ${cap} moved to ${n.row_id ? 'a results row' : 'general'}`] : []),
      ...(f.includes('in_report') ? [`Photo ${cap} ${n.in_report ? 'added to' : 'taken out of'} the report`] : []),
    ];
  }
  const what = e.table_name === 'worksheet_rows' ? `Row ${show(n.seq)}` : e.table_name === 'worksheet_equipment' ? 'Equipment' : 'Consumable';
  const snap = n.snapshot as Record<string, unknown> | null;
  const name = e.table_name === 'worksheet_rows' ? ''
    : e.table_name === 'worksheet_equipment' ? ` ${equipName(snap) || equipment?.get(String(n.equipment_id)) || show(n.description ?? '')}`.replace(' —', '')
    : ` ${show(snap?.product ?? n.description ?? n.batch_no ?? '')}`.replace(' —', '');
  if (e.action === 'INSERT') {
    if (e.table_name !== 'worksheet_rows') return [`${what} added${name}`];
    const d = (n.data ?? {}) as Record<string, unknown>;
    return [`${what} added: ${Object.entries(d).filter(([, v]) => v !== '' && v !== null).map(([k, v]) => `${label(k)} ${show(v)}`).join(', ') || 'blank'}`];
  }
  if (e.action === 'VOID') return [`${what} removed${name}`];
  if (e.table_name === 'worksheet_rows') return ch((o.data ?? {}) as Record<string, unknown>, (n.data ?? {}) as Record<string, unknown>).map((x) => `${what} ${x}`);
  return (e.changed_fields ?? []).includes('snapshot') ? [] : [`${what} changed${name}`];
}

function EditLog({ ws, template, tick }: { ws: Worksheet; template: WorksheetTemplate; tick: number }) {
  const log = useLoad(() => supabase.rpc('worksheet_log', { p_ws: ws.id }), [ws.id, tick, ws.updated_at]);
  // Changes made offline: when they were actually made on the device.
  const ids = ((log.data ?? []) as LogEntry[]).map((e) => e.id);
  const offline = useLoad(() => ids.length ? supabase.from('audit_entries').select('id, recorded_at').in('id', ids).not('recorded_at', 'is', null)
    : Promise.resolve({ data: [], error: null }), [ids.join(',')]);
  const madeAt = new Map(((offline.data ?? []) as { id: number; recorded_at: string }[]).map((o) => [o.id, o.recorded_at]));
  const labels = useMemo(() => {
    const m = new Map<string, string>();
    for (const f of template.fields) m.set(f.key, f.label);
    for (const c of template.columns) m.set(c.key, c.label);
    m.set('row_defaults', 'Row defaults'); m.set('value', 'Reading'); m.set('comment', 'Comment'); m.set('result', 'Result');
    return m;
  }, [template]);
  const label = (k: string) => labels.get(k) ?? k.replace(/_/g, ' ').replace(/^./, (c) => c.toUpperCase());
  // Equipment is named from the register (the row's own copy is filled in just after it's added).
  const equipIds = [...new Set(((log.data ?? []) as LogEntry[]).filter((e) => e.table_name === 'worksheet_equipment' && e.new_row?.equipment_id).map((e) => String(e.new_row.equipment_id)))];
  const equip = useLoad(() => equipIds.length ? supabase.from('equipment').select('id, category, make, model, serial_no').in('id', equipIds)
    : Promise.resolve({ data: [], error: null }), [equipIds.join(',')]);
  const equipNames = new Map(((equip.data ?? []) as Record<string, unknown>[]).map((q) => [String(q.id), equipName(q)]));
  const entries = ((log.data ?? []) as LogEntry[]).map((e) => ({ e, lines: describe(e, label, equipNames) })).filter((x) => x.lines.length);
  const phases = [...new Set(entries.map((x) => x.e.phase))];
  return (
    <details className="card edit-log">
      <summary><h3>Edit log</h3> <span className="muted small">{entries.length} change{entries.length === 1 ? '' : 's'}{ws.revision > 0 && ` · raw data Rev ${ws.revision}`}</span></summary>
      {phases.map((p) => (
        <div key={p} className="log-phase">
          <h4>{p === 'Before submission' ? 'Before submission for reporting' : `Raw data ${p}`}</h4>
          <ul className="plain">{entries.filter((x) => x.e.phase === p).map(({ e, lines }) => (
            <li key={e.id} className="log-line">
              <span className="muted small nowrap">{fmtDateTime(madeAt.get(e.id) ?? e.at)}</span> <strong>{e.user_name ?? 'System'}</strong>
              {madeAt.has(e.id) && <span className="muted small"> · made offline, synced {fmtDateTime(e.at)}</span>}
              <ul className="plain">{lines.map((l, i) => <li key={i}>{l}</li>)}</ul>
              {e.reason && !/^(Results completed by technician)$/.test(e.reason) && <div className="muted small">Reason: {e.reason}</div>}
            </li>))}</ul>
        </div>
      ))}
      {entries.length === 0 && <p className="muted">No changes yet.</p>}
    </details>
  );
}
