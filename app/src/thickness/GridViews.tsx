// Read-only views of a thickness grid: the 2D colour map, the legend and the
// 3D view. Used on the worksheet and in the client report.
import { useEffect, useMemo, useRef, useState } from 'react';
import { type GridSpec, type Scale, colourFor, inkFor, legend } from './grid';
import type { Scene3DInput } from './scene3d';

export function Legend({ scale }: { scale: Scale }) {
  return (
    <div className="tg-legend">
      {legend(scale).map((l) => <span key={l.label}><i style={{ background: l.colour }} />{l.label}</span>)}
    </div>
  );
}

/** Colour-coded table of the readings, laid out as on the item. */
export function Map2D({ spec, values, scale, onCell, compact }: {
  spec: GridSpec; values: (number | null)[][]; scale: Scale; onCell?: (r: number, c: number) => void; compact?: boolean;
}) {
  return (
    <div className="tg-wrap">
      <table className={`tg-map${compact ? ' compact' : ''}`}>
        <thead><tr><th className="tg-corner">{spec.rowName} \ {spec.colName}</th>{spec.colLabels.map((l, c) => <th key={c}>{l}</th>)}</tr></thead>
        <tbody>{values.map((row, r) => (
          <tr key={r}><th>{spec.rowLabels[r]}</th>{row.map((v, c) => {
            const bg = colourFor(v, scale);
            return <td key={c} style={{ background: bg, color: inkFor(bg) }} onClick={onCell ? () => onCell(r, c) : undefined}
              title={`${spec.rowName} ${spec.rowLabels[r]} · ${spec.colLabels[c]}: ${v === null ? 'no reading' : `${v.toFixed(2)} mm`}`}>
              {v === null ? '—' : v.toFixed(2)}</td>;
          })}</tr>))}</tbody>
      </table>
    </div>
  );
}

/** Interactive 3D view: drag to turn, scroll / pinch to zoom, hover for the reading. */
export function View3D({ spec, values, scale }: { spec: GridSpec; values: (number | null)[][]; scale: Scale }) {
  const box = useRef<HTMLDivElement>(null);
  const handle = useRef<{ update: (i: Scene3DInput) => void; reset: () => void; dispose: () => void } | null>(null);
  const [ex, setEx] = useState(1);
  const [hover, setHover] = useState<{ r: number; c: number; v: number | null } | null>(null);
  const [note, setNote] = useState('');
  const [failed, setFailed] = useState(false);
  const input = useMemo(() => ({ spec, values, scale, exaggeration: ex }), [spec, values, scale, ex]);

  useEffect(() => {
    let gone = false;
    import('./scene3d').then((m) => {
      if (gone || !box.current) return;
      try { handle.current = m.mountViewer(box.current, input, setHover); setNote(m.exaggerationNote(input)); }
      catch { setFailed(true); }
    });
    return () => { gone = true; handle.current?.dispose(); handle.current = null; };
  }, []); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {
    if (!handle.current) return;
    handle.current.update(input);
    import('./scene3d').then((m) => setNote(m.exaggerationNote(input)));
  }, [input]);

  if (failed) return <p className="muted small">This device can't show 3D graphics. The grid above has every reading.</p>;
  return (
    <div className="tg-3d">
      <div className="tg-3d-bar">
        <label className="small">Exaggerate wall loss <input type="range" min={0} max={3} step={0.25} value={ex} onChange={(e) => setEx(Number(e.target.value))} /></label>
        <button className="ghost small" onClick={() => handle.current?.reset()}>Reset view</button>
        <span className="muted small">{note}{note && ' · '}Drag to turn · scroll to zoom</span>
      </div>
      <div className="tg-3d-box" ref={box} data-testid="thickness-3d">
        {hover && <div className="tg-3d-tip">{spec.rowName} {spec.rowLabels[hover.r]} · {spec.colLabels[hover.c]}: <b>{hover.v === null ? 'no reading' : `${hover.v.toFixed(2)} mm`}</b></div>}
      </div>
    </div>
  );
}

/** Still 3D pictures for the report: a plate from one angle; a pipe from both sides. */
export function Image3D({ spec, values, scale, alt }: { spec: GridSpec; values: (number | null)[][]; scale: Scale; alt: string }) {
  const [imgs, setImgs] = useState<{ src: string; cap: string }[]>([]);
  const [note, setNote] = useState('');
  useEffect(() => {
    let gone = false;
    import('./scene3d').then((m) => {
      if (gone) return;
      const base = { spec, values, scale, exaggeration: 1 };
      const sides = spec.shape === 'pipe' ? (['front', 'back'] as const) : (['front'] as const);
      setImgs(sides.map((side) => ({ src: m.renderImage({ ...base, side }) ?? '', cap: spec.shape === 'pipe' ? (side === 'front' ? 'One side' : 'Other side') : '' })).filter((x) => x.src));
      setNote(m.exaggerationNote(base));
    });
    return () => { gone = true; };
  }, [spec, values, scale]);
  if (!imgs.length) return null;
  return (
    <figure className="tg-figure">
      <div className={`tg-figs n${imgs.length}`}>{imgs.map((i) => <div key={i.cap}><img src={i.src} alt={`${alt}${i.cap ? ` — ${i.cap.toLowerCase()}` : ''}`} />{i.cap && <span className="p-small">{i.cap}</span>}</div>)}</div>
      <figcaption className="p-small">3D thickness view — {alt}. {note}.</figcaption>
    </figure>
  );
}
