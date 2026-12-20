import { useState } from 'react';
import { supabase, getConfig } from '../lib/supabase';
import { useSession } from '../lib/session';

/** Arrived from an invite or password-reset email: choose a password. */
export default function SetPassword() {
  const { session } = useSession();
  const [pw, setPw] = useState('');
  const [pw2, setPw2] = useState('');
  const [msg, setMsg] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const invited = /type=invite/.test(sessionStorage.getItem('ft.authHash') ?? '');
  async function save(e: React.FormEvent) {
    e.preventDefault();
    if (pw.length < 8) { setMsg('Use at least 8 characters.'); return; }
    if (pw !== pw2) { setMsg('The two passwords don’t match.'); return; }
    setBusy(true); setMsg(null);
    const { error } = await supabase.auth.updateUser({ password: pw });
    setBusy(false);
    if (error) { setMsg(error.message); return; }
    sessionStorage.removeItem('ft.authHash');
    location.replace('/');
  }
  if (!session) return (
    <div className="signin"><div className="card"><p>This link has expired or was already used. Ask your administrator for a new link{getConfig().mode === 'local' ? '' : ', or use “Forgot password?” on the sign-in page'}.</p>
      <a className="btn" href="/">Go to sign in</a></div></div>
  );
  return (
    <div className="signin">
      <form onSubmit={save} className="card">
        <div className="brand big"><span className="mark">◆</span> Fieldtrace</div>
        <h2>{invited ? 'Welcome — choose a password' : 'Choose a new password'}</h2>
        <p className="muted">For {session.user.email}</p>
        <label>Password<input type="password" value={pw} onChange={(e) => setPw(e.target.value)} autoComplete="new-password" autoFocus /></label>
        <label>Confirm password<input type="password" value={pw2} onChange={(e) => setPw2(e.target.value)} autoComplete="new-password" /></label>
        <button disabled={busy}>Save password</button>
        {msg && <p className="msg">{msg}</p>}
      </form>
    </div>
  );
}
