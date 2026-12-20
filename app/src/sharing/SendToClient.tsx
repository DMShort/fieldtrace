// "Send to client" on an issued report, sent quote or issued invoice: email a private link (or copy it), and see
// who it went to, whether it's been opened, and withdraw it.
import { useState } from 'react';
import { supabase } from '../lib/supabase';
import { useSession } from '../lib/session';
import { useLoad, friendlyError } from '../lib/data';
import { fmtDate, fmtDateTime } from '../lib/format';
import { Badge, ErrorNote, Field, Modal } from '../components/ui';

export type DocKind = 'report' | 'quote' | 'invoice';
const COL: Record<DocKind, string> = { report: 'report_issue_id', quote: 'quote_issue_id', invoice: 'invoice_id' };
const NOUN: Record<DocKind, string> = { report: 'report', quote: 'quote', invoice: 'invoice' };

interface Link { id: string; created_at: string; expires_at: string; revoked_at: string | null; revoke_reason: string | null; views: number; first_viewed_at: string | null; last_viewed_at: string | null;
  by: { full_name: string } | null; sends: { id: string; to_emails: string[]; cc_emails: string[]; status: string; error: string | null; created_at: string }[] }

export const shareUrl = (token: string) => `${location.origin}/d/${token}`;
const emails = (s: string) => s.split(/[\s,;]+/).map((e) => e.trim()).filter(Boolean);
const validEmail = (e: string) => /^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(e);

/** The email the user's own mail app opens with (Outlook, Gmail…). Fieldtrace never sends it. */
export function mailtoUrl(to: string[], cc: string[], subject: string, body: string) {
  const q = [`subject=${encodeURIComponent(subject)}`, `body=${encodeURIComponent(body)}`];
  if (cc.length) q.unshift(`cc=${cc.map(encodeURIComponent).join(',')}`);
  return `mailto:${to.map(encodeURIComponent).join(',')}?${q.join('&')}`;
}

/** Whether the company allows client links (Company → Sharing with clients). */
function useClientLinks() {
  const { current } = useSession();
  const r = useLoad(() => supabase.from('companies').select('client_links').eq('id', current!.company_id).single(), [current!.company_id]);
  return (r.data as { client_links: boolean } | null)?.client_links;
}

export function SendButton({ kind, id, defaultTo, onDone }: { kind: DocKind; id: string; defaultTo?: string | null; onDone?: () => void }) {
  const [open, setOpen] = useState(false);
  const allowed = useClientLinks();
  if (allowed === undefined) return null;
  if (!allowed) return <span className="muted small" title="Turned off in Company → Sharing with clients">Client links off — use Download PDF and attach it to your email</span>;
  return <>
    <button className="ghost" onClick={() => setOpen(true)}>Send to client…</button>
    {open && <SendModal kind={kind} id={id} defaultTo={defaultTo} onClose={() => { setOpen(false); onDone?.(); }} />}
  </>;
}

function SendModal({ kind, id, defaultTo, onClose }: { kind: DocKind; id: string; defaultTo?: string | null; onClose: () => void }) {
  const [to, setTo] = useState(defaultTo ?? '');
  const [cc, setCc] = useState('');
  const [message, setMessage] = useState('');
  const [days, setDays] = useState(30);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const [done, setDone] = useState<{ text: string; url: string } | null>(null);
  const toList = emails(to), ccList = emails(cc);
  const bad = [...toList, ...ccList].find((e) => !validEmail(e));

  async function send() {
    setBusy(true); setErr(null);
    const { data, error } = await supabase.rpc('create_document_link', { p_kind: kind, p_id: id, p_days: days });
    if (error) { setErr(friendlyError(error.message)); setBusy(false); return; }
    const l = data as { link_id: string; token: string; expires_at: string; label: string; company: string };
    const url = shareUrl(l.token);
    const subject = `${NOUN[kind][0].toUpperCase()}${NOUN[kind].slice(1)} ${l.label} from ${l.company}`;
    const until = new Date(l.expires_at).toLocaleDateString('en-AU');
    const body = `${message.trim() || `Please find ${NOUN[kind]} ${l.label} at the link below.`}\n\n${url}\n\nYou can print it or save it as a PDF from that page. The link works until ${until}.`;
    await supabase.rpc('record_document_send', { p_link: l.link_id, p_to: toList, p_cc: ccList, p_subject: subject, p_message: message.trim() || null, p_status: 'drafted', p_ref: 'mail-app', p_error: null });
    window.open(mailtoUrl(toList, ccList, subject, body), '_self');
    setDone({ text: 'Your email app should now have the email ready to send, with the link in it. If it didn\'t open, copy the link below into an email.', url });
    setBusy(false);
  }
  async function linkOnly() {
    setBusy(true); setErr(null);
    const { data, error } = await supabase.rpc('create_document_link', { p_kind: kind, p_id: id, p_days: days });
    if (error) setErr(friendlyError(error.message));
    else setDone({ text: 'Link created. Anyone with it can view this issued copy until it expires or you withdraw it.', url: shareUrl((data as { token: string }).token) });
    setBusy(false);
  }
  return (
    <Modal title={`Send ${NOUN[kind]} to client`} onClose={onClose}
      footer={done ? <button onClick={onClose}>Done</button> : <>
        <button className="ghost" disabled={busy} onClick={linkOnly}>Just create a link</button>
        <button disabled={busy || !toList.length || !!bad} onClick={send}>{busy ? 'Opening…' : 'Write email'}</button></>}>
      {done ? <div className="sent-done">
        {done.text && <p>{done.text}</p>}
        <div className="copy-link"><input readOnly value={done.url} aria-label="Client link" onFocus={(e) => e.target.select()} />
          <button className="ghost small" onClick={() => navigator.clipboard?.writeText(done.url)}>Copy</button></div>
        <ErrorNote msg={err} />
      </div> : <>
        <p className="muted small">The email opens in your own email app, from your address, with a private link to the copy exactly as issued. The client doesn't need an account. Fieldtrace doesn't send or read the email; it records who you addressed it to, shows when the link is opened, and lets you withdraw it.</p>
        <Field label="To"><input value={to} onChange={(e) => setTo(e.target.value)} placeholder="name@client.com.au — separate several with commas" /></Field>
        <Field label="CC (optional)"><input value={cc} onChange={(e) => setCc(e.target.value)} /></Field>
        <Field label="Message (optional)"><textarea rows={3} maxLength={2000} value={message} onChange={(e) => setMessage(e.target.value)} placeholder="Hi Priya, please find the report for Digester 3 attached via the link below." /></Field>
        <Field label="Link works for"><select value={days} onChange={(e) => setDays(Number(e.target.value))}>
          <option value={7}>7 days</option><option value={30}>30 days</option><option value={90}>90 days</option></select></Field>
        {bad && <p className="bad-text small">Check the address “{bad}”.</p>}
        <ErrorNote msg={err} />
      </>}
    </Modal>
  );
}

/** Links and emails for one issued document. */
export function SendHistory({ kind, id, refresh }: { kind: DocKind; id: string; refresh?: number }) {
  const [n, setN] = useState(0);
  const [err, setErr] = useState<string | null>(null);
  const links = useLoad(() => supabase.from('document_links')
    .select('id, created_at, expires_at, revoked_at, revoke_reason, views, first_viewed_at, last_viewed_at, by:company_members!created_by(full_name), sends:document_sends(id, to_emails, cc_emails, status, error, created_at)')
    .eq(COL[kind], id).order('created_at', { ascending: false }), [kind, id, n, refresh]);
  const allowed = useClientLinks();
  const list = (links.data ?? []) as unknown as Link[];
  if (!list.length) return null;
  async function revoke(l: Link) {
    const reason = prompt('Why are you withdrawing this link? (recorded in the audit trail)');
    if (!reason?.trim()) return;
    const { error } = await supabase.rpc('revoke_document_link', { p_link: l.id, p_reason: reason });
    if (error) setErr(friendlyError(error.message)); else setN(n + 1);
  }
  const now = new Date().toISOString();
  return (
    <div className="card send-history no-print">
      <h3>Sent to client</h3>
      {allowed === false && <p className="muted small">Client links are turned off for your company, so these links don't work.</p>}
      <ul className="plain">{list.map((l) => {
        const state = l.revoked_at ? <Badge tone="neutral">Withdrawn</Badge> : allowed === false ? <Badge tone="neutral">Links off</Badge> : l.expires_at < now ? <Badge tone="neutral">Expired</Badge>
          : l.views ? <Badge tone="ok">Opened {l.views}×</Badge> : <Badge tone="amber">Not opened yet</Badge>;
        return (
          <li key={l.id} className="line">
            <span>
              {l.sends.length ? l.sends.map((s) => <div key={s.id}>{s.status === 'drafted' ? 'Email written' : s.status === 'sent' ? 'Emailed' : 'Email failed'} to <b>{s.to_emails.join(', ')}</b>{s.cc_emails.length > 0 && ` (cc ${s.cc_emails.join(', ')})`} <span className="muted small">{fmtDateTime(s.created_at)}{s.error && ` · ${s.error}`}</span></div>)
                : <div>Link created <span className="muted small">{fmtDateTime(l.created_at)}</span></div>}
              <div className="muted small">by {l.by?.full_name ?? '—'} · {l.revoked_at ? `withdrawn: ${l.revoke_reason}` : `link ${l.expires_at < now ? 'expired' : 'works until'} ${fmtDate(l.expires_at)}`}
                {l.last_viewed_at && ` · last opened ${fmtDateTime(l.last_viewed_at)}`}</div>
            </span>
            <span className="send-state">{state}{allowed !== false && !l.revoked_at && l.expires_at > now && <button className="ghost small" onClick={() => revoke(l)}>Withdraw</button>}</span>
          </li>);
      })}</ul>
      <ErrorNote msg={err} />
    </div>
  );
}
