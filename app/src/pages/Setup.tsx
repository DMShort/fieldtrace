import { Checklist, useGettingStarted } from './GettingStarted';
import { useState } from 'react';
import { supabase, MODULES } from '../lib/supabase';
import { useSession } from '../lib/session';
import { useLoad, friendlyError, type Client, type Member } from '../lib/data';
import { Badge, ErrorNote, Field, PageHeader, RoleChips } from '../components/ui';
import { AddPerson } from './People';
import { ClientForm } from './Clients';

interface Company { id: string; name: string; abn: string | null; address: string | null; phone: string | null; email: string | null; job_number_format: string; setup_completed_at: string | null }

const STEPS = ['Company', 'People', 'Clients', 'Finish'] as const;

// First-time setup for a new company. Can be re-run any time from Admin.
export default function Setup() {
  const { current, modules, refreshModules } = useSession();
  const cid = current!.company_id;
  const [step, setStep] = useState(0);
  const company = useLoad(() => supabase.from('companies').select('*').eq('id', cid).single(), [cid]);
  const people = useLoad(() => supabase.from('company_members').select('*').eq('company_id', cid).order('full_name'), [cid]);
  const clients = useLoad(() => supabase.from('clients').select('*').eq('company_id', cid).is('voided_at', null).order('name'), [cid]);
  const [modal, setModal] = useState<null | 'person' | 'client'>(null);
  const [err, setErr] = useState<string | null>(null);
  const c = company.data as Company | null;
  const gs = useGettingStarted(cid);

  async function finish() {
    const { error } = await supabase.rpc('complete_setup', { p_company: cid });
    if (error) { setErr(error.message); return; }
    refreshModules();
    location.assign('/'); // reload so the company record (setup done) refreshes everywhere
  }

  return (
    <section className="wizard">
      <PageHeader title="Company setup" sub="Takes about ten minutes. Everything here can be changed later." />
      <ol className="wsteps">{STEPS.map((s, i) => <li key={s} className={i === step ? 'on' : i < step ? 'done' : ''} onClick={() => setStep(i)}>{i + 1}. {s}</li>)}</ol>

      {step === 0 && c && <CompanyStep c={c} onSaved={() => { company.reload(); setStep(1); }} />}

      {step === 1 && (
        <div className="card">
          <h3>People</h3>
          <p className="muted">Add your technicians, managers and office staff. Each person gets an invite to sign in. You can add qualifications, VoCs and eye tests from their page afterwards.</p>
          <ul className="plain">{((people.data ?? []) as Member[]).map((m) => (
            <li key={m.id} className="line"><span>{m.full_name} <span className="muted small">{m.invite_email}</span></span><RoleChips roles={m.roles} /></li>))}</ul>
          <div className="wnav"><button className="ghost" onClick={() => setModal('person')}>+ Add person</button><span /><button className="ghost" onClick={() => setStep(0)}>Back</button><button onClick={() => setStep(2)}>Next</button></div>
        </div>
      )}

      {step === 2 && (
        <div className="card">
          <h3>Clients</h3>
          <p className="muted">Add the clients you work for most. Sites can be added from each client's page.</p>
          <ul className="plain">{((clients.data ?? []) as Client[]).map((x) => (
            <li key={x.id} className="line"><span>{x.name}</span>{x.requires_voc && <Badge tone="accent">VoC required</Badge>}</li>))}</ul>
          <div className="wnav"><button className="ghost" onClick={() => setModal('client')}>+ Add client</button><span /><button className="ghost" onClick={() => setStep(1)}>Back</button><button onClick={() => setStep(3)}>Next</button></div>
        </div>
      )}

      {step === 3 && (
        <div className="card">
          <h3>Ready to go</h3>
          <p>Your licence includes:</p>
          <div className="chips">{MODULES.map((m) => <Badge key={m.key} tone={modules.has(m.key) ? 'ok' : 'neutral'}>{modules.has(m.key) ? '✔' : '—'} {m.name}</Badge>)}</div>
          <p>After setup, these get you to your first report. The list stays on your dashboard and ticks off as you go:</p>
          {gs && <Checklist g={gs} compact />}
          <ErrorNote msg={err} />
          <div className="wnav"><span /><button className="ghost" onClick={() => setStep(2)}>Back</button><button onClick={finish}>Finish setup</button></div>
        </div>
      )}

      {modal === 'person' && <AddPerson companyId={cid} onClose={() => setModal(null)} onSaved={() => { setModal(null); people.reload(); }} />}
      {modal === 'client' && <ClientForm cid={cid} onClose={() => setModal(null)} onSaved={() => { setModal(null); clients.reload(); }} />}
    </section>
  );
}

function CompanyStep({ c, onSaved }: { c: Company; onSaved: () => void }) {
  const [f, setF] = useState({ name: c.name, abn: c.abn ?? '', address: c.address ?? '', phone: c.phone ?? '', email: c.email ?? '', job_number_format: c.job_number_format });
  const [err, setErr] = useState<string | null>(null);
  const valid = /\{#+\}/.test(f.job_number_format);
  async function save() {
    const { error } = await supabase.from('companies').update({ ...f, abn: f.abn || null, address: f.address || null, phone: f.phone || null, email: f.email || null }).eq('id', c.id);
    if (error) setErr(friendlyError(error.message)); else onSaved();
  }
  return (
    <div className="card">
      <h3>Company details</h3>
      <p className="muted">These appear on your reports, quotes and invoices.</p>
      <div className="grid2">
        <Field label="Company name"><input value={f.name} onChange={(e) => setF({ ...f, name: e.target.value })} /></Field>
        <Field label="ABN"><input value={f.abn} onChange={(e) => setF({ ...f, abn: e.target.value })} /></Field>
        <Field label="Address"><input value={f.address} onChange={(e) => setF({ ...f, address: e.target.value })} /></Field>
        <Field label="Phone"><input value={f.phone} onChange={(e) => setF({ ...f, phone: e.target.value })} /></Field>
        <Field label="Email"><input type="email" value={f.email} onChange={(e) => setF({ ...f, email: e.target.value })} /></Field>
        <Field label="Job number format" hint={valid ? `Next jobs look like ${preview(f.job_number_format)}` : 'Must include {###} for the running number'}>
          <input value={f.job_number_format} onChange={(e) => setF({ ...f, job_number_format: e.target.value })} /></Field>
      </div>
      <p className="muted small">Use {'{YY}'} or {'{YYYY}'} for the year and {'{####}'} for the running number (one # per digit). Numbering restarts each year.</p>
      <ErrorNote msg={err} />
      <div className="wnav"><span /><button disabled={!valid || !f.name.trim()} onClick={save}>Save and continue</button></div>
    </div>
  );
}

function preview(fmt: string) {
  const y = new Date().getFullYear();
  const m = fmt.match(/\{#+\}/);
  const n = m ? '1'.padStart(m[0].length - 2, '0') : '';
  return fmt.replace(/\{#+\}/, n).replace('{YYYY}', String(y)).replace('{YY}', String(y).slice(2));
}
