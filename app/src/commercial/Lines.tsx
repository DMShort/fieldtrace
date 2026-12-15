import { useState } from 'react';
import { supabase } from '../lib/supabase';
import { useLoad, friendlyError, voidRecord } from '../lib/data';
import { ErrorNote, Modal, Badge } from '../components/ui';
import { TEMPLATES } from '../reports/templates';
import { KIND_LABEL, UNITS, lineAmount, money, totals } from './common';

export interface EditLine {
  id: string; seq: number; description: string; quantity: number; unit: string; rate: number; gst: boolean;
  kind?: string; band?: string | null; source?: string; method_code?: string | null; template?: string | null; pack_scope?: string | null;
}
interface RateItem { id: string; kind: string; band: string | null; description: string; unit: string; rate: number; gst: boolean }

const SOURCE: Record<string, string> = { quote: 'quoted', time: 'timesheets', site_change: 'site change', credit: 'credit', manual: '' };

/** Editable lines for a draft quote or invoice; read-only once locked. */
export default function Lines({ table, parent, companyId, rateCardId, lines, locked, quote, onChange }: {
  table: 'quote_lines' | 'invoice_lines'; parent: { key: 'quote_id' | 'invoice_id'; id: string }; companyId: string; rateCardId?: string | null;
  lines: EditLine[]; locked: boolean; quote?: boolean; onChange: () => void;
}) {
  const [err, setErr] = useState<string | null>(null);
  const [picking, setPicking] = useState(false);
  const t = totals(lines);
  const nextSeq = (lines.at(-1)?.seq ?? 0) + 1;

  async function patch(l: EditLine, v: Partial<EditLine>) {
    const { error } = await supabase.from(table).update(v).eq('id', l.id);
    if (error) setErr(friendlyError(error.message)); else { setErr(null); onChange(); }
  }
  async function add(v: Partial<EditLine>) {
    const { error } = await supabase.from(table).insert({ company_id: companyId, [parent.key]: parent.id, seq: nextSeq, quantity: 1, unit: 'each', rate: 0, description: 'New line', ...v });
    if (error) setErr(friendlyError(error.message)); else { setErr(null); onChange(); }
  }
  async function remove(l: EditLine) {
    const { error } = await voidRecord(table, l.id, 'Removed while drafting');
    if (error) setErr(friendlyError(error.message)); else onChange();
  }
  const num = (v: string) => (v === '' ? 0 : Number(v.replace(',', '.')));

  return (
    <div className="card lines">
      <div className="pagehead"><h3>Lines</h3>
        {!locked && <span className="actions">
          {rateCardId && <button className="ghost small" onClick={() => setPicking(true)}>+ From rate card</button>}
          <button className="ghost small" onClick={() => add({})}>+ Line</button></span>}</div>
      <table className="tbl lines-tbl">
        <thead><tr><th>Description</th><th className="num">Qty</th><th>Unit</th><th className="num">Rate</th><th>GST</th><th className="num">Amount</th><th /></tr></thead>
        <tbody>{lines.map((l) => (
          <tr key={l.id} className={l.source === 'site_change' && Number(l.rate) === 0 ? 'needs-price' : ''}>
            <td>
              {locked ? l.description : <input aria-label="Description" defaultValue={l.description} onBlur={(e) => e.target.value !== l.description && patch(l, { description: e.target.value.trim() || l.description })} />}
              {l.source && SOURCE[l.source] && <Badge tone={l.source === 'site_change' ? 'amber' : 'neutral'}>{SOURCE[l.source]}</Badge>}
              {quote && (locked ? (l.template && <div className="muted small">Job pack: {TEMPLATES.find((x) => x.key === l.template)?.name} — {l.pack_scope}</div>) : (
                <div className="pack-pick">
                  <select aria-label="Adds to job pack" value={l.template ?? ''} onChange={(e) => {
                    const tp = TEMPLATES.find((x) => x.key === e.target.value);
                    patch(l, { template: tp?.key ?? null, method_code: tp?.method ?? null, pack_scope: tp ? (l.pack_scope || l.description) : null });
                  }}>
                    <option value="">Not a test item</option>
                    {TEMPLATES.map((x) => <option key={x.key} value={x.key}>Adds to job pack: {x.name}</option>)}
                  </select>
                  {l.template && <input aria-label="What to test" placeholder="What to test" defaultValue={l.pack_scope ?? ''} onBlur={(e) => patch(l, { pack_scope: e.target.value.trim() || null })} />}
                </div>))}
            </td>
            <td className="num">{locked ? l.quantity : <input aria-label="Quantity" className="n" inputMode="decimal" defaultValue={String(l.quantity)} onBlur={(e) => num(e.target.value) !== Number(l.quantity) && patch(l, { quantity: num(e.target.value) })} />}</td>
            <td>{locked ? l.unit : <select aria-label="Unit" value={l.unit} onChange={(e) => patch(l, { unit: e.target.value })}>{UNITS.map((u) => <option key={u}>{u}</option>)}</select>}</td>
            <td className="num">{locked ? money(l.rate) : <input aria-label="Rate" className="n" inputMode="decimal" defaultValue={String(l.rate)} onBlur={(e) => num(e.target.value) !== Number(l.rate) && patch(l, { rate: num(e.target.value) })} />}</td>
            <td>{locked ? (l.gst ? 'Yes' : 'No') : <input type="checkbox" aria-label="GST" checked={l.gst} onChange={(e) => patch(l, { gst: e.target.checked })} />}</td>
            <td className="num">{money(lineAmount(l))}</td>
            <td>{!locked && <button className="ghost small danger" aria-label="Remove line" onClick={() => remove(l)}>×</button>}</td>
          </tr>))}</tbody>
        <tfoot>
          <tr><td colSpan={5} className="num">Subtotal</td><td className="num">{money(t.subtotal)}</td><td /></tr>
          <tr><td colSpan={5} className="num">GST</td><td className="num">{money(t.gst)}</td><td /></tr>
          <tr className="grand"><td colSpan={5} className="num"><strong>Total</strong></td><td className="num"><strong>{money(t.total)}</strong></td><td /></tr>
        </tfoot>
      </table>
      {lines.some((l) => l.source === 'site_change' && Number(l.rate) === 0) && <p className="warn small">Price the site changes (or remove them) before issuing.</p>}
      <ErrorNote msg={err} />
      {picking && rateCardId && <RatePicker cardId={rateCardId} onClose={() => setPicking(false)}
        onPick={async (i) => { setPicking(false); await add({ description: i.description, unit: i.unit, rate: i.rate, gst: i.gst, ...(quote ? { kind: i.kind, band: i.band } : {}) }); }} />}
    </div>
  );
}

function RatePicker({ cardId, onClose, onPick }: { cardId: string; onClose: () => void; onPick: (i: RateItem) => void }) {
  const items = useLoad(() => supabase.from('rate_items').select('*').eq('rate_card_id', cardId).is('voided_at', null).order('kind'), [cardId]);
  return (
    <Modal title="Add from rate card" onClose={onClose}>
      <ul className="plain">{((items.data ?? []) as RateItem[]).map((i) => (
        <li key={i.id} className="line"><span><Badge tone="neutral">{KIND_LABEL[i.kind]}</Badge> {i.description} <span className="muted small">{money(i.rate)} / {i.unit}</span></span>
          <button className="small" onClick={() => onPick(i)}>Add</button></li>))}</ul>
    </Modal>
  );
}
