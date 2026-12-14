import { NextRequest, NextResponse } from 'next/server';
import { createSignedToken, SESSION_COOKIE_NAME, SESSION_TTL_SEC } from '@/lib/passkey-session';
import { loadPasskeys } from '@/lib/passkey-store';

const BASIC_AUTH_USER = process.env.BASIC_AUTH_USER || 'admin';
const BASIC_AUTH_PASS = process.env.BASIC_AUTH_PASS || 'health2026';

export async function POST(req: NextRequest) {
  try {
    const body = await req.json();
    const username = String(body?.username || '').trim();
    const password = String(body?.password || '');

    if (username !== BASIC_AUTH_USER || password !== BASIC_AUTH_PASS) {
      return NextResponse.json({ ok: false, error: 'IDまたはパスワードが違います' }, { status: 401 });
    }

    const token = await createSignedToken({ sub: username, method: 'password' }, SESSION_TTL_SEC);
    const passkeys = await loadPasskeys();
    const res = NextResponse.json({
      ok: true,
      hasPasskeys: passkeys.length > 0,
      passkeyCount: passkeys.length,
    });
    res.cookies.set(SESSION_COOKIE_NAME, token, {
      httpOnly: true,
      sameSite: 'lax',
      secure: process.env.NODE_ENV === 'production',
      path: '/',
      maxAge: SESSION_TTL_SEC,
    });
    return res;
  } catch (e) {
    return NextResponse.json({ ok: false, error: String(e) }, { status: 400 });
  }
}
