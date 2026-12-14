import { createContext, useContext, useEffect, useState, type ReactNode } from 'react';
import type { Session } from '@supabase/supabase-js';
import { supabase, type ModuleKey } from './supabase';

export type Role = 'admin' | 'manager' | 'reviewer' | 'technician' | 'office';

export interface Membership {
  id: string;
  company_id: string;
  full_name: string;
  roles: Role[];
  company: { id: string; name: string; setup_completed_at: string | null; is_demo: boolean };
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
}

const SessionContext = createContext<Ctx | null>(null);

export function SessionProvider({ children }: { children: ReactNode }) {
  const [session, setSession] = useState<Session | null>(null);
  const [loading, setLoading] = useState(true);
  const [memberships, setMemberships] = useState<Membership[]>([]);
  const [currentId, setCurrentId] = useState<string | null>(() => localStorageGet('ft.company'));
  const [modules, setModules] = useState<Set<ModuleKey>>(new Set(['reports']));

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
    if (!session) { setMemberships([]); return; }
    (async () => {
      setLoading(true);
      await supabase.rpc('claim_invites');
      const { data } = await supabase
        .from('company_members')
        .select('id, company_id, full_name, roles, company:companies(id, name, setup_completed_at, is_demo)')
        .eq('user_id', session.user.id)
        .eq('active', true);
      const list = (data ?? []) as unknown as Membership[];
      setMemberships(list);
      if (!list.find((m) => m.company_id === currentId)) setCurrentId(list[0]?.company_id ?? null);
      setLoading(false);
    })();
  }, [session]); // eslint-disable-line react-hooks/exhaustive-deps

  const current = memberships.find((m) => m.company_id === currentId) ?? null;

  useEffect(() => {
    if (!current) return;
    localStorageSet('ft.company', current.company_id);
    supabase
      .from('company_modules')
      .select('module_key, active, valid_until')
      .eq('company_id', current.company_id)
      .then(({ data }) => {
        const today = new Date().toISOString().slice(0, 10);
        const on = new Set<ModuleKey>(['reports']);
        for (const m of data ?? []) {
          if (m.active && (!m.valid_until || m.valid_until >= today)) on.add(m.module_key as ModuleKey);
        }
        setModules(on);
      });
  }, [current?.company_id]); // eslint-disable-line react-hooks/exhaustive-deps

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
