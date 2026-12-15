import { useState } from 'react';
import { supabase } from '../lib/supabase';
import { useSession } from '../lib/session';
import { useLoad, friendlyError } from '../lib/data';
import { Badge, ErrorNote, Field, Modal, PageHeader } from '../components/ui';
import TechniquePicker from './TechniquePicker';
import { TEMPLATES, num, templateFor, type WorksheetTemplate } from './templates';

export interface EffectiveRule {
  template: string; key: string; label: string; required: boolean; min_value: number | null; max_value: number | null; unit: string | null;
  when_key: string | null; when_value: string | null; source: 'default' | 'company'; rule_id: string;
  default_required: boolean | null; default_min: number | null; default_max: number | null; looser: boolean;
}

const range = (min: number | null, max: number | null, unit: string | null) =>
  min != null && max != null ? `${min}–${max} ${unit ?? ''}` : min != null ? `≥ ${min} ${unit ?? ''}` : max != null ? `≤ ${max} ${unit ?? ''}` : '—';

// Which fields a worksheet must record, and the limits, for this company.
export default function Limits() {
  const { current, hasRole } = useSession();
  const cid = current!.company_id;
  const canEdit = hasRole('admin', 'manager', 'reviewer');
  const [tpl, setTpl] = useState(TEMPLATES[0].key);
  const [edit, setEdit] = useState<null | { field: { key: string; label: string; unit?: string }; rule?: EffectiveRule }>(null);
  const rules = useLoad(() => supabase.rpc('effective_rules', { p_company: cid }), [cid]);
  const t = TEMPLATES.find((x) => x.key === tpl)!;
  const all = ((rules.data ?? []) as EffectiveRule[]).filter((r) => r.template === tpl);
  const fields = [...t.fields.filter((f) => f.section !== 'Results' && f.type !== 'textarea'), { key: '_consumables', label: 'Consumables listed', section: 'Test conditions' as const }];
  const optionLabel = (key: string | null) => t.fields.find((f) => f.key === key)?.label ?? key;

  return (
    <section>
      <PageHeader title="Test condition limits" sub="What each results sheet must record before it can be completed, and the limits. Defaults follow common ISO practice — set your own to match your procedures. Every change needs a reason and is kept in the audit trail." />
      <div className="card pickcard"><TechniquePicker method={templateFor(tpl).method} template={tpl} onChange={(_m, k) => setTpl(k)} /></div>
      <ErrorNote msg={rules.error} />
      <table className="tbl limits">
        <thead><tr><th>Field</th><th>When</th><th>Required</th><th>Limit</th><th>Source</th><th></th></tr></thead>
        <tbody>
          {fields.flatMap((f) => {
            const rs = all.filter((r) => r.key === f.key);
            const unit = 'unit' in f ? f.unit : undefined;
            if (!rs.length) return [(
              <tr key={f.key} className="dimrow">
                <td>{f.label}</td><td className="muted">—</td><td className="muted">No</td><td className="muted">—</td><td className="muted">—</td>
                <td>{canEdit && <button className="ghost small" onClick={() => setEdit({ field: { key: f.key, label: f.label, unit } })}>Require…</button>}</td>
              </tr>)];
            return rs.map((r) => (
              <tr key={r.rule_id}>
                <td><strong>{f.label}</strong></td>
                <td className="small">{r.when_key ? <>{optionLabel(r.when_key)}: <em>{r.when_value}</em></> : <span className="muted">Always</span>}</td>
                <td>{r.required ? 'Yes' : 'No'}</td>
                <td>{f.key === '_consumables' ? '' : range(r.min_value, r.max_value, r.unit)}
                  {r.source === 'company' && r.default_required !== null && <div className="muted small">Default: {r.default_required ? 'required' : 'optional'}{(r.default_min != null || r.default_max != null) && `, ${range(r.default_min, r.default_max, r.unit)}`}</div>}</td>
                <td>{r.source === 'company' ? <Badge tone={r.looser ? 'amber' : 'accent'}>{r.looser ? 'Company — looser than default' : 'Company'}</Badge> : <Badge>Default</Badge>}</td>
                <td>{canEdit && <button className="ghost small" onClick={() => setEdit({ field: { key: f.key, label: f.label, unit: r.unit ?? unit }, rule: r })}>Change…</button>}</td>
              </tr>));
          })}
        </tbody>
      </table>
      {edit && <EditRule cid={cid} template={t} field={edit.field} rule={edit.rule} onClose={() => setEdit(null)} onSaved={() => { setEdit(null); rules.reload(); }} />}
    </section>
  );
}

function EditRule({ cid, template, field, rule, onClose, onSaved }: { cid: string; template: WorksheetTemplate; field: { key: string; label: string; unit?: string }; rule?: EffectiveRule; onClose: () => void; onSaved: () => void }) {
  const [required, setRequired] = useState(rule?.required ?? true);
  const [min, setMin] = useState(rule?.min_value != null ? String(rule.min_value) : '');
  const [max, setMax] = useState(rule?.max_value != null ? String(rule.max_value) : '');
  const [reason, setReason] = useState('');
  const [err, setErr] = useState<string | null>(null);
  const numeric = template.fields.find((f) => f.key === field.key)?.type === 'number';
  const dMin = rule?.default_min ?? null; const dMax = rule?.default_max ?? null;
  const nMin = num(min); const nMax = num(max);
  const looser = rule && rule.default_required !== null && ((rule.default_required && !required) || (dMin != null && (nMin == null || nMin < dMin)) || (dMax != null && (nMax == null || nMax > dMax)));
  async function save() {
    const { error } = await supabase.rpc('set_company_rule', { p_company: cid, p_template: template.key, p_key: field.key, p_label: rule?.label ?? field.label,
      p_required: required, p_min: numeric ? nMin : null, p_max: numeric ? nMax : null, p_unit: rule?.unit ?? field.unit ?? null,
      p_when_key: rule?.when_key ?? null, p_when_value: rule?.when_value ?? null, p_reason: reason });
    if (error) setErr(friendlyError(error.message)); else onSaved();
  }
  async function reset() {
    const { error } = await supabase.rpc('reset_company_rule', { p_rule: rule!.rule_id, p_reason: reason });
    if (error) setErr(friendlyError(error.message)); else onSaved();
  }
  return (
    <Modal title={`${template.name} — ${field.label}`} onClose={onClose}
      footer={<>{rule?.source === 'company' && <button className="ghost" disabled={!reason.trim()} onClick={reset}>{rule.default_required === null ? 'Remove requirement' : 'Back to default'}</button>}
        <button className="ghost" onClick={onClose}>Cancel</button><button disabled={!reason.trim()} onClick={save}>Save</button></>}>
      {rule?.when_key && <p className="muted">Applies when {template.fields.find((f) => f.key === rule.when_key)?.label} is “{rule.when_value}”.</p>}
      <label className="check"><input type="checkbox" checked={required} onChange={(e) => setRequired(e.target.checked)} /> Must be recorded before results can be completed</label>
      {numeric && (
        <div className="grid2">
          <Field label={`Minimum${field.unit ? ` (${field.unit})` : ''}`} hint={dMin != null ? `Default ${dMin}` : undefined}><input inputMode="decimal" value={min} onChange={(e) => setMin(e.target.value)} /></Field>
          <Field label={`Maximum${field.unit ? ` (${field.unit})` : ''}`} hint={dMax != null ? `Default ${dMax}` : undefined}><input inputMode="decimal" value={max} onChange={(e) => setMax(e.target.value)} /></Field>
        </div>
      )}
      {looser && <p className="warn">This is looser than the default. Make sure your procedure (and the client's spec) allows it — the reason should say where.</p>}
      <Field label="Reason" hint="e.g. procedure and clause, or client spec"><input autoFocus value={reason} onChange={(e) => setReason(e.target.value)} placeholder="e.g. CN-PT-001 Rev 2 cl. 6.3" /></Field>
      <ErrorNote msg={err} />
    </Modal>
  );
}
