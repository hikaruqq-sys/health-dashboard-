import { gunzipSync } from 'zlib';
import { NextRequest, NextResponse } from 'next/server';
import { getJstTodayIso, pushLine } from '@/lib/line';
import { supabase } from '@/lib/supabase';

export const maxDuration = 60;

const BACKUP_KEY = 'kaimono_lifelog_backup_latest';
const PODCAST_KEY = 'agy_podcast_ops_v2';
const LAST_DOC_REC_DATE_KEY = 'agy_line_doc_rec_date_v1';
const DOC_REC_HISTORY_KEY = 'agy_line_doc_rec_history_v1';
const WIDGET_SECRET = process.env.WIDGET_SECRET || '0a0b42d75ffabbd9acd1e5fa2fe80df0';

type Row = Record<string, unknown>;

interface DocRecItem {
  title: string;
  platform: string;
  genre: string;
  buzzReason: string;
  editingLesson: string;
  url?: string;
}

function buildWatchUrl(title: string, platform: string): string {
  const q = encodeURIComponent(title.trim());
  const p = (platform || '').toLowerCase();
  if (p.includes('netflix')) {
    return `https://www.netflix.com/search?q=${q}`;
  }
  if (p.includes('amazon') || p.includes('prime')) {
    return `https://www.amazon.co.jp/s?k=${q}&i=instant-video`;
  }
  if (p.includes('u-next') || p.includes('unext')) {
    return `https://video.unext.jp/freeword?query=${q}`;
  }
  if (p.includes('youtube')) {
    return `https://www.youtube.com/results?search_query=${q}`;
  }
  if (p.includes('nhk')) {
    return `https://www.nhk.jp/search/?q=${q}`;
  }
  return `https://www.google.com/search?q=${encodeURIComponent(`${title} ${platform}`)}`;
}

function extractJsonArrayOrObject(raw: string): { items?: DocRecItem[]; introNote?: string } | null {
  const cleaned = raw
    .replace(/^```json\s*/i, '')
    .replace(/^```\s*/i, '')
    .replace(/```\s*$/i, '')
    .trim();
  const start = cleaned.indexOf('{');
  const end = cleaned.lastIndexOf('}');
  if (start === -1 || end <= start) return null;
  try {
    return JSON.parse(cleaned.slice(start, end + 1)) as { items?: DocRecItem[]; introNote?: string };
  } catch {
    return null;
  }
}

export async function GET(req: NextRequest) {
  try {
    const userId = process.env.LINE_USER_ID;
    const apiKey = process.env.GEMINI_API_KEY;
    if (!userId) {
      return NextResponse.json({ ok: false, error: 'LINE_USER_ID not configured' }, { status: 500 });
    }
    if (!apiKey) {
      return NextResponse.json({ ok: false, error: 'GEMINI_API_KEY not configured' }, { status: 500 });
    }

    const todayIso = getJstTodayIso();
    const force = req.nextUrl.searchParams.get('force') === '1';

    if (!force && supabase) {
      const { data: lastRes } = await supabase
        .from('lifeplan_kv')
        .select('data')
        .eq('key', LAST_DOC_REC_DATE_KEY)
        .maybeSingle();
      if (lastRes?.data === todayIso) {
        return NextResponse.json({ ok: true, sent: false, reason: 'already_sent_today' });
      }
    }

    // 1. Load all personal input signals in parallel
    const [backupRes, podRes, recHistRes] = await Promise.all([
      supabase ? supabase.from('lifeplan_kv').select('data').eq('key', BACKUP_KEY).maybeSingle() : Promise.resolve({ data: null }),
      supabase ? supabase.from('lifeplan_kv').select('data').eq('key', PODCAST_KEY).maybeSingle() : Promise.resolve({ data: null }),
      supabase ? supabase.from('lifeplan_kv').select('data').eq('key', DOC_REC_HISTORY_KEY).maybeSingle() : Promise.resolve({ data: null }),
    ]);

    let tables: Record<string, Row[]> = {};
    try {
      const doc = backupRes.data?.data as { payload?: string } | undefined;
      if (doc?.payload) {
        tables = JSON.parse(gunzipSync(Buffer.from(doc.payload, 'base64')).toString('utf-8')) as Record<string, Row[]>;
      }
    } catch {
      tables = {};
    }

    const watchLogs = tables.MEDIA_WATCH_LOGS || [];
    const thoughts = tables.THOUGHT_NODES || [];
    const bookLogs = tables.ASSET_BOOK_LOGS || [];
    const pods = Array.isArray(podRes.data?.data) ? (podRes.data.data as Row[]) : [];
    const prevRecs = Array.isArray(recHistRes.data?.data) ? (recHistRes.data.data as string[]) : [];

    const watchedTitles = [...new Set(watchLogs.map((w) => String(w.title || '').trim()).filter(Boolean))];
    const recentWatched = watchLogs
      .slice(-25)
      .map((w) => `${String(w.watched_date || w.date || '')} [${String(w.platform || w.service || '')}] ${String(w.title || '')}`)
      .filter(Boolean);

    const recentThoughts = thoughts
      .slice(-15)
      .map((t) => `${String(t.created_date || t.date || '')}: ${String(t.content || t.text || t.title || '').slice(0, 120)}`)
      .filter(Boolean);

    const recentBooks = bookLogs
      .slice(-15)
      .map((b) => `${String(b.title || '')} (${String(b.genre || b.category || '')})`)
      .filter(Boolean);

    const recentPodThemes = pods
      .slice(0, 4)
      .map((p) => `${String(p.title || '')}: ${String(p.theme || '')}`)
      .filter(Boolean);

    // Fetch recent Japanese documentary buzz headlines via Google News RSS (free, no quota issues)
    let webBuzzHeadlines = '';
    try {
      const rssUrl =
        'https://news.google.com/rss/search?q=' +
        encodeURIComponent('ドキュメンタリー (Netflix OR NHK OR Amazon Prime OR SNS OR 話題) when:30d') +
        '&hl=ja&gl=JP&ceid=JP:ja';
      const rssRes = await fetch(rssUrl, { signal: AbortSignal.timeout(5000) });
      if (rssRes.ok) {
        const xml = await rssRes.text();
        const titles = [...xml.matchAll(/<item>[\s\S]*?<title>([\s\S]*?)<\/title>/g)]
          .map((m) => m[1].replace(/<!\[CDATA\[|\]\]>/g, '').trim())
          .slice(0, 12);
        if (titles.length > 0) {
          webBuzzHeadlines = titles.map((t) => `- ${t}`).join('\n');
        }
      }
    } catch {
      // ignore RSS fetch error
    }

    const prompt = `あなたは動画編集・ドキュメンタリー構成に精通したキュレーターです。
今日の日付(JST): ${todayIso}

【ユーザーの目的】
今後「Life Log系の動画編集」を始めるにあたり、さまざまな種類・表現手法のドキュメンタリーを観て、撮影・構成・語り口・編集テクニックを学びたい。

【ユーザーのインプット情報（好み・関心・視聴済み）】
■ 直近の視聴履歴（これらと被らない作品を選ぶこと。ただし好みの傾向は参考にすること）:
${recentWatched.join('\n') || '記録なし'}

■ 直近の思考・Life Logメモ:
${recentThoughts.join('\n') || '記録なし'}

■ 最近の読書・本リスト:
${recentBooks.join('\n') || '記録なし'}

■ 最近のPodcast発信テーマ:
${recentPodThemes.join('\n') || 'なし'}

■ 過去にこの通知でおすすめ済みのタイトル（重複禁止）:
${prevRecs.slice(0, 40).join(' / ') || 'なし'}

■ 直近のWeb・SNSドキュメンタリー話題見出し（参考）:
${webBuzzHeadlines || '（一般知識からSNS・メディアで話題性の高い作品を選定）'}

【ミッション】
**SNS（X・YouTube・Filmarks等）で話題・バズっているドキュメンタリー（名作・最新作含む）**の中から、ユーザーの関心（仕事・生き方・テクノロジー/AI・スポーツ・旅/異文化・家族など）やLife Log動画編集の学びに繋がる **おすすめ3本** を選んでください。

【絶対条件】
1. 3本は**できるだけ異なるジャンル・異なる配信媒体**に分散させること（例：Netflix / NHK・NHKスペシャル・ドキュメント72時間 / Amazon Prime Video / U-NEXT / YouTubeドキュメンタリー等）。
2. 視聴済み作品（${watchedTitles.slice(0, 60).join(', ')}）や過去おすすめ済み作品と重複しないこと。
3. それぞれの作品について、**Life Log系動画編集として盗めるポイント（構成・カメラ・音/BGM・テロップ・インタビュー/語りの技法）**を具体的に書くこと。
4. 以下のJSON形式**のみ**を出力すること（前後に余計な文章を入れない）:
{
  "introNote": "今週のテーマ一言（例：一人称の語り口とテンポを学ぶ3本）",
  "items": [
    {
      "title": "作品タイトル",
      "platform": "Netflix / NHK / Amazon Prime 等",
      "genre": "スポーツ / 社会 / 旅 / テック / 人物密着 等",
      "buzzReason": "SNSで話題の理由＋あなたのログ/興味との接点（70字以内）",
      "editingLesson": "Life Log動画編集の学び（構成・撮影・音の工夫など75字以内）"
    }
  ]
}`;

    let parsed: { items?: DocRecItem[]; introNote?: string } | null = null;
    const errors: string[] = [];

    for (const model of ['gemini-3-flash-preview', 'gemini-3.5-flash-lite', 'gemini-flash-latest']) {
      try {
        const res = await fetch(
          `https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent?key=${apiKey}`,
          {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
              contents: [{ role: 'user', parts: [{ text: prompt }] }],
              generationConfig: { responseMimeType: 'application/json', temperature: 0.7 },
            }),
            signal: AbortSignal.timeout(22000),
          }
        );
        if (!res.ok) {
          errors.push(`${model}:${res.status}`);
          continue;
        }
        const j = await res.json();
        const parts = (j?.candidates?.[0]?.content?.parts || []) as { text?: string }[];
        const fullText = parts.map((p) => p.text || '').join('\n');
        const candidate = extractJsonArrayOrObject(fullText);
        if (candidate?.items && candidate.items.length >= 1) {
          parsed = candidate;
          break;
        }
        errors.push(`${model}:parse_failed`);
      } catch (err) {
        errors.push(`${model}:${String(err)}`);
        continue;
      }
    }

    const items = (parsed?.items || []).slice(0, 3).map((it) => ({
      ...it,
      url:
        typeof it.url === 'string' && /^https?:\/\//i.test(it.url)
          ? it.url
          : buildWatchUrl(it.title, it.platform),
    }));
    if (items.length === 0) {
      return NextResponse.json(
        { ok: false, error: `Failed to generate documentary recommendations (${errors.join(', ')})` },
        { status: 502 }
      );
    }

    const itemBoxes = items.map((it, idx) => ({
      type: 'box',
      layout: 'vertical',
      backgroundColor: '#1f1b17',
      cornerRadius: 'md',
      paddingAll: 'md',
      spacing: 'xs',
      contents: [
        {
          type: 'text',
          text: `${idx + 1}. ${it.title}`,
          weight: 'bold',
          size: 'sm',
          color: '#f5ede0',
          wrap: true,
        },
        {
          type: 'text',
          text: `📺 ${it.platform} ・ 🏷️ ${it.genre}`,
          size: 'xxs',
          color: '#d9a84e',
          weight: 'bold',
          wrap: true,
        },
        {
          type: 'text',
          text: `🔥 ${it.buzzReason}`,
          size: 'xs',
          color: '#e5dac8',
          wrap: true,
        },
        {
          type: 'text',
          text: `🎬 編集の学び: ${it.editingLesson}`,
          size: 'xs',
          color: '#93c5fd',
          wrap: true,
        },
        {
          type: 'box',
          layout: 'horizontal',
          margin: 'sm',
          backgroundColor: '#2d261f',
          cornerRadius: 'sm',
          paddingAll: 'xs',
          action: {
            type: 'uri',
            label: '作品を開く',
            uri: `${it.url}${it.url.includes('?') ? '&' : '?'}openExternalBrowser=1`,
          },
          contents: [
            {
              type: 'text',
              text: `🔗 ${it.platform} で作品を見る / 検索 ↗`,
              size: 'xs',
              weight: 'bold',
              color: '#d9a84e',
              align: 'center',
            },
          ],
        },
      ],
    }));

    const booksHubUrl = `https://kaimono-lifelog.vercel.app/?tab=books&openExternalBrowser=1`;

    const flexMsg = {
      type: 'flex',
      altText: `🎬 土曜10時 今週の注目ドキュメンタリー3選: ${items.map((i) => i.title).join(' / ')}`,
      contents: {
        type: 'bubble',
        size: 'mega',
        styles: {
          header: { backgroundColor: '#241f1a' },
          body: { backgroundColor: '#2a2520' },
          footer: { backgroundColor: '#241f1a' },
        },
        header: {
          type: 'box',
          layout: 'vertical',
          contents: [
            {
              type: 'text',
              text: '🎬 今週の注目ドキュメンタリー3選',
              weight: 'bold',
              size: 'md',
              color: '#d9a84e',
            },
            {
              type: 'text',
              text: parsed?.introNote || `${todayIso} · Life Log動画編集のヒントに`,
              size: 'xs',
              color: '#b8aa98',
              margin: 'xs',
              wrap: true,
            },
          ],
        },
        body: {
          type: 'box',
          layout: 'vertical',
          spacing: 'sm',
          contents: itemBoxes,
        },
        footer: {
          type: 'box',
          layout: 'vertical',
          contents: [
            {
              type: 'button',
              style: 'primary',
              color: '#d9a84e',
              height: 'sm',
              action: {
                type: 'uri',
                label: '視聴記録・読書図鑑を開く',
                uri: booksHubUrl,
              },
            },
          ],
        },
      },
    };

    const pushRes = await pushLine(userId, [flexMsg]);
    if (!pushRes.ok) {
      return NextResponse.json({ ok: false, error: pushRes.detail || `HTTP ${pushRes.status}` }, { status: 500 });
    }

    if (supabase) {
      const nextHistory = Array.from(new Set([...items.map((i) => i.title), ...prevRecs])).slice(0, 80);
      await Promise.all([
        !force
          ? supabase.from('lifeplan_kv').upsert({
              key: LAST_DOC_REC_DATE_KEY,
              data: todayIso,
              updated_at: new Date().toISOString(),
            })
          : Promise.resolve(),
        supabase.from('lifeplan_kv').upsert({
          key: DOC_REC_HISTORY_KEY,
          data: nextHistory,
          updated_at: new Date().toISOString(),
        }),
      ]);
    }

    return NextResponse.json({ ok: true, sent: true, todayIso, items, secretNote: Boolean(WIDGET_SECRET) });
  } catch (e) {
    return NextResponse.json({ ok: false, error: String(e) }, { status: 500 });
  }
}
