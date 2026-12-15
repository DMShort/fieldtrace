import { useRef, useState } from 'react';
import { supabase } from '../lib/supabase';
import { useSession } from '../lib/session';
import { useLoad, friendlyError, voidRecord } from '../lib/data';
import { attach, fmtSize, openFile, useFileUrl, type Attachment } from '../lib/files';
import { ErrorNote, VoidButton } from './ui';

export function Thumb({ path, alt, onClick }: { path: string; alt: string; onClick?: () => void }) {
  const { url, failed } = useFileUrl(path);
  return failed ? <div className="thumb missing">Not available</div>
    : url ? <img className="thumb" src={url} alt={alt} onClick={onClick} /> : <div className="thumb loading" />;
}

function AddFiles({ label, accept, busy, onFiles }: { label: string; accept: string; busy: boolean; onFiles: (f: File[]) => void }) {
  const ref = useRef<HTMLInputElement>(null);
  return (
    <>
      <button type="button" className="ghost small" disabled={busy} onClick={() => ref.current?.click()}>{busy ? 'Uploading…' : label}</button>
      <input ref={ref} type="file" accept={accept} multiple hidden data-testid="file-input"
        onChange={(e) => { const f = [...(e.target.files ?? [])]; e.target.value = ''; if (f.length) onFiles(f); }} />
    </>
  );
}

interface RowLite { id: string; seq: number; data: Record<string, unknown> }
const rowName = (r: RowLite) => `Row ${r.seq}${r.data.item || r.data.location ? ` — ${String(r.data.item ?? r.data.location)}` : ''}`;

/** Photos for a set of results. Locked with the results once submitted for reporting. */
export function PhotosPanel({ ws, rows, locked }: { ws: { id: string; company_id: string }; rows: RowLite[]; locked: boolean }) {
  const list = useLoad(() => supabase.from('attachments').select('*').eq('worksheet_id', ws.id).is('voided_at', null).order('created_at'), [ws.id]);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const [big, setBig] = useState<Attachment | null>(null);
  const items = (list.data ?? []) as Attachment[];

  async function add(files: File[]) {
    setBusy(true); setErr(null);
    try { for (const f of files) await attach(ws.company_id, f, { worksheet_id: ws.id, caption: f.name.replace(/\.[^.]+$/, '') }); }
    catch (e) { setErr(friendlyError((e as Error).message)); }
    setBusy(false); list.reload();
  }
  async function patch(a: Attachment, v: Partial<Attachment>) {
    const { error } = await supabase.from('attachments').update(v).eq('id', a.id);
    if (error) setErr(friendlyError(error.message)); else list.reload();
  }

  return (
    <div className="card photos">
      <div className="pagehead"><h3>Photos {items.length > 0 && <span className="muted small">({items.length})</span>}</h3>
        {!locked && <AddFiles label="+ Add photos" accept="image/*" busy={busy} onFiles={add} />}</div>
      {items.length === 0 && <p className="muted small">{locked ? 'No photos.' : 'Indications, general views, access — photos you tick go in the report.'}</p>}
      <div className="photo-grid">{items.map((a) => (
        <figure key={a.id} className="photo">
          <Thumb path={a.path} alt={a.caption ?? a.file_name} onClick={() => setBig(a)} />
          {locked ? (
            <figcaption>{a.caption}<div className="muted small">{a.row_id ? rowName(rows.find((r) => r.id === a.row_id) ?? { id: '', seq: 0, data: {} }) : 'General'}{a.in_report ? ' · in report' : ' · not in report'}</div></figcaption>
          ) : (
            <figcaption>
              <input className="caption" defaultValue={a.caption ?? ''} placeholder="Caption" aria-label="Caption"
                onBlur={(e) => e.target.value !== (a.caption ?? '') && patch(a, { caption: e.target.value.trim() || null })} />
              <select aria-label="Row" value={a.row_id ?? ''} onChange={(e) => patch(a, { row_id: e.target.value || null })}>
                <option value="">General</option>
                {rows.map((r) => <option key={r.id} value={r.id}>{rowName(r)}</option>)}
              </select>
              <div className="photo-foot">
                <label className="check small"><input type="checkbox" checked={a.in_report} onChange={(e) => patch(a, { in_report: e.target.checked })} /> In report</label>
                <VoidButton what="this photo" label="Remove" onVoid={async (r) => { const { error } = await voidRecord('attachments', a.id, r); list.reload(); return friendlyError(error?.message); }} />
              </div>
            </figcaption>
          )}
        </figure>
      ))}</div>
      <ErrorNote msg={err} />
      {big && <div className="lightbox" onClick={() => setBig(null)}><Thumb path={big.path} alt={big.caption ?? ''} /><p>{big.caption}</p></div>}
    </div>
  );
}

/** Scans and documents on a record (certificate, eye test, calibration…). */
export function RecordFiles({ table, id, canEdit }: { table: string; id: string; canEdit: boolean }) {
  const { current } = useSession();
  const list = useLoad(() => supabase.from('attachments').select('*').eq('record_table', table).eq('record_id', id).is('voided_at', null).order('created_at'), [table, id]);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const items = (list.data ?? []) as Attachment[];
  async function add(files: File[]) {
    setBusy(true); setErr(null);
    try { for (const f of files) await attach(current!.company_id, f, { record_table: table, record_id: id }); }
    catch (e) { setErr(friendlyError((e as Error).message)); }
    setBusy(false); list.reload();
  }
  return (
    <span className="record-files">
      {items.map((a) => (
        <span key={a.id} className="file-chip">
          <button type="button" className="linklike" onClick={() => openFile(a.path, a.file_name)} title={`${fmtSize(a.size_bytes)} · SHA-256 ${a.sha256.slice(0, 12)}…`}>📎 {a.file_name}</button>
          {canEdit && <VoidButton what={a.file_name} label="×" onVoid={async (r) => { const { error } = await voidRecord('attachments', a.id, r); list.reload(); return friendlyError(error?.message); }} />}
        </span>
      ))}
      {canEdit && <AddFiles label={items.length ? '+' : '+ Scan'} accept="image/*,application/pdf" busy={busy} onFiles={add} />}
      <ErrorNote msg={err} />
    </span>
  );
}
