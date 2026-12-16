'use client';

import { Suspense, useCallback, useEffect, useRef, useState } from 'react';
import { useRouter, useSearchParams } from 'next/navigation';

interface PasskeyMeta {
  id: string;
  name: string;
  registeredAt: number;
  lastUsedAt?: number;
}

type PublicKeyCredentialWithModernAPIs = typeof PublicKeyCredential & {
  getClientCapabilities?: () => Promise<Record<string, boolean>>;
  parseCreationOptionsFromJSON?: (opts: Record<string, unknown>) => PublicKeyCredentialCreationOptions;
  parseRequestOptionsFromJSON?: (opts: Record<string, unknown>) => PublicKeyCredentialRequestOptions;
  signalUnknownCredential?: (opts: { rpId: string; credentialId: string }) => Promise<void>;
};

function b64UrlToUint8Array(b64u: string): Uint8Array<ArrayBuffer> {
  const pad = '='.repeat((4 - (b64u.length % 4)) % 4);
  const b64 = (b64u + pad).replace(/-/g, '+').replace(/_/g, '/');
  const bin = atob(b64);
  const buf = new ArrayBuffer(bin.length);
  const out = new Uint8Array(buf);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}

function bufToB64Url(buf: ArrayBuffer | ArrayBufferView | null | undefined): string {
  if (!buf) return '';
  const bytes =
    buf instanceof ArrayBuffer
      ? new Uint8Array(buf)
      : new Uint8Array(buf.buffer, buf.byteOffset, buf.byteLength);
  let bin = '';
  for (let i = 0; i < bytes.length; i++) bin += String.fromCharCode(bytes[i]);
  return btoa(bin).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

function parseCreationOptionsSafe(optJson: Record<string, unknown>): PublicKeyCredentialCreationOptions {
  const PKC = window.PublicKeyCredential as PublicKeyCredentialWithModernAPIs | undefined;
  if (PKC?.parseCreationOptionsFromJSON) {
    try {
      return PKC.parseCreationOptionsFromJSON(optJson);
    } catch {
      // fallback below
    }
  }
  const user = optJson.user as { id: string; name: string; displayName: string };
  const exclude = (optJson.excludeCredentials as { id: string; type: 'public-key'; transports?: AuthenticatorTransport[] }[] | undefined) || [];
  return {
    ...(optJson as unknown as PublicKeyCredentialCreationOptions),
    challenge: b64UrlToUint8Array(String(optJson.challenge)),
    user: {
      ...user,
      id: b64UrlToUint8Array(user.id),
    },
    excludeCredentials: exclude.map((c) => ({
      type: 'public-key' as const,
      id: b64UrlToUint8Array(c.id),
      ...(c.transports ? { transports: c.transports } : {}),
    })),
  };
}

function parseRequestOptionsSafe(optJson: Record<string, unknown>): PublicKeyCredentialRequestOptions {
  const PKC = window.PublicKeyCredential as PublicKeyCredentialWithModernAPIs | undefined;
  if (PKC?.parseRequestOptionsFromJSON) {
    try {
      return PKC.parseRequestOptionsFromJSON(optJson);
    } catch {
      // fallback below
    }
  }
  const allow = (optJson.allowCredentials as { id: string; type: 'public-key'; transports?: AuthenticatorTransport[] }[] | undefined) || [];
  return {
    ...(optJson as unknown as PublicKeyCredentialRequestOptions),
    challenge: b64UrlToUint8Array(String(optJson.challenge)),
    allowCredentials: allow.map((c) => ({
      type: 'public-key' as const,
      id: b64UrlToUint8Array(c.id),
      ...(c.transports ? { transports: c.transports } : {}),
    })),
  };
}

function serializeCredentialSafe(cred: PublicKeyCredential): Record<string, unknown> {
  const withJson = cred as PublicKeyCredential & { toJSON?: () => Record<string, unknown> };
  if (typeof withJson.toJSON === 'function') {
    try {
      return withJson.toJSON();
    } catch {
      // fallback below
    }
  }
  const resp = cred.response;
  if ('attestationObject' in resp) {
    const att = resp as AuthenticatorAttestationResponse;
    return {
      id: cred.id,
      rawId: bufToB64Url(cred.rawId),
      type: cred.type,
      authenticatorAttachment: cred.authenticatorAttachment || undefined,
      clientExtensionResults: cred.getClientExtensionResults?.() || {},
      response: {
        clientDataJSON: bufToB64Url(att.clientDataJSON),
        attestationObject: bufToB64Url(att.attestationObject),
        transports: typeof att.getTransports === 'function' ? att.getTransports() : ['internal'],
      },
    };
  }
  const ass = resp as AuthenticatorAssertionResponse;
  return {
    id: cred.id,
    rawId: bufToB64Url(cred.rawId),
    type: cred.type,
    authenticatorAttachment: cred.authenticatorAttachment || undefined,
    clientExtensionResults: cred.getClientExtensionResults?.() || {},
    response: {
      clientDataJSON: bufToB64Url(ass.clientDataJSON),
      authenticatorData: bufToB64Url(ass.authenticatorData),
      signature: bufToB64Url(ass.signature),
      ...(ass.userHandle ? { userHandle: bufToB64Url(ass.userHandle) } : {}),
    },
  };
}

function LoginContent() {
  const router = useRouter();
  const searchParams = useSearchParams();
  const nextUrl = searchParams.get('next') || '/';
  const forceSetup = searchParams.get('setup') === '1';

  const [username, setUsername] = useState('admin');
  const [password, setPassword] = useState('');
  const [statusMsg, setStatusMsg] = useState('');
  const [errorMsg, setErrorMsg] = useState('');
  const [busy, setBusy] = useState(false);

  const [authenticated, setAuthenticated] = useState(false);
  const [passkeys, setPasskeys] = useState<PasskeyMeta[]>([]);
  const [passkeyCount, setPasskeyCount] = useState(0);
  const [webauthnSupported, setWebauthnSupported] = useState(true);
  const [regReady, setRegReady] = useState(false);

  const abortRef = useRef<AbortController | null>(null);
  const prefetchedRegRef = useRef<{
    publicKey: PublicKeyCredentialCreationOptions;
    challengeToken: string;
    rpId: string;
  } | null>(null);
  const prefetchedAuthRef = useRef<{
    publicKey: PublicKeyCredentialRequestOptions;
    challengeToken: string;
    rpId: string;
  } | null>(null);

  const abortPendingWebAuthn = () => {
    if (abortRef.current) {
      try {
        abortRef.current.abort();
      } catch {
        // ignore
      }
      abortRef.current = null;
    }
  };

  const prepareRegistrationOptions = useCallback(async () => {
    if (typeof window === 'undefined' || !window.PublicKeyCredential) return null;
    try {
      const optRes = await fetch('/api/passkey/register/options', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ promotion: true }),
        cache: 'no-store',
      });
      if (!optRes.ok) return null;
      const data = await optRes.json();
      const rawOpts = (data.options || data) as Record<string, unknown>;
      const challengeToken = String(data.challengeToken || '');
      const publicKey = parseCreationOptionsSafe(rawOpts);
      const rpId = String((rawOpts.rp as { id?: string } | undefined)?.id || '');
      const prepared = { publicKey, challengeToken, rpId };
      prefetchedRegRef.current = prepared;
      setRegReady(true);
      return prepared;
    } catch {
      return null;
    }
  }, []);

  const prepareAuthOptions = useCallback(async () => {
    if (typeof window === 'undefined' || !window.PublicKeyCredential) return null;
    try {
      const optRes = await fetch('/api/passkey/auth/options', {
        method: 'POST',
        cache: 'no-store',
      });
      if (!optRes.ok) return null;
      const data = await optRes.json();
      const rawOpts = (data.options || data) as Record<string, unknown>;
      const challengeToken = String(data.challengeToken || '');
      const publicKey = parseRequestOptionsSafe(rawOpts);
      const rpId = String(rawOpts.rpId || '');
      const prepared = { publicKey, challengeToken, rpId };
      prefetchedAuthRef.current = prepared;
      return prepared;
    } catch {
      return null;
    }
  }, []);

  const refreshStatus = useCallback(async () => {
    try {
      const res = await fetch('/api/passkey/status', { cache: 'no-store' });
      const d = await res.json();
      if (d?.ok) {
        const isAuth = Boolean(d.authenticated);
        const cnt = Number(d.passkeyCount || 0);
        setAuthenticated(isAuth);
        setPasskeyCount(cnt);
        setPasskeys(Array.isArray(d.passkeys) ? d.passkeys : []);
        return { authenticated: isAuth, passkeyCount: cnt };
      }
    } catch {
      // ignore
    }
    return { authenticated: false, passkeyCount: 0 };
  }, []);

  useEffect(() => {
    let active = true;
    (async () => {
      if (typeof window === 'undefined' || !window.PublicKeyCredential) {
        setWebauthnSupported(false);
        return;
      }
      setWebauthnSupported(true);
      await import('webauthn-polyfills').catch(() => {});

      const st = await refreshStatus();
      if (!active) return;

      if (st.authenticated) {
        await prepareRegistrationOptions();
      } else if (st.passkeyCount > 0) {
        await prepareAuthOptions();
      }
    })();
    return () => {
      active = false;
      abortPendingWebAuthn();
    };
  }, [prepareAuthOptions, prepareRegistrationOptions, refreshStatus]);

  const handlePasskeyLogin = async () => {
    setErrorMsg('');
    setStatusMsg('');
    if (!window.PublicKeyCredential) {
      setErrorMsg('このブラウザはパスキーに対応していません。下のパスワードでログインしてください。');
      return;
    }

    abortPendingWebAuthn();
    const ctrl = new AbortController();
    abortRef.current = ctrl;
    setBusy(true);

    try {
      // Use pre-fetched options synchronously inside user gesture whenever available (critical for iOS/macOS Safari)
      const prepared = prefetchedAuthRef.current || (await prepareAuthOptions());
      prefetchedAuthRef.current = null;
      if (!prepared) {
        setErrorMsg('認証オプションの取得に失敗しました。通信状況を確認してください。');
        return;
      }

      let cred: PublicKeyCredential | null = null;
      const getCtrl = new AbortController();
      const getTimer = setTimeout(() => getCtrl.abort(), 20000);
      try {
        cred = (await navigator.credentials.get({
          publicKey: prepared.publicKey,
          signal: getCtrl.signal,
        })) as PublicKeyCredential | null;
      } catch (err) {
        clearTimeout(getTimer);
        const name = (err as { name?: string })?.name;
        void prepareAuthOptions();
        if (name === 'AbortError') {
          setErrorMsg('認証がタイムアウトしました。IDE内ブラウザではなく、MacのSafari/ChromeまたはiPhone Safariで開いてお試しください。');
          return;
        }
        if (name === 'NotAllowedError') {
          setErrorMsg('パスキー認証がキャンセルされたか、この端末にパスキーが見つかりませんでした。未登録の場合は下のパスワードでログインしてください。');
          return;
        }
        setErrorMsg(`パスキー認証エラー: ${err instanceof Error ? err.message : String(err)}`);
        return;
      }
      clearTimeout(getTimer);

      if (!cred) return;
      const encoded = serializeCredentialSafe(cred);
      const PKC = window.PublicKeyCredential as PublicKeyCredentialWithModernAPIs;

      const verifyRes = await fetch('/api/passkey/auth/verify', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          credential: encoded,
          challengeToken: prepared.challengeToken,
        }),
      });
      if (verifyRes.ok) {
        setStatusMsg('✅ Face ID / Touch ID で認証しました！移動中...');
        router.replace(nextUrl);
        router.refresh();
        return;
      }
      if (verifyRes.status === 404) {
        setErrorMsg('このパスキーは未登録です。初回は下のパスワードでログインして登録してください。');
        if (PKC.signalUnknownCredential && prepared.rpId && typeof encoded.id === 'string') {
          await PKC.signalUnknownCredential({
            rpId: prepared.rpId,
            credentialId: encoded.id,
          }).catch(() => {});
        }
        void prepareAuthOptions();
        return;
      }
      const errData = await verifyRes.json().catch(() => ({}));
      setErrorMsg(errData.error || 'パスキー認証に失敗しました');
      void prepareAuthOptions();
    } catch (serverErr) {
      setErrorMsg(`通信エラー: ${String(serverErr)}`);
    } finally {
      setBusy(false);
    }
  };

  const handlePasswordLogin = async (e: React.FormEvent) => {
    e.preventDefault();
    abortPendingWebAuthn();
    setErrorMsg('');
    setStatusMsg('');
    setBusy(true);
    try {
      const res = await fetch('/api/passkey/password-login', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ username, password }),
      });
      const d = await res.json();
      if (!res.ok || !d.ok) {
        setErrorMsg(d.error || 'IDまたはパスワードが違います');
        return;
      }
      setAuthenticated(true);
      await refreshStatus();
      await prepareRegistrationOptions();

      if (!forceSetup && Number(d.passkeyCount || 0) > 0 && !webauthnSupported) {
        router.replace(nextUrl);
        router.refresh();
      } else if (!forceSetup && Number(d.passkeyCount || 0) > 0) {
        setStatusMsg('✅ ログインしました！この端末のFace ID / Touch IDも追加登録できます（登録済みの場合は「開く」へ）。');
      } else {
        setStatusMsg('✅ ログイン成功！下の金色ボタンを押して Face ID / Touch ID（パスキー）を登録してください。');
      }
    } catch (err) {
      setErrorMsg(`通信エラー: ${String(err)}`);
    } finally {
      setBusy(false);
    }
  };

  const handleRegisterPasskey = async () => {
    abortPendingWebAuthn();
    setErrorMsg('');
    setStatusMsg('');

    if (!window.PublicKeyCredential) {
      setErrorMsg('このブラウザはパスキーに対応していません（iPhone Safari または Mac Safari / Chrome で開いてください）。');
      return;
    }

    setBusy(true);
    try {
      // Use pre-fetched creation options so navigator.credentials.create() runs immediately inside the tap gesture!
      const prepared = prefetchedRegRef.current || (await prepareRegistrationOptions());
      prefetchedRegRef.current = null;
      setRegReady(false);

      if (!prepared) {
        setErrorMsg('登録オプションの取得に失敗しました。ページを再読み込みしてお試しください。');
        return;
      }

      let cred: PublicKeyCredential | null = null;
      const createCtrl = new AbortController();
      const createTimer = setTimeout(() => createCtrl.abort(), 20000);
      try {
        cred = (await navigator.credentials.create({
          publicKey: prepared.publicKey,
          signal: createCtrl.signal,
        })) as PublicKeyCredential | null;
      } catch (err) {
        clearTimeout(createTimer);
        const name = (err as { name?: string })?.name;
        void prepareRegistrationOptions();
        if (name === 'InvalidStateError') {
          setStatusMsg('ℹ️ この端末・アカウントのパスキーはすでに登録済みです！そのままお使いいただけます。');
          return;
        }
        if (name === 'AbortError') {
          setErrorMsg('この画面（アプリ内ブラウザ等）では Face ID / Touch ID ダイアログを起動できませんでした。Macの Safari / Chrome または iPhone Safari でこのURLを開いて登録してください。');
          return;
        }
        if (name === 'NotAllowedError') {
          setErrorMsg('Face ID / Touch ID の認証がキャンセルまたはタイムアウトしました。もう一度ボタンを押して許可してください。（※Safari / Chrome で開いてください）');
          return;
        }
        if (name === 'SecurityError') {
          setErrorMsg(`ドメイン設定エラー (SecurityError): 正規URLからアクセスしてください。(${err instanceof Error ? err.message : ''})`);
          return;
        }
        setErrorMsg(`パスキー作成エラー (${name || 'Error'}): ${err instanceof Error ? err.message : String(err)}`);
        return;
      }
      clearTimeout(createTimer);

      if (!cred) {
        void prepareRegistrationOptions();
        setErrorMsg('パスキーが作成されませんでした。もう一度お試しください。');
        return;
      }

      const encoded = serializeCredentialSafe(cred);
      const PKC = window.PublicKeyCredential as PublicKeyCredentialWithModernAPIs;

      try {
        const verifyRes = await fetch('/api/passkey/register/verify', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            credential: encoded,
            challengeToken: prepared.challengeToken,
          }),
        });
        const verifyJson = await verifyRes.json().catch(() => ({}));
        if (!verifyRes.ok || !verifyJson.ok) {
          setErrorMsg(verifyJson.error || 'パスキーのサーバー保存に失敗しました');
          if (PKC.signalUnknownCredential && prepared.rpId && typeof encoded.id === 'string') {
            await PKC.signalUnknownCredential({
              rpId: prepared.rpId,
              credentialId: encoded.id,
            }).catch(() => {});
          }
          void prepareRegistrationOptions();
          return;
        }
        setStatusMsg('🎉 Face ID / Touch ID（パスキー）の登録が完了しました！次回からワンタップでログインできます。');
        await refreshStatus();
        void prepareRegistrationOptions();
      } catch (serverErr) {
        setErrorMsg(`保存通信エラー: ${String(serverErr)}`);
        if (PKC.signalUnknownCredential && prepared.rpId && typeof encoded.id === 'string') {
          await PKC.signalUnknownCredential({
            rpId: prepared.rpId,
            credentialId: encoded.id,
          }).catch(() => {});
        }
        void prepareRegistrationOptions();
      }
    } finally {
      setBusy(false);
    }
  };

  return (
    <main className="min-h-screen bg-[#1a1612] text-[#f5ede0] flex items-center justify-center p-4">
      <div className="w-full max-w-md rounded-2xl border border-[#3a3228] bg-[#241f1a] p-6 shadow-2xl space-y-5">
        <div className="text-center space-y-1">
          <div className="text-3xl">🌿</div>
          <h1 id="signin-heading" className="text-xl font-black text-[#d9a84e]">
            Life Hub ログイン・パスキー設定
          </h1>
          <p className="text-xs text-[#b8aa98]">
            Face ID / Touch ID（パスキー）またはパスワードで認証
          </p>
        </div>

        {errorMsg && (
          <div className="rounded-xl border border-rose-500/40 bg-rose-950/40 px-3 py-2.5 text-xs text-rose-200 leading-relaxed">
            ⚠️ {errorMsg}
          </div>
        )}
        {statusMsg && (
          <div className="rounded-xl border border-emerald-500/40 bg-emerald-950/40 px-3 py-2.5 text-xs text-emerald-200 leading-relaxed">
            {statusMsg}
          </div>
        )}

        {authenticated ? (
          <div className="space-y-4">
            <div className="rounded-xl border border-[#3a3228] bg-[#1a1612] p-4 space-y-3">
              <div className="flex items-center justify-between">
                <div className="text-xs font-bold text-[#d9a84e]">
                  🔐 パスキー（Face ID / Touch ID）登録
                </div>
                <span className="rounded-full bg-emerald-500/15 px-2 py-0.5 text-[10px] font-bold text-emerald-300">
                  ログイン済
                </span>
              </div>
              <p className="text-xs text-[#b8aa98]">
                登録済みパスキー: <strong className="text-[#f5ede0]">{passkeyCount}件</strong>
              </p>
              {passkeys.length > 0 && (
                <ul className="space-y-1 text-[11px] text-[#a99b88]">
                  {passkeys.map((p) => (
                    <li key={p.id}>
                      ✅ {p.name}（{new Date(p.registeredAt).toLocaleDateString('ja-JP')}登録）
                    </li>
                  ))}
                </ul>
              )}
              <button
                type="button"
                disabled={busy || !webauthnSupported}
                onClick={handleRegisterPasskey}
                className="w-full rounded-xl bg-[#d9a84e] px-4 py-3.5 text-sm font-black text-[#1a1612] shadow-lg hover:bg-[#e5b860] disabled:opacity-40"
              >
                {busy
                  ? 'Face ID / Touch ID を確認中...'
                  : regReady
                  ? '🔐 この端末のFace ID / Touch IDを登録する'
                  : '🔐 パスキーを登録する（準備中...タップ可）'}
              </button>
              {!webauthnSupported && (
                <p className="text-[11px] text-rose-300">
                  ※ このブラウザはパスキーに非対応です。iPhone の Safari または Mac の Safari / Chrome で開いてください。
                </p>
              )}
            </div>

            <button
              type="button"
              onClick={() => {
                router.replace(nextUrl);
                router.refresh();
              }}
              className="w-full rounded-xl border border-[#4a4035] bg-[#2e2822] px-4 py-3 text-sm font-bold text-[#f5ede0] hover:bg-[#3a3228]"
            >
              Life Hub を開く →
            </button>
          </div>
        ) : (
          <div className="space-y-5">
            {passkeyCount > 0 ? (
              <>
                <button
                  type="button"
                  disabled={busy}
                  onClick={handlePasskeyLogin}
                  className="w-full rounded-xl bg-[#d9a84e] px-4 py-3.5 text-sm font-black text-[#1a1612] shadow-lg hover:bg-[#e5b860] disabled:opacity-50"
                >
                  {busy ? '認証中...' : '🔑 Face ID / Touch ID（パスキー）でログイン'}
                </button>

                <div className="relative flex items-center py-1">
                  <div className="flex-grow border-t border-[#3a3228]" />
                  <span className="mx-3 text-[11px] text-[#8a7c6b]">またはパスワードでログイン</span>
                  <div className="flex-grow border-t border-[#3a3228]" />
                </div>
              </>
            ) : (
              <div className="rounded-xl border border-[#d9a84e]/30 bg-[#1a1612] px-3.5 py-2.5 text-xs text-[#e5dac8] leading-relaxed">
                💡 <strong>初回パスキー登録</strong>：まず下のID・パスワードで1回ログインすると、次の画面で <strong>Face ID / Touch ID</strong> を登録できます。
              </div>
            )}

            <form onSubmit={handlePasswordLogin} className="space-y-3">
              <div>
                <label htmlFor="username" className="block text-xs font-bold text-[#b8aa98] mb-1">
                  ユーザーID
                </label>
                <input
                  id="username"
                  name="username"
                  type="text"
                  value={username}
                  onChange={(e) => setUsername(e.target.value)}
                  autoComplete="username webauthn"
                  autoFocus
                  aria-describedby="signin-heading"
                  className="w-full rounded-xl border border-[#4a4035] bg-[#1a1612] px-3 py-2.5 text-sm text-[#f5ede0] focus:border-[#d9a84e] focus:outline-none"
                />
              </div>
              <div>
                <label htmlFor="password" className="block text-xs font-bold text-[#b8aa98] mb-1">
                  パスワード
                </label>
                <input
                  id="password"
                  name="password"
                  type="password"
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  autoComplete="current-password"
                  placeholder="いつものログインパスワード"
                  className="w-full rounded-xl border border-[#4a4035] bg-[#1a1612] px-3 py-2.5 text-sm text-[#f5ede0] focus:border-[#d9a84e] focus:outline-none"
                />
              </div>
              <button
                type="submit"
                disabled={busy}
                className={`w-full rounded-xl px-4 py-3 text-sm font-black disabled:opacity-50 ${
                  passkeyCount === 0
                    ? 'bg-[#d9a84e] text-[#1a1612] hover:bg-[#e5b860]'
                    : 'border border-[#4a4035] bg-[#2e2822] text-[#f5ede0] hover:bg-[#3a3228]'
                }`}
              >
                {passkeyCount === 0 ? 'ログインしてパスキー登録画面へ進む →' : 'パスワードでログイン'}
              </button>
            </form>
          </div>
        )}
      </div>
    </main>
  );
}

export default function LoginPage() {
  return (
    <Suspense fallback={<div className="min-h-screen bg-[#1a1612]" />}>
      <LoginContent />
    </Suspense>
  );
}
