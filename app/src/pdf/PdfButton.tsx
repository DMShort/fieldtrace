// "Download PDF": builds a real PDF of the issued copy in the browser.
import { useContext, useState } from 'react';
import { FileFetcher, fileUrl } from '../lib/files';
import type { Snapshot } from '../reports/types';
import type { DocSnapshot } from '../commercial/common';

export function PdfButton({ report, doc, fileName, primary }: { report?: Snapshot; doc?: DocSnapshot; fileName: string; primary?: boolean }) {
  const load = useContext(FileFetcher) ?? fileUrl;
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState(false);
  async function go() {
    setBusy(true); setErr(false);
    try {
      const m = await import('./documentPdf');
      const def = report ? await m.reportPdf(report, load) : await m.commercialPdf(doc!, load);
      await m.downloadPdf(def, fileName);
    } catch (e) { console.error(e); setErr(true); }
    setBusy(false);
  }
  return <button className={primary ? '' : 'ghost'} disabled={busy} onClick={go} title={err ? 'Couldn’t make the PDF — try Print / Save as PDF' : undefined}>
    {busy ? 'Making PDF…' : err ? 'PDF failed — retry' : 'Download PDF'}</button>;
}
