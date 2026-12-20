// Prices shown on the public sales page (/welcome). Edit here and rebuild.
// A price of null shows "Price on request". Amounts are AUD excluding GST.
import type { ModuleKey } from '../lib/supabase';

export interface ModuleInfo {
  key: ModuleKey;
  name: string;
  base?: boolean;
  blurb: string;
  points: string[];
  /** Hosted: per user per month (null = on request). Base shown as the price; add-ons as "+$x". */
  monthly: number | null;
}

export const PRICE_NOTE = 'Prices in AUD, excluding GST, per signed-in user. Minimum 3 users. Clients opening a shared report link are free.';

/** Minimum users on any plan. */
export const MIN_USERS = 3;

/** Self-hosted and Windows annual licence = this many months of the hosted price. */
export const ANNUAL_MONTHS = 10;

export const MODULE_INFO: ModuleInfo[] = [
  {
    key: 'reports', name: 'Reports', base: true, monthly: 49,
    blurb: 'Jobs, job packs and client-ready reports with review and sign-off.',
    points: ['Job packs: techniques, standards, procedures and acceptance criteria per job',
      'Site worksheets — UT thickness grids, weld results, MT/PT/VT, MFL floors — that work with no signal',
      'Write → review → issue, with permissions per person and technique',
      'Issued reports frozen with a SHA-256 fingerprint; revisions state what they supersede and why',
      'Technician qualifications, VoCs and eye tests — expired means not authorised',
      'Hash-chained audit trail of every change: who, when, what and why'],
  },
  {
    key: 'raw_data', name: 'Raw data', monthly: 10,
    blurb: 'The evidence behind every result: checks, uncertainty and cell history.',
    points: ['Equipment verification checks against reference blocks, with pass/fail worked out',
      'Before and after checks linked to each worksheet',
      'Measurement uncertainty budgets, approved by a Level 3 and versioned',
      'Full history of every worksheet cell: who changed it, when and why'],
  },
  {
    key: 'timesheets', name: 'Timesheets', monthly: 10,
    blurb: 'One-tap clock on the job, with your pay rules and approvals.',
    points: ['Travel, on site, reporting, standby — tap to switch', 'Works offline with the phone\'s time',
      'Overtime, weekend and public holiday splits from your rules', 'Weekly submit and manager approval'],
  },
  {
    key: 'commercial', name: 'Quotes & invoices', monthly: 10,
    blurb: 'Quote from rate cards, accept into a job, invoice from approved time.',
    points: ['Rate cards per client, GST worked out', 'Accepted quote becomes the job and its pack',
      'Invoices pull approved hours by band — never billed twice', 'Credit notes with reasons; numbers without gaps'],
  },
  {
    key: 'equipment', name: 'Equipment', monthly: 10,
    blurb: 'Instrument and consumable register with calibration control.',
    points: ['Serials, calibration certificates and due dates', 'Assign kit to technicians; out-of-cal kit can\'t be used',
      'Consumable batches and expiry, linked to the results they were used on'],
  },
];

export const DEPLOYMENTS = [
  { key: 'hosted', name: 'Hosted by DS Technical', blurb: "Nothing to install and updates included. Your company's records are kept separate from every other company's. Pay monthly." },
  { key: 'self_hosted', name: 'Your own server', blurb: 'Run it on your Supabase project or your own server. Your IT keeps the data; we supply an annual licence key and updates.' },
  { key: 'local', name: 'Windows app', blurb: 'Installed on one office PC with its own local database — for companies that want no cloud at all. Annual licence.' },
];
