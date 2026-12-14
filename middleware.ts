import { NextRequest, NextResponse } from "next/server";
import { SESSION_COOKIE_NAME, verifySignedToken } from "@/lib/passkey-session";

export const config = {
  matcher: [
    /*
     * Match all request paths except for the ones starting with:
     * - _next/static (static files)
     * - _next/image (image optimization files)
     * - favicon.ico (favicon file)
     */
    "/((?!_next/static|_next/image|favicon.ico).*)",
  ],
};

const BASIC_AUTH_USER = process.env.BASIC_AUTH_USER || "admin";
const BASIC_AUTH_PASS = process.env.BASIC_AUTH_PASS || "health2026";
const WIDGET_SECRET = process.env.WIDGET_SECRET || "0a0b42d75ffabbd9acd1e5fa2fe80df0";

export async function middleware(req: NextRequest) {
  const pathname = req.nextUrl.pathname;

  // 0. ログインページ・パスキー認証APIは除外
  if (pathname === "/login" || pathname.startsWith("/api/passkey/")) {
    return NextResponse.next();
  }

  // 1. TANITA OAuth callback, LINE Webhook (HMAC検証), Podcast公開RSS＆カバー画像は認証から除外
  if (
    pathname === "/api/auth/callback" ||
    pathname === "/api/line/webhook" ||
    pathname === "/api/podcast/rss.xml" ||
    pathname === "/podcast-cover.jpg"
  ) {
    return NextResponse.next();
  }

  // 1b. Vercel Cron からの /api/line/* 通知エンドポイント実行を許可
  if (
    pathname === "/api/line/notify-tasks" ||
    pathname === "/api/line/podcast-remind" ||
    pathname === "/api/line/habit-report" ||
    pathname === "/api/line/match-notify" ||
    pathname === "/api/line/doc-recommend"
  ) {
    const cronSecret = process.env.CRON_SECRET;
    const authHeader = req.headers.get("authorization");
    const ua = req.headers.get("user-agent") || "";
    const isVercelCron =
      Boolean(req.headers.get("x-vercel-cron")) ||
      ua.toLowerCase().includes("vercel-cron");
    const key = req.nextUrl.searchParams.get("key") || req.headers.get("x-api-key");
    if (
      isVercelCron ||
      key === WIDGET_SECRET ||
      authHeader === `Bearer ${WIDGET_SECRET}` ||
      (cronSecret && authHeader === `Bearer ${cronSecret}`)
    ) {
      return NextResponse.next();
    }
  }

  // 2. ウィジェット・食事同期・iPhone連携・Gmail連携・LINEからのCSVアップロード＆Podcast縦読みページはシークレットキーで認証通過可能
  if (
    pathname === "/api/widget" ||
    pathname === "/api/meals/sync" ||
    pathname === "/upload" ||
    pathname === "/podcast/read" ||
    pathname === "/habits" ||
    pathname === "/api/habits" ||
    pathname === "/api/habits/sync" ||
    pathname === "/api/podcast/latest" ||
    pathname === "/api/podcast/publish" ||
    pathname.startsWith("/api/iphone/") ||
    pathname.startsWith("/api/gmail/")
  ) {
    const key = req.nextUrl.searchParams.get("key") || req.headers.get("x-api-key");
    const authHeader = req.headers.get("authorization");
    const bearerToken = authHeader?.startsWith("Bearer ") ? authHeader.slice(7) : null;
    if (key === WIDGET_SECRET || bearerToken === WIDGET_SECRET) {
      return NextResponse.next();
    }
  }

  // 3. パスキー / セッションCookie認証チェック（Face ID / Touch ID ログイン）
  const sessionCookie = req.cookies.get(SESSION_COOKIE_NAME)?.value;
  if (sessionCookie) {
    const valid = await verifySignedToken(sessionCookie);
    if (valid) {
      return NextResponse.next();
    }
  }

  // 4. Basic認証チェック（API / 旧クライアント互換）
  const authHeader = req.headers.get("authorization");
  if (authHeader && authHeader.startsWith("Basic ")) {
    const authValue = authHeader.split(" ")[1];
    if (authValue) {
      try {
        const decoded = atob(authValue);
        const [user, ...pwdParts] = decoded.split(":");
        const pwd = pwdParts.join(":");
        if (user === BASIC_AUTH_USER && pwd === BASIC_AUTH_PASS) {
          return NextResponse.next();
        }
      } catch {
        // decode error
      }
    }
  }

  // ブラウザの画面遷移は /login（パスキー / Face ID対応）へリダイレクト
  const accept = req.headers.get("accept") || "";
  if (!pathname.startsWith("/api/") && accept.includes("text/html")) {
    const loginUrl = req.nextUrl.clone();
    loginUrl.pathname = "/login";
    loginUrl.search = `?next=${encodeURIComponent(pathname + req.nextUrl.search)}`;
    return NextResponse.redirect(loginUrl);
  }

  return new NextResponse("Unauthorized. Access to this health dashboard is restricted.", {
    status: 401,
    headers: {
      "WWW-Authenticate": 'Basic realm="Secure Health Dashboard"',
    },
  });
}
