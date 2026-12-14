'use client';

import { Suspense, useEffect, useRef, useState } from 'react';
import { useRouter, useSearchParams } from 'next/navigation';

interface PasskeyMeta {
  id: string;
  name: string;
  registeredAt: number;
  lastUsedAt?: number;
}

type PublicKeyCredentialWithModernAPIs = typeof PublicKeyCredential & {
  getClientCapabilities?: () => Promise<Record<string, boolean>>;
  parseCreationOptionsFromJSON?: (opts: unknown) => PublicKeyCredentialCreationOptions;
  parseRequestOptionsFromJSON?: (opts: unknown) => PublicKeyCredentialRequestOptions;
  signalUnknownCredential?: (opts: { rpId: string; credentialId: string }) => Promise<void>;
};

function LoginContent() {
  const router = useRouter();
  const searchParams = useSearchParams();
  const nextUrl = searchParams.get('next') || '/';

  const [username, setUsername] = useState('admin');
  const [password, setPassword] = useState('');
  const [statusMsg, setStatusMsg] = useState('');
  const [errorMsg, setErrorMsg] = useState('');
  const [busy, setBusy] = useState(false);

  const [authenticated, setAuthenticated] = useState(false);
  const [passkeys, setPasskeys] = useState<PasskeyMeta[]>([]);
  const [passkeyCount, setPasskeyCount] = useState(0);
  const [canCreatePasskey, setCanCreatePasskey] = useState(false);
  const [canConditionalGet, setCanConditionalGet] = useState(false);

  const abortRef = useRef<AbortController | null>(null);

  const refreshStatus = async () => {
    try {
      const res = await fetch('/api/passkey/status', { cache: 'no-store' });
      const d = await res.json();
      if (d?.ok) {
        setAuthenticated(Boolean(d.authenticated));
        setPasskeyCount(Number(d.passkeyCount || 0));
        setPasskeys(Array.isArray(d.passkeys) ? d.passkeys : []);
      }
    } catch {
      // ignore
    }
  };

  const startConditionalAutofill = async () => {
    const PKC = (typeof window !== 'undefined' ? window.PublicKeyCredential : undefined) as
      | PublicKeyCredentialWithModernAPIs
      | undefined;
    if (!PKC?.getClientCapabilities || !PKC?.parseRequestOptionsFromJSON) return;

    try {
      const caps = await PKC.getClientCapabilities();
      if (caps.conditionalGet !== true) return;

      abortRef.current?.abort();
      const ctrl = new AbortController();
      abortRef.current = ctrl;

      const optRes = await fetch('/api/passkey/auth/options', { method: 'POST' });
      if (!optRes.ok) return;
      const optJson = await optRes.json();
      const publicKey = PKC.parseRequestOptionsFromJSON(optJson);

      const cred = (await navigator.credentials.get({
        publicKey,
        signal: ctrl.signal,
        mediation: 'conditional',
      })) as (PublicKeyCredential & { toJSON?: () => { id: string } }) | null;

      if (!cred) return;
      const encoded = typeof cred.toJSON === 'function' ? cred.toJSON() : { id: cred.id };
      const verifyRes = await fetch('/api/passkey/auth/verify', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(encoded),
      });
      if (verifyRes.ok) {
        router.replace(nextUrl);
        router.refresh();
      } else if (verifyRes.status === 404 && PKC.signalUnknownCredential && publicKey.rpId) {
        await PKC.signalUnknownCredential({
          rpId: publicKey.rpId,
          credentialId: encoded.id,
        }).catch(() => {});
      }
    } catch (err) {
      const name = (err as { name?: string })?.name;
      if (name === 'NotAllowedError' || name === 'AbortError') return;
    }
  };

  useEffect(() => {
    let active = true;
    (async () => {
      await import('webauthn-polyfills').catch(() => {});
      await refreshStatus();
      if (!active) return;

      const PKC = window.PublicKeyCredential as PublicKeyCredentialWithModernAPIs | undefined;
      if (PKC?.getClientCapabilities) {
        try {
          const caps = await PKC.getClientCapabilities();
          const hasPlatform = Boolean(caps.passkeyPlatformAuthenticator || caps.userVerifyingPlatformAuthenticator);
          const hasConditional = Boolean(caps.conditionalGet);
          setCanCreatePasskey(hasPlatform && hasConditional);
          setCanConditionalGet(hasConditional);
          if (hasConditional) {
            void startConditionalAutofill();
          }
        } catch {
          setCanCreatePasskey(false);
        }
      }
    })();
    return () => {
      active = false;
      abortRef.current?.abort();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const handlePasskeyLogin = async () => {
    setErrorMsg('');
    setStatusMsg('');
    const PKC = window.PublicKeyCredential as PublicKeyCredentialWithModernAPIs | undefined;
    if (!PKC?.parseRequestOptionsFromJSON) {
      setErrorMsg('このブラウザはパスキーに対応していません。下のパスワードでログインしてください。');
      return;
    }

    abortRef.current?.abort();
    const ctrl = new AbortController();
    abortRef.current = ctrl;
    setBusy(true);

    try {
      const optRes = await fetch('/api/passkey/auth/options', { method: 'POST' });
      if (!optRes.ok) {
        setErrorMsg('認証オプションの取得に失敗しました');
        return;
      }
      const optJson = await optRes.json();
      const publicKey = PKC.parseRequestOptionsFromJSON(optJson);

      let cred: (PublicKeyCredential & { toJSON?: () => { id: string } }) | null = null;
      try {
        cred = (await navigator.credentials.get({
          publicKey,
          signal: ctrl.signal,
        })) as (PublicKeyCredential & { toJSON?: () => { id: string } }) | null;
      } catch (err) {
        const name = (err as { name?: string })?.name;
        if (name === 'NotAllowedError' || name === 'AbortError') {
          if (canConditionalGet) void startConditionalAutofill();
          return;
        }
        setErrorMsg(`パスキー認証エラー: ${String(err)}`);
        return;
      }

      if (!cred) return;
      const encoded = typeof cred.toJSON === 'function' ? cred.toJSON() : { id: cred.id };
      try {
        const verifyRes = await fetch('/api/passkey/auth/verify', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(encoded),
        });
        if (verifyRes.ok) {
          setStatusMsg('✅ Face ID / Touch ID で認証しました！移動中...');
          router.replace(nextUrl);
          router.refresh();
          return;
        }
        if (verifyRes.status === 404) {
          setErrorMsg('このパスキーは未登録です。初回は下のパスワードでログインして登録してください。');
          if (PKC.signalUnknownCredential && publicKey.rpId) {
            await PKC.signalUnknownCredential({
              rpId: publicKey.rpId,
              credentialId: encoded.id,
            }).catch(() => {});
          }
          return;
        }
        const errData = await verifyRes.json().catch(() => ({}));
        setErrorMsg(errData.error || 'パスキー認証に失敗しました');
      } catch (serverErr) {
        setErrorMsg(`通信エラー: ${String(serverErr)}`);
      }
    } finally {
      setBusy(false);
    }
  };

  const handlePasswordLogin = async (e: React.FormEvent) => {
    e.preventDefault();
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
      if (Number(d.passkeyCount || 0) > 0 || !canCreatePasskey) {
        router.replace(nextUrl);
        router.refresh();
      } else {
        setStatusMsg('✅ ログイン成功！下のボタンでFace ID / Touch ID（パスキー）を登録すると次回からワンタップで入れます。');
      }
    } catch (err) {
      setErrorMsg(`通信エラー: ${String(err)}`);
    } finally {
      setBusy(false);
    }
  };

  const handleRegisterPasskey = async () => {
    setErrorMsg('');
    setStatusMsg('');
    const PKC = window.PublicKeyCredential as PublicKeyCredentialWithModernAPIs | undefined;
    if (!PKC?.parseCreationOptionsFromJSON) {
      setErrorMsg('このブラウザはパスキー登録に対応していません。');
      return;
    }

    setBusy(true);
    try {
      const optRes = await fetch('/api/passkey/register/options', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ promotion: true }),
      });
      if (!optRes.ok) {
        setErrorMsg('登録オプションの取得に失敗しました');
        return;
      }
      const optJson = await optRes.json();
      const publicKey = PKC.parseCreationOptionsFromJSON(optJson);

      let cred: (PublicKeyCredential & { toJSON?: () => { id: string } }) | null = null;
      try {
        cred = (await navigator.credentials.create({ publicKey })) as
          | (PublicKeyCredential & { toJSON?: () => { id: string } })
          | null;
      } catch (err) {
        const name = (err as { name?: string })?.name;
        if (name === 'InvalidStateError') {
          setStatusMsg('ℹ️ この端末のパスキーはすでに登録済みです！');
          return;
        }
        if (name === 'NotAllowedError' || name === 'AbortError') {
          return;
        }
        setErrorMsg(`登録エラー: ${String(err)}`);
        return;
      }

      if (!cred) return;
      const encoded = typeof cred.toJSON === 'function' ? cred.toJSON() : { id: cred.id };
      try {
        const verifyRes = await fetch('/api/passkey/register/verify', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(encoded),
        });
        if (!verifyRes.ok) {
          const errData = await verifyRes.json().catch(() => ({}));
          setErrorMsg(errData.error || 'パスキーの保存に失敗しました');
          if (PKC.signalUnknownCredential && publicKey.rp?.id) {
            await PKC.signalUnknownCredential({
              rpId: publicKey.rp.id,
              credentialId: encoded.id,
            }).catch(() => {});
          }
          return;
        }
        setStatusMsg('🎉 Face ID / Touch ID（パスキー）を登録しました！次回からパスワード不要でログインできます。');
        await refreshStatus();
      } catch (serverErr) {
        setErrorMsg(`通信エラー: ${String(serverErr)}`);
        if (PKC.signalUnknownCredential && publicKey.rp?.id) {
          await PKC.signalUnknownCredential({
            rpId: publicKey.rp.id,
            credentialId: encoded.id,
          }).catch(() => {});
        }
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
            Life Hub ログイン
          </h1>
          <p className="text-xs text-[#b8aa98]">
            Face ID / Touch ID（パスキー）またはパスワードで認証
          </p>
        </div>

        {errorMsg && (
          <div className="rounded-xl border border-rose-500/40 bg-rose-950/40 px-3 py-2 text-xs text-rose-200">
            ⚠️ {errorMsg}
          </div>
        )}
        {statusMsg && (
          <div className="rounded-xl border border-emerald-500/40 bg-emerald-950/40 px-3 py-2 text-xs text-emerald-200">
            {statusMsg}
          </div>
        )}

        {authenticated ? (
          <div className="space-y-4">
            <div className="rounded-xl border border-[#3a3228] bg-[#1a1612] p-4 space-y-3">
              <div className="text-xs font-bold text-[#d9a84e]">
                🔐 パスキー（Face ID / Touch ID）設定
              </div>
              <p className="text-xs text-[#b8aa98]">
                登録済みパスキー: <strong className="text-[#f5ede0]">{passkeyCount}件</strong>
              </p>
              {passkeys.length > 0 && (
                <ul className="space-y-1 text-[11px] text-[#a99b88]">
                  {passkeys.map((p) => (
                    <li key={p.id}>
                      ・{p.name}（{new Date(p.registeredAt).toLocaleDateString('ja-JP')}登録）
                    </li>
                  ))}
                </ul>
              )}
              <button
                type="button"
                disabled={busy || !canCreatePasskey}
                onClick={handleRegisterPasskey}
                className="w-full rounded-xl bg-[#d9a84e] px-4 py-3 text-sm font-black text-[#1a1612] hover:bg-[#e5b860] disabled:opacity-40"
              >
                {busy ? '登録中...' : '🔐 この端末のFace ID / Touch IDを登録'}
              </button>
              {!canCreatePasskey && (
                <p className="text-[11px] text-[#a99b88]">
                  ※ このブラウザはパスキー作成に非対応です（iPhone Safari / Mac Chrome・Safari推奨）。
                </p>
              )}
            </div>

            <button
              type="button"
              onClick={() => {
                router.replace(nextUrl);
                router.refresh();
              }}
              className="w-full rounded-xl border border-[#4a4035] bg-[#2e2822] px-4 py-2.5 text-sm font-bold text-[#f5ede0] hover:bg-[#3a3228]"
            >
              Life Hub を開く →
            </button>
          </div>
        ) : (
          <div className="space-y-5">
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
              <span className="mx-3 text-[11px] text-[#8a7c6b]">初回・パスキー未登録の方</span>
              <div className="flex-grow border-t border-[#3a3228]" />
            </div>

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
                  className="w-full rounded-xl border border-[#4a4035] bg-[#1a1612] px-3 py-2.5 text-sm text-[#f5ede0] focus:border-[#d9a84e] focus:outline-none"
                />
              </div>
              <button
                type="submit"
                disabled={busy}
                className="w-full rounded-xl border border-[#4a4035] bg-[#2e2822] px-4 py-2.5 text-sm font-bold text-[#f5ede0] hover:bg-[#3a3228] disabled:opacity-50"
              >
                パスワードでログイン（ログイン後にパスキー登録可）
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
