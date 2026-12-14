import { Link, useParams } from 'react-router-dom';
import { supabase } from '../lib/supabase';
import { useLoad } from '../lib/data';
import { fmtDate } from '../lib/format';
import { num, readingStatus, templateFor } from './templates';
import type { Issue, Snapshot } from './types';
import './client-report.css';

// The client copy. Rendered only from the frozen issued snapshot, so it shows
// exactly what was issued. Contains the report and nothing else — no audit
// history, hashes or system IDs.
export default function ClientReport() {
  const { id, issueId } = useParams();
  const issue = useLoad(() => supabase.from('report_issues').select('id, report_id, revision, issued_at, issued_to, content_hash, revision_reason, snapshot').eq('id', issueId!).maybeSingle(), [issueId]);
  const i = issue.data as Issue | null;
  if (issue.loading && !i) return <p className="muted center">Loading…</p>;
  if (!i) return <p className="center">Issued copy not found. <Link to={`/reports/${id}`}>Back</Link></p>;
  const s = i.snapshot;
  const name = `${s.report_number}${s.revision ? ` Rev ${s.revision}` : ''} - ${s.title}`.replace(/[^\p{L}\p{N} ._-]/gu, '');

  return (
    <div className="paper-wrap">
      <div className="paper-tools no-print">
        <Link to={`/reports/${id}`}>← Back to report</Link>
        <span className="muted small">Client copy · Rev {s.revision} as issued {fmtDate(i.issued_at)}</span>
        <button onClick={() => { const t = document.title; document.title = name; window.print(); document.title = t; }}>Print / Save as PDF</button>
      </div>
      <ReportPaper s={s} />
    </div>
  );
}

export function ReportPaper({ s }: { s: Snapshot }) {
  const t = templateFor(s.template);
  const c = s.content ?? {};
  const nominal = num(c.nominal); const min = num(c.min_allowed);
  const vals = s.readings.map((r) => (r.value === null ? null : Number(r.value))).filter((v): v is number => v !== null);
  const below = s.readings.filter((r) => readingStatus(r.value === null ? null : Number(r.value), num(r.nominal) ?? nominal, num(r.min_allowed) ?? min) === 'below_min');
  const f2 = (v: number | null) => (v === null ? '—' : v.toFixed(2));
  const fieldRows = (section: string) => t.fields.filter((f) => f.section === section && !f.wide && c[f.key] !== undefined && c[f.key] !== '' && c[f.key] !== null);
  const show = (key: string, v: unknown) => (t.fields.find((f) => f.key === key)?.type === 'date' ? fmtDate(String(v)) : String(v));

  return (
    <article className="paper">
      <header className="p-head">
        <div>
          <div className="p-company">{s.company.name}</div>
          <div className="p-small">{[s.company.address, s.company.phone, s.company.email].filter(Boolean).join(' · ')}{s.company.abn && ` · ABN ${s.company.abn}`}</div>
        </div>
        <div className="p-id">
          <div className="p-kind">{t.name}</div>
          <table className="p-kv"><tbody>
            <tr><th>Report no.</th><td>{s.report_number}</td></tr>
            <tr><th>Revision</th><td>{s.revision}</td></tr>
            <tr><th>Date issued</th><td>{fmtDate(s.issued_at)}</td></tr>
          </tbody></table>
        </div>
      </header>

      <h1 className="p-title">{s.title}</h1>

      <section className="p-grid">
        <table className="p-kv"><tbody>
          <tr><th>Client</th><td>{s.client.name}</td></tr>
          {s.site && <tr><th>Site</th><td>{s.site.name}{s.site.address && `, ${s.site.address}`}</td></tr>}
          <tr><th>Job no.</th><td>{s.job.job_number}</td></tr>
          {s.job.client_po && <tr><th>Client PO / ref.</th><td>{s.job.client_po}</td></tr>}
        </tbody></table>
        <table className="p-kv"><tbody>
          {fieldRows('Item').map((f) => <tr key={f.key}><th>{f.label}</th><td>{show(f.key, c[f.key])}{f.unit && ` ${f.unit}`}</td></tr>)}
        </tbody></table>
      </section>

      <h2>Technique</h2>
      <table className="p-kv cols2"><tbody>
        <tr><th>Method</th><td>{s.method.name} ({s.method.code})</td></tr>
        {fieldRows('Technique').map((f) => <tr key={f.key}><th>{f.label}</th><td>{show(f.key, c[f.key])}{f.unit && ` ${f.unit}`}</td></tr>)}
      </tbody></table>

      <h2>Equipment</h2>
      <table className="p-table"><thead><tr><th>Item</th><th>Make / model</th><th>Serial no.</th><th>Calibration due</th></tr></thead>
        <tbody>{s.equipment.map((e, k) => e.description
          ? <tr key={k}><td colSpan={4}>{e.description}</td></tr>
          : <tr key={k}><td>{e.category}</td><td>{[e.make, e.model].filter(Boolean).join(' ')}</td><td>{e.serial_no}{e.asset_no && ` (${e.asset_no})`}</td><td>{fmtDate(e.cal_due_on)}</td></tr>)}</tbody></table>

      <h2>Results</h2>
      <div className="p-summary">
        <span>Points: <b>{s.readings.length}</b></span><span>Minimum: <b>{f2(vals.length ? Math.min(...vals) : null)} mm</b></span>
        <span>Maximum: <b>{f2(vals.length ? Math.max(...vals) : null)} mm</b></span>
        {nominal !== null && <span>Nominal: <b>{f2(nominal)} mm</b></span>}{min !== null && <span>Min. allowable: <b>{f2(min)} mm</b></span>}
        {min !== null && <span>Below minimum: <b>{below.length}</b></span>}
      </div>
      <table className="p-table readings">
        <thead><tr><th>#</th><th>Location</th><th>Thickness (mm)</th><th>Result</th><th>Comment</th></tr></thead>
        <tbody>{s.readings.map((r, k) => {
          const st = readingStatus(r.value === null ? null : Number(r.value), num(r.nominal) ?? nominal, num(r.min_allowed) ?? min);
          return <tr key={k} className={st === 'below_min' ? 'p-low' : ''}><td>{k + 1}</td><td>{r.location}</td><td className="n">{r.value === null ? '—' : Number(r.value).toFixed(2)}</td>
            <td>{st === 'below_min' ? 'Below minimum' : st === 'none' ? 'Not recorded' : st === 'below_nominal' && min === null ? 'Below nominal' : 'Acceptable'}</td><td>{r.comment ?? ''}</td></tr>;
        })}</tbody>
      </table>

      {(c.summary || c.limitations) ? <>
        {c.summary ? <><h2>Summary</h2><p className="p-text">{String(c.summary)}</p></> : null}
        {c.limitations ? <><h2>Limitations</h2><p className="p-text">{String(c.limitations)}</p></> : null}
      </> : null}

      <section className="p-sign">
        <div>
          <div className="p-label">Inspected by</div>
          <div className="p-name">{s.technician.name}</div>
          {s.technician.qualification && <div className="p-small">{s.technician.qualification.scheme} {s.method.code} Level {s.technician.qualification.level}{s.technician.qualification.cert_number && ` · Cert ${s.technician.qualification.cert_number}`}</div>}
          <div className="p-small">Signed {fmtDate(s.technician.signed_at)}</div>
        </div>
        {s.reviewer && <div>
          <div className="p-label">Reviewed by</div>
          <div className="p-name">{s.reviewer.name}</div>
          {s.reviewer.qualification && <div className="p-small">{s.reviewer.qualification.scheme} {s.method.code} Level {s.reviewer.qualification.level}{s.reviewer.qualification.cert_number && ` · Cert ${s.reviewer.qualification.cert_number}`}</div>}
          <div className="p-small">Reviewed {fmtDate(s.reviewer.reviewed_at)}</div>
        </div>}
      </section>
      <footer className="p-foot">{s.company.name} · {s.report_number} Rev {s.revision}</footer>
    </article>
  );
}
