import { createContext, useContext, useEffect, useState, type ReactNode } from 'react';
import type { Session } from '@supabase/supabase-js';
import { supabase, getConfig, type ModuleKey } from './supabase';
import type { DeploymentMode } from './config';
import { verifyLicence, type LicencePayload } from './licence';

export type Role = 'admin' | 'manager' | 'reviewer' | 'technician' | 'office';

export interface Membership {
  id: string;
  company_id: string;
  full_name: string;
  roles: Role[];
  can_write_reports: boolean; can_review_reports: boolean; can_issue_reports: boolean;
  company: { id: string; name: string; setup_completed_at: string | null; is_demo: boolean; review_min_level: number };
}

interface Ctx {
  session: Session | null;
  loading: boolean;
  memberships: Membership[];
  current: Membership | null;
  setCurrentCompany: (id: string) => void;
  modules: Set<ModuleKey>;
  hasModule: (k: ModuleKey) => boolean;
  hasRole: (...r: Role[]) => boolean;
  signOut: () => Promise<void>;
  mode: DeploymentMode;
  licence: { payload: LicencePayload; expired: boolean } | null;
  refreshModules: () => void;
  refreshMe: () => Promise<void>;
  /** DS Technical staff: sees the vendor console. */
  isVendor: boolean;
}

const SessionContext = createContext<Ctx | null>(null);

export function SessionProvider({ children }: { children: ReactNode }) {
  const [session, setSession] = useState<Session | null>(null);
  const [loading, setLoading] = useState(true);
  const [memberships, setMemberships] = useState<Membership[]>([]);
  const [currentId, setCurrentId] = useState<string | null>(() => localStorageGet('ft.company'));
  const [modules, setModules] = useState<Set<ModuleKey>>(new Set(['reports']));
  const [licence, setLicence] = useState<Ctx['licence']>(null);
  const [reloadKey, setReloadKey] = useState(0);
  const [isVendor, setIsVendor] = useState(false);
  const mode = getConfig().mode;

  useEffect(() => {
    supabase.auth.getSession().then(({ data }) => {
      setSession(data.session);
      if (!data.session) setLoading(false);
    });
    const { data: sub } = supabase.auth.onAuthStateChange((_e, s) => setSession(s));
    return () => sub.subscription.unsubscribe();
  }, []);

  // On sign-in: link any pending invites, then load the companies this user belongs to.
  useEffect(() => {
    if (!session) { setMemberships([]); setIsVendor(false); return; }
    (async () => {
      setLoading(true);
      await supabase.rpc('claim_invites');
      const v = await supabase.rpc('am_vendor');
      setIsVendor(v.data === true);
      const list = await loadMemberships(session.user.id);
      setMemberships(list);
      if (!list.find((m) => m.company_id === currentId)) setCurrentId(list[0]?.company_id ?? null);
      setLoading(false);
    })();
  }, [session?.user.id]); // eslint-disable-line react-hooks/exhaustive-deps -- reload only when a different person signs in, not on token refresh

  async function loadMemberships(uid: string) {
    const { data } = await supabase.from('company_members')
      .select('id, company_id, full_name, roles, can_write_reports, can_review_reports, can_issue_reports, company:companies(id, name, setup_completed_at, is_demo, review_min_level)')
      .eq('user_id', uid).eq('active', true);
    return (data ?? []) as unknown as Membership[];
  }

  const current = memberships.find((m) => m.company_id === currentId) ?? null;

  // Modules: hosted = what the database says. Self-hosted/local = what the
  // database says AND what a correctly signed, in-date licence key allows.
  useEffect(() => {
    if (!current) return;
    localStorageSet('ft.company', current.company_id);
    (async () => {
      const today = new Date().toISOString().slice(0, 10);
      const { data } = await supabase.from('company_modules')
        .select('module_key, active, valid_until').eq('company_id', current.company_id);
      const rows = data ?? [];
      const on = new Set<ModuleKey>();
      if (!rows.some((m) => m.module_key === 'reports')) on.add('reports');
      for (const m of rows) {
        if (m.active && (!m.valid_until || m.valid_until >= today)) on.add(m.module_key as ModuleKey);
      }
      if (mode !== 'hosted') {
        const { data: lic } = await supabase.from('licences').select('token')
          .eq('company_id', current.company_id).is('voided_at', null)
          .order('applied_at', { ascending: false }).limit(1).maybeSingle();
        const check = lic ? await verifyLicence(lic.token) : null;
        if (check?.valid && check.payload.deployment === mode) {
          setLicence({ payload: check.payload, expired: check.expired });
          for (const k of [...on]) if (check.expired || !check.payload.modules.includes(k)) on.delete(k);
        } else {
          setLicence(null);
          on.clear();               // no valid key: read-only
        }
      }
      setModules(on);
    })();
  }, [current?.company_id, reloadKey]); // eslint-disable-line react-hooks/exhaustive-deps

  const value: Ctx = {
    session,
    loading,
    memberships,
    current,
    setCurrentCompany: setCurrentId,
    modules,
    hasModule: (k) => modules.has(k),
    hasRole: (...r) => Boolean(current?.roles.some((x) => r.includes(x))),
    signOut: async () => { await supabase.auth.signOut(); },
    mode,
    licence,
    refreshModules: () => setReloadKey((k) => k + 1),
    refreshMe: async () => { if (session) setMemberships(await loadMemberships(session.user.id)); },
    isVendor,
  };
  return <SessionContext.Provider value={value}>{children}</SessionContext.Provider>;
}

export function useSession() {
  const ctx = useContext(SessionContext);
  if (!ctx) throw new Error('useSession outside SessionProvider');
  return ctx;
}

function localStorageGet(k: string) {
  try { return localStorage.getItem(k); } catch { return null; }
}
function localStorageSet(k: string, v: string) {
  try { localStorage.setItem(k, v); } catch { /* ignore */ }
}
