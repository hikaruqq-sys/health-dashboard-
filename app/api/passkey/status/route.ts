import { NextRequest, NextResponse } from 'next/server';
import {
  createSignedToken,
  isRequestAuthenticated,
  SESSION_COOKIE_NAME,
  SESSION_TTL_SEC,
} from '@/lib/passkey-session';
import { loadPasskeys } from '@/lib/passkey-store';

export async function GET(req: NextRequest) {
  const auth = await isRequestAuthenticated(req);
  const creds = await loadPasskeys();
  const res = NextResponse.json({
    ok: true,
    authenticated: auth.authenticated,
    passkeyCount: creds.length,
    passkeys: auth.authenticated
      ? creds.map((c) => ({
          id: c.id,
          name: c.name,
          registeredAt: c.registeredAt,
          lastUsedAt: c.lastUsedAt,
          deviceType: c.credentialDeviceType,
        }))
      : [],
  });

  // Upgrade cached HTTP Basic Auth into a 30-day session cookie seamlessly
  if (auth.authenticated && auth.viaBasic) {
    const token = await createSignedToken({ sub: auth.sub || 'admin', method: 'basic_upgrade' }, SESSION_TTL_SEC);
    res.cookies.set(SESSION_COOKIE_NAME, token, {
      httpOnly: true,
      sameSite: 'lax',
      secure: process.env.NODE_ENV === 'production',
      path: '/',
      maxAge: SESSION_TTL_SEC,
    });
  }
  return res;
}
