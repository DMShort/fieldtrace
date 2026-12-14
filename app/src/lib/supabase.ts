import { createClient } from '@supabase/supabase-js';

export const APP_VERSION = '0.1.0';

const url = import.meta.env.VITE_SUPABASE_URL as string | undefined;
const key = import.meta.env.VITE_SUPABASE_ANON_KEY as string | undefined;

export const supabaseConfigured = Boolean(url && key);

// The app version goes on every request so the audit trail records it.
export const supabase = createClient(url ?? 'http://localhost:54321', key ?? 'missing-key', {
  global: { headers: { 'x-app-version': APP_VERSION } },
});

export type ModuleKey = 'reports' | 'raw_data' | 'timesheets' | 'commercial' | 'equipment';

export const MODULES: { key: ModuleKey; name: string; path: string; base?: boolean }[] = [
  { key: 'reports', name: 'Reports', path: '/reports', base: true },
  { key: 'raw_data', name: 'Raw data', path: '/raw-data' },
  { key: 'timesheets', name: 'Timesheets', path: '/timesheets' },
  { key: 'commercial', name: 'Quotes & invoices', path: '/commercial' },
  { key: 'equipment', name: 'Equipment', path: '/equipment' },
];
