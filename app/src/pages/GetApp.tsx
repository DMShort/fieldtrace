// "Get the app": put Fieldtrace on a phone, tablet or computer as an app — from the
// website, no app store. Shows a QR code for technicians to scan, and the steps.
import { useEffect, useState } from 'react';
import { PageHeader } from '../components/ui';
import { getConfig } from '../lib/supabase';
import { dismissInstall, installDismissed, isAndroid, isIOS, isTouch, useInstall } from '../lib/install';

export default function GetApp() {
  const local = getConfig().mode === 'local';
  const url = location.origin;
  const [qr, setQr] = useState<string | null>(null);
  const inst = useInstall();
  useEffect(() => {
    if (local) return;
    import('qrcode').then((m) => m.toDataURL(url, { margin: 1, width: 360, color: { dark: '#0b1013', light: '#ffffff' } })).then(setQr).catch(() => setQr(null));
  }, [url, local]);

  if (local) return (
    <>
      <PageHeader title="Get the app" />
      <div className="card"><p>You're using the Windows app, which keeps everything on this PC. Phones and tablets can't connect to it.</p>
        <p className="muted small">For technicians working on phones in the field, Fieldtrace hosted or on your own server is the right fit — ask DS Technical about moving over.</p></div>
    </>
  );
  return (
    <>
      <PageHeader title="Get the app" sub="Install Fieldtrace on phones, tablets and computers straight from this website — no app store. It gets its own icon, opens full screen and works with no signal." />
      {inst.standalone && <div className="card okcard"><b>You're in the app.</b> <span className="muted">Fieldtrace is installed on this device.</span></div>}
      <div className="getapp">
        <div className="card getapp-qr">
          <h3>Scan to open on a phone</h3>
          {qr ? <img src={qr} alt={`QR code for ${url}`} width={220} height={220} /> : <div className="qr-blank" />}
          <p className="small"><code>{url}</code> <button className="ghost small" onClick={() => navigator.clipboard?.writeText(url)}>Copy link</button></p>
          <p className="muted small">Open the camera, point it at the code, tap the link, sign in — then install as below.</p>
        </div>
        <div className="card">
          <h3>Install it</h3>
          {inst.canPrompt && <p><button onClick={() => inst.install()}>Install Fieldtrace on this device</button></p>}
          <h4>Android phone or tablet (Chrome)</h4>
          <ol className="small"><li>Open the link in Chrome and sign in.</li><li>Tap <b>Install</b> when it's offered — or the <b>⋮</b> menu → <b>Install app</b> (or <b>Add to home screen</b>).</li><li>Open Fieldtrace from the home screen.</li></ol>
          <h4>iPhone or iPad (Safari)</h4>
          <ol className="small"><li>Open the link in <b>Safari</b> and sign in.</li><li>Tap <b>Share</b> (the square with the arrow) → <b>Add to Home Screen</b> → <b>Add</b>.</li><li>Open Fieldtrace from the home screen.</li></ol>
          <h4>Windows or Mac computer (Edge or Chrome)</h4>
          <ol className="small"><li>Click the install icon at the right of the address bar — or the menu → <b>Apps</b> → <b>Install Fieldtrace</b>.</li></ol>
          <h4>Before going to site</h4>
          <p className="small">Open the job while you still have signal and tap <b>Get ready for offline</b>. Everything you enter on site is saved on the device and sends itself when you're back in range.</p>
        </div>
      </div>
    </>
  );
}

/** Dashboard nudge on phones and tablets that haven't installed the app. */
export function InstallNudge() {
  const inst = useInstall();
  const [hidden, setHidden] = useState(installDismissed());
  if (hidden || inst.standalone || !isTouch() || getConfig().mode === 'local') return null;
  const hide = () => { dismissInstall(); setHidden(true); };
  return (
    <div className="card install-nudge">
      <div><b>Put Fieldtrace on your home screen</b>
        <p className="small muted">{isIOS() ? <>Tap <b>Share</b> → <b>Add to Home Screen</b>. It opens full screen and works with no signal.</>
          : <>It opens full screen and works with no signal.{!inst.canPrompt && isAndroid() && <> Use the <b>⋮</b> menu → <b>Install app</b>.</>}</>}</p></div>
      <div className="install-actions">
        {inst.canPrompt && <button onClick={async () => { if (await inst.install()) hide(); }}>Install</button>}
        <button className="ghost small" onClick={hide}>Not now</button>
      </div>
    </div>
  );
}

/** Shown once the app has updated itself in the background. */
export function UpdateBanner() {
  const inst = useInstall();
  if (!inst.updated) return null;
  return <div className="banner update-banner">Fieldtrace has been updated. <button className="small" onClick={() => location.reload()}>Reload to use it</button></div>;
}
