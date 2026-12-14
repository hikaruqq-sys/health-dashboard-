import { NextRequest, NextResponse } from 'next/server';
import { verifyAuthenticationResponse } from '@simplewebauthn/server';
import type { AuthenticationResponseJSON, AuthenticatorTransport } from '@simplewebauthn/server';
import {
  CHALLENGE_COOKIE_NAME,
  createSignedToken,
  SESSION_COOKIE_NAME,
  SESSION_TTL_SEC,
  verifySignedToken,
} from '@/lib/passkey-session';
import { getRpConfig, loadPasskeys, PASSKEY_USER_NAME, savePasskeys } from '@/lib/passkey-store';

export async function POST(req: NextRequest) {
  const chData = await verifySignedToken<{
    challenge: string;
    expectedUserVerification?: 'preferred' | 'required';
    rpId?: string;
  }>(req.cookies.get(CHALLENGE_COOKIE_NAME)?.value);

  if (!chData?.challenge) {
    return NextResponse.json({ ok: false, error: '認証セッションの有効期限が切れました' }, { status: 400 });
  }

  try {
    const body = (await req.json()) as AuthenticationResponseJSON;
    const creds = await loadPasskeys();
    const matched = creds.find((c) => c.id === body.id);

    if (!matched) {
      // Explicit HTTP 404 so client can invoke PublicKeyCredential.signalUnknownCredential
      return NextResponse.json({ ok: false, error: 'このパスキーは登録されていません' }, { status: 404 });
    }

    const { rpId, origin } = getRpConfig(req);
    const verification = await verifyAuthenticationResponse({
      response: body,
      expectedChallenge: chData.challenge,
      expectedOrigin: origin,
      expectedRPID: chData.rpId || rpId,
      requireUserVerification: chData.expectedUserVerification === 'required',
      credential: {
        id: matched.id,
        publicKey: new Uint8Array(Buffer.from(matched.credentialPublicKey, 'base64url')),
        counter: matched.counter,
        transports: (matched.transports || []) as AuthenticatorTransport[],
      },
    });

    if (!verification.verified) {
      return NextResponse.json({ ok: false, error: 'パスキー認証に失敗しました' }, { status: 401 });
    }

    const updated = creds.map((c) =>
      c.id === matched.id
        ? { ...c, counter: verification.authenticationInfo.newCounter, lastUsedAt: Date.now() }
        : c
    );
    await savePasskeys(updated).catch(() => {});

    const sessionToken = await createSignedToken(
      { sub: PASSKEY_USER_NAME, method: 'passkey', credId: matched.id },
      SESSION_TTL_SEC
    );
    const res = NextResponse.json({ ok: true });
    res.cookies.delete(CHALLENGE_COOKIE_NAME);
    res.cookies.set(SESSION_COOKIE_NAME, sessionToken, {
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
