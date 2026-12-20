import { useState } from 'react';
import { supabase, getConfig } from '../lib/supabase';
import { forgetConnection } from '../lib/config';

export default function SignIn() {
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [msg, setMsg] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true); setMsg(null);
    const { error } = await supabase.auth.signInWithPassword({ email, password });
    if (error) setMsg(error.message);
    setBusy(false);
  }

  const local = getConfig().mode === 'local';

  async function forgot() {
    if (local) { setMsg('Ask your Fieldtrace administrator for a set-password link: People → your name → Set-password link.'); return; }
    if (!email) { setMsg('Enter your email first.'); return; }
    const { error } = await supabase.auth.resetPasswordForEmail(email, { redirectTo: `${location.origin}/set-password` });
    setMsg(error ? error.message : 'If that address has an account, we\u2019ve emailed a link to set a new password.');
  }

  async function magicLink() {
    if (!email) { setMsg('Enter your email first.'); return; }
    const { error } = await supabase.auth.signInWithOtp({ email, options: { shouldCreateUser: false } });
    setMsg(error ? error.message : 'Check your email for a sign-in link.');
  }

  return (
    <div className="signin">
      <form onSubmit={submit} className="card">
        <div className="brand big"><span className="mark">◆</span> Fieldtrace</div>
        <p className="muted">Inspection reporting with full traceability.</p>
        <label>Email<input type="email" value={email} onChange={(e) => setEmail(e.target.value)} autoComplete="username" required /></label>
        <label>Password<input type="password" value={password} onChange={(e) => setPassword(e.target.value)} autoComplete="current-password" /></label>
        <button disabled={busy}>Sign in</button>
        {!local && <button type="button" className="ghost" onClick={magicLink}>Email me a sign-in link</button>}
        <button type="button" className="linklike small" onClick={forgot}>Forgot password?</button>
        {msg && <p className="msg">{msg}</p>}
        <p className="muted small">Accounts are set up by your company administrator.</p>
        {getConfig().mode === 'hosted' && <p className="small"><a href="/welcome">New to Fieldtrace? See what it does and try the demo →</a></p>}
        {getConfig().mode === 'self_hosted' && (
          <button type="button" className="ghost small" onClick={() => { forgetConnection(); location.reload(); }}>Use a different database</button>
        )}
      </form>
    </div>
  );
}
