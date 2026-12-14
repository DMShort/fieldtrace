import { useState } from 'react';
import { saveConnection, type DeploymentMode } from '../lib/config';

// Shown when this copy of Fieldtrace doesn't know which database to use
// (self-hosted installs without a config.json).
export default function Connect() {
  const [url, setUrl] = useState('');
  const [key, setKey] = useState('');
  const [mode] = useState<DeploymentMode>('self_hosted');
  const [msg, setMsg] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  async function connect(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true); setMsg(null);
    const base = url.trim().replace(/\/$/, '');
    try {
      const r = await fetch(`${base}/auth/v1/health`, { headers: { apikey: key.trim() } });
      if (!r.ok) throw new Error(`Server replied ${r.status}`);
      saveConnection({ mode, supabaseUrl: base, supabaseAnonKey: key.trim() });
      location.reload();
    } catch (err) {
      setMsg(`Couldn't reach that database: ${(err as Error).message}. Check the URL and key.`);
    } finally { setBusy(false); }
  }

  return (
    <div className="signin">
      <form onSubmit={connect} className="card">
        <div className="brand big"><span className="mark">◆</span> Fieldtrace</div>
        <h1>Connect to your database</h1>
        <p className="muted">Your IT contact will have these from setup. On Supabase they're under Project Settings → API.</p>
        <label>Project URL<input value={url} onChange={(e) => setUrl(e.target.value)} placeholder="https://xxxx.supabase.co or https://fieldtrace.yourcompany.com.au" required /></label>
        <label>Anon (public) key<input value={key} onChange={(e) => setKey(e.target.value)} required /></label>
        <button disabled={busy}>{busy ? 'Checking…' : 'Connect'}</button>
        {msg && <p className="warn">{msg}</p>}
        <p className="muted small">Saved on this device only. To set it for everyone, your IT contact can add a config.json when hosting Fieldtrace.</p>
      </form>
    </div>
  );
}
