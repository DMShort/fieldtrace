import { supabase } from './supabase';

export type InviteResult = { status: 'sent' | 'exists'; dev_link?: string };

/** Email a person a link to set their password (managers only — checked on the server). */
export async function sendInvite(memberId: string, vendor = false): Promise<InviteResult> {
  const { data, error } = await supabase.functions.invoke('invite-member', {
    body: { member_id: memberId, redirect_to: `${location.origin}/set-password`, ...(vendor ? { vendor: true } : {}) },
  });
  if (error) {
    let msg = error.message;
    try { const j = await (error as { context?: Response }).context?.json(); if (j?.error) msg = j.error; } catch { /* keep */ }
    throw new Error(msg);
  }
  return data as InviteResult;
}

export const inviteMessage = (r: InviteResult, email: string) => r.status === 'exists'
  ? `${email} already has an account — they can sign in with it and will see your company.`
  : `Invite sent to ${email}. The link lets them set a password.`;
