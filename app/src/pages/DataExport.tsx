// Full data export (admins): every record as CSV and JSON, issued documents, files, and the audit trail with its
// chain check, in one ZIP built in the browser. The export itself is recorded in the audit trail.
import { useState } from 'react';
import { zipSync, strToU8 } from 'fflate';
import { supabase } from '../lib/supabase';
import { useSession } from '../lib/session';
import { useLoad } from '../lib/data';
import { BUCKET, fmtSize } from '../lib/files';
import { fmtDateTime, today } from '../lib/format';
import { ErrorNote } from '../components/ui';

const PAGE = 1000;

export function toCsv(rows: Record<string, unknown>[]) {
  if (!rows.length) return '';
  const cols = [...new Set(rows.flatMap((r) => Object.keys(r)))];
  const cell = (v: unknown) => {
    if (v === null || v === undefined) return '';
    const s = typeof v === 'object' ? JSON.stringify(v) : String(v);
    const risky = /^[=+\-@]/.test(s) && !/^-?\d+(\.\d+)?$/.test(s);   // text a spreadsheet would run as a formula (plain negative numbers are fine)
    return /[",\n\r]/.test(s) || risky ? `"${(risky ? "'" : '') + s.replace(/"/g, '""')}"` : s;
  };
  return '\uFEFF' + [cols.join(','), ...rows.map((r) => cols.map((c) => cell(r[c])).join(','))].join('\r\n');
}

async function allRows(table: string, companyCol: string, cid: string) {
  const out: Record<string, unknown>[] = [];
  for (let from = 0; ; from += PAGE) {
    const q = supabase.from(table).select('*').eq(companyCol, cid).order('created_at', { ascending: true }).range(from, from + PAGE - 1);
    let { data, error } = await q;
    if (error && /created_at/.test(error.message)) ({ data, error } = await supabase.from(table).select('*').eq(companyCol, cid).range(from, from + PAGE - 1));
    if (error) throw new Error(`${table}: ${error.message}`);
    out.push(...((data ?? []) as Record<string, unknown>[]));
    if (!data || data.length < PAGE) return out;
  }
}

export default function DataExport() {
  const { current, hasRole } = useSession();
  const [step, setStep] = useState<string | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [done, setDone] = useState<string | null>(null);
  const past = useLoad(() => supabase.from('data_exports').select('id, started_at, finished_at, rows_exported, files, bytes, audit_chain_ok, by:company_members!requested_by(full_name)')
    .eq('company_id', current!.company_id).order('started_at', { ascending: false }).limit(5), [current!.company_id, done]);
  if (!hasRole('admin')) return null;

  async function run() {
    setErr(null); setDone(null);
    try {
      setStep('Starting…');
      const { data: m, error } = await supabase.rpc('start_export');
      if (error) throw new Error(error.message);
      const man = m as { export_id: string; company_id: string; tables: string[]; audit_chain_ok: boolean };
      const files: Record<string, Uint8Array> = {};
      let rows = 0;
      const company = await supabase.from('companies').select('*').eq('id', man.company_id).single();
      files['records/companies.json'] = strToU8(JSON.stringify([company.data], null, 1));
      files['records/companies.csv'] = strToU8(toCsv([company.data as Record<string, unknown>]));
      const paths = new Set<string>();
      for (const [i, t] of man.tables.entries()) {
        setStep(`Records ${i + 1}/${man.tables.length}: ${t}`);
        const r = await allRows(t, 'company_id', man.company_id);
        rows += r.length;
        files[`records/${t}.json`] = strToU8(JSON.stringify(r, null, 1));
        files[`records/${t}.csv`] = strToU8(toCsv(r));
        if (t === 'attachments') r.forEach((a) => a.path && !a.voided_at && paths.add(String(a.path)));
        if (['report_issues', 'quote_issues'].includes(t)) for (const d of r) files[`documents/${t}/${d.id}.json`] = strToU8(JSON.stringify(d, null, 1));
        if (t === 'invoices') for (const d of r) if (d.snapshot) files[`documents/invoices/${d.invoice_number ?? d.id}.json`] = strToU8(JSON.stringify(d, null, 1));
      }
      const co = company.data as { logo_path: string | null; accreditation_logo_path: string | null };
      [co.logo_path, co.accreditation_logo_path].forEach((p) => p && paths.add(p));

      setStep('Audit trail…');
      const audit: Record<string, unknown>[] = [];
      for (let from = 0; ; ) {
        const { data, error: e2 } = await supabase.rpc('export_audit', { p_from: from, p_limit: 5000 });
        if (e2) throw new Error(e2.message);
        const page = (data ?? []) as { id: number }[];
        audit.push(...page);
        if (page.length < 5000) break;
        from = page[page.length - 1].id;
      }
      files['audit/audit_trail.json'] = strToU8(JSON.stringify(audit, null, 1));
      files['audit/audit_trail.csv'] = strToU8(toCsv(audit.map(({ old_row, new_row, ...a }) => ({ ...a, old_row, new_row }))));

      let n = 0, bytes = 0;
      for (const p of paths) {
        setStep(`Files ${++n}/${paths.size}`);
        const { data, error: e3 } = await supabase.storage.from(BUCKET).download(p);
        if (e3 || !data) { files[`files/_missing/${p.replace(/\//g, '_')}.txt`] = strToU8(`Could not download: ${e3?.message ?? 'unknown'}`); continue; }
        const b = new Uint8Array(await data.arrayBuffer()); bytes += b.length;
        files[`files/${p.split('/').slice(1).join('/')}`] = b;
      }
      files['README.txt'] = strToU8(readme(man, rows, paths.size));
      setStep('Building the ZIP…');
      const zip = zipSync(files, { level: 6 });
      await supabase.rpc('finish_export', { p_export: man.export_id, p_tables: man.tables.length + 1, p_rows: rows, p_files: paths.size, p_bytes: zip.length });
      const a = document.createElement('a');
      a.href = URL.createObjectURL(new Blob([zip], { type: 'application/zip' }));
      a.download = `Fieldtrace export ${today()}.zip`; a.click();
      setTimeout(() => URL.revokeObjectURL(a.href), 60_000);
      setDone(`Downloaded: ${rows.toLocaleString()} records, ${paths.size} files, ${fmtSize(zip.length)}. Audit chain ${man.audit_chain_ok ? 'verified intact' : 'FAILED verification — contact support'}.`);
      void bytes;
    } catch (e) { setErr((e as Error).message); }
    setStep(null);
  }
  const list = (past.data ?? []) as unknown as { id: string; started_at: string; finished_at: string | null; rows_exported: number | null; files: number | null; bytes: number | null; audit_chain_ok: boolean | null; by: { full_name: string } | null }[];
  return (
    <div className="card">
      <h3>Export all data</h3>
      <p className="muted small">Download everything your company holds in Fieldtrace: every record (CSV for spreadsheets and JSON), issued reports, quotes and invoices exactly as issued with their fingerprints, all photos and scans, and the full audit trail with its integrity check. Keep it for your records-retention policy or to move elsewhere. Each export is recorded in the audit trail.</p>
      <button disabled={!!step} onClick={run}>{step ?? 'Export all data (ZIP)'}</button>
      {done && <p className="ok-text small">✓ {done}</p>}
      <ErrorNote msg={err} />
      {list.length > 0 && <ul className="plain small export-hist">{list.map((e) => (
        <li key={e.id}>{fmtDateTime(e.started_at)} · {e.by?.full_name ?? '—'} · {e.finished_at ? `${(e.rows_exported ?? 0).toLocaleString()} records, ${e.files ?? 0} files, ${fmtSize(e.bytes ?? 0)}${e.audit_chain_ok === false ? ' · audit chain FAILED' : ''}` : 'not finished'}</li>))}</ul>}
    </div>
  );
}

function readme(m: { tables: string[]; audit_chain_ok: boolean }, rows: number, nFiles: number) {
  return `Fieldtrace data export — ${new Date().toISOString()}

records/    One CSV and one JSON file per table (${m.tables.length + 1} tables, ${rows} rows).
            JSON is the exact data; CSV is for spreadsheets (cells starting with = + - @ are prefixed with ' so
            spreadsheets don't run them as formulas). Voided records are included, with voided_at and void_reason.
documents/  Every issued report revision, sent quote and issued invoice exactly as issued (the "snapshot"),
            with its content_hash: the SHA-256 of the snapshot text. Re-hash the snapshot to prove it's unchanged.
files/      Photos, scans, procedure copies and logos (${nFiles} files), by their place in Fieldtrace.
audit/      Every change ever made (who, when, what, why), oldest first. Each entry's hash chains to the previous
            one; the chain was ${m.audit_chain_ok ? 'verified intact' : 'NOT intact'} when this export was taken.

Edits made offline show both times: "at" (received by the server) and "recorded_at" (made on the device).
`;
}
