import { NextRequest, NextResponse } from 'next/server';
import { generateRegistrationOptions } from '@simplewebauthn/server';
import type { AuthenticatorTransport } from '@simplewebauthn/server';
import {
  CHALLENGE_COOKIE_NAME,
  CHALLENGE_TTL_SEC,
  createSignedToken,
  SESSION_COOKIE_NAME,
  verifySignedToken,
} from '@/lib/passkey-session';
import {
  getRpConfig,
  loadPasskeys,
  PASSKEY_DISPLAY_NAME,
  PASSKEY_USER_ID,
  PASSKEY_USER_NAME,
} from '@/lib/passkey-store';

export async function POST(req: NextRequest) {
  const session = await verifySignedToken(req.cookies.get(SESSION_COOKIE_NAME)?.value);
  if (!session) {
    return NextResponse.json({ ok: false, error: '先にログインしてください' }, { status: 401 });
  }

  let promotion = false;
  try {
    const body = await req.json();
    promotion = Boolean(body?.promotion);
  } catch {
    promotion = false;
  }

  const { rpId, rpName } = getRpConfig(req);
  const existing = await loadPasskeys();

  const options = await generateRegistrationOptions({
    rpName,
    rpID: rpId,
    userID: new TextEncoder().encode(PASSKEY_USER_ID),
    userName: PASSKEY_USER_NAME,
    userDisplayName: PASSKEY_DISPLAY_NAME,
    attestationType: 'none',
    excludeCredentials: existing.map((c) => ({
      id: c.id,
      transports: (c.transports || []) as AuthenticatorTransport[],
    })),
    authenticatorSelection: {
      residentKey: 'required',
      requireResidentKey: true,
      userVerification: 'preferred',
      ...(promotion ? { authenticatorAttachment: 'platform' as const } : {}),
    },
  });

  const chToken = await createSignedToken(
    { challenge: options.challenge, expectedUserVerification: 'preferred', rpId },
    CHALLENGE_TTL_SEC
  );
  const res = NextResponse.json(options);
  res.cookies.set(CHALLENGE_COOKIE_NAME, chToken, {
    httpOnly: true,
    sameSite: 'lax',
    secure: process.env.NODE_ENV === 'production',
    path: '/',
    maxAge: CHALLENGE_TTL_SEC,
  });
  return res;
}
