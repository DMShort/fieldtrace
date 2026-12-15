import { Field } from '../components/ui';
import { TECHNIQUES, templatesFor } from './templates';

// Two-step picker: technique, then sub-technique (the results sheet).
export default function TechniquePicker({ method, template, onChange, exclude }: { method: string; template: string; onChange: (method: string, template: string) => void; exclude?: string }) {
  return (
    <div className="grid2">
      <Field label="Technique"><select value={method} onChange={(e) => onChange(e.target.value, templatesFor(e.target.value)[0]?.key ?? '')}>
        {TECHNIQUES.filter((x) => x.code !== exclude).map((x) => <option key={x.code} value={x.code}>{x.name}</option>)}</select></Field>
      <Field label="Sub-technique"><select value={template} onChange={(e) => onChange(method, e.target.value)}>
        {templatesFor(method).map((x) => <option key={x.key} value={x.key}>{x.sub}</option>)}</select></Field>
    </div>
  );
}
