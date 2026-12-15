import { createClient, type SupabaseClient } from '@supabase/supabase-js';
import type { AppConfig } from './config';
import { initOffline, offlineFetch } from './offline';

export const APP_VERSION = '0.2.0';

let client: SupabaseClient | null = null;
let config: AppConfig | null = null;

// Called once at start-up with the runtime config.
export function initSupabase(c: AppConfig) {
  config = c;
  client = createClient(c.supabaseUrl, c.supabaseAnonKey, {
    // The app version goes on every request so the audit trail records it.
    // Requests go through the offline layer (saved reads, queued field writes).
    global: { headers: { 'x-app-version': APP_VERSION }, fetch: offlineFetch },
  });
  const c2 = client;
  initOffline(c.supabaseUrl, async () => (await c2.auth.getSession()).data.session?.access_token ?? null);
  return client;
}

export function getConfig(): AppConfig {
  if (!config) throw new Error('Fieldtrace not configured');
  return config;
}

// Lazily bound so modules can import `supabase` before start-up finishes.
export const supabase = new Proxy({} as SupabaseClient, {
  get(_t, prop) {
    if (!client) throw new Error('Supabase used before initSupabase()');
    const v = (client as unknown as Record<string | symbol, unknown>)[prop];
    return typeof v === 'function' ? (v as (...a: unknown[]) => unknown).bind(client) : v;
  },
});

export type ModuleKey = 'reports' | 'raw_data' | 'timesheets' | 'commercial' | 'equipment';

export const MODULES: { key: ModuleKey; name: string; path: string; base?: boolean }[] = [
  { key: 'reports', name: 'Reports', path: '/reports', base: true },
  { key: 'raw_data', name: 'Raw data', path: '/raw-data' },
  { key: 'timesheets', name: 'Timesheets', path: '/timesheets' },
  { key: 'commercial', name: 'Quotes & invoices', path: '/commercial' },
  { key: 'equipment', name: 'Equipment', path: '/equipment' },
];
