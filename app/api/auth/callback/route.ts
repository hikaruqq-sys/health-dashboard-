import { NextRequest, NextResponse } from 'next/server';
import { exchangeCodeForToken } from '@/lib/healthplanet';
import { saveTanitaTokens } from '@/lib/store';

export async function GET(req: NextRequest) {
  const code = req.nextUrl.searchParams.get('code');
  const error = req.nextUrl.searchParams.get('error');

  if (error) {
    return NextResponse.redirect(new URL(`/?tab=health&error=${error}`, req.url));
  }
  if (!code) {
    return NextResponse.redirect(new URL('/?tab=health&error=no_code', req.url));
  }

  try {
    const tokens = await exchangeCodeForToken(code);
    await saveTanitaTokens({
      accessToken: tokens.access_token,
      refreshToken: tokens.refresh_token,
      updatedAt: new Date().toISOString(),
    }).catch((err) => {
      console.warn('Failed to persist Tanita tokens to server store:', err);
    });
    // Pass tokens via URL params so frontend can also store in localStorage
    // (Safari ITP blocks cookies set during cross-site redirects)
    const redirectUrl = new URL('/', req.url);
    redirectUrl.searchParams.set('tab', 'health');
    redirectUrl.searchParams.set('hp_token', tokens.access_token);
    redirectUrl.searchParams.set('hp_refresh', tokens.refresh_token);
    redirectUrl.searchParams.set('hp_expires', String(tokens.expires_in));
    return NextResponse.redirect(redirectUrl);
  } catch (e) {
    console.error('Auth callback error:', e);
    return NextResponse.redirect(new URL('/?tab=health&error=auth_failed', req.url));
  }
}
