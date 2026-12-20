// On a worksheet (Raw data module): which verification checks it relied on, its measurement uncertainty, and the
// history of every results cell.
import { useState } from 'react';
import { supabase } from '../lib/supabase';
import { useLoad, friendlyError } from '../lib/data';
import { fmtDateTime } from '../lib/format';
import { Badge, ErrorNote, Modal } from '../components/ui';
import { CheckForm, useEquipment } from './RawData';
import { budgetResult, formatU, type Component } from './logic';
import type { WorksheetTemplate } from '../reports/templates';

interface Status { equipment_id: string; name: string; linked: { id: string; stage: 'before' | 'after'; passed: boolean; checked_at: string }[];
  same_day: { id: string; passed: boolean; checked_at: string } | null }
interface Ws { id: string; company_id: string; method_code: string; content: Record<string, unknown> }

export default function WorksheetRawData({ ws, template, locked, tick, onChange }: { ws: Ws; template: WorksheetTemplate; locked: boolean; tick: number; onChange: () => void }) {
  const [n, setN] = useState(0);
  const st = useLoad(() => supabase.rpc('worksheet_verification_status', { p_ws: ws.id }), [ws.id, n, tick]);
  const budgets = useLoad(() => supabase.from('uncertainty_budgets').select('id, name, version, unit, components, coverage_k').eq('company_id', ws.company_id)
    .eq('method_code', ws.method_code).eq('status', 'approved').is('voided_at', null), [ws.company_id, ws.method_code]);
  const equipment = useEquipment(ws.company_id);
  const [record, setRecord] = useState<string | null>(null);
  const [history, setHistory] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const list = (st.data ?? []) as Status[];
  const bl = (budgets.data ?? []) as { id: string; name: string; version: number; unit: string; components: Component[]; coverage_k: number }[];
  const hasUncertainty = template.fields.some((f) => f.key === 'uncertainty');

  async function link(verification: string, stage: 'before' | 'after') {
    setErr(null);
    const { error } = await supabase.from('worksheet_verifications').insert({ company_id: ws.company_id, worksheet_id: ws.id, verification_id: verification, stage });
    if (error) setErr(friendlyError(error.message)); else { setN(n + 1); onChange(); }
  }
  async function useBudget(id: string) {
    const b = bl.find((x) => x.id === id); if (!b) return;
    const r = budgetResult(b.components, Number(b.coverage_k));
    const text = `${formatU(r.U, b.unit, Number(b.coverage_k))} — ${b.name} v${b.version}`;
    const { error } = await supabase.from('worksheets').update({ content: { ...ws.content, uncertainty: text } }).eq('id', ws.id);
    if (error) setErr(friendlyError(error.message)); else onChange();
  }
  const missing = list.filter((e) => !e.linked.some((l) => l.stage === 'before'));
  return (
    <div className="card ws-rawdata">
      <div className="pagehead"><h3>Raw data checks</h3><button className="ghost small" onClick={() => setHistory(true)}>Cell history</button></div>
      {list.length === 0 ? <p className="muted small">Add the equipment above, then link its verification checks here.</p> : (
        <ul className="plain">{list.map((e) => (
          <li key={e.equipment_id} className="line">
            <span><strong>{e.name}</strong><br />
              {e.linked.length > 0
                ? e.linked.map((l) => <span key={l.id + l.stage} className="small">{l.stage === 'before' ? 'Before' : 'After'}: {l.passed ? <Badge tone="ok">pass</Badge> : <Badge tone="bad">fail</Badge>} {fmtDateTime(l.checked_at)} </span>)
                : <span className="small amber-text">No check linked yet</span>}</span>
            {!locked && <span className="ws-rd-actions">
              {e.same_day && !e.linked.some((l) => l.id === e.same_day!.id && l.stage === 'before') && <button className="ghost small" onClick={() => link(e.same_day!.id, 'before')}>Link today’s check{!e.same_day.passed && ' (failed)'} as before</button>}
              {e.same_day && e.linked.some((l) => l.stage === 'before') && !e.linked.some((l) => l.stage === 'after') && <button className="ghost small" onClick={() => setRecord(e.equipment_id)}>Record after-check</button>}
              {!e.same_day && <button className="ghost small" onClick={() => setRecord(e.equipment_id)}>Record a check</button>}
            </span>}
          </li>))}</ul>)}
      {missing.length > 0 && list.length > 0 && <p className="small amber-text">⚠ {missing.length} instrument{missing.length === 1 ? ' has' : 's have'} no before-use check linked.</p>}
      {hasUncertainty && <div className="ws-rd-u">
        <span className="small">Measurement uncertainty: <b>{String(ws.content.uncertainty ?? '') || '—'}</b></span>
        {!locked && (bl.length ? <select value="" onChange={(e) => useBudget(e.target.value)} aria-label="Use budget"><option value="">Use an approved budget…</option>
          {bl.map((b) => <option key={b.id} value={b.id}>{b.name} v{b.version} — {formatU(budgetResult(b.components, Number(b.coverage_k)).U, b.unit, Number(b.coverage_k))}</option>)}</select>
          : <span className="muted small"> No approved {ws.method_code} budget yet (Raw data → Uncertainty budgets).</span>)}
      </div>}
      <ErrorNote msg={err} />
      {record && <CheckForm cid={ws.company_id} equipment={equipment} presetEquipment={record} onClose={() => setRecord(null)}
        onSaved={async (id) => { const stage = list.find((e) => e.equipment_id === record)?.linked.some((l) => l.stage === 'before') ? 'after' : 'before'; setRecord(null); await link(id, stage); }} />}
      {history && <CellHistory ws={ws} template={template} onClose={() => setHistory(false)} />}
    </div>
  );
}

interface H { row_id: string; seq: string | null; action: string; at: string; recorded_at: string | null; reason: string | null; by: string | null; changes: Record<string, { from: unknown; to: unknown }> }

function CellHistory({ ws, template, onClose }: { ws: Ws; template: WorksheetTemplate; onClose: () => void }) {
  const h = useLoad(() => supabase.rpc('worksheet_cell_history', { p_ws: ws.id }), [ws.id]);
  const list = (h.data ?? []) as H[];
  const label = (k: string) => template.columns.find((c) => c.key === k)?.label ?? (k === 'value' ? 'Reading' : k);
  const show = (v: unknown) => (v === null || v === undefined || v === '' ? '—' : String(v));
  const byRow = new Map<string, H[]>();
  for (const e of list) byRow.set(e.row_id, [...(byRow.get(e.row_id) ?? []), e]);
  return (
    <Modal title="Cell history" onClose={onClose} wide>
      <p className="muted small">Every change to every results cell, oldest first: who, when (and when it was recorded on the device, if offline), the old and new value, and any reason.</p>
      <ErrorNote msg={h.error} />
      {[...byRow.entries()].map(([id, es]) => (
        <div key={id} className="cell-hist">
          <h4>Row {es[es.length - 1].seq ?? ''}{es.some((e) => e.action === 'VOID') && <Badge tone="neutral">removed</Badge>}</h4>
          <table className="tbl compact"><thead><tr><th>When</th><th>Who</th><th>Cell</th><th>From</th><th>To</th><th>Reason</th></tr></thead>
            <tbody>{es.flatMap((e) => {
              const ch = Object.entries(e.changes).filter(([k]) => !k.startsWith('_'));
              const when = <>{fmtDateTime(e.at)}{e.recorded_at && <div className="muted small">on device {fmtDateTime(e.recorded_at)}</div>}</>;
              if (!ch.length) return [<tr key={e.at}><td>{when}</td><td>{e.by ?? '—'}</td><td colSpan={3}>{e.action === 'VOID' ? 'Row removed' : e.action === 'INSERT' ? 'Row added' : 'Row changed'}</td><td>{e.reason ?? ''}</td></tr>];
              return ch.map(([k, v], i) => <tr key={e.at + k}><td>{i === 0 && when}</td><td>{i === 0 && (e.by ?? '—')}</td><td>{label(k)}</td>
                <td className="from">{e.action === 'INSERT' ? '' : show(v.from)}</td><td><b>{show(v.to)}</b></td><td>{i === 0 && (e.reason ?? '')}</td></tr>);
            })}</tbody></table>
        </div>))}
      {!h.loading && list.length === 0 && <p className="muted">No results recorded yet.</p>}
    </Modal>
  );
}
