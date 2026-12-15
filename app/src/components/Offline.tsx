import { useState } from 'react';
import { supabase } from '../lib/supabase';
import { useSyncStatus, flush, retryFailed, discardFailed, prepareJob } from '../lib/offline';
import { fmtDateTime } from '../lib/format';
import { Modal } from './ui';

/** Top-bar chip: offline / waiting to sync / sync problems. Hidden when all is well. */
export function SyncChip() {
  const s = useSyncStatus();
  const [open, setOpen] = useState(false);
  if (s.online && !s.pending && !s.failed.length) return null;
  const tone = s.failed.length ? 'bad' : !s.online ? 'warn' : 'accent';
  const text = s.failed.length ? `${s.failed.length} change${s.failed.length > 1 ? 's' : ''} need attention`
    : !s.online ? (s.pending ? `Offline · ${s.pending} waiting to sync` : 'Offline')
    : s.syncing ? `Syncing ${s.pending}…` : `${s.pending} waiting to sync`;
  return (
    <>
      <button className={`chip sync ${tone}`} onClick={() => setOpen(true)} aria-label="Sync status">{!s.online && '⚡︎ '}{text}</button>
      {open && <SyncPanel onClose={() => setOpen(false)} />}
    </>
  );
}

function SyncPanel({ onClose }: { onClose: () => void }) {
  const s = useSyncStatus();
  const [confirm, setConfirm] = useState<number | null>(null);
  return (
    <Modal title="Offline & sync" onClose={onClose} footer={<>
      <button className="ghost" onClick={onClose}>Close</button>
      <button disabled={!s.online || !s.pending || s.syncing} onClick={() => void flush()}>{s.syncing ? 'Syncing…' : 'Sync now'}</button></>}>
      <p>{s.online ? 'Connected.' : 'No connection.'} {s.pending > 0
        ? `${s.pending} change${s.pending > 1 ? 's are' : ' is'} saved on this device and will be sent automatically, in the order they were made.`
        : 'Nothing waiting to be sent.'}</p>
      <p className="muted small">Results, photos, equipment and consumables can be entered with no signal. Each change keeps the time you made it in the audit trail.
        Submitting, reviewing and anything to do with prices need a connection. Don't sign out while changes are waiting.</p>
      {s.lastSync && <p className="muted small">Last synced {fmtDateTime(new Date(s.lastSync).toISOString())}.</p>}
      {s.failed.length > 0 && <>
        <h4>Not accepted by the server</h4>
        <p className="muted small">These were kept, not thrown away. Usually the worksheet was submitted or locked by someone else while you were offline. Fix the cause and try again, or discard.</p>
        <ul className="plain">{s.failed.map((f) => (
          <li key={f.seq} className="line small">
            <span><strong>{f.label}</strong> · made {fmtDateTime(f.at)}<br /><span className="error-text">{f.error}</span></span>
            <span className="actions">
              <button className="ghost small" onClick={() => retryFailed(f.seq!)}>Try again</button>
              {confirm === f.seq
                ? <button className="danger small" onClick={() => { void discardFailed(f.seq!); setConfirm(null); }}>Discard for good</button>
                : <button className="ghost small" onClick={() => setConfirm(f.seq!)}>Discard…</button>}
            </span>
          </li>))}</ul>
      </>}
    </Modal>
  );
}

/** Job page: open every page a technician needs on site so it is saved on the device. */
export function OfflineReady({ jobId }: { jobId: string }) {
  const s = useSyncStatus();
  const [state, setState] = useState<null | { done: number; total: number } | 'ready'>(null);
  const [err, setErr] = useState<string | null>(null);
  async function go() {
    setErr(null);
    const { data, error } = await supabase.from('worksheets').select('id').eq('job_id', jobId).is('voided_at', null);
    if (error) { setErr(error.message); return; }
    const paths = [`/jobs/${jobId}`, ...((data ?? []) as { id: string }[]).map((w) => `/worksheets/${w.id}`), '/timesheets', '/equipment'];
    setState({ done: 0, total: paths.length });
    await prepareJob(paths, (done, total) => setState({ done, total }));
    setState('ready');
  }
  return (
    <div className="offline-ready">
      {state === null && <button className="ghost small" disabled={!s.online} onClick={go} title="Saves this job, its worksheets and your equipment list on this device">⤓ Get ready for offline</button>}
      {state && state !== 'ready' && <span className="muted small">Saving for offline… {state.done}/{state.total}</span>}
      {state === 'ready' && <span className="small ok-text">✓ Saved on this device — you can open this job with no signal.</span>}
      {err && <span className="error-text small">{err}</span>}
    </div>
  );
}
