// Prices shown on the public sales page (/welcome). Edit here and rebuild.
// A price of null shows "Price on request". Amounts are AUD excluding GST.
import type { ModuleKey } from '../lib/supabase';

export interface ModuleInfo {
  key: ModuleKey;
  name: string;
  base?: boolean;
  blurb: string;
  points: string[];
  /** Hosted: per company per month (null = on request). */
  monthly: number | null;
}

export const PRICE_NOTE = 'Prices in AUD, excluding GST. Hosted plans are per company per month; self-hosted and Windows licences are annual.';

/** Per technician (signed-in user) per month on hosted plans, on top of the modules. null = on request. */
export const PER_USER_MONTHLY: number | null = null;

export const MODULE_INFO: ModuleInfo[] = [
  {
    key: 'reports', name: 'Reports', base: true, monthly: null,
    blurb: 'Jobs, job packs and client-ready reports with review and sign-off.',
    points: ['Job packs: techniques, standards, procedures and acceptance criteria per job',
      'Write → review → issue, with permissions per person and technique',
      'Issued reports frozen with a SHA-256 fingerprint; revisions state what they supersede and why',
      'Technician qualifications, VoCs and eye tests — expired means not authorised',
      'Hash-chained audit trail of every change: who, when, what and why'],
  },
  {
    key: 'raw_data', name: 'Raw data', monthly: null,
    blurb: 'NATA-style worksheets filled in on site — even with no signal.',
    points: ['UT thickness grids, weld results, MT/PT/VT, MFL floors and more',
      'Test variables, equipment and consumable batches on every sheet',
      'Photos linked to result rows, fingerprinted on upload',
      'Edit log before submission; revision numbers after'],
  },
  {
    key: 'timesheets', name: 'Timesheets', monthly: null,
    blurb: 'One-tap clock on the job, with your pay rules and approvals.',
    points: ['Travel, on site, reporting, standby — tap to switch', 'Works offline with the phone\'s time',
      'Overtime, weekend and public holiday splits from your rules', 'Weekly submit and manager approval'],
  },
  {
    key: 'commercial', name: 'Quotes & invoices', monthly: null,
    blurb: 'Quote from rate cards, accept into a job, invoice from approved time.',
    points: ['Rate cards per client, GST worked out', 'Accepted quote becomes the job and its pack',
      'Invoices pull approved hours by band — never billed twice', 'Credit notes with reasons; numbers without gaps'],
  },
  {
    key: 'equipment', name: 'Equipment', monthly: null,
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
