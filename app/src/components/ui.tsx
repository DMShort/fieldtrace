import { useEffect, useState, type ReactNode } from 'react';
import { expiryState, expiryText } from '../lib/format';

export function PageHeader({ title, sub, actions }: { title: string; sub?: ReactNode; actions?: ReactNode }) {
  return (
    <div className="pagehead">
      <div><h1>{title}</h1>{sub && <p className="muted">{sub}</p>}</div>
      {actions && <div className="actions">{actions}</div>}
    </div>
  );
}

export function Field({ label, hint, children }: { label: string; hint?: string; children: ReactNode }) {
  return <label className="field"><span>{label}</span>{children}{hint && <small className="muted">{hint}</small>}</label>;
}

export function Modal({ title, onClose, children, footer, wide }: { title: string; onClose: () => void; children: ReactNode; footer?: ReactNode; wide?: boolean }) {
  useEffect(() => {
    const k = (e: KeyboardEvent) => e.key === 'Escape' && onClose();
    window.addEventListener('keydown', k);
    return () => window.removeEventListener('keydown', k);
  }, [onClose]);
  return (
    <div className="modal-bg" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <div className={`modal${wide ? ' wide' : ''}`} role="dialog" aria-label={title}>
        <div className="modal-head"><h2>{title}</h2><button className="icon" onClick={onClose} aria-label="Close">✕</button></div>
        <div className="modal-body">{children}</div>
        {footer && <div className="modal-foot">{footer}</div>}
      </div>
    </div>
  );
}

export function Badge({ tone = 'neutral', children, title }: { tone?: 'ok' | 'amber' | 'bad' | 'neutral' | 'accent'; children: ReactNode; title?: string }) {
  return <span className={`badge ${tone}`} title={title}>{children}</span>;
}

export function ExpiryBadge({ date, warnDays = 60 }: { date: string | null | undefined; warnDays?: number }) {
  const s = expiryState(date, warnDays);
  const tone = s === 'expired' ? 'bad' : s === 'expiring' ? 'amber' : s === 'current' ? 'ok' : 'neutral';
  return <Badge tone={tone}>{expiryText(date)}</Badge>;
}

export function Empty({ children }: { children: ReactNode }) {
  return <div className="empty">{children}</div>;
}

export function ErrorNote({ msg }: { msg: string | null | undefined }) {
  return msg ? <p className="error" role="alert">{msg}</p> : null;
}

export function Tabs<T extends string>({ tabs, value, onChange }: { tabs: { key: T; label: ReactNode }[]; value: T; onChange: (k: T) => void }) {
  return (
    <div className="tabs" role="tablist">
      {tabs.map((t) => (
        <button key={t.key} role="tab" aria-selected={value === t.key} className={value === t.key ? 'tab on' : 'tab'} onClick={() => onChange(t.key)}>{t.label}</button>
      ))}
    </div>
  );
}

// Asks for a reason, then calls onVoid(reason). Records are never deleted.
export function VoidButton({ what, onVoid, label = 'Void' }: { what: string; onVoid: (reason: string) => Promise<string | null | undefined>; label?: string }) {
  const [open, setOpen] = useState(false);
  const [reason, setReason] = useState('');
  const [err, setErr] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  async function go() {
    setBusy(true);
    const e = await onVoid(reason.trim());
    setBusy(false);
    if (e) setErr(e); else { setOpen(false); setReason(''); }
  }
  return (
    <>
      <button className="ghost small danger" onClick={() => setOpen(true)}>{label}</button>
      {open && (
        <Modal title={`${label} ${what}`} onClose={() => setOpen(false)}
          footer={<><button className="ghost" onClick={() => setOpen(false)}>Cancel</button><button className="danger" disabled={!reason.trim() || busy} onClick={go}>{label}</button></>}>
          <p className="muted">It stays in the records, marked void, with your name, the time and this reason.</p>
          <Field label="Reason"><input autoFocus value={reason} onChange={(e) => setReason(e.target.value)} placeholder="e.g. Entered against the wrong technician" /></Field>
          <ErrorNote msg={err} />
        </Modal>
      )}
    </>
  );
}

export function RoleChips({ roles }: { roles: string[] }) {
  const L: Record<string, string> = { admin: 'Admin', manager: 'Manager', reviewer: 'Reviewer', technician: 'Technician', office: 'Office' };
  return <span className="rolechips">{roles.map((r) => <span key={r} className="rolechip">{L[r] ?? r}</span>)}</span>;
}
