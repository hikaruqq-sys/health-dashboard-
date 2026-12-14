// Edge-compatible HMAC-SHA256 signed token utilities using Web Crypto API

export const SESSION_COOKIE_NAME = 'agy_health_session';
export const CHALLENGE_COOKIE_NAME = 'agy_health_webauthn_ch';
export const SESSION_TTL_SEC = 60 * 60 * 24 * 30; // 30 days
export const CHALLENGE_TTL_SEC = 60 * 5; // 5 minutes

export function getAuthSecret(): string {
  return (
    process.env.SESSION_SECRET ||
    process.env.WIDGET_SECRET ||
    process.env.BASIC_AUTH_PASS ||
    'health2026-passkey-secret'
  );
}

function bytesToBase64Url(bytes: Uint8Array): string {
  let bin = '';
  for (let i = 0; i < bytes.length; i++) {
    bin += String.fromCharCode(bytes[i]);
  }
  return btoa(bin).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

function base64UrlToBytes(b64u: string): Uint8Array {
  const pad = '='.repeat((4 - (b64u.length % 4)) % 4);
  const b64 = (b64u + pad).replace(/-/g, '+').replace(/_/g, '/');
  const bin = atob(b64);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) {
    out[i] = bin.charCodeAt(i);
  }
  return out;
}

async function importHmacKey(secret: string): Promise<CryptoKey> {
  return crypto.subtle.importKey(
    'raw',
    new TextEncoder().encode(secret),
    { name: 'HMAC', hash: 'SHA-256' },
    false,
    ['sign', 'verify']
  );
}

export async function createSignedToken(
  payload: Record<string, unknown>,
  ttlSec: number,
  secret = getAuthSecret()
): Promise<string> {
  const exp = Math.floor(Date.now() / 1000) + ttlSec;
  const body = bytesToBase64Url(new TextEncoder().encode(JSON.stringify({ ...payload, exp })));
  const key = await importHmacKey(secret);
  const sigBuf = await crypto.subtle.sign('HMAC', key, new TextEncoder().encode(body));
  const sig = bytesToBase64Url(new Uint8Array(sigBuf));
  return `${body}.${sig}`;
}

export async function verifySignedToken<T = Record<string, unknown>>(
  token: string | undefined | null,
  secret = getAuthSecret()
): Promise<(T & { exp: number }) | null> {
  if (!token || !token.includes('.')) return null;
  const [body, sig] = token.split('.');
  if (!body || !sig) return null;
  try {
    const key = await importHmacKey(secret);
    const sigBytes = base64UrlToBytes(sig);
    const sigBuf = sigBytes.buffer.slice(sigBytes.byteOffset, sigBytes.byteOffset + sigBytes.byteLength) as ArrayBuffer;
    const ok = await crypto.subtle.verify('HMAC', key, sigBuf, new TextEncoder().encode(body));
    if (!ok) return null;
    const parsed = JSON.parse(new TextDecoder().decode(base64UrlToBytes(body))) as T & { exp?: number };
    if (!parsed.exp || parsed.exp < Math.floor(Date.now() / 1000)) return null;
    return parsed as T & { exp: number };
  } catch {
    return null;
  }
}
