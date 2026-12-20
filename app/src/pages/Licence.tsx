import { useState } from 'react';
import { supabase, MODULES } from '../lib/supabase';
import { useSession } from '../lib/session';
import { verifyLicence, type LicencePayload } from '../lib/licence';
import { useLoad } from '../lib/data';

export default function Licence() {
  const { current, mode, licence, modules, refreshModules } = useSession();
  const [token, setToken] = useState('');
  const [preview, setPreview] = useState<LicencePayload | null>(null);
  const [msg, setMsg] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const usage = useLoad(() => supabase.rpc('licence_usage', { p_company: current!.company_id }), [current?.company_id, msg]);
  const u = usage.data as { seats: number | null; used: number } | null;

  async function check(value: string) {
    setToken(value); setPreview(null); setMsg(null);
    if (!value.trim()) return;
    const res = await verifyLicence(value);
    if (!res.valid) { setMsg(res.reason); return; }
    if (res.payload.deployment !== mode) { setMsg(`This key is for a ${label(res.payload.deployment)} install; this one is ${label(mode)}.`); return; }
    setPreview(res.payload);
    if (res.expired) setMsg('This key has already expired.');
  }

  async function apply() {
    if (!current || !preview) return;
    setBusy(true);
    const { error } = await supabase.rpc('apply_licence', { p_company: current.company_id, p_token: token.trim(), p_payload: preview });
    setBusy(false);
    if (error) { setMsg(error.message); return; }
    setToken(''); setPreview(null); setMsg('Licence applied.');
    refreshModules();
  }

  return (
    <section>
      <h1>Licence</h1>
      <div className="card">
        <p><strong>Installation:</strong> {label(mode)}</p>
        {licence ? (
          <>
            <p><strong>Licence:</strong> {licence.payload.licence_id} · {licence.payload.company}</p>
            <p><strong>Valid until:</strong> {licence.payload.valid_until} {licence.expired && <span className="warn">— expired, records are read-only</span>}</p>
          </>
        ) : mode !== 'hosted' && <p className="warn">No valid licence applied.</p>}
        {u && <p><strong>People:</strong> {u.used} active{u.seats !== null ? ` of ${u.seats} seats` : ' (no seat limit)'}
          {u.seats !== null && u.used >= u.seats && <span className="warn"> — all seats in use</span>}</p>}
        <p><strong>Modules</strong></p>
        <ul className="plain lic-mods">{MODULES.map((m) => (
          <li key={m.key}>{modules.has(m.key) ? <span className="ok-text">✓</span> : <span className="muted">—</span>} {m.name}
            {!modules.has(m.key) && <span className="muted small"> · not in your licence</span>}</li>))}</ul>
      </div>

      {mode === 'hosted' ? (
        <p className="muted">Your subscription, modules and seats are managed by DS Technical. Contact us to add modules or seats.</p>
      ) : (
        <div className="card">
          <h3>Apply a new licence key</h3>
          <p className="muted small">To renew, add modules or add seats, DS Technical sends you a new key. Paste it here; it replaces the current one straight away.</p>
          <textarea rows={4} value={token} onChange={(e) => check(e.target.value)} placeholder="FT1.…" style={{ width: '100%' }} />
          {preview && (
            <p>{preview.company} · {preview.modules.length} module(s) · {preview.seats ?? 'unlimited'} seats · until {preview.valid_until}</p>
          )}
          {msg && <p className={preview && !msg.includes('expired') ? 'msg' : 'warn'}>{msg}</p>}
          <button disabled={!preview || busy} onClick={apply}>Apply licence</button>
        </div>
      )}
    </section>
  );
}

const label = (m: string) => ({ hosted: 'Hosted by DS Technical', self_hosted: 'Self-hosted', local: 'Local (Windows)' }[m] ?? m);
