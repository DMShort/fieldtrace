// Public sales page: /welcome. Works signed in or out; the demo buttons sign into the shared demo company.
import { useState } from 'react';
import { supabase, getConfig, type ModuleKey } from '../lib/supabase';
import { useSession } from '../lib/session';
import { ANNUAL_MONTHS, DEPLOYMENTS, MODULE_INFO, PRICE_NOTE } from './pricing';
import './sales.css';

const DEMO_USERS = [
  { email: 'manager@demo.fieldtrace', who: 'Sam — manager & reviewer', what: 'Quotes, job packs, reviewing and issuing reports, approving time, invoices' },
  { email: 'casey@demo.fieldtrace', who: 'Casey — technician', what: 'On-site results, photos, the timesheet clock, offline mode (best on a phone)' },
  { email: 'admin@demo.fieldtrace', who: 'Alex — company admin', what: 'People, qualifications, equipment, company setup, the audit trail' },
];
const money = (n: number) => n.toLocaleString('en-AU', { style: 'currency', currency: 'AUD', maximumFractionDigits: 0 });
const price = (n: number | null, base?: boolean) => (n == null ? 'Price on request' : (base ? '' : '+') + money(n));

export default function Sales() {
  const { session } = useSession();
  const [demoErr, setDemoErr] = useState<string | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const DEMO_ON = getConfig().mode === 'hosted' && import.meta.env.VITE_DEMO !== '0';

  async function demo(email: string) {
    setBusy(email); setDemoErr(null);
    if (session) await supabase.auth.signOut();
    const { error } = await supabase.auth.signInWithPassword({ email, password: 'fieldtrace' });
    setBusy(null);
    if (error) { setDemoErr("The demo is being refreshed — try again in a minute."); return; }
    location.assign('/');
  }

  return (
    <div className="sales">
      <header className="s-top">
        <div className="brand"><span className="mark">◆</span> Fieldtrace</div>
        <nav><a href="#modules">Modules</a><a href="#trace">Traceability</a><a href="#pricing">Pricing</a><a href="#contact">Contact</a></nav>
        <a className="btn ghost small" href="/">{session ? 'Open Fieldtrace' : 'Sign in'}</a>
      </header>

      <section className="s-hero">
        <div>
          <p className="s-kicker">For NDT and inspection companies</p>
          <h1>From quote to invoice, every reading traced.</h1>
          <p className="s-lead">Job packs, NATA-style raw data, reviewed reports, timesheets and invoices in one place — with every edit
            recorded against who, when and why. Built by a working Level 3 NDT technician.</p>
          <div className="s-cta">
            {DEMO_ON && <a className="btn" href="#demo">Try the live demo</a>}
            <a className="btn ghost" href="#contact">Talk to us</a>
          </div>
        </div>
        <ul className="s-proof">
          <li><b>Works with no signal</b>Results, photos and the timesheet clock keep working on site and sync later.</li>
          <li><b>Audit-ready</b>Hash-chained history. Issued reports frozen and fingerprinted.</li>
          <li><b>Qualification-aware</b>ISO 9712 certs, VoCs and eye tests control who may test, review and issue.</li>
          <li><b>Your choice of hosting</b>Hosted, your own server, or a Windows app with no cloud.</li>
        </ul>
      </section>

      <section className="s-flow">
        {['Quote', 'Job pack', 'On site', 'Review & issue', 'Invoice'].map((s, i) => (
          <div key={s} className="s-step"><span>{i + 1}</span>{s}</div>))}
      </section>

      {DEMO_ON && (
        <section id="demo" className="s-sec">
          <h2>Try it now</h2>
          <p className="muted">A demo company with made-up jobs, people and rates. Change anything you like — it resets itself every night.</p>
          <div className="s-grid3">
            {DEMO_USERS.map((u) => (
              <button key={u.email} className="s-demo" disabled={!!busy} onClick={() => demo(u.email)}>
                <b>{u.who}</b><span>{u.what}</span><em>{busy === u.email ? 'Opening…' : 'Open the demo as ' + u.who.split(' ')[0] + ' →'}</em>
              </button>))}
          </div>
          {demoErr && <p className="error-text">{demoErr}</p>}
        </section>
      )}

      <section id="modules" className="s-sec">
        <h2>Start with Reports. Add what you need.</h2>
        <div className="s-mods">
          {MODULE_INFO.map((m) => (
            <div key={m.key} className="s-mod">
              <h3>{m.name}{m.base && <span className="s-tag">base</span>}</h3>
              <p>{m.blurb}</p>
              <ul>{m.points.map((p) => <li key={p}>{p}</li>)}</ul>
            </div>))}
        </div>
      </section>

      <section id="trace" className="s-sec s-trace">
        <h2>Traceability your auditors will ask for</h2>
        <div className="s-grid3">
          <div><h3>Every change recorded</h3><p>Old and new values, the person, the time and the reason — in a hash chain, so a changed record can't hide. Edits made offline keep the time they were made on site.</p></div>
          <div><h3>Reports stay as issued</h3><p>The client copy is frozen with a fingerprint. Changing it means a new revision that says what it supersedes and why. The audit trail stays inside your company.</p></div>
          <div><h3>Right person, right technique</h3><p>Qualifications, VoCs and eye tests decide who can test, review and issue each method. Out-of-cal equipment and expired consumables are flagged on the sheet.</p></div>
        </div>
      </section>

      <section id="pricing" className="s-sec">
        <h2>Pricing</h2>
        <div className="s-grid3">
          {DEPLOYMENTS.map((d) => <div key={d.key} className="s-dep"><h3>{d.name}</h3><p>{d.blurb}</p></div>)}
        </div>
        <table className="s-price">
          <thead><tr><th>Module</th><th>Hosted, per user per month</th><th>Self-hosted or Windows, per user per year</th></tr></thead>
          <tbody>
            {MODULE_INFO.map((m) => <tr key={m.key}><td>{m.name}{m.base && ' (required)'}</td>
              <td>{price(m.monthly, m.base)}</td><td>{price(m.monthly == null ? null : m.monthly * ANNUAL_MONTHS, m.base)}</td></tr>)}
          </tbody>
        </table>
        <p className="muted small">{PRICE_NOTE} Hosted plans are billed monthly with updates and backups included. Self-hosted and Windows licences are annual and include a year of updates.</p>
      </section>

      <section id="contact" className="s-sec">
        <h2>Talk to us</h2>
        <p className="muted">Tell us a little about your company and we'll set up a walkthrough or a trial account.</p>
        <Enquiry />
      </section>

      <footer className="s-foot">Fieldtrace is made by DS Technical, Western Australia.</footer>
    </div>
  );
}

function Enquiry() {
  const [f, setF] = useState({ name: '', company: '', email: '', phone: '', team: '', hosting: 'unsure', message: '', website: '' });
  const [mods, setMods] = useState<ModuleKey[]>([]);
  const [state, setState] = useState<'idle' | 'sending' | 'sent'>('idle');
  const [err, setErr] = useState<string | null>(null);
  const set = (k: keyof typeof f) => (e: React.ChangeEvent<HTMLInputElement | HTMLTextAreaElement | HTMLSelectElement>) => setF({ ...f, [k]: e.target.value });
  async function send(e: React.FormEvent) {
    e.preventDefault(); setErr(null); setState('sending');
    const { error } = await supabase.rpc('submit_enquiry', { p_name: f.name, p_company: f.company, p_email: f.email, p_phone: f.phone,
      p_team_size: f.team, p_hosting: f.hosting, p_modules: mods, p_message: f.message, p_website: f.website });
    if (error) { setErr(error.message); setState('idle'); } else setState('sent');
  }
  if (state === 'sent') return <div className="card s-thanks"><h3>Thanks, {f.name.split(' ')[0]}.</h3><p>We've got your message and will be in touch soon.</p></div>;
  return (
    <form className="card s-form" onSubmit={send}>
      <div className="grid2">
        <label>Your name<input required value={f.name} onChange={set('name')} autoComplete="name" /></label>
        <label>Company<input value={f.company} onChange={set('company')} autoComplete="organization" /></label>
        <label>Email<input required type="email" value={f.email} onChange={set('email')} autoComplete="email" /></label>
        <label>Phone<input value={f.phone} onChange={set('phone')} autoComplete="tel" /></label>
        <label>Technicians<select value={f.team} onChange={set('team')}><option value="">—</option><option>1–5</option><option>6–15</option><option>16–50</option><option>50+</option></select></label>
        <label>Hosting<select value={f.hosting} onChange={set('hosting')}><option value="unsure">Not sure yet</option><option value="hosted">Hosted by DS Technical</option><option value="self_hosted">Our own server</option><option value="local">Windows app</option></select></label>
      </div>
      <fieldset className="s-modpick"><legend>Interested in</legend>
        {MODULE_INFO.filter((m) => !m.base).map((m) => (
          <label key={m.key} className="chk"><input type="checkbox" checked={mods.includes(m.key)} onChange={(e) => setMods(e.target.checked ? [...mods, m.key] : mods.filter((x) => x !== m.key))} />{m.name}</label>))}
      </fieldset>
      <label>Anything else<textarea rows={4} value={f.message} onChange={set('message')} placeholder="Methods you do, how you report now, timing…" /></label>
      <label className="s-hp" aria-hidden="true">Website<input tabIndex={-1} autoComplete="off" value={f.website} onChange={set('website')} /></label>
      <button disabled={state === 'sending'}>{state === 'sending' ? 'Sending…' : 'Send'}</button>
      {err && <p className="error-text">{err}</p>}
    </form>
  );
}
