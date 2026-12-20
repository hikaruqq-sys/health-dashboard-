import { NextRequest, NextResponse } from 'next/server';
import { fetchHealthDataRange, refreshAccessToken, getMockData } from '@/lib/healthplanet';
import { loadBodyMetricsCache, loadTanitaTokens, saveBodyMetricsCache, saveTanitaTokens } from '@/lib/store';

export async function GET(req: NextRequest) {
  const useMock =
    !process.env.HEALTHPLANET_CLIENT_ID ||
    process.env.HEALTHPLANET_CLIENT_ID === 'YOUR_CLIENT_ID';

  const days = parseInt(req.nextUrl.searchParams.get('days') ?? '90', 10) || 90;

  if (useMock) {
    return NextResponse.json({ data: getMockData(days), mock: true });
  }

  // Accept token from query param / cookie, or fall back to server-persisted tokens
  let accessToken =
    req.nextUrl.searchParams.get('access_token') ||
    req.cookies.get('hp_access_token')?.value;
  let refreshToken =
    req.nextUrl.searchParams.get('refresh_token') ||
    req.cookies.get('hp_refresh_token')?.value;

  if (!accessToken || !refreshToken) {
    const saved = await loadTanitaTokens().catch(() => null);
    if (saved) {
      if (!accessToken) accessToken = saved.accessToken;
      if (!refreshToken) refreshToken = saved.refreshToken;
    }
  }

  let refreshedTokens: { accessToken: string; refreshToken: string } | undefined;

  if (!accessToken && refreshToken) {
    try {
      const tokens = await refreshAccessToken(refreshToken);
      accessToken = tokens.access_token;
      refreshToken = tokens.refresh_token || refreshToken;
      refreshedTokens = { accessToken, refreshToken };
      await saveTanitaTokens({
        accessToken,
        refreshToken,
        updatedAt: new Date().toISOString(),
      }).catch(() => {});
    } catch {
      const cached = await loadBodyMetricsCache(days).catch(() => []);
      if (cached.length > 0) {
        return NextResponse.json({ data: cached, mock: false, stale: true, needsAuth: true });
      }
      return NextResponse.json({ error: 'auth_required' }, { status: 401 });
    }
  }

  if (!accessToken) {
    const cached = await loadBodyMetricsCache(days).catch(() => []);
    if (cached.length > 0) {
      return NextResponse.json({ data: cached, mock: false, stale: true, needsAuth: true });
    }
    return NextResponse.json({ error: 'auth_required' }, { status: 401 });
  }

  const to = new Date();
  const from = new Date();
  from.setDate(from.getDate() - days);

  try {
    const data = await fetchHealthDataRange(accessToken, from, to);
    await saveBodyMetricsCache(data).catch(() => {});
    return NextResponse.json({ data, mock: false, refreshedTokens });
  } catch (e) {
    // If access token expired, try refreshing once and retrying
    if (refreshToken) {
      try {
        const tokens = await refreshAccessToken(refreshToken);
        accessToken = tokens.access_token;
        refreshToken = tokens.refresh_token || refreshToken;
        refreshedTokens = { accessToken, refreshToken };
        await saveTanitaTokens({
          accessToken,
          refreshToken,
          updatedAt: new Date().toISOString(),
        }).catch(() => {});
        const data = await fetchHealthDataRange(accessToken, from, to);
        await saveBodyMetricsCache(data).catch(() => {});
        return NextResponse.json({ data, mock: false, refreshedTokens });
      } catch (refreshErr) {
        console.error('Health refresh+fetch error:', refreshErr);
      }
    }
    console.error('Health fetch error:', e);
    const cached = await loadBodyMetricsCache(days).catch(() => []);
    if (cached.length > 0) {
      return NextResponse.json({ data: cached, mock: false, stale: true, needsAuth: true });
    }
    return NextResponse.json({ error: 'fetch_failed', detail: String(e) }, { status: 500 });
  }
}
