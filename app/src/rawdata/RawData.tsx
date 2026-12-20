// Raw data module: verification checks on instruments, and measurement uncertainty budgets.
import { useState } from 'react';
import { supabase } from '../lib/supabase';
import { useSession } from '../lib/session';
import { useLoad, friendlyError, voidRecord } from '../lib/data';
import { fmtDate, fmtDateTime } from '../lib/format';
import { Badge, Empty, ErrorNote, Field, Modal, PageHeader, VoidButton } from '../components/ui';
import { DIST, SAMPLE_UT_THICKNESS, budgetResult, componentU, formatU, pointPassed, presetPoints, type Component, type Dist, type Point, type PointMode } from './logic';
import './rawdata.css';

export interface Eq { id: string; category: string; make: string | null; model: string | null; serial_no: string | null; asset_no: string | null; status: string }
export const eqName = (e: Partial<Eq> | null | undefined) => e ? `${[e.category, e.make, e.model].filter(Boolean).join(' ')}${e.serial_no ? ` s/n ${e.serial_no}` : ''}` : '';
interface Check { id: string; equipment_id: string; reference_id: string | null; kind: string; checked_at: string; points: Point[]; passed: boolean; notes: string | null;
  equipment: Eq | null; reference: Eq | null; by: { full_name: string } | null }
interface Budget { id: string; name: string; version: number; previous_id: string | null; method_code: string; applies_to: string | null; quantity: string; unit: string;
  components: Component[]; coverage_k: number; status: string; approved_at: string | null; approver: { full_name: string } | null }
const KIND: Record<string, string> = { pre_use: 'Pre-use check', periodic: 'Periodic verification', after_repair: 'After repair', other: 'Other' };

export default function RawData() {
  const [tab, setTab] = useState<'checks' | 'budgets'>('checks');
  return (
    <section className="rawdata">
      <PageHeader title="Raw data" sub="Instrument verification checks and measurement uncertainty, for NATA-style records. Each worksheet shows the checks it relied on and its uncertainty, and every results cell keeps its own history." />
      <div className="tabs">
        <button className={tab === 'checks' ? 'on' : ''} onClick={() => setTab('checks')}>Verification checks</button>
        <button className={tab === 'budgets' ? 'on' : ''} onClick={() => setTab('budgets')}>Uncertainty budgets</button>
      </div>
      {tab === 'checks' ? <Checks /> : <Budgets />}
    </section>
  );
}

export function useEquipment(cid: string) {
  const r = useLoad(() => supabase.from('equipment').select('id, category, make, model, serial_no, asset_no, status').eq('company_id', cid).is('voided_at', null).order('category'), [cid]);
  return ((r.data ?? []) as Eq[]).filter((e) => e.status !== 'retired');
}

function Checks() {
  const { current } = useSession();
  const cid = current!.company_id;
  const [n, setN] = useState(0);
  const [eqFilter, setEqFilter] = useState('');
  const [open, setOpen] = useState(false);
  const [view, setView] = useState<Check | null>(null);
  const eq = useEquipment(cid);
  const list = useLoad(() => {
    let q = supabase.from('equipment_verifications').select('id, equipment_id, reference_id, kind, checked_at, points, passed, notes, equipment:equipment!equipment_id(id, category, make, model, serial_no), reference:equipment!reference_id(id, category, make, model, serial_no), by:company_members!checked_by(full_name)')
      .eq('company_id', cid).is('voided_at', null).order('checked_at', { ascending: false }).limit(100);
    if (eqFilter) q = q.eq('equipment_id', eqFilter);
    return q;
  }, [cid, eqFilter, n]);
  const rows = (list.data ?? []) as unknown as Check[];
  return (
    <>
      <div className="toolbar">
        <select value={eqFilter} onChange={(e) => setEqFilter(e.target.value)} aria-label="Instrument">
          <option value="">All instruments</option>{eq.map((e) => <option key={e.id} value={e.id}>{eqName(e)}</option>)}</select>
        <button onClick={() => setOpen(true)}>Record a check</button>
      </div>
      <ErrorNote msg={list.error} />
      {!list.loading && rows.length === 0 && <Empty>No verification checks yet. Record a check each time an instrument is verified against a reference standard, for example a thickness gauge on a step wedge before use.</Empty>}
      <div className="list">{rows.map((c) => (
        <button key={c.id} className="row card" onClick={() => setView(c)}>
          <div className="row-main"><strong>{eqName(c.equipment)}</strong> {c.passed ? <Badge tone="ok">Pass</Badge> : <Badge tone="bad">Fail</Badge>}
            <div className="muted small">{KIND[c.kind]} · {fmtDateTime(c.checked_at)} · {c.by?.full_name ?? '—'}{c.reference && ` · against ${eqName(c.reference)}`}</div>
            <div className="muted small">{c.points.map((p) => `${p.label}: ${p.measured}${p.unit ? ` ${p.unit}` : ''}`).join(' · ')}</div></div>
        </button>))}</div>
      {open && <CheckForm cid={cid} equipment={eq} onClose={() => setOpen(false)} onSaved={() => { setOpen(false); setN(n + 1); }} />}
      {view && <CheckView c={view} onClose={() => setView(null)} onVoided={() => { setView(null); setN(n + 1); }} />}
    </>
  );
}

function CheckView({ c, onClose, onVoided }: { c: Check; onClose: () => void; onVoided: () => void }) {
  return (
    <Modal title={`${KIND[c.kind]} — ${eqName(c.equipment)}`} onClose={onClose}
      footer={<VoidButton what="this check" onVoid={async (r) => { const { error } = await voidRecord('equipment_verifications', c.id, r); if (!error) onVoided(); return error?.message; }} />}>
      <p>{c.passed ? <Badge tone="ok">Pass</Badge> : <Badge tone="bad">Fail</Badge>} <span className="muted small">{fmtDateTime(c.checked_at)} by {c.by?.full_name ?? '—'}{c.reference && ` · reference standard ${eqName(c.reference)}`}</span></p>
      <PointsTable points={c.points} />
      {c.notes && <p className="small">{c.notes}</p>}
    </Modal>
  );
}

function PointsTable({ points }: { points: Point[] }) {
  return (
    <table className="tbl compact"><thead><tr><th>Check</th><th className="num">Reference</th><th className="num">Read</th><th>Allowed</th><th /></tr></thead>
      <tbody>{points.map((p, i) => { const ok = pointPassed(p); return (
        <tr key={i}><td>{p.label}</td><td className="num">{p.reference} {p.unit}</td><td className="num">{p.measured} {p.unit}</td>
          <td className="small">{p.mode === 'at_least' ? `at least ${p.reference}` : p.mode === 'at_most' ? `at most ${p.reference}` : `± ${p.tolerance}`}</td>
          <td>{ok === null ? '' : ok ? <Badge tone="ok">✓</Badge> : <Badge tone="bad">✗</Badge>}</td></tr>); })}</tbody></table>
  );
}

const num = (s: string) => (s.trim() === '' || Number.isNaN(Number(s)) ? null : Number(s));

export function CheckForm({ cid, equipment, presetEquipment, onClose, onSaved }: { cid: string; equipment: Eq[]; presetEquipment?: string; onClose: () => void; onSaved: (id: string) => void }) {
  const [f, setF] = useState(() => {
    const e = equipment.find((x) => x.id === presetEquipment);
    return { equipment_id: presetEquipment ?? '', reference_id: '', kind: 'pre_use', notes: '', points: presetPoints(e?.category) };
  });
  const [err, setErr] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const setPoint = (i: number, patch: Partial<Point>) => setF({ ...f, points: f.points.map((p, k) => (k === i ? { ...p, ...patch } : p)) });
  const results = f.points.map(pointPassed);
  const complete = f.equipment_id && f.points.length > 0 && f.points.every((p, i) => p.label.trim() && results[i] !== null);
  const passed = complete && results.every(Boolean);
  async function save() {
    setBusy(true); setErr(null);
    const { data, error } = await supabase.from('equipment_verifications').insert({
      company_id: cid, equipment_id: f.equipment_id, reference_id: f.reference_id || null, kind: f.kind, notes: f.notes.trim() || null,
      points: f.points.map((p) => ({ label: p.label.trim(), reference: p.reference, measured: p.measured, tolerance: p.mode === 'within' ? p.tolerance : null, unit: p.unit, mode: p.mode })),
    }).select('id').single();
    setBusy(false);
    if (error) setErr(friendlyError(error.message)); else onSaved((data as { id: string }).id);
  }
  return (
    <Modal title="Record a verification check" onClose={onClose} wide
      footer={<><span className="check-verdict">{complete ? (passed ? <Badge tone="ok">Pass</Badge> : <Badge tone="bad">Fail</Badge>) : <span className="muted small">Fill in every reading</span>}</span>
        <button disabled={!complete || busy} onClick={save}>{busy ? 'Saving…' : 'Save check'}</button></>}>
      <div className="grid2">
        <Field label="Instrument"><select value={f.equipment_id} onChange={(e) => { const x = equipment.find((q) => q.id === e.target.value); setF({ ...f, equipment_id: e.target.value, points: presetPoints(x?.category) }); }}>
          <option value="">Choose…</option>{equipment.map((e) => <option key={e.id} value={e.id}>{eqName(e)}</option>)}</select></Field>
        <Field label="Against reference standard"><select value={f.reference_id} onChange={(e) => setF({ ...f, reference_id: e.target.value })}>
          <option value="">None / not applicable</option>{equipment.filter((e) => e.id !== f.equipment_id).map((e) => <option key={e.id} value={e.id}>{eqName(e)}</option>)}</select></Field>
      </div>
      <Field label="Type of check"><select value={f.kind} onChange={(e) => setF({ ...f, kind: e.target.value })}>
        {Object.entries(KIND).map(([k, v]) => <option key={k} value={k}>{v}</option>)}</select></Field>
      <table className="tbl compact points-edit"><thead><tr><th className="pt-label">Check point</th><th>Pass if</th><th>Reference</th><th>± Tol.</th><th>Read</th><th>Unit</th><th /><th /></tr></thead>
        <tbody>{f.points.map((p, i) => (
          <tr key={i} className={results[i] === false ? 'bad-row' : ''}>
            <td><input value={p.label} aria-label="Check point" onChange={(e) => setPoint(i, { label: e.target.value })} /></td>
            <td><select value={p.mode} aria-label="Pass if" onChange={(e) => setPoint(i, { mode: e.target.value as PointMode })}>
              <option value="within">± tol.</option><option value="at_least">≥ ref.</option><option value="at_most">≤ ref.</option></select></td>
            <td><input inputMode="decimal" aria-label="Reference" value={p.reference ?? ''} onChange={(e) => setPoint(i, { reference: num(e.target.value) })} /></td>
            <td>{p.mode === 'within' ? <input inputMode="decimal" aria-label="Tolerance" value={p.tolerance ?? ''} onChange={(e) => setPoint(i, { tolerance: num(e.target.value) })} /> : <span className="muted">—</span>}</td>
            <td><input inputMode="decimal" aria-label="Reading" value={p.measured ?? ''} onChange={(e) => setPoint(i, { measured: num(e.target.value) })} /></td>
            <td><input value={p.unit} aria-label="Unit" className="unit" onChange={(e) => setPoint(i, { unit: e.target.value })} /></td>
            <td>{results[i] === null ? '' : results[i] ? <Badge tone="ok">✓</Badge> : <Badge tone="bad">✗</Badge>}</td>
            <td>{f.points.length > 1 && <button className="ghost small" aria-label="Remove point" onClick={() => setF({ ...f, points: f.points.filter((_, k) => k !== i) })}>×</button>}</td>
          </tr>))}</tbody></table>
      <button className="ghost small" onClick={() => setF({ ...f, points: [...f.points, { label: '', reference: null, measured: null, tolerance: null, unit: f.points[0]?.unit ?? '', mode: 'within' }] })}>+ Add point</button>
      <Field label="Notes (optional)"><input value={f.notes} maxLength={1000} onChange={(e) => setF({ ...f, notes: e.target.value })} /></Field>
      <ErrorNote msg={err} />
    </Modal>
  );
}

function Budgets() {
  const { current, hasRole } = useSession();
  const cid = current!.company_id;
  const planner = hasRole('admin', 'manager');
  const [n, setN] = useState(0);
  const [edit, setEdit] = useState<Budget | 'new' | null>(null);
  const list = useLoad(() => supabase.from('uncertainty_budgets').select('id, name, version, previous_id, method_code, applies_to, quantity, unit, components, coverage_k, status, approved_at, approver:company_members!approved_by(full_name)')
    .eq('company_id', cid).is('voided_at', null).neq('status', 'withdrawn').order('name').order('version', { ascending: false }), [cid, n]);
  const rows = (list.data ?? []) as unknown as Budget[];
  return (
    <>
      <div className="toolbar">{planner && <button onClick={() => setEdit('new')}>New budget</button>}</div>
      <ErrorNote msg={list.error} />
      {!list.loading && rows.length === 0 && <Empty>No uncertainty budgets yet. A budget lists what affects a measurement (resolution, calibration, repeatability, velocity, temperature…) and works out the expanded uncertainty to quote with results.</Empty>}
      <div className="list">{rows.map((b) => { const r = budgetResult(b.components, Number(b.coverage_k)); return (
        <button key={b.id} className="row card" onClick={() => setEdit(b)}>
          <div className="row-main"><strong>{b.name}</strong> <span className="muted">v{b.version}</span> <Badge tone={b.status === 'approved' ? 'ok' : b.status === 'draft' ? 'amber' : 'neutral'}>{b.status}</Badge>
            <div className="muted small">{b.method_code} · {b.quantity}{b.applies_to && ` · ${b.applies_to}`}</div></div>
          <div className="budget-u">{formatU(r.U, b.unit, Number(b.coverage_k))}</div>
        </button>); })}</div>
      {edit && <BudgetEditor cid={cid} b={edit === 'new' ? null : edit} planner={planner} onClose={() => setEdit(null)} onSaved={() => { setEdit(null); setN(n + 1); }} />}
    </>
  );
}

function BudgetEditor({ cid, b, planner, onClose, onSaved }: { cid: string; b: Budget | null; planner: boolean; onClose: () => void; onSaved: () => void }) {
  const { hasRole } = useSession();
  const methods = useLoad(() => supabase.from('ndt_methods').select('code, name').order('code'), []);
  const editable = planner && (!b || b.status === 'draft');
  const [f, setF] = useState(() => ({ name: b?.name ?? 'UT thickness — dual probe gauge', method_code: b?.method_code ?? 'UT', applies_to: b?.applies_to ?? '', quantity: b?.quantity ?? 'Thickness',
    unit: b?.unit ?? 'mm', coverage_k: Number(b?.coverage_k ?? 2), components: b?.components ?? SAMPLE_UT_THICKNESS }));
  const [external, setExternal] = useState('');
  const [err, setErr] = useState<string | null>(null);
  const r = budgetResult(f.components, f.coverage_k);
  const setC = (i: number, patch: Partial<Component>) => setF({ ...f, components: f.components.map((c, k) => (k === i ? { ...c, ...patch } : c)) });
  const valid = f.name.trim().length > 1 && f.components.length > 0 && f.components.every((c) => c.source.trim() && c.value !== null);
  async function save() {
    setErr(null);
    const row = { name: f.name.trim(), method_code: f.method_code, applies_to: f.applies_to.trim() || null, quantity: f.quantity.trim() || 'Thickness', unit: f.unit.trim() || 'mm',
      coverage_k: f.coverage_k, components: f.components.map((c) => ({ ...c, source: c.source.trim() })) };
    const { error } = b ? await supabase.from('uncertainty_budgets').update(row).eq('id', b.id) : await supabase.from('uncertainty_budgets').insert({ company_id: cid, ...row });
    if (error) setErr(friendlyError(error.message)); else onSaved();
  }
  async function approve() {
    setErr(null);
    if (b && JSON.stringify(f.components) !== JSON.stringify(b.components)) { setErr('Save your changes first.'); return; }
    const { error } = await supabase.rpc('approve_budget', { p_budget: b!.id, p_external: external.trim() || null });
    if (error) setErr(friendlyError(error.message)); else onSaved();
  }
  async function revise() {
    const { error } = await supabase.rpc('revise_budget', { p_budget: b!.id });
    if (error) setErr(friendlyError(error.message)); else onSaved();
  }
  const mlist = (methods.data ?? []) as { code: string; name: string }[];
  return (
    <Modal title={b ? `${b.name} — v${b.version}` : 'New uncertainty budget'} onClose={onClose} wide
      footer={<>
        {b?.status === 'draft' && planner && <span className="approve-row">
          {hasRole('admin') && <input placeholder="External Level 3 (if not you)" value={external} onChange={(e) => setExternal(e.target.value)} aria-label="External Level 3" />}
          <button className="ghost" onClick={approve}>Approve</button></span>}
        {b?.status === 'approved' && planner && <button className="ghost" onClick={revise}>New version</button>}
        {editable && <button disabled={!valid} onClick={save}>Save draft</button>}</>}>
      {b?.status === 'approved' && <p className="small"><Badge tone="ok">Approved</Badge> by {b.approver?.full_name ?? '—'} {b.approved_at && fmtDate(b.approved_at)}. Approved budgets are frozen; make a new version to change it.</p>}
      <fieldset disabled={!editable} className="plain-fieldset">
        <div className="grid2">
          <Field label="Name"><input value={f.name} onChange={(e) => setF({ ...f, name: e.target.value })} /></Field>
          <Field label="Applies to" hint="Instrument type, range, material"><input value={f.applies_to} placeholder="e.g. Dual-probe gauges, 2–50 mm, carbon steel" onChange={(e) => setF({ ...f, applies_to: e.target.value })} /></Field>
        </div>
        <div className="grid3">
          <Field label="Method"><select value={f.method_code} onChange={(e) => setF({ ...f, method_code: e.target.value })}>{mlist.map((m) => <option key={m.code} value={m.code}>{m.code} — {m.name}</option>)}</select></Field>
          <Field label="Quantity / unit"><div className="row-inputs"><input value={f.quantity} onChange={(e) => setF({ ...f, quantity: e.target.value })} /><input className="unit" value={f.unit} onChange={(e) => setF({ ...f, unit: e.target.value })} /></div></Field>
          <Field label="Coverage factor k"><input inputMode="decimal" value={f.coverage_k} onChange={(e) => setF({ ...f, coverage_k: Number(e.target.value) || 2 })} /></Field>
        </div>
        <table className="tbl compact budget-edit"><thead><tr><th>Source of uncertainty</th><th className="num">± value</th><th>Distribution</th><th className="num">k</th><th className="num">Sensitivity</th><th className="num">u</th><th /></tr></thead>
          <tbody>{f.components.map((c, i) => (
            <tr key={i}>
              <td><input value={c.source} aria-label="Source" onChange={(e) => setC(i, { source: e.target.value })} title={c.note} /></td>
              <td><input inputMode="decimal" className="n" aria-label="Value" value={c.value ?? ''} onChange={(e) => setC(i, { value: num(e.target.value) })} /></td>
              <td><select value={c.distribution} aria-label="Distribution" title={DIST[c.distribution].hint} onChange={(e) => setC(i, { distribution: e.target.value as Dist })}>
                {Object.entries(DIST).map(([k, d]) => <option key={k} value={k}>{d.label}</option>)}</select></td>
              <td>{c.distribution === 'normal' ? <input inputMode="decimal" className="n" aria-label="k" value={c.k ?? 2} onChange={(e) => setC(i, { k: num(e.target.value) })} /> : <span className="muted">—</span>}</td>
              <td><input inputMode="decimal" className="n" aria-label="Sensitivity" value={c.sensitivity ?? 1} onChange={(e) => setC(i, { sensitivity: num(e.target.value) })} /></td>
              <td className="num">{componentU(c).toFixed(4)}</td>
              <td>{editable && <button className="ghost small" aria-label="Remove" onClick={() => setF({ ...f, components: f.components.filter((_, k) => k !== i) })}>×</button>}</td>
            </tr>))}</tbody>
          <tfoot><tr><td colSpan={5} className="num">Combined standard uncertainty u<sub>c</sub></td><td className="num"><b>{r.uc.toFixed(4)}</b></td><td /></tr>
            <tr><td colSpan={5} className="num">Expanded uncertainty U = k × u<sub>c</sub></td><td className="num" colSpan={2}><b className="budget-total">{formatU(r.U, f.unit, f.coverage_k)}</b></td></tr></tfoot>
        </table>
        {editable && <button className="ghost small" onClick={() => setF({ ...f, components: [...f.components, { source: '', value: null, distribution: 'rectangular' }] })}>+ Add source</button>}
      </fieldset>
      {!b && <p className="muted small">Starts from a typical UT thickness budget. Replace the values with your own (from your calibration certificates and repeatability trials) before approving.</p>}
      <ErrorNote msg={err} />
    </Modal>
  );
}
