import { NextRequest, NextResponse } from 'next/server';
import { generateAuthenticationOptions } from '@simplewebauthn/server';
import {
  CHALLENGE_COOKIE_NAME,
  CHALLENGE_TTL_SEC,
  createSignedToken,
} from '@/lib/passkey-session';
import { getRpConfig } from '@/lib/passkey-store';

export async function POST(req: NextRequest) {
  const { rpId } = getRpConfig(req);
  const options = await generateAuthenticationOptions({
    rpID: rpId,
    allowCredentials: [], // Discoverable credentials
    userVerification: 'preferred',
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
