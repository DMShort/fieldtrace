// Thickness grid on the worksheet: set up the layout (plate or pipe), type the
// readings straight into the grid, and see them as a colour map and in 3D.
import { useMemo, useRef, useState } from 'react';
import { supabase } from '../lib/supabase';
import { friendlyError } from '../lib/data';
import { ErrorNote, Field, Modal, Tabs } from '../components/ui';
import { num } from '../reports/templates';
import type { Row, Worksheet } from '../reports/types';
import {
  type GridShape, type GridSpec, MAX_COLS, MAX_ROWS, cellLocation, colourFor, defaultSpec, degrees, inkFor, layout, letters, matrix,
  numbers, parseGridPaste, pipeLabels, readSpec, scaleFor,
} from './grid';
import { Legend, Map2D, View3D } from './GridViews';
import './thickness.css';

type View = 'grid' | 'map' | '3d';

export function useGrid(ws: Worksheet, rows: Row[]) {
  const spec = useMemo(() => readSpec(ws.content?.grid), [ws.content?.grid]);
  const placed = useMemo(() => (spec ? layout(spec, rows, (r) => r.data) : null), [spec, rows]);
  const values = useMemo(() => (placed ? matrix(placed.cells) : []), [placed]);
  const scale = useMemo(() => scaleFor(values.flat(), num(ws.content?.nominal), num(ws.content?.min_allowed)), [values, ws.content?.nominal, ws.content?.min_allowed]);
  return { spec, placed, values, scale };
}

async function saveSpec(ws: Worksheet, spec: GridSpec | null) {
  const content = { ...(ws.content ?? {}) };
  if (spec) content.grid = spec; else delete content.grid;
  return supabase.from('worksheets').update({ content }).eq('id', ws.id);
}

export function GridPanel({ ws, rows, locked, onChange, onWorksheetChange }: {
  ws: Worksheet; rows: Row[]; locked: boolean; onChange: () => void; onWorksheetChange: () => void;
}) {
  const { spec, placed, values, scale } = useGrid(ws, rows);
  const [view, setView] = useState<View>('grid');
  const [setup, setSetup] = useState(false);
  const [paste, setPaste] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const body = useRef<HTMLTableSectionElement>(null);

  if (!spec || !placed) {
    return (
      <div className="tg-start">
        <p className="muted small">Lay the readings out as on the item — a plate or a pipe — to get a colour map and a 3D view for the report.</p>
        {!locked && <button className="ghost small" onClick={() => setSetup(true)}>Set up a grid…</button>}
        {setup && <SetupModal ws={ws} rows={rows} current={null} onClose={() => setSetup(false)} onSaved={() => { setSetup(false); onWorksheetChange(); }} />}
      </div>
    );
  }

  async function write(r: number, c: number, raw: string) {
    setErr(null);
    const text = raw.trim();
    const v = num(text);
    if (text && v === null) { setErr(`"${raw}" isn't a number — use the reading list for notes.`); return; }
    const existing = placed!.cells[r][c].row;
    if (existing) {
      if (String(existing.data.value ?? '') === String(v ?? '')) return;
      const data: Record<string, unknown> = { ...existing.data, value: v }; if (v === null) delete data.value;
      const { error } = await supabase.from('worksheet_rows').update({ data }).eq('id', existing.id);
      if (error) setErr(friendlyError(error.message)); else onChange();
    } else if (v !== null) {
      const seq = rows.length ? Math.max(...rows.map((x) => x.seq)) + 1 : 1;
      const { error } = await supabase.from('worksheet_rows').insert({ company_id: ws.company_id, worksheet_id: ws.id, seq,
        data: { location: cellLocation(spec!, r, c), value: v, gr: r, gc: c } });
      if (error) setErr(friendlyError(error.message)); else onChange();
    }
  }

  async function fill(m: (number | null)[][]) {
    setBusy(true); setErr(null);
    let seq = rows.length ? Math.max(...rows.map((x) => x.seq)) : 0;
    const inserts: Record<string, unknown>[] = [];
    for (let r = 0; r < Math.min(m.length, spec!.rows); r++) for (let c = 0; c < Math.min(m[r].length, spec!.cols); c++) {
      const v = m[r][c]; if (v === null) continue;
      const existing = placed!.cells[r][c].row;
      if (existing) {
        if (num(existing.data.value) === v) continue;
        const { error } = await supabase.from('worksheet_rows').update({ data: { ...existing.data, value: v } }).eq('id', existing.id);
        if (error) { setErr(friendlyError(error.message)); setBusy(false); onChange(); return; }
      } else inserts.push({ company_id: ws.company_id, worksheet_id: ws.id, seq: ++seq, data: { location: cellLocation(spec!, r, c), value: v, gr: r, gc: c } });
    }
    if (inserts.length) { const { error } = await supabase.from('worksheet_rows').insert(inserts); if (error) setErr(friendlyError(error.message)); }
    setBusy(false); onChange();
  }

  // Enter / arrows move round the grid: along the row, then on to the next row.
  function key(e: React.KeyboardEvent<HTMLInputElement>, r: number, c: number) {
    const go = (rr: number, cc: number) => { const el = body.current?.querySelector<HTMLInputElement>(`[data-r="${rr}"][data-c="${cc}"]`); if (el) { e.preventDefault(); el.focus(); el.select(); } };
    if (e.key === 'Enter' || (e.key === 'ArrowRight' && e.currentTarget.selectionStart === e.currentTarget.value.length)) {
      if (c + 1 < spec!.cols) go(r, c + 1); else if (r + 1 < spec!.rows) go(r + 1, 0); else if (e.key === 'Enter') e.currentTarget.blur();
    } else if (e.key === 'ArrowLeft' && e.currentTarget.selectionStart === 0) { if (c > 0) go(r, c - 1); }
    else if (e.key === 'ArrowDown') go(r + 1, c);
    else if (e.key === 'ArrowUp') go(r - 1, c);
  }

  const filled = values.flat().filter((v) => v !== null).length;
  return (
    <div className="tg">
      <div className="tg-head">
        <Tabs<View> value={view} onChange={setView} tabs={[{ key: 'grid', label: 'Enter readings' }, { key: 'map', label: 'Colour map' }, { key: '3d', label: '3D view' }]} />
        <span className="muted small">{spec.shape === 'pipe' ? `Pipe${spec.od ? ` ${spec.od} mm OD` : ''}` : 'Plate'} · {spec.rows} {spec.rowName.toLowerCase()}s × {spec.cols} · {filled}/{spec.rows * spec.cols} read</span>
        {!locked && <span className="actions">
          <button className="ghost small" onClick={() => setPaste(true)} disabled={busy}>Paste grid</button>
          <button className="ghost small" onClick={() => setSetup(true)}>Grid layout…</button>
        </span>}
      </div>
      {view === 'grid' && (
        <div className="tg-wrap">
          <table className="tg-map tg-entry">
            <thead><tr><th className="tg-corner">{spec.rowName} \ {spec.colName}</th>{spec.colLabels.map((l, c) => <th key={c}>{l}</th>)}</tr></thead>
            <tbody ref={body}>{placed.cells.map((row, r) => (
              <tr key={r}><th>{spec.rowLabels[r]}</th>{row.map((cell, c) => {
                const bg = colourFor(cell.value, scale);
                return <td key={`${c}-${cell.row?.id ?? 'new'}-${cell.value ?? ''}`} style={cell.value === null ? undefined : { background: bg }}>
                  <input data-r={r} data-c={c} inputMode="decimal" aria-label={cellLocation(spec, r, c)} defaultValue={cell.value === null ? '' : String(cell.value)}
                    style={cell.value === null ? undefined : { color: inkFor(bg) }} disabled={locked} onKeyDown={(e) => key(e, r, c)} onBlur={(e) => write(r, c, e.target.value)} />
                </td>;
              })}</tr>))}</tbody>
          </table>
        </div>
      )}
      {view === 'map' && <Map2D spec={spec} values={values} scale={scale} onCell={locked ? undefined : () => setView('grid')} />}
      {view === '3d' && <View3D spec={spec} values={values} scale={scale} />}
      <Legend scale={scale} />
      {placed.loose.length > 0 && <p className="muted small">{placed.loose.length} reading{placed.loose.length > 1 ? 's are' : ' is'} not in the grid — see the reading list below.</p>}
      <ErrorNote msg={err} />
      {setup && <SetupModal ws={ws} rows={rows} current={spec} onClose={() => setSetup(false)} onSaved={() => { setSetup(false); onWorksheetChange(); }} />}
      {paste && <PasteGridModal spec={spec} onClose={() => setPaste(false)} onFill={(m) => { setPaste(false); fill(m); }} />}
    </div>
  );
}

// Layout ----------------------------------------------------------------------------------------

type Preset = 'numbers' | 'letters' | 'clock' | 'degrees' | 'custom';
function labelsFor(p: Preset, n: number, custom: string, shape: GridShape) {
  if (p === 'numbers') return numbers(n);
  if (p === 'letters') return letters(n);
  if (p === 'clock') return pipeLabels(n);
  if (p === 'degrees') return degrees(n);
  const l = custom.split(',').map((x) => x.trim());
  const d = shape === 'pipe' ? pipeLabels(n) : letters(n);
  return Array.from({ length: n }, (_, i) => l[i] || d[i]);
}
function guessPreset(labels: string[], n: number, shape: GridShape): Preset {
  const same = (a: string[]) => a.join('|') === labels.join('|');
  if (same(numbers(n))) return 'numbers';
  if (same(letters(n))) return 'letters';
  if (shape === 'pipe' && same(pipeLabels(n))) return 'clock';
  if (same(degrees(n))) return 'degrees';
  return 'custom';
}

function SetupModal({ ws, rows, current, onClose, onSaved }: { ws: Worksheet; rows: Row[]; current: GridSpec | null; onClose: () => void; onSaved: () => void }) {
  const start = current ?? defaultSpec('pipe');
  const [shape, setShape] = useState<GridShape>(start.shape);
  const [nr, setNr] = useState(String(start.rows));
  const [nc, setNc] = useState(String(start.cols));
  const [rowName, setRowName] = useState(start.rowName);
  const [colName, setColName] = useState(start.colName);
  const [rp, setRp] = useState<Preset>(guessPreset(start.rowLabels, start.rows, start.shape));
  const [cp, setCp] = useState<Preset>(guessPreset(start.colLabels, start.cols, start.shape));
  const [rCustom, setRCustom] = useState(start.rowLabels.join(', '));
  const [cCustom, setCCustom] = useState(start.colLabels.join(', '));
  const [od, setOd] = useState(start.od == null ? '' : String(start.od));
  const [rs, setRs] = useState(start.rowSpacing == null ? '' : String(start.rowSpacing));
  const [cs, setCs] = useState(start.colSpacing == null ? '' : String(start.colSpacing));
  const [err, setErr] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  function pickShape(s: GridShape) {
    setShape(s);
    if (current) return;
    const d = defaultSpec(s);
    setNr(String(d.rows)); setNc(String(d.cols)); setRowName(d.rowName); setColName(d.colName);
    setRp('numbers'); setCp(s === 'pipe' ? 'clock' : 'letters');
    setOd(d.od == null ? '' : String(d.od)); setRs(String(d.rowSpacing ?? '')); setCs(d.colSpacing == null ? '' : String(d.colSpacing));
  }

  async function save() {
    setErr(null);
    const r = Math.round(Number(nr)), c = Math.round(Number(nc));
    if (!(r >= 1 && r <= MAX_ROWS)) { setErr(`Rows: 1 to ${MAX_ROWS}.`); return; }
    if (!(c >= 1 && c <= MAX_COLS)) { setErr(`Columns: 1 to ${MAX_COLS}.`); return; }
    if (shape === 'pipe' && !(num(od)! > 0)) { setErr('Enter the pipe outside diameter.'); return; }
    const outside = rows.filter((x) => { const gr = num(x.data.gr), gc = num(x.data.gc); return gr !== null && gc !== null && (gr >= r || gc >= c) && x.data.value != null; });
    if (outside.length) { setErr(`${outside.length} reading${outside.length > 1 ? 's are' : ' is'} outside a ${r} × ${c} grid. Clear ${outside.length > 1 ? 'them' : 'it'} first, or keep the grid bigger.`); return; }
    const spec = readSpec({ shape, rows: r, cols: c, rowName, colName,
      rowLabels: labelsFor(rp, r, rCustom, shape), colLabels: labelsFor(cp, c, cCustom, shape),
      od: shape === 'pipe' ? num(od) : null, rowSpacing: num(rs), colSpacing: shape === 'plate' ? num(cs) : null })!;
    setBusy(true);
    const { error } = await saveSpec(ws, spec);
    if (error) { setErr(friendlyError(error.message)); setBusy(false); return; }
    // Readings already in the grid take their new names.
    for (const x of rows) {
      const gr = num(x.data.gr), gc = num(x.data.gc);
      if (gr === null || gc === null || gr >= r || gc >= c) continue;
      const loc = cellLocation(spec, gr, gc);
      if (x.data.location !== loc) await supabase.from('worksheet_rows').update({ data: { ...x.data, location: loc } }).eq('id', x.id);
    }
    setBusy(false); onSaved();
  }

  const presetSelect = (v: Preset, set: (p: Preset) => void, pipeCols: boolean) => (
    <select value={v} onChange={(e) => set(e.target.value as Preset)}>
      <option value="numbers">1, 2, 3 …</option><option value="letters">A, B, C …</option>
      {pipeCols && <option value="clock">Clock (12:00, 3:00 …)</option>}
      <option value="degrees">Degrees (0°, 45° …)</option><option value="custom">My own labels</option>
    </select>);

  return (
    <Modal title={current ? 'Grid layout' : 'Set up a thickness grid'} onClose={onClose} wide
      footer={<><button className="ghost" onClick={onClose}>Cancel</button><button onClick={save} disabled={busy}>{busy ? 'Saving…' : 'Save layout'}</button></>}>
      <div className="tg-shapes">
        {(['pipe', 'plate'] as const).map((s) => (
          <button key={s} type="button" className={`tg-shape${shape === s ? ' on' : ''}`} onClick={() => pickShape(s)} disabled={!!current && current.shape !== s && rows.some((x) => x.data.gr != null)}>
            <b>{s === 'pipe' ? 'Pipe / vessel shell' : 'Plate / flat area'}</b>
            <span className="muted small">{s === 'pipe' ? 'Stations along the pipe × positions round it' : 'Rows × columns on a flat surface (tank floor, plate, wall)'}</span>
          </button>))}
      </div>
      <div className="form-grid">
        <Field label={`Number of ${(rowName || 'row').toLowerCase()}s`}><input inputMode="numeric" value={nr} onChange={(e) => setNr(e.target.value)} /></Field>
        <Field label={`Number of ${shape === 'pipe' ? 'positions round the pipe' : (colName || 'column').toLowerCase() + 's'}`}><input inputMode="numeric" value={nc} onChange={(e) => setNc(e.target.value)} /></Field>
        <Field label="Rows are called"><input value={rowName} onChange={(e) => setRowName(e.target.value)} placeholder={shape === 'pipe' ? 'Station' : 'Row'} /></Field>
        <Field label="Columns are called"><input value={colName} onChange={(e) => setColName(e.target.value)} placeholder={shape === 'pipe' ? 'Position' : 'Column'} /></Field>
        <Field label="Row labels">{presetSelect(rp, setRp, false)}</Field>
        <Field label="Column labels">{presetSelect(cp, setCp, shape === 'pipe')}</Field>
        {rp === 'custom' && <Field label="Row labels (comma separated)"><input value={rCustom} onChange={(e) => setRCustom(e.target.value)} placeholder="e.g. Upstream weld, 1, 2, 3" /></Field>}
        {cp === 'custom' && <Field label="Column labels (comma separated)"><input value={cCustom} onChange={(e) => setCCustom(e.target.value)} placeholder="e.g. N, NE, E, SE" /></Field>}
        {shape === 'pipe' && <Field label="Outside diameter (mm)"><input inputMode="decimal" value={od} onChange={(e) => setOd(e.target.value)} /></Field>}
        <Field label={shape === 'pipe' ? 'Distance between stations (mm)' : 'Row spacing (mm)'} hint="For drawing the 3D view to scale"><input inputMode="decimal" value={rs} onChange={(e) => setRs(e.target.value)} /></Field>
        {shape === 'plate' && <Field label="Column spacing (mm)"><input inputMode="decimal" value={cs} onChange={(e) => setCs(e.target.value)} /></Field>}
      </div>
      {shape === 'pipe' && <p className="muted small">Positions go clockwise from 12 o'clock, looking along the pipe from the first station.</p>}
      {current && <button type="button" className="ghost small danger-text" onClick={async () => {
        if (rows.some((x) => x.data.gr != null && x.data.value != null)) { setErr('Readings are in the grid. Remove the layout only on a sheet with no grid readings.'); return; }
        const { error } = await saveSpec(ws, null); if (error) setErr(friendlyError(error.message)); else onSaved();
      }}>Remove grid layout</button>}
      <ErrorNote msg={err} />
    </Modal>
  );
}

function PasteGridModal({ spec, onClose, onFill }: { spec: GridSpec; onClose: () => void; onFill: (m: (number | null)[][]) => void }) {
  const [text, setText] = useState('');
  const m = useMemo(() => parseGridPaste(text), [text]);
  const wide = m.reduce((a, r) => Math.max(a, r.length), 0);
  const count = m.flat().filter((v) => v !== null).length;
  return (
    <Modal title="Paste a grid of readings" onClose={onClose} wide
      footer={<><button className="ghost" onClick={onClose}>Cancel</button><button disabled={!count} onClick={() => onFill(m)}>Fill {count} cell{count === 1 ? '' : 's'}</button></>}>
      <p className="muted small">Copy the block of readings from a spreadsheet or gauge export — one line per {spec.rowName.toLowerCase()}, {spec.colLabels[0]} first. It fills from the top-left cell; blanks are skipped and readings already in the grid are replaced.</p>
      <textarea rows={8} value={text} onChange={(e) => setText(e.target.value)} placeholder={'9.8\t9.7\t9.9\t10.0\n9.6\t9.2\t9.8\t9.9'} />
      {text && <p className="small">{m.length} line{m.length === 1 ? '' : 's'} × up to {wide} — {count} reading{count === 1 ? '' : 's'}{(m.length > spec.rows || wide > spec.cols) && <span className="warn"> · larger than the {spec.rows} × {spec.cols} grid; the extra is left out</span>}</p>}
    </Modal>
  );
}
