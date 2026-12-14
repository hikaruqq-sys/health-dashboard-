import { NextResponse } from 'next/server';
import { supabase } from '@/lib/supabase';

const PODCAST_KV_KEY = 'agy_podcast_ops_v2';
const PODCAST_RSS_KV_KEY = 'agy_podcast_rss_items_v1';
const SITE_URL = 'https://health-dashboard-dusky-xi.vercel.app';
const COVER_URL = `${SITE_URL}/podcast-cover.jpg`;

function xmlEsc(str: string): string {
  return String(str || '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;');
}

function toRfc2822(dateStr?: string): string {
  if (dateStr && /[A-Za-z]{3},\s+\d{1,2}\s+[A-Za-z]{3}\s+\d{4}/.test(dateStr)) {
    const d = new Date(dateStr);
    if (!Number.isNaN(d.getTime())) return d.toUTCString();
  }
  const d =
    dateStr && /^\d{4}-\d{2}-\d{2}/.test(dateStr)
      ? new Date(`${dateStr.slice(0, 10)}T08:00:00+09:00`)
      : new Date();
  return Number.isNaN(d.getTime()) ? new Date().toUTCString() : d.toUTCString();
}

function toTimeMs(dateStr?: string): number {
  const t = new Date(toRfc2822(dateStr)).getTime();
  return Number.isNaN(t) ? 0 : t;
}

export async function GET() {
  let rssItems: Record<string, unknown>[] = [];
  let opsEpisodes: Record<string, unknown>[] = [];

  if (supabase) {
    const [rssRes, opsRes] = await Promise.all([
      supabase.from('lifeplan_kv').select('data').eq('key', PODCAST_RSS_KV_KEY).maybeSingle(),
      supabase.from('lifeplan_kv').select('data').eq('key', PODCAST_KV_KEY).maybeSingle(),
    ]);
    if (Array.isArray(rssRes.data?.data)) {
      rssItems = rssRes.data.data as Record<string, unknown>[];
    }
    if (Array.isArray(opsRes.data?.data)) {
      opsEpisodes = opsRes.data.data as Record<string, unknown>[];
    }
  }

  // Merge RSS catalog + any newly published episodes from opsEpisodes
  const byGuid = new Map<string, Record<string, unknown>>();
  for (const e of [...rssItems, ...opsEpisodes]) {
    if (typeof e.audioUrl !== 'string' || !String(e.audioUrl).startsWith('http')) continue;
    const guid = String(e.guid || e.id || `ep_${e.epNo || 1}`);
    if (!byGuid.has(guid)) {
      byGuid.set(guid, e);
    }
  }

  const publishedWithAudio = Array.from(byGuid.values()).sort(
    (a, b) => toTimeMs(String(b.pubDate || b.publishDate || '')) - toTimeMs(String(a.pubDate || a.publishDate || ''))
  );

  const itemsXml = publishedWithAudio
    .map((e) => {
      const id = String(e.guid || e.id || `ep_${e.epNo || 1}`);
      const title = String(e.title || 'Más japonés que el sushi');
      const desc = String(
        e.description ||
          'Un episodio más de Mi Vecino Salaryman desde Tokio. #VivirEnJapon #Salaryman #Mexico #VidaEnJapon #AprenderEspanol'
      );
      const audioUrl = String(e.audioUrl);
      const audioBytes = Number(e.audioBytes || 5000000);
      const durSec = Math.max(60, Math.round(Number(e.audioDurationSec || 300)));
      const pubDate = toRfc2822(String(e.pubDate || e.publishDate || ''));
      const ytLink = e.ytVideoId
        ? `https://www.youtube.com/watch?v=${String(e.ytVideoId)}`
        : String(e.link || SITE_URL);
      const itemImage =
        typeof e.imageUrl === 'string' && e.imageUrl.startsWith('http')
          ? `\n      <itunes:image href="${xmlEsc(e.imageUrl)}" />`
          : '';

      return `    <item>
      <title>${xmlEsc(title)}</title>
      <description><![CDATA[${desc}]]></description>
      <link>${xmlEsc(ytLink)}</link>
      <guid isPermaLink="false">${xmlEsc(id)}</guid>
      <pubDate>${xmlEsc(pubDate)}</pubDate>
      <enclosure url="${xmlEsc(audioUrl)}" length="${audioBytes}" type="audio/mpeg" />
      <itunes:author>Mi Vecino Salaryman</itunes:author>
      <itunes:duration>${durSec}</itunes:duration>
      <itunes:explicit>false</itunes:explicit>${itemImage}
    </item>`;
    })
    .join('\n');

  const rss = `<?xml version="1.0" encoding="UTF-8"?>
<rss version="2.0"
  xmlns:itunes="http://www.itunes.com/dtds/podcast-1.0.dtd"
  xmlns:atom="http://www.w3.org/2005/Atom">
  <channel>
    <title>Más japonés que el sushi</title>
    <link>${SITE_URL}</link>
    <atom:link href="${SITE_URL}/api/podcast/rss.xml" rel="self" type="application/rss+xml" />
    <language>es-mx</language>
    <managingEditor>hikaruqq@gmail.com (Mi Vecino Salaryman)</managingEditor>
    <webMaster>hikaruqq@gmail.com (Mi Vecino Salaryman)</webMaster>
    <description><![CDATA[Más japonés que el sushi, pero con corazón mexicano. Reflexiones semanales de un salaryman en Tokio sobre trabajo, familia, tenis y bienestar.]]></description>
    <itunes:author>Mi Vecino Salaryman</itunes:author>
    <itunes:summary>Reflexiones semanales de un salaryman japonés en Tokio con corazón mexicano.</itunes:summary>
    <itunes:owner>
      <itunes:name>Mi Vecino Salaryman</itunes:name>
      <itunes:email>hikaruqq@gmail.com</itunes:email>
    </itunes:owner>
    <itunes:explicit>false</itunes:explicit>
    <itunes:type>episodic</itunes:type>
    <itunes:category text="Society &amp; Culture">
      <itunes:category text="Personal Journals" />
    </itunes:category>
    <itunes:image href="${COVER_URL}" />
    <image>
      <url>${COVER_URL}</url>
      <title>Más japonés que el sushi</title>
      <link>${SITE_URL}</link>
    </image>
${itemsXml}
  </channel>
</rss>`;

  return new NextResponse(rss, {
    status: 200,
    headers: {
      'Content-Type': 'application/rss+xml; charset=utf-8',
      'Cache-Control': 'no-cache, max-age=0',
    },
  });
}
