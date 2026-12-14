// Runtime configuration. The same build runs hosted, self-hosted or in the
// Windows app; only /config.json differs. If none is found, the app asks the
// user to connect (self-hosted first run) and remembers it on this device.

export type DeploymentMode = 'hosted' | 'self_hosted' | 'local';

export interface AppConfig {
  mode: DeploymentMode;
  supabaseUrl: string;
  supabaseAnonKey: string;
  companyName?: string;      // optional branding for self-hosted installs
}

const LOCAL_KEY = 'ft.connection';

export async function loadConfig(): Promise<AppConfig | null> {
  // 1. Build-time env (hosted build on Cloudflare)
  const envUrl = import.meta.env.VITE_SUPABASE_URL as string | undefined;
  const envKey = import.meta.env.VITE_SUPABASE_ANON_KEY as string | undefined;
  // 2. /config.json next to index.html (self-hosted, Windows app)
  try {
    const res = await fetch('/config.json', { cache: 'no-store' });
    if (res.ok && res.headers.get('content-type')?.includes('json')) {
      const c = (await res.json()) as Partial<AppConfig>;
      if (c.supabaseUrl && c.supabaseAnonKey) return { mode: c.mode ?? 'self_hosted', ...c } as AppConfig;
    }
  } catch { /* no config.json */ }
  if (envUrl && envKey) return { mode: 'hosted', supabaseUrl: envUrl, supabaseAnonKey: envKey };
  // 3. Saved on this device from the Connect screen
  try {
    const saved = localStorage.getItem(LOCAL_KEY);
    if (saved) return JSON.parse(saved) as AppConfig;
  } catch { /* storage unavailable */ }
  return null;
}

export function saveConnection(c: AppConfig) {
  try { localStorage.setItem(LOCAL_KEY, JSON.stringify(c)); } catch { /* ignore */ }
}

export function forgetConnection() {
  try { localStorage.removeItem(LOCAL_KEY); } catch { /* ignore */ }
}
