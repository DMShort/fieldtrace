// Company settings (admins): details, branding on client documents, accreditation, invoicing defaults,
// and the data export. Branding is frozen into each document when it's issued.
import { useEffect, useState } from 'react';
import { supabase, MODULES } from '../lib/supabase';
import { useSession } from '../lib/session';
import { useLoad, friendlyError } from '../lib/data';
import { prepareFile, uploadFile, useFileUrl } from '../lib/files';
import { ErrorNote, Field, PageHeader } from '../components/ui';
import { TECHNIQUES } from '../reports/templates';
import DataExport from './DataExport';

interface Co {
  id: string; name: string; abn: string | null; address: string | null; phone: string | null; email: string | null;
  logo_path: string | null; brand_colour: string | null; report_footer: string | null;
  accreditation_text: string | null; accreditation_logo_path: string | null; accredited_methods: string[];
  payment_details: string | null; invoice_terms_days: number; client_links: boolean; quote_terms: string | null; charge_ordinary_hours: number;
}

export default function Company() {
  const { current, hasModule } = useSession();
  const cid = current!.company_id;
  const co = useLoad(() => supabase.from('companies').select('*').eq('id', cid).single(), [cid]);
  const c = co.data as unknown as Co | null;
  if (!c) return <p className="muted">Loading…</p>;
  return (
    <section className="company-settings">
      <PageHeader title="Company" sub="Your details and how your reports, quotes and invoices look. Changes apply to documents issued from now on — issued copies never change." />
      <Details c={c} onSaved={co.reload} />
      <Branding c={c} onSaved={co.reload} />
      <Accreditation c={c} onSaved={co.reload} />
      {hasModule('commercial') && <Invoicing c={c} onSaved={co.reload} />}
      <ClientSharing c={c} onSaved={co.reload} />
      <DataExport />
      <p className="muted small">Modules on this account: {MODULES.filter((m) => m.base || hasModule(m.key)).map((m) => m.name).join(', ')}.</p>
    </section>
  );
}

function useSave(c: Co, onSaved: () => void) {
  const [err, setErr] = useState<string | null>(null);
  const [ok, setOk] = useState<string | null>(null);
  async function save(v: Partial<Co>, msg = 'Saved') {
    setErr(null); setOk(null);
    const { error } = await supabase.from('companies').update(v).eq('id', c.id);
    if (error) setErr(friendlyError(error.message)); else { setOk(msg); onSaved(); setTimeout(() => setOk(null), 2500); }
  }
  return { err, ok, save, setErr };
}

function Details({ c, onSaved }: { c: Co; onSaved: () => void }) {
  const [f, setF] = useState({ name: c.name, abn: c.abn ?? '', address: c.address ?? '', phone: c.phone ?? '', email: c.email ?? '' });
  const s = useSave(c, onSaved);
  return (
    <div className="card">
      <div className="pagehead"><h3>Details</h3>{s.ok && <span className="ok-text small">✓ {s.ok}</span>}</div>
      <div className="grid2">
        <Field label="Company name"><input value={f.name} onChange={(e) => setF({ ...f, name: e.target.value })} /></Field>
        <Field label="ABN"><input value={f.abn} onChange={(e) => setF({ ...f, abn: e.target.value })} /></Field>
        <Field label="Address"><input value={f.address} onChange={(e) => setF({ ...f, address: e.target.value })} /></Field>
        <Field label="Phone"><input value={f.phone} onChange={(e) => setF({ ...f, phone: e.target.value })} /></Field>
        <Field label="Email"><input type="email" value={f.email} onChange={(e) => setF({ ...f, email: e.target.value })} /></Field>
      </div>
      <button disabled={!f.name.trim()} onClick={() => s.save({ name: f.name.trim(), abn: f.abn || null, address: f.address || null, phone: f.phone || null, email: f.email || null })}>Save details</button>
      <ErrorNote msg={s.err} />
    </div>
  );
}

function ImagePick({ label, path, onPicked, onClear, busy }: { label: string; path: string | null; onPicked: (f: File) => void; onClear: () => void; busy: boolean }) {
  const { url } = useFileUrl(path);
  return (
    <div className="imgpick">
      <div className="imgpick-box">{url ? <img src={url} alt={label} /> : <span className="muted small">No {label.toLowerCase()}</span>}</div>
      <div className="actions">
        <label className="btn ghost small">{busy ? 'Uploading…' : path ? `Replace ${label.toLowerCase()}…` : `Upload ${label.toLowerCase()}…`}
          <input type="file" accept="image/png,image/jpeg,image/webp" hidden aria-label={`${label} file`} onChange={(e) => { const f = e.target.files?.[0]; e.target.value = ''; if (f) onPicked(f); }} /></label>
        {path && <button className="ghost small" onClick={onClear}>Remove</button>}
      </div>
    </div>
  );
}

async function uploadImage(cid: string, file: File) {
  if (!/^image\/(png|jpeg|webp)$/.test(file.type)) throw new Error('Use a PNG, JPEG or WebP image.');
  const p = await prepareFile(file);
  return uploadFile(cid, 'branding', 'company', p);
}

function Branding({ c, onSaved }: { c: Co; onSaved: () => void }) {
  const s = useSave(c, onSaved);
  const [busy, setBusy] = useState(false);
  const [colour, setColour] = useState(c.brand_colour ?? '#1f6f64');
  const [footer, setFooter] = useState(c.report_footer ?? '');
  useEffect(() => { setColour(c.brand_colour ?? '#1f6f64'); setFooter(c.report_footer ?? ''); }, [c.brand_colour, c.report_footer]);
  async function logo(f: File) {
    setBusy(true);
    try { const path = await uploadImage(c.id, f); await s.save({ logo_path: path }, 'Logo updated'); } catch (e) { s.setErr((e as Error).message); }
    setBusy(false);
  }
  return (
    <div className="card">
      <div className="pagehead"><h3>Branding on documents</h3>{s.ok && <span className="ok-text small">✓ {s.ok}</span>}</div>
      <div className="brand-grid">
        <div>
          <Field label="Logo" hint="Shown at the top of reports, quotes and invoices. A wide PNG with a transparent background looks best."><span /></Field>
          <ImagePick label="Logo" path={c.logo_path} busy={busy} onPicked={logo} onClear={() => s.save({ logo_path: null }, 'Logo removed')} />
          <Field label="Brand colour" hint="Used for headings and rules on your documents.">
            <span className="colour-pick"><input type="color" value={colour} onChange={(e) => setColour(e.target.value)} aria-label="Brand colour" />
              <input value={colour} onChange={(e) => setColour(e.target.value)} aria-label="Brand colour hex" className="mono" /></span></Field>
          <Field label="Footer on reports" hint="e.g. disclaimer, limitation of liability, document control note. Up to 600 characters.">
            <textarea rows={3} maxLength={600} value={footer} onChange={(e) => setFooter(e.target.value)} /></Field>
          <button onClick={() => s.save({ brand_colour: /^#[0-9a-f]{6}$/i.test(colour) ? colour : null, report_footer: footer.trim() || null })}>Save branding</button>
        </div>
        <BrandPreview c={c} colour={colour} footer={footer} />
      </div>
      <ErrorNote msg={s.err} />
    </div>
  );
}

function BrandPreview({ c, colour, footer }: { c: Co; colour: string; footer: string }) {
  const { url } = useFileUrl(c.logo_path);
  return (
    <div className="brand-preview" aria-label="Preview">
      <div className="muted small">Preview</div>
      <div className="paper mini" style={{ ['--brand' as string]: colour }}>
        <header className="p-head">
          <div>{url ? <img className="p-logo" src={url} alt="" /> : <div className="p-company">{c.name}</div>}
            <div className="p-small">{[c.address, c.phone].filter(Boolean).join(' · ')}</div></div>
          <div className="p-id"><div className="p-kind">Non-destructive testing report</div><div className="p-small">Report no. FT-26-0001-R1</div></div>
        </header>
        <h1 className="p-title">Digester 3 — UT thickness</h1>
        <div className="p-lines"><span /><span /><span /></div>
        {footer && <div className="p-docfoot">{footer}</div>}
      </div>
    </div>
  );
}

function Accreditation({ c, onSaved }: { c: Co; onSaved: () => void }) {
  const s = useSave(c, onSaved);
  const [text, setText] = useState(c.accreditation_text ?? '');
  const [methods, setMethods] = useState<string[]>(c.accredited_methods ?? []);
  const [busy, setBusy] = useState(false);
  async function mark(f: File) {
    setBusy(true);
    try { const path = await uploadImage(c.id, f); await s.save({ accreditation_logo_path: path }, 'Mark updated'); } catch (e) { s.setErr((e as Error).message); }
    setBusy(false);
  }
  return (
    <div className="card">
      <div className="pagehead"><h3>Accreditation</h3>{s.ok && <span className="ok-text small">✓ {s.ok}</span>}</div>
      <p className="muted small">If you're accredited (e.g. NATA to ISO/IEC 17025), the statement and mark appear only on reports where <b>every</b> technique is inside your accredited scope. Check your accreditation body's rules for using the mark.</p>
      <Field label="Accreditation statement"><textarea rows={2} maxLength={400} value={text} onChange={(e) => setText(e.target.value)}
        placeholder="e.g. Accredited for compliance with ISO/IEC 17025 – Testing. Accreditation No. 00000." /></Field>
      <fieldset className="modpick"><legend>Accredited techniques</legend>
        {TECHNIQUES.map((t) => <label key={t.code} className="chk"><input type="checkbox" checked={methods.includes(t.code)}
          onChange={(e) => setMethods(e.target.checked ? [...methods, t.code] : methods.filter((m) => m !== t.code))} /> {t.code}</label>)}
      </fieldset>
      <Field label="Accreditation mark (optional)"><span /></Field>
      <ImagePick label="Mark" path={c.accreditation_logo_path} busy={busy} onPicked={mark} onClear={() => s.save({ accreditation_logo_path: null }, 'Mark removed')} />
      <button onClick={() => s.save({ accreditation_text: text.trim() || null, accredited_methods: methods })}>Save accreditation</button>
      <ErrorNote msg={s.err} />
    </div>
  );
}

function Invoicing({ c, onSaved }: { c: Co; onSaved: () => void }) {
  const s = useSave(c, onSaved);
  const [f, setF] = useState({ payment_details: c.payment_details ?? '', invoice_terms_days: String(c.invoice_terms_days), quote_terms: c.quote_terms ?? '', charge_ordinary_hours: String(c.charge_ordinary_hours) });
  return (
    <div className="card">
      <div className="pagehead"><h3>Quotes and invoices</h3>{s.ok && <span className="ok-text small">✓ {s.ok}</span>}</div>
      <div className="grid2">
        <Field label="Payment terms (days)"><input inputMode="numeric" value={f.invoice_terms_days} onChange={(e) => setF({ ...f, invoice_terms_days: e.target.value.replace(/\D/g, '') })} /></Field>
        <Field label="Ordinary hours charged per day" hint="Weekday hours after this are charged as overtime."><input inputMode="decimal" value={f.charge_ordinary_hours} onChange={(e) => setF({ ...f, charge_ordinary_hours: e.target.value })} /></Field>
      </div>
      <Field label="How to pay (printed on invoices)"><textarea rows={2} value={f.payment_details} onChange={(e) => setF({ ...f, payment_details: e.target.value })} placeholder="Bank, BSB, account, reference" /></Field>
      <Field label="Standard quote terms"><textarea rows={3} value={f.quote_terms} onChange={(e) => setF({ ...f, quote_terms: e.target.value })} /></Field>
      <button onClick={() => s.save({ payment_details: f.payment_details.trim() || null, quote_terms: f.quote_terms.trim() || null,
        invoice_terms_days: Number(f.invoice_terms_days || 30), charge_ordinary_hours: Number(f.charge_ordinary_hours || 8) })}>Save</button>
      <ErrorNote msg={s.err} />
    </div>
  );
}

function ClientSharing({ c, onSaved }: { c: Co; onSaved: () => void }) {
  const s = useSave(c, onSaved);
  const [busy, setBusy] = useState(false);
  async function toggle(on: boolean) {
    if (!on && !confirm('Turn client links off? Every link already sent to clients will stop working straight away.')) return;
    setBusy(true); await s.save({ client_links: on }, on ? 'Client links on' : 'Client links off'); setBusy(false);
  }
  return (
    <div className="card">
      <div className="pagehead"><h3>Sharing with clients</h3>{s.ok && <span className="ok-text small">✓ {s.ok}</span>}</div>
      <label className="chk big">
        <input type="checkbox" aria-label="Allow client links" checked={c.client_links} disabled={busy} onChange={(e) => toggle(e.target.checked)} />
        <span><b>Allow client links</b><br />
          <span className="muted small">Lets you send a client a private link to an issued report, quote or invoice, so they can view and print it without an account.</span></span>
      </label>
      <p className="muted small">{c.client_links
        ? 'Turn this off if nothing should be viewable from outside your company. You\'ll then send documents as PDFs (Print / Save as PDF) attached to your own email.'
        : 'Client links are off. Nothing can be viewed from outside your company, and links sent before don\'t work. Send documents as PDFs attached to your own email.'}</p>
      <ErrorNote msg={s.err} />
    </div>
  );
}
