import { NextRequest, NextResponse } from 'next/server';
import { verifyAuthenticationResponse } from '@simplewebauthn/server';
import type { AuthenticationResponseJSON, AuthenticatorTransport } from '@simplewebauthn/server';
import {
  AUTH_CHALLENGE_COOKIE_NAME,
  createSignedToken,
  SESSION_COOKIE_NAME,
  SESSION_TTL_SEC,
  verifySignedToken,
} from '@/lib/passkey-session';
import { getRpConfig, loadPasskeys, PASSKEY_USER_NAME, savePasskeys } from '@/lib/passkey-store';

export async function POST(req: NextRequest) {
  try {
    const rawBody = (await req.json()) as {
      credential?: AuthenticationResponseJSON;
      challengeToken?: string;
    } & Partial<AuthenticationResponseJSON>;

    const credResponse = (rawBody.credential || rawBody) as AuthenticationResponseJSON;
    const tokenCandidate = rawBody.challengeToken || req.cookies.get(AUTH_CHALLENGE_COOKIE_NAME)?.value;
    const chData = await verifySignedToken<{
      challenge: string;
      expectedUserVerification?: 'preferred' | 'required';
      rpId?: string;
    }>(tokenCandidate);

    if (!chData?.challenge) {
      return NextResponse.json({ ok: false, error: '認証セッションの有効期限が切れました。もう一度お試しください。' }, { status: 400 });
    }

    const creds = await loadPasskeys();
    const matched = creds.find((c) => c.id === credResponse.id);

    if (!matched) {
      return NextResponse.json({ ok: false, error: 'このパスキーは未登録です。先にパスワードでログインして登録してください。' }, { status: 404 });
    }

    const normalizedResponse: AuthenticationResponseJSON = {
      id: credResponse.id,
      rawId: credResponse.rawId || credResponse.id,
      type: 'public-key',
      response: credResponse.response,
      clientExtensionResults: credResponse.clientExtensionResults || {},
      ...(credResponse.authenticatorAttachment ? { authenticatorAttachment: credResponse.authenticatorAttachment } : {}),
    };

    const { rpId, origin } = getRpConfig(req);
    const verification = await verifyAuthenticationResponse({
      response: normalizedResponse,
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
      return NextResponse.json({ ok: false, error: 'パスキーの検証に失敗しました' }, { status: 401 });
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
    res.cookies.delete(AUTH_CHALLENGE_COOKIE_NAME);
    res.cookies.set(SESSION_COOKIE_NAME, sessionToken, {
      httpOnly: true,
      sameSite: 'lax',
      secure: process.env.NODE_ENV === 'production',
      path: '/',
      maxAge: SESSION_TTL_SEC,
    });
    return res;
  } catch (e) {
    return NextResponse.json({ ok: false, error: `認証エラー: ${e instanceof Error ? e.message : String(e)}` }, { status: 400 });
  }
}
