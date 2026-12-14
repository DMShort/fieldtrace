// Fieldtrace licence keys: FT1.<base64url JSON payload>.<base64url Ed25519 signature>
// The signature covers the text "FT1.<payload part>".
import { createPrivateKey, createPublicKey, generateKeyPairSync, sign, verify } from 'node:crypto';

export const PREFIX = 'FT1';
export const MODULE_KEYS = ['reports', 'raw_data', 'timesheets', 'commercial', 'equipment'];
export const DEPLOYMENTS = ['hosted', 'self_hosted', 'local'];

const b64u = (buf) => Buffer.from(buf).toString('base64url');

export function generateKeys() {
  const { privateKey, publicKey } = generateKeyPairSync('ed25519');
  return {
    privatePem: privateKey.export({ type: 'pkcs8', format: 'pem' }),
    publicRaw: publicKey.export({ format: 'jwk' }).x, // base64url, 32 bytes — goes into the app
  };
}

export function issue(payload, privatePem) {
  const bad = (payload.modules ?? []).filter((m) => !MODULE_KEYS.includes(m));
  if (bad.length) throw new Error(`Unknown module(s): ${bad.join(', ')}`);
  if (!DEPLOYMENTS.includes(payload.deployment)) throw new Error(`deployment must be one of ${DEPLOYMENTS.join(', ')}`);
  const body = `${PREFIX}.${b64u(JSON.stringify(payload))}`;
  const sig = sign(null, Buffer.from(body), createPrivateKey(privatePem));
  return `${body}.${b64u(sig)}`;
}

export function decode(token) {
  const parts = token.trim().split('.');
  if (parts.length !== 3 || parts[0] !== PREFIX) throw new Error('Not a Fieldtrace licence key');
  return JSON.parse(Buffer.from(parts[1], 'base64url').toString('utf8'));
}

export function verifyToken(token, publicRaw) {
  const t = token.trim();
  const [p, body, sig] = t.split('.');
  if (p !== PREFIX || !body || !sig) return { valid: false, reason: 'Not a Fieldtrace licence key' };
  const key = createPublicKey({ key: { kty: 'OKP', crv: 'Ed25519', x: publicRaw }, format: 'jwk' });
  const ok = verify(null, Buffer.from(`${p}.${body}`), key, Buffer.from(sig, 'base64url'));
  if (!ok) return { valid: false, reason: 'Signature does not match — key altered or not issued by DS Technical' };
  return { valid: true, payload: decode(t) };
}
