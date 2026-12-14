import { NextRequest, NextResponse } from 'next/server';
import { verifyRegistrationResponse } from '@simplewebauthn/server';
import type { RegistrationResponseJSON } from '@simplewebauthn/server';
import {
  CHALLENGE_COOKIE_NAME,
  SESSION_COOKIE_NAME,
  verifySignedToken,
} from '@/lib/passkey-session';
import {
  getRpConfig,
  loadPasskeys,
  PASSKEY_USER_ID,
  savePasskeys,
  type StoredPasskeyCredential,
} from '@/lib/passkey-store';

function toBase64Url(bytes: Uint8Array): string {
  return Buffer.from(bytes).toString('base64url');
}

export async function POST(req: NextRequest) {
  const session = await verifySignedToken(req.cookies.get(SESSION_COOKIE_NAME)?.value);
  if (!session) {
    return NextResponse.json({ ok: false, error: 'Unauthorized' }, { status: 401 });
  }

  const chData = await verifySignedToken<{ challenge: string; rpId?: string }>(
    req.cookies.get(CHALLENGE_COOKIE_NAME)?.value
  );
  if (!chData?.challenge) {
    return NextResponse.json({ ok: false, error: 'チャレンジの有効期限が切れました。もう一度お試しください。' }, { status: 400 });
  }

  try {
    const body = (await req.json()) as RegistrationResponseJSON;
    const { rpId, origin } = getRpConfig(req);
    const verification = await verifyRegistrationResponse({
      response: body,
      expectedChallenge: chData.challenge,
      expectedOrigin: origin,
      expectedRPID: chData.rpId || rpId,
      requireUserVerification: false, // userVerification was 'preferred'
    });

    if (!verification.verified || !verification.registrationInfo) {
      return NextResponse.json({ ok: false, error: 'パスキーの検証に失敗しました' }, { status: 400 });
    }

    const { credential, credentialDeviceType, credentialBackedUp, aaguid } = verification.registrationInfo;
    const ua = req.headers.get('user-agent') || '';
    const deviceLabel = /iPhone/i.test(ua)
      ? 'iPhone (Face ID)'
      : /Macintosh|Mac OS/i.test(ua)
      ? 'Mac (Touch ID)'
      : 'Passkey Device';

    const existing = await loadPasskeys();
    const filtered = existing.filter((c) => c.id !== credential.id);
    const stored: StoredPasskeyCredential = {
      id: credential.id,
      passkeyUserId: PASSKEY_USER_ID,
      credentialPublicKey: toBase64Url(credential.publicKey),
      credentialType: 'public-key',
      credentialDeviceType,
      credentialBackedUp,
      aaguid: aaguid || '',
      name: deviceLabel,
      transports: Array.isArray(credential.transports) ? credential.transports : ['internal'],
      registeredAt: Date.now(),
      counter: credential.counter,
    };

    await savePasskeys([...filtered, stored]);

    const res = NextResponse.json({ ok: true, id: stored.id, name: stored.name });
    res.cookies.delete(CHALLENGE_COOKIE_NAME);
    return res;
  } catch (e) {
    return NextResponse.json({ ok: false, error: String(e) }, { status: 400 });
  }
}
