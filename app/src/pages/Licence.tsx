import { useState } from 'react';
import { supabase, MODULES } from '../lib/supabase';
import { useSession } from '../lib/session';
import { verifyLicence, type LicencePayload } from '../lib/licence';

export default function Licence() {
  const { current, mode, licence, modules, refreshModules } = useSession();
  const [token, setToken] = useState('');
  const [preview, setPreview] = useState<LicencePayload | null>(null);
  const [msg, setMsg] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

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
        <div className="chips">
          {MODULES.map((m) => <span key={m.key} className={`chip ${modules.has(m.key) ? 'ok' : 'bad'}`}>{m.name}</span>)}
        </div>
      </div>

      {mode === 'hosted' ? (
        <p className="muted">Your subscription and modules are managed by DS Technical. Contact us to add modules or seats.</p>
      ) : (
        <div className="card">
          <h3>Apply a new licence key</h3>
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
