// Edge-compatible HMAC-SHA256 signed token utilities using Web Crypto API
import type { NextRequest } from 'next/server';

export const SESSION_COOKIE_NAME = 'agy_health_session';
export const REG_CHALLENGE_COOKIE_NAME = 'agy_health_webauthn_reg_ch';
export const AUTH_CHALLENGE_COOKIE_NAME = 'agy_health_webauthn_auth_ch';
export const SESSION_TTL_SEC = 60 * 60 * 24 * 30; // 30 days
export const CHALLENGE_TTL_SEC = 60 * 10; // 10 minutes

export function getAuthSecret(): string {
  return (
    process.env.SESSION_SECRET ||
    process.env.WIDGET_SECRET ||
    process.env.BASIC_AUTH_PASS ||
    'health2026-passkey-secret'
  );
}

export function checkBasicAuthHeader(
  authHeader: string | null,
  expectedUser = process.env.BASIC_AUTH_USER || 'admin',
  expectedPass = process.env.BASIC_AUTH_PASS || 'health2026'
): string | null {
  if (!authHeader || !authHeader.startsWith('Basic ')) return null;
  const authValue = authHeader.split(' ')[1];
  if (!authValue) return null;
  try {
    const decoded = atob(authValue);
    const [user, ...pwdParts] = decoded.split(':');
    const pwd = pwdParts.join(':');
    if (user === expectedUser && pwd === expectedPass) {
      return user;
    }
  } catch {
    return null;
  }
  return null;
}

export async function isRequestAuthenticated(req: NextRequest): Promise<{
  authenticated: boolean;
  viaBasic: boolean;
  sub?: string;
}> {
  const token = req.cookies.get(SESSION_COOKIE_NAME)?.value;
  const session = await verifySignedToken<{ sub?: string }>(token);
  if (session) {
    return { authenticated: true, viaBasic: false, sub: session.sub || 'admin' };
  }
  const basicUser = checkBasicAuthHeader(req.headers.get('authorization'));
  if (basicUser) {
    return { authenticated: true, viaBasic: true, sub: basicUser };
  }
  return { authenticated: false, viaBasic: false };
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
