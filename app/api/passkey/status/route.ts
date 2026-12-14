import { NextRequest, NextResponse } from 'next/server';
import { SESSION_COOKIE_NAME, verifySignedToken } from '@/lib/passkey-session';
import { loadPasskeys } from '@/lib/passkey-store';

export async function GET(req: NextRequest) {
  const token = req.cookies.get(SESSION_COOKIE_NAME)?.value;
  const session = await verifySignedToken(token);
  const creds = await loadPasskeys();
  return NextResponse.json({
    ok: true,
    authenticated: Boolean(session),
    passkeyCount: creds.length,
    passkeys: session
      ? creds.map((c) => ({
          id: c.id,
          name: c.name,
          registeredAt: c.registeredAt,
          lastUsedAt: c.lastUsedAt,
          deviceType: c.credentialDeviceType,
        }))
      : [],
  });
}
