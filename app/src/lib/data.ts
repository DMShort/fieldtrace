import { useCallback, useEffect, useState } from 'react';
import { supabase } from './supabase';

// Small loader hook: runs `fn` when deps change, exposes reload().
// eslint-disable-next-line @typescript-eslint/no-explicit-any
export function useLoad(fn: () => PromiseLike<{ data: unknown; error: { message: string } | null }>, deps: unknown[]) {
  // Rows are cast to the page's own interfaces where they're used.
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const [data, setData] = useState<any>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [tick, setTick] = useState(0);
  useEffect(() => {
    let live = true;
    setLoading(true);
    Promise.resolve(fn()).then(({ data, error }) => {
      if (!live) return;
      setData(data); setError(error?.message ?? null); setLoading(false);
    });
    return () => { live = false; };
  }, [...deps, tick]); // eslint-disable-line react-hooks/exhaustive-deps
  const reload = useCallback(() => setTick((t) => t + 1), []);
  // Refresh once changes made offline have reached the server.
  useEffect(() => { window.addEventListener('ft-synced', reload); return () => window.removeEventListener('ft-synced', reload); }, [reload]);
  return { data, error, loading, reload };
}

// Sets the reason that the audit trail records for edits to signed/locked records.
// PostgREST runs each request in its own transaction, so reasons go with the
// edit through an RPC when needed; for voids the reason is a column.
export async function voidRecord(table: string, id: string, reason: string) {
  return supabase.from(table).update({ voided_at: new Date().toISOString(), void_reason: reason }).eq('id', id);
}

// Friendlier text for common database errors.
export function friendlyError(msg: string | null | undefined) {
  if (!msg) return null;
  if (msg.includes('row-level security')) return "You don't have permission to do that.";
  if (msg.includes('duplicate key')) return 'That already exists.';
  if (msg.includes('Failed to fetch') || msg.includes('NetworkError')) return "You're offline. This needs a connection.";
  return msg;
}

export interface Member {
  id: string; company_id: string; user_id: string | null; invite_email: string; full_name: string;
  roles: string[]; is_technician: boolean; employee_no: string | null; phone: string | null; active: boolean;
  can_write_reports?: boolean; can_review_reports?: boolean; can_issue_reports?: boolean;
  invited_at?: string | null; invite_count?: number;
}
export interface Client { id: string; name: string; abn: string | null; billing_email: string | null; address: string | null; requires_voc: boolean; notes: string | null; voided_at: string | null; }
export interface Site { id: string; client_id: string; name: string; address: string | null; requires_voc: boolean | null; voided_at: string | null; }
export interface Job {
  id: string; job_number: string; client_id: string; site_id: string | null; client_po: string | null; title: string; scope: string | null;
  status: JobStatus; planned_start: string | null; planned_end: string | null; lead_member_id: string | null; created_at: string; voided_at: string | null;
  client?: { name: string } | null; site?: { name: string } | null; lead?: { full_name: string } | null;
}
export type JobStatus = 'quoted' | 'scheduled' | 'in_progress' | 'reporting' | 'review' | 'complete' | 'invoiced' | 'cancelled';
export const JOB_STATUSES: { key: JobStatus; label: string }[] = [
  { key: 'quoted', label: 'Quoted' }, { key: 'scheduled', label: 'Scheduled' }, { key: 'in_progress', label: 'In progress' },
  { key: 'reporting', label: 'Reporting' }, { key: 'review', label: 'Review' }, { key: 'complete', label: 'Complete' },
  { key: 'invoiced', label: 'Invoiced' }, { key: 'cancelled', label: 'Cancelled' },
];
export const ROLE_LABELS: Record<string, string> = { admin: 'Admin', manager: 'Manager', reviewer: 'Reviewer / L3', technician: 'Technician', office: 'Office' };
