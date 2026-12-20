// Import from spreadsheets: pick what to bring in, choose a file (or paste),
// check the matched columns, fix anything flagged, then import.
import { useMemo, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import { supabase } from '../lib/supabase';
import { useSession } from '../lib/session';
import { friendlyError, useLoad } from '../lib/data';
import { Badge, ErrorNote, PageHeader } from '../components/ui';
import { sendInvite, isLocalApp } from '../lib/invite';
import { KINDS, type KindDef, type KindKey, autoMap, checkRow, kindDef, type Cell } from './kinds';
import { downloadTemplate, readPasted, readSheet, readSpreadsheet, type Sheet } from './files';
import './import.css';

const LINKS: Record<KindKey, string> = { people: '/people', qualifications: '/people', eye_tests: '/people', vocs: '/people', clients: '/clients', equipment: '/equipment', consumables: '/equipment' };

export default function ImportPage() {
  const { current, hasModule, hasRole } = useSession();
  const cid = current!.company.id;
  const [kind, setKind] = useState<KindKey | null>(null);
  if (!hasRole('admin')) return <><PageHeader title="Import from spreadsheets" /><p className="muted">Only an admin can import records.</p></>;
  const k = kind ? kindDef(kind) : null;
  return (
    <>
      <PageHeader title="Import from spreadsheets" sub="Bring in the records you already keep in Excel. Existing records are skipped, never changed, and every import is in the audit trail." />
      {!k ? (
        <div className="imp-kinds">
          {KINDS.filter((x) => !x.module || hasModule(x.module as never)).map((x) => (
            <button key={x.key} className="imp-kind card" onClick={() => setKind(x.key)}>
              <b>{x.title}</b><span className="muted small">{x.blurb}</span>
              {x.after && <span className="small">Import {x.after.map((a) => kindDef(a).title.toLowerCase()).join(' and ')} first.</span>}
            </button>))}
          <p className="muted small imp-order">Suggested order: People → Certificates → Eye tests → Clients and sites → VoCs → Equipment → Consumables.</p>
        </div>
      ) : <Importer key={k.key} kind={k} company={cid} onBack={() => setKind(null)} />}
    </>
  );
}

function Importer({ kind, company, onBack }: { kind: KindDef; company: string; onBack: () => void }) {
  const methods = useLoad(() => supabase.from('ndt_methods').select('code').order('code'), []);
  const codes = useMemo(() => ((methods.data ?? []) as { code: string }[]).map((m) => m.code), [methods.data]);
  const [sheet, setSheet] = useState<(Sheet & { sheets?: string[]; file?: File }) | null>(null);
  const [source, setSource] = useState('');
  const [map, setMap] = useState<Record<string, number>>({});
  const [skipFirst, setSkipFirst] = useState(false);
  const [paste, setPaste] = useState('');
  const [err, setErr] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [done, setDone] = useState<{ created: number; skipped: number; extra: number } | null>(null);
  const fileInput = useRef<HTMLInputElement>(null);

  function use(s: Sheet & { sheets?: string[]; file?: File }, name: string) {
    setSheet(s); setSource(name); setMap(autoMap(kind, s.headers)); setDone(null); setErr(null);
    // A template's grey example row is skipped automatically.
    const ex = kind.fields.filter((f) => f.example);
    const first = s.rows[0] ?? [];
    const m = autoMap(kind, s.headers);
    setSkipFirst(ex.length > 0 && ex.every((f) => m[f.key] < 0 || String(first[m[f.key]] ?? '') === f.example));
  }

  async function pick(f: File | undefined) {
    if (!f) return;
    setErr(null);
    try { const s = await readSpreadsheet(f); use({ ...s, file: f }, f.name); }
    catch (e) { setErr((e as Error).message || 'That file couldn\'t be read.'); }
    if (fileInput.current) fileInput.current.value = '';
  }

  const checked = useMemo(() => {
    if (!sheet) return [];
    return sheet.rows.map((r, i) => checkRow(kind, r as Cell[], map, i + sheet.firstRow, codes)).filter((r, i) => !r.blank && !(skipFirst && i === 0));
  }, [sheet, map, kind, codes, skipFirst]);
  const bad = checked.filter((r) => r.errors.length);
  const missingRequired = kind.fields.filter((f) => f.required && !(map[f.key] >= 0));

  async function run() {
    setBusy(true); setErr(null);
    const { data, error } = await supabase.rpc('import_records', { p_company: company, p_kind: kind.key, p_rows: checked.map((r) => r.values), p_source: source });
    setBusy(false);
    if (error) { setErr(friendlyError(error.message)); return; }
    setDone(data as { created: number; skipped: number; extra: number });
  }

  if (done) return <Finished kind={kind} done={done} company={company} source={source} onBack={onBack} onAgain={() => { setDone(null); setSheet(null); }} />;

  return (
    <div className="imp">
      <p><button className="ghost small" onClick={onBack}>← All imports</button></p>
      <h2>{kind.title}</h2>
      <p className="muted">{kind.blurb}{kind.after && <> Import {kind.after.map((a) => kindDef(a).title.toLowerCase()).join(' and ')} first — rows are matched to them.</>}</p>

      <div className="card imp-step">
        <h3>1. Your spreadsheet</h3>
        <p className="small">Use your own spreadsheet — the columns are matched for you — or start from the template.</p>
        <div className="imp-actions">
          <button onClick={() => fileInput.current?.click()}>Choose Excel or CSV file…</button>
          <button className="ghost" onClick={() => downloadTemplate(kind)}>Download template</button>
          <input ref={fileInput} type="file" hidden accept=".xlsx,.csv,.txt,.tsv,.xls" onChange={(e) => pick(e.target.files?.[0])} />
        </div>
        <details className="imp-paste">
          <summary className="small">…or paste from a spreadsheet</summary>
          <textarea rows={5} value={paste} onChange={(e) => setPaste(e.target.value)} placeholder="Copy the cells including the heading row, then paste here" />
          <button className="ghost small" disabled={!paste.trim()} onClick={() => use(readPasted(paste), 'pasted cells')}>Use pasted cells</button>
        </details>
        {sheet?.sheets && sheet.sheets.length > 1 && sheet.file && (
          <p className="small">Sheet: <select onChange={async (e) => { const i = Number(e.target.value); try { const s = await readSheet(sheet.file!, i); use({ ...s, sheets: sheet.sheets, file: sheet.file }, `${sheet.file!.name} (${sheet.sheets![i]})`); } catch (x) { setErr((x as Error).message); } }}>
            {sheet.sheets.map((n, i) => <option key={n} value={i}>{n}</option>)}</select></p>
        )}
        <ErrorNote msg={!sheet ? err : null} />
      </div>

      {sheet && (
        <div className="card imp-step">
          <h3>2. Match the columns</h3>
          <p className="small muted">From <b>{source}</b> — {sheet.rows.length} row{sheet.rows.length === 1 ? '' : 's'}. Check each Fieldtrace field points at the right column.</p>
          <div className="imp-map">
            {kind.fields.map((f) => (
              <label key={f.key} className="field">
                <span>{f.label}{f.required && <b className="req"> *</b>}</span>
                <select value={map[f.key] ?? -1} onChange={(e) => setMap({ ...map, [f.key]: Number(e.target.value) })} aria-label={f.label}>
                  <option value={-1}>— not in my spreadsheet —</option>
                  {sheet.headers.map((h, i) => <option key={i} value={i}>{h}</option>)}
                </select>
                {f.help && <small className="muted">{f.help}</small>}
              </label>))}
          </div>
          {skipFirst && <p className="small"><label><input type="checkbox" checked onChange={() => setSkipFirst(false)} /> Skip the template's example row</label></p>}
        </div>
      )}

      {sheet && (
        <div className="card imp-step">
          <h3>3. Check and import</h3>
          {missingRequired.length > 0
            ? <p className="warn">Match a column for {missingRequired.map((f) => f.label).join(', ')} first.</p>
            : <>
              <p>{checked.length} row{checked.length === 1 ? '' : 's'} to import{bad.length > 0 && <> — <b className="bad-text">{bad.length} need{bad.length === 1 ? 's' : ''} fixing</b></>}.</p>
              <div className="imp-preview">
                <table className="tbl">
                  <thead><tr><th>Row</th>{kind.fields.filter((f) => map[f.key] >= 0).map((f) => <th key={f.key}>{f.label}</th>)}<th>Check</th></tr></thead>
                  <tbody>{[...bad, ...checked.filter((r) => !r.errors.length)].slice(0, 200).map((r) => (
                    <tr key={r.row} className={r.errors.length ? 'lowrow' : ''}>
                      <td>{r.row}</td>
                      {kind.fields.filter((f) => map[f.key] >= 0).map((f) => <td key={f.key}>{show(r.values[f.key])}</td>)}
                      <td>{r.errors.length ? <span className="bad-text small">{r.errors.join('; ')}</span> : <Badge tone="ok">OK</Badge>}</td>
                    </tr>))}</tbody>
                </table>
                {checked.length > 200 && <p className="muted small">Showing the first 200 (problems first).</p>}
              </div>
              {bad.length > 0 && <p className="small">Fix these in your spreadsheet and choose the file again — or change the column matches above. Rows are numbered as in your spreadsheet.</p>}
              <div className="imp-actions">
                <button disabled={busy || !checked.length || bad.length > 0} onClick={run}>{busy ? 'Importing…' : `Import ${checked.length} row${checked.length === 1 ? '' : 's'}`}</button>
                <span className="muted small">All or nothing: if anything fails, nothing is imported.</span>
              </div>
            </>}
          <ErrorNote msg={err} />
        </div>
      )}
    </div>
  );
}

const show = (v: unknown) => (v === undefined || v === null || v === '' ? <span className="muted">—</span>
  : Array.isArray(v) ? v.join(', ') : typeof v === 'boolean' ? (v ? 'Yes' : 'No')
  : typeof v === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(v) ? new Date(`${v}T00:00:00`).toLocaleDateString('en-AU', { day: 'numeric', month: 'short', year: 'numeric' }) : String(v));

function Finished({ kind, done, company, source, onBack, onAgain }: { kind: KindDef; done: { created: number; skipped: number; extra: number }; company: string; source: string; onBack: () => void; onAgain: () => void }) {
  const [inv, setInv] = useState<{ sent: number; failed: string[]; busy: boolean } | null>(null);
  const extra = kind.key === 'clients' ? `${done.extra} site${done.extra === 1 ? '' : 's'}` : kind.key === 'equipment' ? `${done.extra} calibration record${done.extra === 1 ? '' : 's'}` : '';
  async function inviteAll() {
    setInv({ sent: 0, failed: [], busy: true });
    const { data } = await supabase.from('company_members').select('id, full_name').eq('company_id', company).is('user_id', null).is('invited_at', null).eq('active', true);
    let sent = 0; const failed: string[] = [];
    for (const m of (data ?? []) as { id: string; full_name: string }[]) {
      try { await sendInvite(m.id); sent++; } catch { failed.push(m.full_name); }
      setInv({ sent, failed, busy: true });
    }
    setInv({ sent, failed, busy: false });
  }
  return (
    <div className="imp">
      <div className="card imp-step imp-done">
        <h3>Imported</h3>
        <p><b>{done.created}</b> {kind.title.toLowerCase()} added{extra && <>, plus {extra}</>}{done.skipped > 0 && <>; {done.skipped} already there and left as they were</>}.</p>
        <p className="muted small">Recorded in the audit trail as "Imported from {source}".</p>
        {kind.key === 'people' && done.created > 0 && !isLocalApp() && (
          <p>{!inv ? <button onClick={inviteAll}>Email sign-in invites to everyone not yet invited</button>
            : inv.busy ? <span className="muted">Sending… {inv.sent} sent</span>
            : <span>{inv.sent} invite{inv.sent === 1 ? '' : 's'} sent.{inv.failed.length > 0 && <span className="warn"> Couldn't send to {inv.failed.join(', ')} — try from their page.</span>}</span>}</p>
        )}
        {kind.key === 'people' && done.created > 0 && isLocalApp() && <p className="small">Make each person's set-password link from their page under People when they're at this PC.</p>}
        <div className="imp-actions">
          <Link className="btn" to={LINKS[kind.key]}>See them</Link>
          <button className="ghost" onClick={onAgain}>Import another file</button>
          <button className="ghost" onClick={onBack}>Import something else</button>
        </div>
      </div>
    </div>
  );
}
