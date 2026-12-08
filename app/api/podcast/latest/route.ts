import { NextRequest, NextResponse } from 'next/server';
import { supabase } from '@/lib/supabase';

const PODCAST_KV_KEY = 'agy_podcast_ops_v2';

export async function GET(req: NextRequest) {
  try {
    if (!supabase) {
      return NextResponse.json({ ok: false, error: 'Supabase not configured' }, { status: 500 });
    }
    const epId = req.nextUrl.searchParams.get('id') || '';
    const { data } = await supabase
      .from('lifeplan_kv')
      .select('data')
      .eq('key', PODCAST_KV_KEY)
      .maybeSingle();

    const episodes = Array.isArray(data?.data) ? (data.data as Record<string, unknown>[]) : [];
    const sorted = [...episodes].sort((a, b) =>
      String(b.publishDate || '').localeCompare(String(a.publishDate || ''))
    );

    const target = epId
      ? sorted.find((e) => String(e.id || '') === epId) || sorted[0] || null
      : sorted[0] || null;

    return NextResponse.json({
      ok: true,
      episode: target,
      recent: sorted.slice(0, 12).map((e) => ({
        id: e.id,
        title: e.title,
        publishDate: e.publishDate,
        status: e.status,
      })),
    });
  } catch (e) {
    return NextResponse.json({ ok: false, error: String(e) }, { status: 500 });
  }
}
