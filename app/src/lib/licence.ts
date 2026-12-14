// Verifies Fieldtrace licence keys in the browser / Windows app.
// Format: FT1.<base64url JSON payload>.<base64url Ed25519 signature over "FT1.<payload>">
// The public key is baked in at build time from /licence-public-key.txt.

import type { DeploymentMode } from './config';
import type { ModuleKey } from './supabase';

declare const __LICENCE_PUBLIC_KEY__: string;

export interface LicencePayload {
  licence_id: string;
  company: string;
  deployment: DeploymentMode;
  modules: ModuleKey[];
  seats: number | null;
  valid_until: string;
  issued_at: string;
}

export type LicenceCheck =
  | { valid: true; payload: LicencePayload; expired: boolean }
  | { valid: false; reason: string; payload?: LicencePayload };

const fromB64u = (s: string) => {
  const b = atob(s.replace(/-/g, '+').replace(/_/g, '/') + '==='.slice((s.length + 3) % 4));
  return Uint8Array.from(b, (c) => c.charCodeAt(0));
};

export function decodeLicence(token: string): LicencePayload | null {
  try {
    const [, body] = token.trim().split('.');
    return JSON.parse(new TextDecoder().decode(fromB64u(body))) as LicencePayload;
  } catch { return null; }
}

export async function verifyLicence(token: string): Promise<LicenceCheck> {
  const t = token.trim();
  const [prefix, body, sig] = t.split('.');
  if (prefix !== 'FT1' || !body || !sig) return { valid: false, reason: "That doesn't look like a Fieldtrace licence key." };
  const payload = decodeLicence(t) ?? undefined;
  if (!payload) return { valid: false, reason: 'The licence key is damaged.' };
  if (!__LICENCE_PUBLIC_KEY__) return { valid: false, reason: 'This build has no licence public key.', payload };
  try {
    const key = await crypto.subtle.importKey('raw', fromB64u(__LICENCE_PUBLIC_KEY__), { name: 'Ed25519' }, false, ['verify']);
    const ok = await crypto.subtle.verify({ name: 'Ed25519' }, key, fromB64u(sig), new TextEncoder().encode(`${prefix}.${body}`));
    if (!ok) return { valid: false, reason: 'The licence key has been altered or was not issued by DS Technical.', payload };
  } catch {
    return { valid: false, reason: "This browser can't check licence keys (needs a current Chrome, Edge or Firefox).", payload };
  }
  const expired = payload.valid_until < new Date().toISOString().slice(0, 10);
  return { valid: true, payload, expired };
}
