import { NextRequest, NextResponse } from "next/server";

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

export function middleware(req: NextRequest) {
  const pathname = req.nextUrl.pathname;

  // 1. TANITA OAuth callback, LINE Webhook (HMAC検証), Podcast公開RSS＆カバー画像はBasic認証から除外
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
    pathname === "/api/line/match-notify"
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

  // 3. Basic認証チェック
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

  return new NextResponse("Unauthorized. Access to this health dashboard is restricted.", {
    status: 401,
    headers: {
      "WWW-Authenticate": 'Basic realm="Secure Health Dashboard"',
    },
  });
}
