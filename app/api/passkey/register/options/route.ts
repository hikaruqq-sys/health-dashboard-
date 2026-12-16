import { NextRequest, NextResponse } from 'next/server';
import { generateRegistrationOptions } from '@simplewebauthn/server';
import type { AuthenticatorTransport } from '@simplewebauthn/server';
import {
  CHALLENGE_TTL_SEC,
  createSignedToken,
  isRequestAuthenticated,
  REG_CHALLENGE_COOKIE_NAME,
} from '@/lib/passkey-session';
import {
  getRpConfig,
  loadPasskeys,
  PASSKEY_DISPLAY_NAME,
  PASSKEY_USER_ID,
  PASSKEY_USER_NAME,
} from '@/lib/passkey-store';

export async function POST(req: NextRequest) {
  const auth = await isRequestAuthenticated(req);
  if (!auth.authenticated) {
    return NextResponse.json({ ok: false, error: '先にパスワードでログインしてください' }, { status: 401 });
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
    // Standard ES256 & RS256 (avoids experimental post-quantum -48 compatibility issues on iOS/macOS)
    supportedAlgorithmIDs: [-7, -257],
    excludeCredentials: existing.map((c) => ({
      id: c.id,
      transports: (c.transports || []) as AuthenticatorTransport[],
    })),
    // Omit authenticatorAttachment so iCloud Keychain (Face ID / Touch ID), Chrome Profile, and 1Password all work
    authenticatorSelection: {
      residentKey: 'required',
      requireResidentKey: true,
      userVerification: 'preferred',
    },
  });

  const challengeToken = await createSignedToken(
    { challenge: options.challenge, expectedUserVerification: 'preferred', rpId, kind: 'reg' },
    CHALLENGE_TTL_SEC
  );
  const res = NextResponse.json({ options, challengeToken });
  res.cookies.set(REG_CHALLENGE_COOKIE_NAME, challengeToken, {
    httpOnly: true,
    sameSite: 'lax',
    secure: process.env.NODE_ENV === 'production',
    path: '/',
    maxAge: CHALLENGE_TTL_SEC,
  });
  return res;
}
