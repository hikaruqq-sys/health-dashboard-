import { NextRequest, NextResponse } from 'next/server';
import { getJstTodayIso, pushLine } from '@/lib/line';
import { supabase } from '@/lib/supabase';

const PODCAST_KV_KEY = 'agy_podcast_ops_v2';
const LAST_PODCAST_REMIND_KEY = 'agy_line_podcast_remind_date_v1';
const WIDGET_SECRET = process.env.WIDGET_SECRET || '0a0b42d75ffabbd9acd1e5fa2fe80df0';

export async function GET(req: NextRequest) {
  try {
    const userId = process.env.LINE_USER_ID;
    if (!userId) {
      return NextResponse.json({ ok: false, error: 'LINE_USER_ID not configured' }, { status: 500 });
    }

    const todayIso = getJstTodayIso();
    const force = req.nextUrl.searchParams.get('force') === '1';

    if (!force && supabase) {
      // 1日1回ガード
      const { data: lastRes } = await supabase
        .from('lifeplan_kv')
        .select('data')
        .eq('key', LAST_PODCAST_REMIND_KEY)
        .maybeSingle();
      if (lastRes?.data === todayIso) {
        return NextResponse.json({ ok: true, sent: false, reason: 'already_reminded_today' });
      }

      // すでに直近2日以内に生成済みの台本があればスキップ
      const { data: podRes } = await supabase
        .from('lifeplan_kv')
        .select('data')
        .eq('key', PODCAST_KV_KEY)
        .maybeSingle();
      const eps = Array.isArray(podRes?.data) ? (podRes.data as { publishDate?: string; script?: string }[]) : [];
      const twoDaysAgo = new Date(Date.now() + 9 * 3600_000 - 2 * 86400_000).toISOString().slice(0, 10);
      const hasFreshScript = eps.some(
        (e) =>
          (e.publishDate || '') >= twoDaysAgo &&
          (e.script || '').length > 200 &&
          /[áéíóúñ¿¡]/i.test(e.script || '')
      );
      if (hasFreshScript) {
        return NextResponse.json({ ok: true, sent: false, reason: 'script_already_ready' });
      }
    }

    const uploadUrl = `https://health-dashboard-dusky-xi.vercel.app/upload?type=lifelog&key=${encodeURIComponent(WIDGET_SECRET)}&openExternalBrowser=1`;

    const flexMsg = {
      type: 'flex',
      altText: '🎙️ 土曜18時：今週のPodcast台本を作ろう！Daily Log CSVを送ってね',
      contents: {
        type: 'bubble',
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
              text: '🎙️ 明日のPodcast台本を作ろう！',
              weight: 'bold',
              size: 'md',
              color: '#d9a84e',
            },
            {
              type: 'text',
              text: `${todayIso} 土曜18:00 リマインド`,
              size: 'xs',
              color: '#b8aa98',
              margin: 'xs',
            },
          ],
        },
        body: {
          type: 'box',
          layout: 'vertical',
          spacing: 'sm',
          contents: [
            {
              type: 'text',
              text: '今週の Daily Log CSV を送ってくれたら、タイトル・概要・SRT用スペイン語台本・録音ガイドを自動で仕上げておくよ！',
              size: 'sm',
              color: '#f5ede0',
              wrap: true,
            },
            {
              type: 'text',
              text: 'できたら日曜朝用のスマホ全画面リンクを送るね ☀️',
              size: 'xs',
              color: '#b8aa98',
              wrap: true,
            },
          ],
        },
        footer: {
          type: 'box',
          layout: 'vertical',
          contents: [
            {
              type: 'button',
              style: 'primary',
              color: '#c69236',
              height: 'sm',
              action: {
                type: 'uri',
                label: '📤 Daily Log CSVを選ぶ',
                uri: uploadUrl,
              },
            },
          ],
        },
      },
    };

    const res = await pushLine(userId, [flexMsg]);
    if (!res.ok) {
      return NextResponse.json({ ok: false, error: 'LINE push failed', detail: res.detail }, { status: 502 });
    }

    if (supabase) {
      await supabase.from('lifeplan_kv').upsert({
        key: LAST_PODCAST_REMIND_KEY,
        data: todayIso,
        updated_at: new Date().toISOString(),
      });
    }

    return NextResponse.json({ ok: true, sent: true, today: todayIso });
  } catch (e) {
    return NextResponse.json({ ok: false, error: String(e) }, { status: 500 });
  }
}
