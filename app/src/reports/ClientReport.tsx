import { Link, useParams } from 'react-router-dom';
import { useMemo, useState } from 'react';
import { useSession } from '../lib/session';
import { SendButton, SendHistory } from '../sharing/SendToClient';
import { PdfButton } from '../pdf/PdfButton';
import { supabase } from '../lib/supabase';
import { useLoad } from '../lib/data';
import { Accreditation, BrandName, DocFooter, brandStyle } from '../components/Brand';
import { fmtDate } from '../lib/format';
import { isBadResult, num, readingStatus, templateFor } from './templates';
import { itemSummary } from './items';
import type { Issue, Snapshot, SnapshotSection } from './types';
import { Thumb } from '../components/Attachments';
import { layout, matrix, readSpec, scaleFor } from '../thickness/grid';
import { Image3D, Legend, Map2D } from '../thickness/GridViews';
import '../thickness/thickness.css';
import './client-report.css';

// The client copy, rendered only from the frozen issued snapshot. One report,
// one section per technique. The report and nothing else — no audit history,
// field-change notes, hashes or system IDs.
export default function ClientReport() {
  const { id, issueId } = useParams();
  const issue = useLoad(() => supabase.from('report_issues').select('id, report_id, revision, issued_at, issued_to, content_hash, revision_reason, snapshot').eq('id', issueId!).maybeSingle(), [issueId]);
  const i = issue.data as Issue | null;
  const { current } = useSession();
  const [sent, setSent] = useState(0);
  const canSend = !!(current?.can_issue_reports || current?.roles.includes('admin'));
  const clientEmail = useLoad(() => supabase.from('reports').select('job:jobs(client:clients(billing_email))').eq('id', id!).maybeSingle(), [id]);
  const to = (clientEmail.data as { job: { client: { billing_email: string | null } | null } | null } | null)?.job?.client?.billing_email ?? null;
  if (issue.loading && !i) return <p className="muted center">Loading…</p>;
  if (!i) return <p className="center">Issued copy not found. <Link to={`/reports/${id}`}>Back</Link></p>;
  const s = i.snapshot;
  const name = `${s.report_number}${s.revision ? ` Rev ${s.revision}` : ''} - ${s.title}`.replace(/[^\p{L}\p{N} ._-]/gu, '');
  return (
    <div className="paper-wrap">
      <div className="paper-tools no-print">
        <Link to={`/reports/${id}`}>← Back to report</Link>
        <span className="muted small">Client copy · Rev {s.revision} as issued {fmtDate(i.issued_at)}</span>
        <span className="tools-right">
          {canSend && <SendButton kind="report" id={i.id} defaultTo={to} onDone={() => setSent(sent + 1)} />}
          <PdfButton report={s} fileName={name} primary />
          <button className="ghost" onClick={() => { const t = document.title; document.title = name; window.print(); document.title = t; }}>Print</button></span>
      </div>
      {canSend && <SendHistory kind="report" id={i.id} refresh={sent} />}
      <ReportPaper s={s} />
    </div>
  );
}

/** Preview of a report before it's issued: the client copy as it stands now, marked as a preview. */
export function ReportPreview() {
  const { id } = useParams();
  const prev = useLoad(() => supabase.rpc('preview_report', { p_report: id! }), [id]);
  const s = prev.data as Snapshot | null;
  if (prev.loading && !s) return <p className="muted center">Loading…</p>;
  if (!s) return <p className="center">{prev.error ? String(prev.error) : 'Report not found.'} <Link to={`/reports/${id}`}>Back</Link></p>;
  const name = `${s.report_number} Rev ${s.revision} PREVIEW - ${s.title}`.replace(/[^\p{L}\p{N} ._-]/gu, '');
  return (
    <div className="paper-wrap">
      <div className="paper-tools no-print">
        <Link to={`/reports/${id}`}>← Back to report</Link>
        <span className="muted small"><b>Preview</b> — what the client will get if Rev {s.revision} is issued as it stands. Nothing is issued or sent from here.</span>
        <span className="tools-right">
          <button className="ghost" onClick={() => prev.reload()}>Refresh</button>
          <PdfButton report={s} fileName={name} />
          <button className="ghost" onClick={() => { const t = document.title; document.title = name; window.print(); document.title = t; }}>Print</button></span>
      </div>
      <ReportPaper s={s} />
    </div>
  );
}

const f2 = (v: number | null) => (v === null ? '—' : v.toFixed(2));

export function ReportPaper({ s }: { s: Snapshot }) {
  const c = s.content ?? {};
  const methods = s.sections.map((x) => x.method.code);
  const testers = [...new Map(s.sections.map((x) => [x.technician.name + x.method.code, x])).values()];
  return (
    <article className={`paper${s.preview ? ' preview' : ''}`} style={brandStyle(s.company)} data-watermark={s.preview ? 'PREVIEW — NOT ISSUED' : undefined}>
      <header className="p-head">
        <div>
          <BrandName c={s.company} />
          <div className="p-small">{[s.company.address, s.company.phone, s.company.email].filter(Boolean).join(' · ')}{s.company.abn && ` · ABN ${s.company.abn}`}</div>
        </div>
        <div className="p-id">
          <div className="p-kind">Non-destructive testing report</div>
          <table className="p-kv"><tbody>
            <tr><th>Report no.</th><td>{s.report_number}</td></tr>
            <tr><th>Revision</th><td>{s.revision}</td></tr>
            <tr><th>Date issued</th><td>{s.preview ? 'Not issued (preview)' : fmtDate(s.issued_at)}</td></tr>
          </tbody></table>
        </div>
      </header>

      <Accreditation c={s.company} />
      <h1 className="p-title">{s.title}</h1>
      {s.supersedes && (
        <div className="p-supersedes">
          <strong>This revision ({s.revision}) supersedes revision {s.supersedes.revision}</strong>, issued {fmtDate(s.supersedes.issued_at)}, which should no longer be relied on.
          {s.supersedes.reason && <> Reason for revision: {s.supersedes.reason}</>}
          {s.supersedes.revised_by && <span className="p-small"> — revised by {s.supersedes.revised_by}{s.supersedes.revised_at && `, ${fmtDate(s.supersedes.revised_at)}`}</span>}
        </div>
      )}
      <section className="p-grid">
        <table className="p-kv"><tbody>
          <tr><th>Client</th><td>{s.client.name}</td></tr>
          {s.site && <tr><th>Site</th><td>{s.site.name}{s.site.address && `, ${s.site.address}`}</td></tr>}
        </tbody></table>
        <table className="p-kv"><tbody>
          <tr><th>Job no.</th><td>{s.job.job_number}</td></tr>
          {s.job.client_po && <tr><th>Client PO / ref.</th><td>{s.job.client_po}</td></tr>}
          <tr><th>Techniques</th><td>{[...new Set(methods)].join(', ')}</td></tr>
        </tbody></table>
      </section>

      {s.sections.length > 1 && (
        <>
          <h2>Summary of testing</h2>
          <table className="p-table"><thead><tr><th>#</th><th>Technique</th><th>Item / scope</th><th>Result</th></tr></thead>
            <tbody>{s.sections.map((x, k) => <tr key={k}><td>{k + 1}</td><td>{x.method.name}<div className="p-small">{templateFor(x.template).sub}</div></td><td>{x.scope}</td><td>{sectionResult(x)}</td></tr>)}</tbody></table>
        </>
      )}
      {c.summary ? <><h2>Summary</h2><p className="p-text">{String(c.summary)}</p></> : null}

      {s.sections.map((x, k) => <Section key={k} n={s.sections.length > 1 ? k + 1 : null} x={x} />)}

      {c.recommendations ? <><h2>Recommendations</h2><p className="p-text">{String(c.recommendations)}</p></> : null}
      {c.limitations ? <><h2>Limitations</h2><p className="p-text">{String(c.limitations)}</p></> : null}

      <section className="p-sign">
        <div>
          <div className="p-label">Testing performed by</div>
          {testers.map((x, k) => (
            <div key={k} className="p-signline"><span className="p-name">{x.technician.name}</span>
              <span className="p-small"> — {x.method.code}{x.technician.qualification && ` · ${x.technician.qualification.scheme} Level ${x.technician.qualification.level}${x.technician.qualification.cert_number ? ` · Cert ${x.technician.qualification.cert_number}` : ''}`}</span></div>
          ))}
        </div>
        {s.reviewer && <div>
          <div className="p-label">Reviewed and approved by</div>
          <div className="p-name">{s.reviewer.name}</div>
          {s.reviewer.qualifications?.map((q) => <div key={q.method} className="p-small">{q.method}{q.scheme && ` · ${q.scheme} Level ${q.level}`}{q.cert_number && ` · Cert ${q.cert_number}`}</div>)}
          <div className="p-small">Reviewed {fmtDate(s.reviewer.reviewed_at)}</div>
        </div>}
      </section>
      <footer className="p-foot">{s.company.name} · {s.report_number} Rev {s.revision}</footer>
      <DocFooter c={s.company} />
    </article>
  );
}

function sectionResult(x: SnapshotSection) {
  const t = templateFor(x.template);
  if (t.kind === 'thickness') {
    const min = num(x.content.min_allowed);
    const below = x.rows.filter((r) => readingStatus(num(r.value), num(x.content.nominal), min) === 'below_min').length;
    return min === null ? `${x.rows.length} readings` : below ? `${below} below minimum` : 'All acceptable';
  }
  const rej = x.rows.filter((r) => isBadResult(r.result)).length;
  const mon = x.rows.filter((r) => r.result === 'Monitor').length;
  return rej ? `${rej} reject${rej > 1 ? 's' : ''} / repair` : mon ? `${mon} to monitor` : 'All acceptable';
}

function Section({ n, x }: { n: number | null; x: SnapshotSection }) {
  const t = templateFor(x.template);
  const c = x.content ?? {};
  const fields = (section: string) => t.fields.filter((f) => f.section === section && !f.wide && c[f.key] !== undefined && c[f.key] !== '' && c[f.key] !== null);
  const show = (key: string, v: unknown) => (t.fields.find((f) => f.key === key)?.type === 'date' ? fmtDate(String(v)) : String(v));
  const kv = (section: string) => fields(section).map((f) => <tr key={f.key}><th>{f.label}</th><td>{show(f.key, c[f.key])}{f.unit && ` ${f.unit}`}</td></tr>);
  const nominal = num(c.nominal); const min = num(c.min_allowed);
  const vals = x.rows.map((r) => num(r.value)).filter((v): v is number => v !== null);

  return (
    <section className="p-section">
      <h2 className="p-sec-title">{n && `${n}. `}{x.method.name}{t.sub && ` (${t.sub.toLowerCase()})`} — {x.scope}</h2>
      <table className="p-kv cols2"><tbody>
        {kv('Technique')}{c.acceptance ? <tr><th>Acceptance criteria</th><td>{String(c.acceptance)}</td></tr> : null}{kv('Item')}
      </tbody></table>
      {fields('Test conditions').length > 0 && <>
        <h3>Test conditions</h3>
        <table className="p-kv cols2"><tbody>{kv('Test conditions')}{c.cal_check ? <tr><th>Calibration check</th><td>{String(c.cal_check)}</td></tr> : null}</tbody></table>
      </>}
      <h3>Equipment{x.consumables.length > 0 && ' and consumables'}</h3>
      <table className="p-table"><thead><tr><th>Item</th><th>Make / model</th><th>Serial / batch no.</th><th>Cal. due / expiry</th></tr></thead>
        <tbody>
          {x.equipment.map((e, k) => e.description
            ? <tr key={`e${k}`}><td colSpan={4}>{e.description}</td></tr>
            : <tr key={`e${k}`}><td>{e.category}</td><td>{[e.make, e.model].filter(Boolean).join(' ')}</td><td>{e.serial_no}{e.asset_no && ` (${e.asset_no})`}</td><td>{fmtDate(e.cal_due_on)}</td></tr>)}
          {x.consumables.map((k2, k) => <tr key={`c${k}`}><td>{k2.product}</td><td>{k2.manufacturer ?? ''}</td><td>{k2.batch_no}</td><td>{fmtDate(k2.expires_on)}</td></tr>)}
        </tbody></table>

      <h3>Results</h3>
      {t.kind === 'thickness' ? <>
        <div className="p-summary">
          <span>Points: <b>{x.rows.length}</b></span><span>Minimum: <b>{f2(vals.length ? Math.min(...vals) : null)} mm</b></span><span>Maximum: <b>{f2(vals.length ? Math.max(...vals) : null)} mm</b></span>
          {nominal !== null && <span>Nominal: <b>{f2(nominal)} mm</b></span>}{min !== null && <span>Min. allowable: <b>{f2(min)} mm</b></span>}
        </div>
        <ThicknessFigures content={c} rows={x.rows} label={x.scope} />
        <table className="p-table"><thead><tr><th>#</th><th>Location</th><th>Thickness (mm)</th><th>Result</th><th>Comment</th></tr></thead>
          <tbody>{x.rows.map((r, k) => {
            const st = readingStatus(num(r.value), nominal, min);
            return <tr key={k} className={st === 'below_min' ? 'p-low' : ''}><td>{k + 1}</td><td>{String(r.location ?? '')}</td><td className="n">{num(r.value) === null ? '—' : num(r.value)!.toFixed(2)}</td>
              <td>{st === 'below_min' ? 'Below minimum' : st === 'none' ? 'Not recorded' : st === 'below_nominal' && min === null ? 'Below nominal' : 'Acceptable'}</td><td>{String(r.comment ?? '')}</td></tr>;
          })}</tbody></table>
      </> : (
        <table className="p-table"><thead><tr><th>#</th>{t.columns.map((col) => <th key={col.key}>{col.label}</th>)}</tr></thead>
          <tbody>{x.rows.map((r, k) => <tr key={k} className={isBadResult(r.result) ? 'p-low' : ''}><td>{k + 1}</td>{t.columns.map((col, ci) => (
            <td key={col.key}>{String(r[col.key] ?? '')}{ci === 0 && itemSummary(r) && <div className="p-small p-item">{itemSummary(r)}</div>}</td>))}</tr>)}</tbody></table>
      )}
      {c.summary ? <p className="p-text p-note"><b>Results:</b> {String(c.summary)}</p> : null}
      {c.limitations ? <p className="p-text p-note"><b>Limitations:</b> {String(c.limitations)}</p> : null}
      {(x.photos ?? []).length > 0 && <>
        <h3>Photos</h3>
        <div className="p-photos">{(x.photos ?? []).map((ph, k) => (
          <figure key={k} className="p-photo"><Thumb path={ph.path} alt={ph.caption ?? ''} />
            <figcaption>Photo {n ? `${n}.` : ''}{k + 1}{ph.caption && ` — ${ph.caption}`}{ph.row && <span className="p-small"> (row {ph.row}{ph.item && `, ${ph.item}`})</span>}</figcaption></figure>))}</div>
      </>}
      <p className="p-small">{x.technician.name ? <>Tested by {x.technician.name}, {fmtDate(String(c.test_date ?? x.technician.completed_at))}</> : 'Results not yet submitted for reporting'}</p>
    </section>
  );
}

/** Thickness grid on the report: colour map, legend and a 3D picture. */
function ThicknessFigures({ content, rows, label }: { content: Record<string, unknown>; rows: Record<string, unknown>[]; label: string }) {
  const spec = useMemo(() => readSpec(content.grid), [content.grid]);
  const values = useMemo(() => (spec ? matrix(layout(spec, rows).cells) : []), [spec, rows]);
  const scale = useMemo(() => scaleFor(values.flat(), num(content.nominal), num(content.min_allowed)), [values, content.nominal, content.min_allowed]);
  if (!spec) return null;
  return (
    <div className="p-tgrid">
      <p className="p-small"><b>Thickness map (mm)</b> — {spec.shape === 'pipe' ? `pipe${spec.od ? ` ${spec.od} mm OD` : ''}, ${spec.rowName.toLowerCase()}s along the pipe, positions clockwise from 12 o'clock looking from ${spec.rowName.toLowerCase()} ${spec.rowLabels[0]}` : `${spec.rowName.toLowerCase()}s × ${spec.colName.toLowerCase()}s as laid out on the item`}</p>
      <Map2D spec={spec} values={values} scale={scale} compact={spec.cols > 12} />
      <Legend scale={scale} />
      <Image3D spec={spec} values={values} scale={scale} alt={label} />
    </div>
  );
}
