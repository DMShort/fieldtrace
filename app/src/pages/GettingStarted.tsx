// Getting started: the few things a new company sets up before its first job, each ticking itself off as it's done.
// Shown on the dashboard until done or hidden, and at the end of company setup.
import { useState } from 'react';
import { Link } from 'react-router-dom';
import { supabase } from '../lib/supabase';
import { useSession } from '../lib/session';
import { useLoad } from '../lib/data';
import type { ModuleKey } from '../lib/supabase';

interface GS { details: boolean; branding: boolean; people: number; people_ready: number; clients: number; sites: number; rates: number; equipment: number;
  procedures: number; jobs: number; issued: number; setup_done: boolean }
interface Step { key: string; done: boolean; title: string; text: string; to: string; optional?: boolean }

export function useGettingStarted(cid: string) {
  const r = useLoad(() => supabase.rpc('getting_started', { p_company: cid }), [cid]);
  return r.data as GS | null;
}

export function steps(g: GS, has: (m: ModuleKey) => boolean): Step[] {
  return [
    { key: 'details', done: g.details, title: 'Company details and logo', to: '/company',
      text: g.details && !g.branding ? 'Details done. Add your logo and brand colour when you have them; they print on every document.'
        : 'ABN, address and your logo. They print on every report, quote and invoice.' },
    { key: 'people', done: g.people > 0 && g.people_ready > 0, to: '/people', title: 'Technicians, with certificates and eye tests',
      text: g.people === 0 ? 'Add your technicians — or import them, with their certificates and eye tests, from your spreadsheets (Import from spreadsheets).'
        : `${g.people} technician${g.people === 1 ? '' : 's'} added. Add their ISO 9712 certificates and eye tests so Fieldtrace can check who can sign which work.` },
    { key: 'clients', done: g.clients > 0 && g.sites > 0, to: '/clients', title: 'Clients and their sites',
      text: 'Add the clients you work for and their sites. Mark sites that need a VoC.' },
    ...(has('commercial') ? [{ key: 'rates', done: g.rates > 0, to: '/commercial', title: 'Your rate card',
      text: 'Day rates, overtime, mobilisation and per-item prices. Quotes and invoices price from it.' }] : []),
    ...(has('equipment') ? [{ key: 'equipment', done: g.equipment > 0, to: '/equipment', title: 'Equipment register',
      text: 'Flaw detectors, probes, yokes and blocks, with calibration dates. Expired equipment can’t be used on a job.' }] : []),
    { key: 'procedures', done: g.procedures > 0, to: '/procedures', title: 'Procedures', optional: true,
      text: 'Your approved NDT procedures and their acceptance criteria, so reports quote the right revision.' },
    { key: 'job', done: g.jobs > 0, to: '/jobs', title: 'Your first job',
      text: 'Create a job, build its job pack, book a technician on the Schedule, and you’re away.' },
  ];
}

/** The checklist. `compact` drops the hide button (used inside company setup). */
export function Checklist({ g, compact }: { g: GS; compact?: boolean }) {
  const { hasModule } = useSession();
  const list = steps(g, hasModule);
  return (
    <ol className="gs-list">{list.map((s) => (
      <li key={s.key} className={s.done ? 'done' : ''}>
        <span className="gs-tick" aria-label={s.done ? 'Done' : 'To do'}>{s.done ? '✓' : ''}</span>
        <div><Link to={s.to}><strong>{s.title}</strong></Link>{s.optional && <span className="muted small"> (optional)</span>}
          {!compact || !s.done ? <div className="muted small">{s.text}</div> : null}</div>
      </li>))}</ol>
  );
}

const HIDE = (cid: string) => `ft.gs-hidden.${cid}`;

export default function GettingStarted({ cid }: { cid: string }) {
  const { hasModule } = useSession();
  const g = useGettingStarted(cid);
  const [hidden, setHidden] = useState(() => { try { return localStorage.getItem(HIDE(cid)) === '1'; } catch { return false; } });
  if (!g || hidden) return null;
  const list = steps(g, hasModule);
  const left = list.filter((s) => !s.done && !s.optional).length;
  if (left === 0) return null;
  return (
    <div className="card getting-started">
      <div className="pagehead"><div><h3>Getting started</h3>
        <span className="muted small">{list.length - left - list.filter((s) => s.optional && !s.done).length} of {list.filter((s) => !s.optional).length} done</span></div>
        <button className="ghost small" onClick={() => { try { localStorage.setItem(HIDE(cid), '1'); } catch { /* fine */ } setHidden(true); }}>Hide</button></div>
      <Checklist g={g} />
    </div>
  );
}
