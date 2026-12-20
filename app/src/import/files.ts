// Reading spreadsheets (Excel .xlsx, CSV, or pasted from a spreadsheet) and
// making blank templates. The libraries load only when someone imports.
import type { Cell, KindDef } from './kinds';

export interface Sheet { headers: string[]; rows: Cell[][]; /** Spreadsheet row number of the first data row. */ firstRow: number }

/** Split CSV / tab text into rows, handling quoted cells. */
export function parseDelimited(text: string): Cell[][] {
  const first = text.split(/\r?\n/, 1)[0] ?? '';
  const sep = first.includes('\t') ? '\t' : (first.match(/;/g)?.length ?? 0) > (first.match(/,/g)?.length ?? 0) ? ';' : ',';
  const rows: Cell[][] = []; let row: Cell[] = []; let cell = ''; let q = false;
  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (q) {
      if (ch === '"' && text[i + 1] === '"') { cell += '"'; i++; } else if (ch === '"') q = false; else cell += ch;
    } else if (ch === '"' && cell === '') q = true;
    else if (ch === sep) { row.push(cell); cell = ''; }
    else if (ch === '\n' || ch === '\r') { if (ch === '\r' && text[i + 1] === '\n') i++; row.push(cell); rows.push(row); row = []; cell = ''; }
    else cell += ch;
  }
  if (cell !== '' || row.length) { row.push(cell); rows.push(row); }
  return rows.filter((r) => r.some((c) => String(c ?? '').trim() !== ''));
}

/** The first row that looks like headings (most non-empty text cells in the first 10 rows). */
function toSheet(all: Cell[][]): Sheet {
  let best = 0; let score = -1;
  all.slice(0, 10).forEach((r, i) => { const s = r.filter((c) => typeof c === 'string' && c.trim() && isNaN(Number(c))).length; if (s > score) { score = s; best = i; } });
  const headers = (all[best] ?? []).map((c) => String(c ?? '').trim());
  const width = Math.max(headers.length, ...all.slice(best + 1).map((r) => r.length));
  while (headers.length < width) headers.push(`Column ${headers.length + 1}`);
  return { headers, firstRow: best + 2, rows: all.slice(best + 1).map((r) => Array.from({ length: width }, (_, k) => (r[k] === undefined ? null : r[k]))) };
}

export async function readSpreadsheet(file: File): Promise<Sheet & { sheets?: string[] }> {
  const name = file.name.toLowerCase();
  if (name.endsWith('.xlsx')) {
    const { default: readXlsxFile, readSheetNames } = await import('read-excel-file');
    const sheets = await readSheetNames(file);
    const rows = (await readXlsxFile(file)) as Cell[][];
    return { ...toSheet(rows), sheets };
  }
  if (name.endsWith('.xls')) throw new Error('That\'s an old-style Excel file (.xls). In Excel, use File → Save As → Excel Workbook (.xlsx), then choose that file.');
  if (name.endsWith('.csv') || name.endsWith('.txt') || name.endsWith('.tsv') || file.type.startsWith('text/')) return toSheet(parseDelimited(await file.text()));
  throw new Error('Choose an Excel (.xlsx) or CSV file.');
}

export async function readSheet(file: File, sheet: number): Promise<Sheet> {
  const { default: readXlsxFile } = await import('read-excel-file');
  return toSheet((await readXlsxFile(file, { sheet: sheet + 1 })) as Cell[][]);
}

export const readPasted = (text: string): Sheet => toSheet(parseDelimited(text));

/** A blank template: the headings, one example row and a notes sheet. */
export async function downloadTemplate(kind: KindDef) {
  const { default: writeXlsxFile } = await import('write-excel-file');
  const head = kind.fields.map((f) => ({ value: f.label + (f.required ? ' *' : ''), fontWeight: 'bold' as const, backgroundColor: '#E8EEF4' }));
  const example = kind.fields.map((f) => ({ value: f.example ?? '', color: '#667085' }));
  const notes = [
    [{ value: `Fieldtrace import — ${kind.title}`, fontWeight: 'bold' as const }],
    [{ value: 'Fill in one row per record on the first sheet. Columns marked * are required. Delete the grey example row.' }],
    [{ value: 'Dates: day first, e.g. 28/02/2027.' }],
    [{ value: '' }],
    ...kind.fields.map((f) => [{ value: `${f.label}${f.required ? ' (required)' : ''}`, fontWeight: 'bold' as const }, { value: f.help ?? '' }]),
  ];
  await writeXlsxFile([[head, example], notes], {
    sheets: [kind.title, 'How to fill it in'],
    columns: [kind.fields.map((f) => ({ width: Math.max(14, f.label.length + 4, (f.example ?? '').length + 2) })), [{ width: 28 }, { width: 90 }]],
    fileName: `Fieldtrace import - ${kind.title}.xlsx`,
  });
}
