// What can be imported, the columns for each, and how each cell is read and checked.
// The database checks everything again when importing (public.import_records).

export type Cell = string | number | boolean | Date | null;
export type FieldType = 'text' | 'email' | 'date' | 'bool' | 'level' | 'method' | 'methods' | 'roles' | 'status';

export interface FieldDef {
  key: string;
  label: string;
  type?: FieldType;
  required?: boolean;
  /** Header names this column might have in someone's spreadsheet (lower case, no punctuation). */
  aliases?: string[];
  example?: string;
  help?: string;
}

export type KindKey = 'people' | 'qualifications' | 'eye_tests' | 'vocs' | 'clients' | 'equipment' | 'consumables';

export interface KindDef {
  key: KindKey;
  title: string;
  blurb: string;
  module?: string;
  /** Import these first. */
  after?: KindKey[];
  fields: FieldDef[];
}

export const ROLES = ['admin', 'manager', 'reviewer', 'technician', 'office'] as const;
export const STATUSES = ['in_service', 'quarantined', 'out_for_cal', 'retired'] as const;

export const KINDS: KindDef[] = [
  { key: 'people', title: 'People', blurb: 'Staff who will sign in: technicians, reviewers, managers, office.', fields: [
    { key: 'full_name', label: 'Full name', required: true, aliases: ['name', 'fullname', 'employee', 'employeename', 'technician', 'staffname'], example: 'Jordan Lee' },
    { key: 'email', label: 'Email', type: 'email', required: true, aliases: ['emailaddress', 'workemail', 'mail'], example: 'jordan@yourco.com.au' },
    { key: 'roles', label: 'Roles', type: 'roles', aliases: ['role', 'position', 'access'], example: 'technician', help: 'technician, reviewer, manager, office or admin — several separated by commas. Blank = technician.' },
    { key: 'employee_no', label: 'Employee no.', aliases: ['employeeno', 'employeenumber', 'staffno', 'staffnumber', 'payrollno', 'id'], example: 'E042' },
    { key: 'phone', label: 'Phone', aliases: ['mobile', 'phonenumber', 'mobilenumber', 'contactnumber'], example: '0400 000 000' },
  ] },
  { key: 'qualifications', title: 'Certificates', blurb: 'NDT certifications (ISO 9712, AINDT, PCN, ASNT, CSWIP…), one row per method and level.', after: ['people'], fields: [
    { key: 'email', label: 'Person\'s email', type: 'email', required: true, aliases: ['emailaddress', 'technicianemail', 'staffemail'], example: 'jordan@yourco.com.au', help: 'Matches the person imported under People.' },
    { key: 'method', label: 'Method', type: 'method', required: true, aliases: ['technique', 'methodcode', 'ndtmethod', 'discipline'], example: 'UT' },
    { key: 'level', label: 'Level', type: 'level', required: true, aliases: ['lvl', 'certlevel', 'grade'], example: '2' },
    { key: 'scheme', label: 'Scheme', aliases: ['certificationscheme', 'body', 'issuer', 'standard', 'certifyingbody'], example: 'ISO 9712 (AINDT)', help: 'Blank = ISO 9712.' },
    { key: 'sector', label: 'Sector', aliases: ['industrysector', 'productsector', 'scope'], example: 'Welds' },
    { key: 'cert_number', label: 'Certificate no.', aliases: ['certno', 'certnumber', 'certificatenumber', 'certificate', 'number'], example: 'AINDT-12345' },
    { key: 'issued_on', label: 'Issued', type: 'date', aliases: ['issuedate', 'dateissued', 'issued', 'from', 'certifiedon'], example: '01/03/2024' },
    { key: 'expires_on', label: 'Expires', type: 'date', aliases: ['expiry', 'expirydate', 'expiresdate', 'validuntil', 'renewaldate', 'due'], example: '28/02/2029' },
  ] },
  { key: 'eye_tests', title: 'Eye tests', blurb: 'Near vision and colour vision tests.', after: ['people'], fields: [
    { key: 'email', label: 'Person\'s email', type: 'email', required: true, aliases: ['emailaddress', 'technicianemail'], example: 'jordan@yourco.com.au' },
    { key: 'tested_on', label: 'Test date', type: 'date', required: true, aliases: ['date', 'testdate', 'tested', 'dateoftest'], example: '15/07/2026' },
    { key: 'expires_on', label: 'Expires', type: 'date', aliases: ['expiry', 'expirydate', 'due', 'nextdue'], example: '15/07/2027', help: 'Blank = 12 months after the test.' },
    { key: 'near_pass', label: 'Near vision pass', type: 'bool', aliases: ['nearvision', 'near', 'jaeger', 'nearvisionresult'], example: 'Yes', help: 'Blank = pass.' },
    { key: 'near_detail', label: 'Near vision detail', aliases: ['neardetail', 'nearvisiondetails'], example: 'Jaeger J1 at 30 cm' },
    { key: 'colour_pass', label: 'Colour vision pass', type: 'bool', aliases: ['colourvision', 'colorvision', 'colour', 'color', 'ishihara'], example: 'Yes' },
    { key: 'colour_detail', label: 'Colour vision detail', aliases: ['colourdetail', 'colordetail'], example: 'Ishihara 24 plates' },
    { key: 'examiner', label: 'Examiner', required: true, aliases: ['testedby', 'optometrist', 'assessor', 'examinedby'], example: 'Perth Eye Care' },
  ] },
  { key: 'clients', title: 'Clients and sites', blurb: 'One row per site; a client with several sites goes on several rows.', fields: [
    { key: 'client', label: 'Client', required: true, aliases: ['clientname', 'customer', 'customername', 'company'], example: 'Westbay Alumina' },
    { key: 'site', label: 'Site', aliases: ['sitename', 'location', 'plant'], example: 'Refinery' },
    { key: 'site_address', label: 'Site address', aliases: ['siteaddress', 'sitelocation'], example: 'Westbay Rd, Pinjarra WA' },
    { key: 'abn', label: 'ABN', aliases: ['abnacn', 'acn', 'businessnumber'], example: '12 345 678 901' },
    { key: 'billing_email', label: 'Accounts email', type: 'email', aliases: ['billingemail', 'accountsemail', 'invoiceemail', 'accountspayable', 'apemail'], example: 'accounts@westbay.com.au' },
    { key: 'address', label: 'Client address', aliases: ['clientaddress', 'postaladdress', 'billingaddress', 'address'], example: 'PO Box 1, Perth WA 6000' },
    { key: 'requires_voc', label: 'Needs VoC', type: 'bool', aliases: ['requiresvoc', 'voc', 'vocrequired'], example: 'No' },
  ] },
  { key: 'vocs', title: 'VoCs', blurb: 'Verifications of competency, for a client or site where they\'re needed.', after: ['people', 'clients'], fields: [
    { key: 'email', label: 'Person\'s email', type: 'email', required: true, aliases: ['emailaddress', 'technicianemail'], example: 'jordan@yourco.com.au' },
    { key: 'method', label: 'Method', type: 'method', required: true, aliases: ['technique', 'methodcode'], example: 'UT' },
    { key: 'client', label: 'Client', aliases: ['clientname', 'customer'], example: 'Westbay Alumina', help: 'Must match an imported client. Blank = any client.' },
    { key: 'site', label: 'Site', aliases: ['sitename', 'location'], example: 'Refinery' },
    { key: 'procedure_ref', label: 'Procedure', aliases: ['procedure', 'procedureref', 'procedureno'], example: 'WA-UT-004' },
    { key: 'assessed_by', label: 'Assessed by', required: true, aliases: ['assessor', 'verifiedby', 'level3'], example: 'Sam Patel (L3)' },
    { key: 'assessed_on', label: 'Assessed', type: 'date', required: true, aliases: ['date', 'assessmentdate', 'assessed', 'verifiedon'], example: '01/06/2026' },
    { key: 'expires_on', label: 'Expires', type: 'date', aliases: ['expiry', 'expirydate', 'due'], example: '01/06/2027' },
  ] },
  { key: 'equipment', title: 'Equipment', module: 'equipment', blurb: 'Instruments, probes, yokes, reference blocks, light meters — with the latest calibration.', fields: [
    { key: 'category', label: 'Type', required: true, aliases: ['category', 'equipmenttype', 'item', 'description', 'equipment', 'instrument'], example: 'Thickness gauge' },
    { key: 'make', label: 'Make', aliases: ['manufacturer', 'brand'], example: 'Olympus' },
    { key: 'model', label: 'Model', aliases: ['modelno', 'modelnumber'], example: '38DL Plus' },
    { key: 'serial_no', label: 'Serial no.', required: true, aliases: ['serial', 'serialnumber', 'sn', 'sno'], example: '210345678' },
    { key: 'asset_no', label: 'Asset no.', aliases: ['asset', 'assetnumber', 'assetid', 'tag', 'plantno'], example: 'TG-05' },
    { key: 'methods', label: 'Methods', type: 'methods', aliases: ['method', 'technique', 'techniques'], example: 'UT' },
    { key: 'status', label: 'Status', type: 'status', aliases: ['condition', 'state'], example: 'In service', help: 'In service, quarantined, out for cal or retired. Blank = in service.' },
    { key: 'calibrated_on', label: 'Last calibrated', type: 'date', aliases: ['caldate', 'calibrationdate', 'lastcal', 'calibrated', 'datecalibrated'], example: '10/02/2026' },
    { key: 'due_on', label: 'Cal due', type: 'date', aliases: ['caldue', 'calibrationdue', 'duedate', 'nextcal', 'due', 'calexpiry', 'expiry'], example: '10/02/2027' },
    { key: 'provider', label: 'Calibrated by', aliases: ['calibratedby', 'calprovider', 'lab', 'calibrationlab'], example: 'Ultrasonic Calibrations Pty Ltd' },
    { key: 'cert_number', label: 'Cal certificate no.', aliases: ['calcert', 'calcertno', 'certno', 'certificate', 'certificatenumber'], example: 'C-88213' },
    { key: 'notes', label: 'Notes', aliases: ['comments', 'remarks'], example: '' },
  ] },
  { key: 'consumables', title: 'Consumables', module: 'equipment', blurb: 'Penetrants, developers, MPI inks, couplant — by batch.', fields: [
    { key: 'product', label: 'Product', required: true, aliases: ['name', 'item', 'description', 'consumable'], example: 'SKL-SP2 penetrant' },
    { key: 'manufacturer', label: 'Manufacturer', aliases: ['make', 'brand', 'supplier'], example: 'Magnaflux' },
    { key: 'batch_no', label: 'Batch no.', required: true, aliases: ['batch', 'batchnumber', 'lot', 'lotno', 'lotnumber'], example: '24K031' },
    { key: 'methods', label: 'Methods', type: 'methods', aliases: ['method', 'technique'], example: 'PT' },
    { key: 'expires_on', label: 'Expires', type: 'date', aliases: ['expiry', 'expirydate', 'useby', 'bestbefore'], example: '30/11/2027' },
  ] },
];

export const kindDef = (k: KindKey) => KINDS.find((x) => x.key === k)!;

// -------------------------------------------------------------------------------------------------
// Column matching
// -------------------------------------------------------------------------------------------------
const squash = (s: string) => s.toLowerCase().replace(/[^a-z0-9]/g, '');

/** For each field, the index of the column it most likely is (or -1). */
export function autoMap(kind: KindDef, headers: string[]): Record<string, number> {
  const used = new Set<number>(); const map: Record<string, number> = {};
  const h = headers.map((x) => squash(String(x ?? '')));
  for (const pass of [0, 1]) {
    for (const f of kind.fields) {
      if (map[f.key] >= 0) continue;
      const names = pass === 0 ? [squash(f.label), squash(f.key)] : (f.aliases ?? []);
      const i = h.findIndex((x, k) => !used.has(k) && x && names.includes(x));
      if (i >= 0) { map[f.key] = i; used.add(i); }
    }
  }
  for (const f of kind.fields) if (!(f.key in map)) map[f.key] = -1;
  return map;
}

// -------------------------------------------------------------------------------------------------
// Reading cells
// -------------------------------------------------------------------------------------------------
const MONTHS = ['jan', 'feb', 'mar', 'apr', 'may', 'jun', 'jul', 'aug', 'sep', 'oct', 'nov', 'dec'];
const iso = (y: number, m: number, d: number) => {
  const dt = new Date(Date.UTC(y, m - 1, d));
  return dt.getUTCFullYear() === y && dt.getUTCMonth() === m - 1 && dt.getUTCDate() === d ? `${y}-${String(m).padStart(2, '0')}-${String(d).padStart(2, '0')}` : null;
};

/** Dates as Australians write them (day first), ISO, "1 Mar 2026", or a real spreadsheet date. */
export function readDate(v: Cell): string | null | undefined {
  if (v === null || v === '') return null;
  if (v instanceof Date) return isNaN(v.getTime()) ? undefined : iso(v.getUTCFullYear(), v.getUTCMonth() + 1, v.getUTCDate()) ?? undefined;
  if (typeof v === 'number' && v > 20000 && v < 80000) { const d = new Date(Date.UTC(1899, 11, 30) + v * 86400000); return iso(d.getUTCFullYear(), d.getUTCMonth() + 1, d.getUTCDate()) ?? undefined; }
  const s = String(v).trim();
  let m = s.match(/^(\d{4})-(\d{1,2})-(\d{1,2})/);
  if (m) return iso(+m[1], +m[2], +m[3]) ?? undefined;
  m = s.match(/^(\d{1,2})[/.-](\d{1,2})[/.-](\d{2}|\d{4})$/);
  if (m) { const y = m[3].length === 2 ? 2000 + +m[3] : +m[3]; return iso(y, +m[2], +m[1]) ?? undefined; }
  m = s.match(/^(\d{1,2})[\s-]+([a-z]{3})[a-z]*[\s-]+(\d{4})$/i);
  if (m) { const mo = MONTHS.indexOf(m[2].toLowerCase()) + 1; return mo ? iso(+m[3], mo, +m[1]) ?? undefined : undefined; }
  m = s.match(/^([a-z]{3})[a-z]*[\s-]+(\d{4})$/i);   // "Mar 2027" → end of that month
  if (m) { const mo = MONTHS.indexOf(m[1].toLowerCase()) + 1; if (mo) { const last = new Date(Date.UTC(+m[2], mo, 0)).getUTCDate(); return iso(+m[2], mo, last) ?? undefined; } }
  return undefined;
}

export function readBool(v: Cell): boolean | null | undefined {
  if (v === null || v === '') return null;
  if (typeof v === 'boolean') return v;
  const s = String(v).trim().toLowerCase();
  if (['y', 'yes', 'true', '1', 'pass', 'passed', 'ok', '✓', 'x'].includes(s)) return true;
  if (['n', 'no', 'false', '0', 'fail', 'failed'].includes(s)) return false;
  return undefined;
}

const METHOD_ALIASES: Record<string, string> = { ULTRASONIC: 'UT', ULTRASONICS: 'UT', MPI: 'MT', MAGNETIC: 'MT', MPT: 'MT', DPI: 'PT', LPI: 'PT', DYEPEN: 'PT', PENETRANT: 'PT', EDDYCURRENT: 'ET', ECT: 'ET', VISUAL: 'VT', RADIOGRAPHY: 'RT', PA: 'PAUT', PHASEDARRAY: 'PAUT', CSWIP: 'WI' };
export function readMethod(v: Cell, codes: string[]): string | null | undefined {
  if (v === null || v === '') return null;
  const s = String(v).toUpperCase().replace(/[^A-Z]/g, '');
  const code = METHOD_ALIASES[s] ?? s;
  return codes.includes(code) ? code : undefined;
}

export function readRoles(v: Cell): string[] | undefined {
  const parts = String(v ?? '').toLowerCase().split(/[,;/&]|\band\b/).map((x) => x.trim()).filter(Boolean);
  if (!parts.length) return ['technician'];
  const map: Record<string, string> = { tech: 'technician', technician: 'technician', inspector: 'technician', reviewer: 'reviewer', supervisor: 'reviewer', 'senior technician': 'reviewer',
    manager: 'manager', 'operations manager': 'manager', admin: 'admin', administrator: 'admin', office: 'office', 'office admin': 'office', accounts: 'office' };
  const out = parts.map((p) => map[p] ?? (ROLES as readonly string[]).find((r) => r === p));
  return out.every(Boolean) ? [...new Set(out as string[])] : undefined;
}

export function readStatus(v: Cell): string | null | undefined {
  if (v === null || v === '') return null;
  const s = String(v).toLowerCase().replace(/[^a-z]/g, '');
  const map: Record<string, string> = { inservice: 'in_service', active: 'in_service', ok: 'in_service', current: 'in_service', quarantined: 'quarantined', quarantine: 'quarantined',
    outforcal: 'out_for_cal', outforcalibration: 'out_for_cal', atcal: 'out_for_cal', retired: 'retired', scrapped: 'retired', disposed: 'retired' };
  return map[s];
}

export interface CheckedRow { row: number; values: Record<string, unknown>; errors: string[]; blank: boolean }

/** Read and check one spreadsheet row. */
export function checkRow(kind: KindDef, cells: Cell[], map: Record<string, number>, row: number, methodCodes: string[]): CheckedRow {
  const values: Record<string, unknown> = { row }; const errors: string[] = [];
  const get = (k: string) => { const i = map[k]; const v = i >= 0 ? cells[i] ?? null : null; return typeof v === 'string' ? v.trim() : v; };
  const blank = kind.fields.every((f) => { const v = get(f.key); return v === null || v === ''; });
  for (const f of kind.fields) {
    const raw = get(f.key);
    const empty = raw === null || raw === '';
    if (empty) { if (f.required) errors.push(`${f.label} is missing`); if (f.type !== 'roles') continue; }
    switch (f.type ?? 'text') {
      case 'date': { const d = readDate(raw); if (d === undefined) errors.push(`${f.label}: can't read "${raw}" as a date`); else values[f.key] = d; break; }
      case 'bool': { const b = readBool(raw); if (b === undefined) errors.push(`${f.label}: use Yes or No`); else values[f.key] = b; break; }
      case 'email': { const s = String(raw).trim().toLowerCase(); if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(s)) errors.push(`${f.label}: "${raw}" isn't an email address`); else values[f.key] = s; break; }
      case 'level': { const n = Number(String(raw).replace(/^(level|l)\s*/i, '')); if (![1, 2, 3].includes(n)) errors.push(`${f.label} must be 1, 2 or 3`); else values[f.key] = n; break; }
      case 'method': { const m = readMethod(raw, methodCodes); if (!m) errors.push(`${f.label}: "${raw}" isn't a method Fieldtrace knows (${methodCodes.join(', ')})`); else values[f.key] = m; break; }
      case 'methods': {
        const parts = String(raw).split(/[,;/&+]|\s+/).filter(Boolean);
        const ms = parts.map((p) => readMethod(p, methodCodes));
        const bad = parts.filter((_, k) => !ms[k]);
        if (bad.length) errors.push(`${f.label}: don't know ${bad.map((b) => `"${b}"`).join(', ')}`); else values[f.key] = [...new Set(ms as string[])];
        break;
      }
      case 'roles': { const r = readRoles(raw); if (!r) errors.push(`${f.label}: use technician, reviewer, manager, office or admin`); else values[f.key] = r; break; }
      case 'status': { const s = readStatus(raw); if (!s) errors.push(`${f.label}: use in service, quarantined, out for cal or retired`); else values[f.key] = s; break; }
      default: values[f.key] = raw instanceof Date ? readDate(raw) : String(raw);
    }
  }
  if (kind.key === 'equipment' && (values.calibrated_on == null) !== (values.due_on == null)) errors.push('Give both the last calibration date and the due date, or neither');
  if (kind.key === 'equipment' && values.calibrated_on && values.due_on && String(values.due_on) < String(values.calibrated_on)) errors.push('Cal due is before the calibration date');
  return { row, values, errors, blank };
}
