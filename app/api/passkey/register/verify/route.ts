import { NextRequest, NextResponse } from 'next/server';
import { verifyRegistrationResponse } from '@simplewebauthn/server';
import type { RegistrationResponseJSON } from '@simplewebauthn/server';
import {
  createSignedToken,
  isRequestAuthenticated,
  REG_CHALLENGE_COOKIE_NAME,
  SESSION_COOKIE_NAME,
  SESSION_TTL_SEC,
  verifySignedToken,
} from '@/lib/passkey-session';
import {
  getRpConfig,
  loadPasskeys,
  PASSKEY_USER_ID,
  PASSKEY_USER_NAME,
  savePasskeys,
  type StoredPasskeyCredential,
} from '@/lib/passkey-store';

function toBase64Url(bytes: Uint8Array): string {
  return Buffer.from(bytes).toString('base64url');
}

export async function POST(req: NextRequest) {
  const auth = await isRequestAuthenticated(req);
  if (!auth.authenticated) {
    return NextResponse.json({ ok: false, error: 'ログインセッションが見つかりません。再度ログインしてください。' }, { status: 401 });
  }

  try {
    const rawBody = (await req.json()) as {
      credential?: RegistrationResponseJSON;
      challengeToken?: string;
    } & Partial<RegistrationResponseJSON>;

    const credResponse = (rawBody.credential || rawBody) as RegistrationResponseJSON;
    const tokenCandidate = rawBody.challengeToken || req.cookies.get(REG_CHALLENGE_COOKIE_NAME)?.value;
    const chData = await verifySignedToken<{ challenge: string; rpId?: string }>(tokenCandidate);

    if (!chData?.challenge) {
      return NextResponse.json(
        { ok: false, error: '登録セッションの有効期限（10分）が切れました。もう一度ボタンを押してください。' },
        { status: 400 }
      );
    }

    // Normalize optional null fields produced by native credential.toJSON() in Safari/Chrome
    const normalizedResponse: RegistrationResponseJSON = {
      id: credResponse.id,
      rawId: credResponse.rawId || credResponse.id,
      type: 'public-key',
      response: credResponse.response,
      clientExtensionResults: credResponse.clientExtensionResults || {},
      ...(credResponse.authenticatorAttachment ? { authenticatorAttachment: credResponse.authenticatorAttachment } : {}),
    };

    const { rpId, origin } = getRpConfig(req);
    const verification = await verifyRegistrationResponse({
      response: normalizedResponse,
      expectedChallenge: chData.challenge,
      expectedOrigin: origin,
      expectedRPID: chData.rpId || rpId,
      supportedAlgorithmIDs: [-7, -257],
      requireUserVerification: false, // userVerification was 'preferred'
    });

    if (!verification.verified || !verification.registrationInfo) {
      return NextResponse.json({ ok: false, error: 'パスキーの署名検証に失敗しました' }, { status: 400 });
    }

    const { credential, credentialDeviceType, credentialBackedUp, aaguid } = verification.registrationInfo;
    const ua = req.headers.get('user-agent') || '';
    const deviceLabel = /iPhone/i.test(ua)
      ? 'iPhone (Face ID / iCloud)'
      : /iPad/i.test(ua)
      ? 'iPad (Face ID / Touch ID)'
      : /Macintosh|Mac OS/i.test(ua)
      ? 'Mac (Touch ID / iCloud)'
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
      transports: Array.isArray(credential.transports) && credential.transports.length > 0 ? credential.transports : ['internal', 'hybrid'],
      registeredAt: Date.now(),
      counter: credential.counter,
    };

    await savePasskeys([...filtered, stored]);

    const sessionToken = await createSignedToken(
      { sub: PASSKEY_USER_NAME, method: 'passkey_registered', credId: stored.id },
      SESSION_TTL_SEC
    );
    const res = NextResponse.json({ ok: true, id: stored.id, name: stored.name });
    res.cookies.delete(REG_CHALLENGE_COOKIE_NAME);
    res.cookies.set(SESSION_COOKIE_NAME, sessionToken, {
      httpOnly: true,
      sameSite: 'lax',
      secure: process.env.NODE_ENV === 'production',
      path: '/',
      maxAge: SESSION_TTL_SEC,
    });
    return res;
  } catch (e) {
    return NextResponse.json({ ok: false, error: `検証エラー: ${e instanceof Error ? e.message : String(e)}` }, { status: 400 });
  }
}
