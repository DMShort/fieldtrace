import { supabase, getConfig } from './supabase';

export type InviteResult = { status: 'sent' | 'exists' | 'reset'; dev_link?: string };

/** Windows app: no email is sent; links are handed over on the PC instead. */
export const isLocalApp = () => getConfig().mode === 'local';

/** Email a person a link to set their password (managers only — checked on the server). */
export async function sendInvite(memberId: string, vendor = false, reset = false): Promise<InviteResult> {
  const { data, error } = await supabase.functions.invoke('invite-member', {
    body: { member_id: memberId, redirect_to: `${location.origin}/set-password`, ...(vendor ? { vendor: true } : {}), ...(reset ? { reset: true } : {}) },
  });
  if (error) {
    let msg = error.message;
    try { const j = await (error as { context?: Response }).context?.json(); if (j?.error) msg = j.error; } catch { /* keep */ }
    throw new Error(msg);
  }
  return data as InviteResult;
}

export const inviteMessage = (r: InviteResult, email: string) => {
  if (isLocalApp()) {
    return r.status === 'sent'
      ? `${email} can now be set up. There's no email on the Windows app: when they're at this PC, open the link below so they can choose a password. Opening it signs you out.`
      : `Set-password link ready for ${email}. When they're at this PC, open it so they can choose a new password. Opening it signs you out.`;
  }
  return r.status === 'exists'
    ? `${email} already has an account — they can sign in with it and will see your company.`
    : `Invite sent to ${email}. The link lets them set a password.`;
};

/** Text for the link shown with an invite message. */
export const inviteLinkLabel = () => (isLocalApp() ? 'Open the set-password page' : 'Local test: open the invite link');
