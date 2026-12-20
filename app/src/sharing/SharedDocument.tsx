// What the client sees from a sent link (no sign-in): the issued copy, a check that it's unchanged, and Print / PDF.
import { useEffect, useMemo, useState } from 'react';
import { useParams } from 'react-router-dom';
import { getConfig, supabase } from '../lib/supabase';
import { FileFetcher } from '../lib/files';
import { fmtDate } from '../lib/format';
import { ReportPaper } from '../reports/ClientReport';
import { CommercialPaper } from '../commercial/Paper';
import type { Snapshot } from '../reports/types';
import type { DocSnapshot } from '../commercial/common';
import '../reports/client-report.css';
import { PdfButton } from '../pdf/PdfButton';

interface Shared { kind: 'report' | 'quote' | 'invoice'; snapshot: Snapshot & DocSnapshot; content_hash: string; verified: boolean; issued_at: string; revision?: number;
  newer_revision: number | null; voided: boolean; paid?: boolean; credited?: boolean; expires_at: string }

export default function SharedDocument() {
  const { token } = useParams();
  const [doc, setDoc] = useState<Shared | null>(null);
  const [err, setErr] = useState<string | null>(null);
  useEffect(() => {
    supabase.rpc('open_shared_document', { p_token: token }).then(({ data, error }) => {
      if (error) setErr(/link/i.test(error.message) ? error.message : 'This document couldn\'t be opened. Check the link, or ask the sender for a new one.');
      else setDoc(data as Shared);
    });
  }, [token]);
  const fetcher = useMemo(() => {
    const cache = new Map<string, Promise<string>>();
    return (path: string) => {
      if (!cache.has(path)) {
        const c = getConfig();
        cache.set(path, fetch(`${c.supabaseUrl}/functions/v1/shared-file?t=${encodeURIComponent(token ?? '')}&p=${encodeURIComponent(path)}`, { headers: { apikey: c.supabaseAnonKey } })
          .then((r) => { if (!r.ok) throw new Error('file'); return r.blob(); }).then((b) => URL.createObjectURL(b)));
      }
      return cache.get(path)!;
    };
  }, [token]);

  if (err) return <div className="center shared-msg"><h2>Document unavailable</h2><p>{err}</p></div>;
  if (!doc) return <p className="muted center">Loading…</p>;
  const s = doc.snapshot;
  const what = doc.kind === 'report' ? `Report ${s.report_number}${doc.revision ? ` Rev ${doc.revision}` : ''}` : doc.kind === 'quote' ? `Quote ${s.quote_number}` : `${s.kind === 'credit' ? 'Credit note' : 'Invoice'} ${s.invoice_number}`;
  const name = `${what} - ${s.title}`.replace(/[^\p{L}\p{N} ._-]/gu, '');
  return (
    <FileFetcher.Provider value={fetcher}>
      <div className="paper-wrap shared">
        <div className="paper-tools no-print">
          <span className="shared-from"><b>{s.company.name}</b> · {what}</span>
          <span className={`small ${doc.verified ? 'ok-text' : 'bad-text'}`} title={`SHA-256 ${doc.content_hash}`}>
            {doc.verified ? `✓ Unchanged since issue on ${fmtDate(doc.issued_at)}` : '⚠ This copy does not match its fingerprint — contact the sender'}</span>
          <span className="tools-right">
            {doc.kind === 'report' ? <PdfButton report={s} fileName={name} primary /> : <PdfButton doc={s} fileName={name} primary />}
            <button className="ghost" onClick={() => { const t = document.title; document.title = name; window.print(); document.title = t; }}>Print</button></span>
        </div>
        {(doc.voided || doc.newer_revision !== null || doc.credited || doc.paid) && (
          <div className={`shared-note no-print ${doc.voided || doc.newer_revision !== null || doc.credited ? 'warn' : 'ok'}`}>
            {doc.voided ? 'This document has been withdrawn by the sender.'
              : doc.newer_revision !== null ? `A newer revision (Rev ${doc.newer_revision}) has been issued. Ask ${s.company.name} for the current copy.`
              : doc.credited ? 'This invoice has been credited.' : 'This invoice has been paid — thank you.'}
          </div>)}
        {doc.kind === 'report' ? <ReportPaper s={s} /> : <CommercialPaper s={s} />}
        <p className="shared-foot no-print muted small">Shared securely with Fieldtrace · link works until {fmtDate(doc.expires_at)}</p>
      </div>
    </FileFetcher.Provider>
  );
}
