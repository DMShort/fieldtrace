// PDF files of issued reports, quotes and invoices, built in the browser from the issued copy (nothing leaves the
// device to make them). Real text (searchable, copyable), the company's logo and colour, page numbers, and the report
// number on every page. pdfmake is loaded only when someone downloads, so it doesn't slow the app.
import type { Content, TableCell, TDocumentDefinitions } from 'pdfmake/interfaces';
import type { Snapshot, SnapshotSection } from '../reports/types';
import type { DocSnapshot } from '../commercial/common';
import { money, qty } from '../commercial/common';
import { colourFor, inkFor, layout, legend, matrix, readSpec, scaleFor } from '../thickness/grid';
import { isBadResult, num, readingStatus, templateFor } from '../reports/templates';
import { itemSummary } from '../reports/items';
import { fmtDate } from '../lib/format';

/** Fetches a stored file as an object URL (signed-in or shared-link version). */
export type Loader = (path: string) => Promise<string>;

const f2 = (v: number | null) => (v === null ? '—' : v.toFixed(2));
const str = (v: unknown) => (v === null || v === undefined ? '' : String(v));

/** Any stored image → JPEG data URL, at most `max` px on its long side (keeps PDFs small; pdfmake can't read WebP). */
async function asJpeg(load: Loader, path: string | null | undefined, max = 1400): Promise<string | null> {
  if (!path) return null;
  try {
    const url = await load(path);
    const img = new Image();
    img.src = url;
    await img.decode();
    const k = Math.min(1, max / Math.max(img.naturalWidth, img.naturalHeight));
    const c = document.createElement('canvas');
    c.width = Math.max(1, Math.round(img.naturalWidth * k)); c.height = Math.max(1, Math.round(img.naturalHeight * k));
    const g = c.getContext('2d')!;
    g.fillStyle = '#fff'; g.fillRect(0, 0, c.width, c.height);   // transparent logos on white
    g.drawImage(img, 0, 0, c.width, c.height);
    return c.toDataURL('image/jpeg', 0.85);
  } catch { return null; }
}

const GREY = '#555555', LINE = '#cccccc';
function styles(brand: string) {
  return {
    company: { fontSize: 15, bold: true },
    kind: { fontSize: 9, bold: true, color: brand, alignment: 'right' as const, characterSpacing: 0.5 },
    title: { fontSize: 15, bold: true, color: brand, margin: [0, 10, 0, 6] as [number, number, number, number] },
    h2: { fontSize: 11.5, bold: true, color: brand, margin: [0, 12, 0, 4] as [number, number, number, number] },
    h3: { fontSize: 9.5, bold: true, margin: [0, 8, 0, 3] as [number, number, number, number] },
    small: { fontSize: 7.5, color: GREY },
    th: { bold: true, fillColor: '#f1f3f5' },
    kvk: { color: GREY },
    note: { fontSize: 8.5, margin: [0, 4, 0, 0] as [number, number, number, number] },
    warn: { fillColor: '#fff4e0', margin: [6, 5, 6, 5] as [number, number, number, number] },
  };
}
const tableLayout = {
  hLineWidth: () => 0.5, vLineWidth: () => 0.5, hLineColor: () => LINE, vLineColor: () => LINE,
  paddingLeft: () => 4, paddingRight: () => 4, paddingTop: () => 2.5, paddingBottom: () => 2.5,
};
const kvLayout = { hLineWidth: () => 0, vLineWidth: () => 0, paddingLeft: () => 0, paddingRight: () => 8, paddingTop: () => 1, paddingBottom: () => 1 };
const kv = (rows: [string, string | Content][]): Content => {
  const body = rows.filter(([, v]) => v !== '' && v !== null && v !== undefined).map(([k, v]) => [{ text: k, style: 'kvk' }, v as TableCell]);
  return body.length ? { table: { widths: ['auto', '*'], body }, layout: kvLayout } : { text: '' };   // pdfmake can't draw an empty table
};
const grid = (head: string[], rows: TableCell[][], widths?: (string | number)[], right: number[] = []): Content => ({
  table: { headerRows: 1, widths: widths ?? head.map(() => '*'), dontBreakRows: true,
    body: [head.map((h, i) => ({ text: h, style: 'th', alignment: right.includes(i) ? 'right' : 'left' })), ...rows] },
  layout: tableLayout, fontSize: 8.5,
});

interface Co { name: string; address: string | null; phone: string | null; email: string | null; abn: string | null; logo_path?: string; brand_colour?: string; footer?: string;
  accreditation?: { text: string; logo_path?: string } }

async function header(co: Co, load: Loader, kind: string, idRows: [string, string][], showAbnLine: boolean): Promise<Content> {
  const logo = await asJpeg(load, co.logo_path, 900);
  return {
    columns: [
      { width: '*', stack: [
        logo ? { image: logo, fit: [190, 52], margin: [0, 0, 0, 3] } : { text: co.name, style: 'company' },
        { text: [co.address, co.phone, co.email].filter(Boolean).join(' · ') + (co.abn && !showAbnLine ? ` · ABN ${co.abn}` : ''), style: 'small' },
        ...(co.abn && showAbnLine ? [{ text: `ABN ${co.abn}`, style: 'small', bold: true }] : []),
      ] },
      { width: 210, stack: [{ text: kind.toUpperCase(), style: 'kind', margin: [0, 0, 0, 3] },
        { table: { widths: ['*', 'auto'], body: idRows.map(([k, v]) => [{ text: k, style: 'kvk', alignment: 'right' }, { text: v, bold: true, alignment: 'right', noWrap: true }]) }, layout: kvLayout }] },
    ],
  };
}

const rule = (brand: string): Content => ({ canvas: [{ type: 'line', x1: 0, y1: 0, x2: 515, y2: 0, lineWidth: 1.5, lineColor: brand }], margin: [0, 6, 0, 2] });

function frame(co: Co, ref: string, brand: string, body: Content[]): TDocumentDefinitions {
  return {
    pageSize: 'A4', pageMargins: [40, 40, 40, 50],
    info: { title: ref, author: co.name, creator: 'Fieldtrace', producer: 'Fieldtrace' },
    defaultStyle: { fontSize: 9, lineHeight: 1.2 },
    styles: styles(brand),
    footer: (page, pages) => ({
      margin: [40, 10, 40, 0],
      stack: [
        ...(co.footer && page === pages ? [{ text: co.footer, style: 'small', margin: [0, 0, 0, 3] } as Content] : []),
        { columns: [{ text: `${co.name} · ${ref}`, style: 'small' }, { text: `Page ${page} of ${pages}`, style: 'small', alignment: 'right' }] },
      ],
    }),
    content: body,
  };
}

async function accreditation(co: Co, load: Loader): Promise<Content[]> {
  if (!co.accreditation) return [];
  const mark = await asJpeg(load, co.accreditation.logo_path, 400);
  return [{ columns: [...(mark ? [{ image: mark, fit: [60, 38], width: 66 } as Content] : []), { text: co.accreditation.text, style: 'small', width: '*', margin: [0, 4, 0, 0] }], margin: [0, 6, 0, 0] }];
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

async function section(x: SnapshotSection, n: number | null, load: Loader): Promise<Content[]> {
  const t = templateFor(x.template);
  const c = x.content ?? {};
  const fields = (sec: string) => t.fields.filter((f) => f.section === sec && !f.wide && c[f.key] !== undefined && c[f.key] !== '' && c[f.key] !== null);
  const show = (key: string, v: unknown) => (t.fields.find((f) => f.key === key)?.type === 'date' ? fmtDate(String(v)) : String(v));
  const pairs = (sec: string): [string, string][] => fields(sec).map((f) => [f.label, `${show(f.key, c[f.key])}${f.unit ? ` ${f.unit}` : ''}`]);
  const two = (rows: [string, string][]): Content => {   // two columns of label/value pairs
    const half = Math.ceil(rows.length / 2);
    return { columns: [kv(rows.slice(0, half)), kv(rows.slice(half))], columnGap: 14 };
  };
  const out: Content[] = [{ text: `${n ? `${n}. ` : ''}${x.method.name}${t.sub ? ` (${t.sub.toLowerCase()})` : ''} — ${x.scope}`, style: 'h2', pageBreak: n && n > 1 ? undefined : undefined }];
  out.push(two([...pairs('Technique'), ...(c.acceptance ? [['Acceptance criteria', String(c.acceptance)] as [string, string]] : []), ...pairs('Item')]));
  const cond = [...pairs('Test conditions'), ...(c.cal_check ? [['Calibration check', String(c.cal_check)] as [string, string]] : [])];
  if (fields('Test conditions').length) out.push({ text: 'Test conditions', style: 'h3' }, two(cond));
  out.push({ text: `Equipment${x.consumables.length ? ' and consumables' : ''}`, style: 'h3' },
    grid(['Item', 'Make / model', 'Serial / batch no.', 'Cal. due / expiry'], [
      ...x.equipment.map((e) => e.description ? [{ text: e.description, colSpan: 4 }, '', '', ''] as TableCell[]
        : [str(e.category), [e.make, e.model].filter(Boolean).join(' '), `${str(e.serial_no)}${e.asset_no ? ` (${e.asset_no})` : ''}`, fmtDate(e.cal_due_on)]),
      ...x.consumables.map((k) => [str(k.product), str(k.manufacturer), str(k.batch_no), fmtDate(k.expires_on)]),
    ], ['*', '*', '*', 70]));
  out.push({ text: 'Results', style: 'h3' });
  if (t.kind === 'thickness') {
    const nominal = num(c.nominal), min = num(c.min_allowed);
    const vals = x.rows.map((r) => num(r.value)).filter((v): v is number => v !== null);
    out.push({ text: [`Points: `, { text: String(x.rows.length), bold: true }, `   Minimum: `, { text: `${f2(vals.length ? Math.min(...vals) : null)} mm`, bold: true },
      `   Maximum: `, { text: `${f2(vals.length ? Math.max(...vals) : null)} mm`, bold: true },
      ...(nominal !== null ? [`   Nominal: `, { text: `${f2(nominal)} mm`, bold: true }] : []), ...(min !== null ? [`   Min. allowable: `, { text: `${f2(min)} mm`, bold: true }] : [])], margin: [0, 0, 0, 4] });
    out.push(...await thicknessFigures(c, x.rows, x.scope));
    out.push(grid(['#', 'Location', 'Thickness (mm)', 'Result', 'Comment'], x.rows.map((r, k) => {
      const st = readingStatus(num(r.value), nominal, min);
      const low = st === 'below_min' ? { fillColor: '#fde8e8' } : {};
      return [{ text: String(k + 1), ...low }, { text: str(r.location), ...low }, { text: num(r.value) === null ? '—' : num(r.value)!.toFixed(2), alignment: 'right', ...low },
        { text: st === 'below_min' ? 'Below minimum' : st === 'none' ? 'Not recorded' : st === 'below_nominal' && min === null ? 'Below nominal' : 'Acceptable', ...low }, { text: str(r.comment), ...low }] as TableCell[];
    }), [18, '*', 60, 70, '*'], [2]));
  } else {
    out.push(grid(['#', ...t.columns.map((col) => col.label)], x.rows.map((r, k) => {
      const bad = isBadResult(r.result) ? { fillColor: '#fde8e8' } : {};
      return [{ text: String(k + 1), ...bad }, ...t.columns.map((col, ci) => {
        const sum = ci === 0 ? itemSummary(r) : '';
        return { stack: [str(r[col.key]), ...(sum ? [{ text: sum, style: 'small' }] : [])], ...bad } as TableCell;
      })];
    }), [18, ...t.columns.map(() => '*')]));
  }
  if (c.summary) out.push({ text: [{ text: 'Results: ', bold: true }, String(c.summary)], style: 'note' });
  if (c.limitations) out.push({ text: [{ text: 'Limitations: ', bold: true }, String(c.limitations)], style: 'note' });
  const photos = x.photos ?? [];
  if (photos.length) {
    out.push({ text: 'Photos', style: 'h3' });
    const imgs = await Promise.all(photos.map((p) => asJpeg(load, p.path)));
    const cells: Content[] = photos.map((p, k) => ({ stack: [
      imgs[k] ? { image: imgs[k]!, fit: [245, 180] } : { text: '(photo unavailable)', style: 'small' },
      { text: `Photo ${n ? `${n}.` : ''}${k + 1}${p.caption ? ` — ${p.caption}` : ''}${p.row ? ` (row ${p.row}${p.item ? `, ${p.item}` : ''})` : ''}`, style: 'small', margin: [0, 2, 0, 8] },
    ], unbreakable: true }));
    for (let i = 0; i < cells.length; i += 2) out.push({ columns: [cells[i], cells[i + 1] ?? { text: '' }], columnGap: 14 });
  }
  out.push({ text: x.technician.name ? `Tested by ${x.technician.name}, ${fmtDate(String(c.test_date ?? x.technician.completed_at))}` : 'Results not yet submitted for reporting', style: 'small', margin: [0, 4, 0, 0] });
  return out;
}

export async function reportPdf(s: Snapshot, load: Loader): Promise<TDocumentDefinitions> {
  const def = await reportPdfBody(s, load);
  // A preview carries a watermark so it can never pass as the issued copy.
  if (s.preview) def.watermark = { text: 'PREVIEW — NOT ISSUED', color: '#b42318', opacity: 0.12, bold: true, fontSize: 54, angle: -40 };
  return def;
}

async function reportPdfBody(s: Snapshot, load: Loader): Promise<TDocumentDefinitions> {
  const co = s.company as Co;
  const brand = co.brand_colour ?? '#222222';
  const c = s.content ?? {};
  const methods = [...new Set(s.sections.map((x) => x.method.code))];
  const testers = [...new Map(s.sections.map((x) => [x.technician.name + x.method.code, x])).values()];
  const ref = `${s.report_number} Rev ${s.revision}`;
  const body: Content[] = [
    await header(co, load, 'Non-destructive testing report', [['Report no.', s.report_number], ['Revision', String(s.revision)], ['Date issued', s.preview ? 'Not issued (preview)' : fmtDate(s.issued_at)]], false),
    rule(brand),
    ...(await accreditation(co, load)),
    { text: s.title, style: 'title' },
  ];
  if (s.supersedes) body.push({ table: { widths: ['*'], body: [[{ text: [
    { text: `This revision (${s.revision}) supersedes revision ${s.supersedes.revision}`, bold: true }, `, issued ${fmtDate(s.supersedes.issued_at)}, which should no longer be relied on.`,
    ...(s.supersedes.reason ? [` Reason for revision: ${s.supersedes.reason}`] : []),
    ...(s.supersedes.revised_by ? [{ text: ` — revised by ${s.supersedes.revised_by}${s.supersedes.revised_at ? `, ${fmtDate(s.supersedes.revised_at)}` : ''}`, style: 'small' }] : []),
  ], style: 'warn' }]] }, layout: 'noBorders', margin: [0, 0, 0, 6] });
  body.push({ columns: [
    kv([['Client', s.client.name], ['Site', s.site ? `${s.site.name}${s.site.address ? `, ${s.site.address}` : ''}` : '']]),
    kv([['Job no.', s.job.job_number], ['Client PO / ref.', str(s.job.client_po)], ['Techniques', methods.join(', ')]]),
  ], columnGap: 14 });
  if (s.sections.length > 1) body.push({ text: 'Summary of testing', style: 'h2' },
    grid(['#', 'Technique', 'Item / scope', 'Result'], s.sections.map((x, k) => [String(k + 1), { stack: [x.method.name, { text: templateFor(x.template).sub, style: 'small' }] }, x.scope, sectionResult(x)]), [18, 110, '*', 100]));
  if (c.summary) body.push({ text: 'Summary', style: 'h2' }, { text: String(c.summary) });
  for (const [k, x] of s.sections.entries()) body.push(...(await section(x, s.sections.length > 1 ? k + 1 : null, load)));
  if (c.recommendations) body.push({ text: 'Recommendations', style: 'h2' }, { text: String(c.recommendations) });
  if (c.limitations) body.push({ text: 'Limitations', style: 'h2' }, { text: String(c.limitations) });
  body.push({ columns: [
    { stack: [{ text: 'Testing performed by', style: 'kvk', margin: [0, 0, 0, 2] }, ...testers.map((x) => ({ text: [{ text: x.technician.name, bold: true },
      { text: ` — ${x.method.code}${x.technician.qualification ? ` · ${x.technician.qualification.scheme} Level ${x.technician.qualification.level}${x.technician.qualification.cert_number ? ` · Cert ${x.technician.qualification.cert_number}` : ''}` : ''}`, style: 'small' }] }))] },
    s.reviewer ? { stack: [{ text: 'Reviewed and approved by', style: 'kvk', margin: [0, 0, 0, 2] }, { text: s.reviewer.name, bold: true },
      ...(s.reviewer.qualifications ?? []).map((q) => ({ text: `${q.method}${q.scheme ? ` · ${q.scheme} Level ${q.level}` : ''}${q.cert_number ? ` · Cert ${q.cert_number}` : ''}`, style: 'small' })),
      { text: `Reviewed ${fmtDate(s.reviewer.reviewed_at)}`, style: 'small' }] } : { text: '' },
  ], columnGap: 14, margin: [0, 16, 0, 0], unbreakable: true } as Content);
  return frame(co, ref, brand, body);
}

export async function commercialPdf(s: DocSnapshot, load: Loader): Promise<TDocumentDefinitions> {
  const co = s.company as Co;
  const brand = co.brand_colour ?? '#222222';
  const isQuote = !!s.quote_number, credit = s.kind === 'credit';
  const kind = isQuote ? 'Quotation' : credit ? 'Adjustment note (credit)' : 'Tax invoice';
  const number = isQuote ? `${s.quote_number}${s.revision ? ` Rev ${s.revision}` : ''}` : s.invoice_number ?? 'DRAFT';
  const ids: [string, string][] = isQuote
    ? [['Quote no.', number], ['Date', fmtDate(s.sent_at ?? new Date().toISOString())], ...(s.valid_until ? [['Valid until', fmtDate(s.valid_until)] as [string, string]] : [])]
    : [[credit ? 'Credit note no.' : 'Invoice no.', number], ['Date', fmtDate(s.issue_date ?? new Date().toISOString())], ...(s.due_date ? [['Due', fmtDate(s.due_date)] as [string, string]] : [])];
  const body: Content[] = [
    await header(co, load, kind, ids, true), rule(brand),
    { columns: [
      kv([[isQuote ? 'For' : 'Bill to', { stack: [s.client.name, ...(s.client.address ? [{ text: s.client.address, style: 'small' }] : []), ...(s.client.abn ? [{ text: `ABN ${s.client.abn}`, style: 'small' }] : [])] }],
        ['Attention', str(s.contact)], ['Site', s.site?.name ?? '']]),
      kv([['Job no.', s.job?.job_number ?? ''], ['Your PO / ref.', str(s.client_po)], ['Quote', s.quote ? `${s.quote.quote_number}${s.quote.revision ? ` Rev ${s.quote.revision}` : ''}` : ''],
        ['Credits invoice', s.credit_for ? `${s.credit_for.invoice_number} of ${fmtDate(s.credit_for.issue_date)}` : '']]),
    ], columnGap: 14, margin: [0, 4, 0, 0] },
    { text: s.title, style: 'title' },
  ];
  if (s.revision_reason && isQuote) body.push({ text: `This revision (${s.revision}) replaces the earlier quote. ${s.revision_reason}`, style: 'note', margin: [0, 0, 0, 4] });
  if (s.credit_reason) body.push({ text: [{ text: 'Reason for credit: ', bold: true }, s.credit_reason], style: 'note', margin: [0, 0, 0, 4] });
  if (s.scope) body.push({ text: s.scope, margin: [0, 0, 0, 6] });
  const R = { alignment: 'right' as const };
  body.push({
    table: { headerRows: 1, widths: ['*', 40, 45, 60, 65], body: [
      [{ text: 'Description', style: 'th' }, { text: 'Qty', style: 'th', ...R }, { text: 'Unit', style: 'th' }, { text: 'Rate', style: 'th', ...R }, { text: 'Amount', style: 'th', ...R }],
      ...s.lines.map((l) => [{ text: [l.description, ...(!l.gst ? [{ text: ' (GST-free)', style: 'small' }] : [])] }, { text: qty(l.quantity), ...R }, str(l.unit), { text: money(l.rate), ...R }, { text: money(l.amount), ...R }] as TableCell[]),
      [{ text: 'Subtotal (excl. GST)', colSpan: 4, ...R }, '', '', '', { text: money(s.totals.subtotal), ...R }],
      [{ text: 'GST', colSpan: 4, ...R }, '', '', '', { text: money(s.totals.gst), ...R }],
      [{ text: isQuote ? 'Total (incl. GST)' : credit ? 'Total credit (incl. GST)' : 'Total due (incl. GST)', colSpan: 4, bold: true, ...R }, '', '', '', { text: money(s.totals.total), bold: true, ...R }],
    ] },
    layout: tableLayout, fontSize: 8.5,
  });
  if (s.notes) body.push({ text: s.notes, margin: [0, 8, 0, 0] });
  if (isQuote && s.terms) body.push({ text: 'Terms', style: 'h3' }, { text: s.terms, style: 'small' });
  if (!isQuote && !credit && s.payment_details) body.push({ text: 'How to pay', style: 'h3' }, { text: s.payment_details });
  return frame(co, number, brand, body);
}

/** Builds and downloads the PDF. */
export async function downloadPdf(def: TDocumentDefinitions, fileName: string) {
  const [{ default: pdfMake }, fonts] = await Promise.all([import('pdfmake/build/pdfmake'), import('pdfmake/build/vfs_fonts')]);
  const vfs = (fonts as unknown as { pdfMake?: { vfs: Record<string, string> }; default?: { pdfMake?: { vfs: Record<string, string> } } & Record<string, string> });
  (pdfMake as unknown as { vfs: Record<string, string> }).vfs = vfs.pdfMake?.vfs ?? vfs.default?.pdfMake?.vfs ?? (vfs.default as Record<string, string>);
  pdfMake.createPdf(def).download(fileName.replace(/[^\p{L}\p{N} ._-]/gu, '').trim() + '.pdf');
}

/** Thickness grid: colour map table, legend and a 3D picture. */
async function thicknessFigures(c: Record<string, unknown>, rows: Record<string, unknown>[], scope: string): Promise<Content[]> {
  const spec = readSpec(c.grid);
  if (!spec) return [];
  const values = matrix(layout(spec, rows).cells);
  const scale = scaleFor(values.flat(), num(c.nominal), num(c.min_allowed));
  const fs = spec.cols > 16 ? 6 : spec.cols > 10 ? 7 : 8;
  const head: TableCell[] = [{ text: `${spec.rowName} \\ ${spec.colName}`, style: 'small', fontSize: fs - 1, fillColor: '#eceff1' },
    ...spec.colLabels.map((l) => ({ text: l, bold: true, fontSize: fs, alignment: 'center', fillColor: '#eceff1' }) as TableCell)];
  const body: TableCell[][] = values.map((row, r) => [{ text: spec.rowLabels[r], bold: true, fontSize: fs, fillColor: '#eceff1' } as TableCell,
    ...row.map((v) => { const bg = colourFor(v, scale); return { text: v === null ? '—' : v.toFixed(2), fontSize: fs, alignment: 'center', fillColor: bg, color: inkFor(bg) } as TableCell; })]);
  const out: Content[] = [
    { text: [{ text: 'Thickness map (mm)', bold: true }, spec.shape === 'pipe'
      ? ` — pipe${spec.od ? ` ${spec.od} mm OD` : ''}, ${spec.rowName.toLowerCase()}s along the pipe, positions clockwise from 12 o'clock looking from ${spec.rowName.toLowerCase()} ${spec.rowLabels[0]}`
      : ` — ${spec.rowName.toLowerCase()}s × ${spec.colName.toLowerCase()}s as laid out on the item`], style: 'small', margin: [0, 2, 0, 3] },
    { table: { headerRows: 1, dontBreakRows: true, widths: ['auto', ...spec.colLabels.map(() => '*')], body: [head, ...body] },
      layout: { hLineWidth: () => 0.5, vLineWidth: () => 0.5, hLineColor: () => '#999', vLineColor: () => '#999' }, margin: [0, 0, 0, 4] },
    { columns: legend(scale).map((l) => ({ width: 'auto', columns: [{ canvas: [{ type: 'rect', x: 0, y: 1, w: 7, h: 7, color: l.colour }], width: 10 }, { text: l.label, fontSize: 7, width: 'auto' }], columnGap: 2 })), columnGap: 10, margin: [0, 0, 0, 6] } as Content,
  ];
  try {
    const m = await import('../thickness/scene3d');
    const input = { spec, values, scale, exaggeration: 1 };
    const sides = spec.shape === 'pipe' ? (['front', 'back'] as const) : (['front'] as const);
    const imgs = sides.map((side) => m.renderImage({ ...input, side }, 1200, 760, 'image/jpeg')).filter((x): x is string => !!x);
    if (imgs.length === 2) out.push({ columns: imgs.map((img, k) => ({ stack: [{ image: img, width: 245 }, { text: k ? 'Other side' : 'One side', style: 'small', alignment: 'center' }] })), columnGap: 8, margin: [0, 2, 0, 2] });
    else if (imgs.length) out.push({ image: imgs[0], width: 400, alignment: 'center', margin: [0, 2, 0, 2] });
    if (imgs.length) out.push({ text: `3D thickness view — ${scope}. ${m.exaggerationNote(input)}.`, style: 'small', alignment: 'center', margin: [0, 0, 0, 6] });
  } catch { /* no WebGL: the map above has every reading */ }
  return out;
}
