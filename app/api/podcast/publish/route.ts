import { NextRequest, NextResponse } from 'next/server';
import { supabase } from '@/lib/supabase';
import { getJstTodayIso, pushLine } from '@/lib/line';

const PODCAST_KV_KEY = 'agy_podcast_ops_v2';
const PODCAST_RSS_KV_KEY = 'agy_podcast_rss_items_v1';

export async function POST(req: NextRequest) {
  try {
    if (!supabase) {
      return NextResponse.json({ ok: false, error: 'Supabase not configured' }, { status: 500 });
    }
    const body = await req.json();
    const episodeId = String(body.episodeId || '').trim();
    const title = String(body.title || '').trim();
    const ytVideoId = body.ytVideoId ? String(body.ytVideoId).trim() : undefined;
    const audioUrl = body.audioUrl ? String(body.audioUrl).trim() : undefined;
    const audioBytes = body.audioBytes ? Number(body.audioBytes) : undefined;
    const audioDurationSec = body.audioDurationSec ? Number(body.audioDurationSec) : undefined;
    const publishDate = String(body.publishDate || getJstTodayIso());

    const { data } = await supabase
      .from('lifeplan_kv')
      .select('data')
      .eq('key', PODCAST_KV_KEY)
      .maybeSingle();

    const episodes = Array.isArray(data?.data) ? (data.data as Record<string, unknown>[]) : [];
    let matched = false;
    let updatedTitle = title;

    const next = episodes.map((ep) => {
      const isHit =
        (episodeId && String(ep.id || '') === episodeId) ||
        (!episodeId && title && String(ep.title || '').includes(title.slice(0, 14)));
      if (!isHit || matched) return ep;
      matched = true;
      updatedTitle = String(ep.title || title);
      return {
        ...ep,
        status: 'PUBLISHED',
        publishDate: String(ep.publishDate || publishDate),
        ...(ytVideoId ? { ytVideoId } : {}),
        ...(audioUrl ? { audioUrl } : {}),
        ...(audioBytes ? { audioBytes } : {}),
        ...(audioDurationSec ? { audioDurationSec } : {}),
        updatedAt: new Date().toISOString(),
      };
    });

    if (!matched && (title || ytVideoId || audioUrl)) {
      const maxNo = episodes.reduce((m, e) => Math.max(m, Number(e.epNo || 0)), 0);
      next.unshift({
        id: episodeId || `ep_pub_${Date.now()}`,
        epNo: maxNo + 1,
        title: title || `Episode ${publishDate}`,
        description: String(body.description || ''),
        script: String(body.script || ''),
        publishDate,
        status: 'PUBLISHED',
        ytVideoId,
        audioUrl,
        audioBytes,
        audioDurationSec,
        ytViews: 0,
        spotifyPlays: 0,
        updatedAt: new Date().toISOString(),
      });
    }

    await supabase.from('lifeplan_kv').upsert({
      key: PODCAST_KV_KEY,
      data: next,
      updated_at: new Date().toISOString(),
    });

    // Also persist into dedicated RSS catalog so UI edits to agy_podcast_ops_v2 never strip audioUrl
    if (audioUrl) {
      const { data: rssRes } = await supabase
        .from('lifeplan_kv')
        .select('data')
        .eq('key', PODCAST_RSS_KV_KEY)
        .maybeSingle();
      const rssList = Array.isArray(rssRes?.data) ? (rssRes.data as Record<string, unknown>[]) : [];
      const guid = episodeId || `ep_pub_${publishDate}`;
      const matchedEp = next.find((e) => (episodeId && String(e.id || '') === episodeId) || String(e.title || '') === updatedTitle);
      const rssEntry = {
        id: guid,
        guid,
        title: updatedTitle || title || `Episode ${publishDate}`,
        description: String(matchedEp?.description || body.description || ''),
        publishDate,
        pubDate: new Date().toUTCString(),
        ytVideoId: ytVideoId || (matchedEp?.ytVideoId ? String(matchedEp.ytVideoId) : undefined),
        audioUrl,
        audioBytes,
        audioDurationSec,
      };
      const filtered = rssList.filter((r) => String(r.guid || r.id || '') !== guid);
      await supabase.from('lifeplan_kv').upsert({
        key: PODCAST_RSS_KV_KEY,
        data: [rssEntry, ...filtered],
        updated_at: new Date().toISOString(),
      });
    }

    // Notify LINE (rio) on publish!
    const lineUserId = process.env.LINE_USER_ID;
    if (lineUserId && (ytVideoId || audioUrl)) {
      const lines = [`🚀 Podcast配信完了！\n『${updatedTitle}』`];
      if (ytVideoId) lines.push(`▶️ YouTube: https://youtu.be/${ytVideoId}`);
      if (audioUrl) lines.push(`🎧 Spotify (RSS): 自動配信キューに登録済`);
      await pushLine(lineUserId, [{ type: 'text', text: lines.join('\n') }]).catch(() => {});
    }

    return NextResponse.json({
      ok: true,
      matched,
      rssUrl: 'https://health-dashboard-dusky-xi.vercel.app/api/podcast/rss.xml',
    });
  } catch (e) {
    return NextResponse.json({ ok: false, error: String(e) }, { status: 500 });
  }
}
