import { NextRequest, NextResponse } from 'next/server';
import { pushLine } from '@/lib/line';
import { supabase } from '@/lib/supabase';
import { addDaysIso, getJstTodayIso } from '@/lib/habit-tracker';

const NOTIFIED_MATCHES_KV_KEY = 'agy_line_match_notified_v1';

interface MatchEvent {
  id?: string;
  title: string;
  startIso?: string; // e.g. "2026-12-13 05:00" or ISO string
  timeLabel?: string; // e.g. "12/13 (日) 05:00"
  competition?: string; // e.g. "UEFA Champions League" / "La Liga"
  location?: string;
  description?: string;
}

function isChampionsLeague(text: string): boolean {
  return /champions\s*league|チャンピオンズリーグ|\bUCL\b|\bCL\b|欧州CL/i.test(text);
}

function buildMatchFlex(matches: MatchEvent[], tomorrowIso: string) {
  const hasCL = matches.some((m) => isChampionsLeague(`${m.title} ${m.competition || ''} ${m.description || ''}`));
  const headerTitle = hasCL ? '🏆 明日 チャンピオンズリーグ！' : '⚽ 明日 アトレティコ戦！';

  const cards = matches.map((m) => {
    const isCl = isChampionsLeague(`${m.title} ${m.competition || ''} ${m.description || ''}`);
    const badge = m.competition || (isCl ? '🏆 UEFA Champions League' : '⚽ Atlético de Madrid');
    const timeStr = m.timeLabel || m.startIso || tomorrowIso;
    const contents: Record<string, unknown>[] = [
      {
        type: 'text',
        text: badge,
        size: 'xxs',
        weight: 'bold',
        color: isCl ? '#60a5fa' : '#f87171',
      },
      {
        type: 'text',
        text: m.title,
        weight: 'bold',
        size: 'sm',
        color: '#f5ede0',
        wrap: true,
      },
      {
        type: 'text',
        text: `🕒 ${timeStr}`,
        size: 'xs',
        color: '#d9a84e',
      },
    ];
    if (m.location) {
      contents.push({
        type: 'text',
        text: `📍 ${m.location}`,
        size: 'xxs',
        color: '#b8aa98',
        wrap: true,
      });
    }
    return {
      type: 'box',
      layout: 'vertical',
      backgroundColor: '#1f191b',
      cornerRadius: 'md',
      paddingAll: 'md',
      spacing: 'xs',
      contents,
    };
  });

  return {
    type: 'flex',
    altText: `${headerTitle} ${matches.map((m) => m.title).join(' / ')}`,
    contents: {
      type: 'bubble',
      styles: {
        header: { backgroundColor: hasCL ? '#172038' : '#33161b' },
        body: { backgroundColor: '#261e20' },
        footer: { backgroundColor: '#1f191b' },
      },
      header: {
        type: 'box',
        layout: 'vertical',
        contents: [
          {
            type: 'text',
            text: headerTitle,
            weight: 'bold',
            size: 'md',
            color: hasCL ? '#93c5fd' : '#fca5a5',
          },
          {
            type: 'text',
            text: `${tomorrowIso} の試合予定（前日17:00リマインド）`,
            size: 'xs',
            color: '#d6c7c9',
            margin: 'xs',
          },
        ],
      },
      body: {
        type: 'box',
        layout: 'vertical',
        spacing: 'sm',
        contents: [
          ...cards,
          {
            type: 'text',
            text: '🔴⚪ ¡Aúpa Atleti! キックオフに備えて視聴準備（WOWOW / U-NEXT）チェックしておこうね！',
            size: 'xs',
            color: '#e2d6c4',
            wrap: true,
            margin: 'md',
          },
        ],
      },
    },
  };
}

// POST: GAS (Google Apps Script) から明日のアトレティコ / CL 試合予定を受け取って LINE 通知
export async function POST(req: NextRequest) {
  try {
    const userId = process.env.LINE_USER_ID;
    if (!userId) {
      return NextResponse.json({ ok: false, error: 'LINE_USER_ID not configured' }, { status: 500 });
    }

    const body = await req.json();
    const force = body?.force === true || req.nextUrl.searchParams.get('force') === '1';
    const rawMatches: MatchEvent[] = Array.isArray(body?.matches)
      ? body.matches
      : body?.title
      ? [body as MatchEvent]
      : [];

    if (rawMatches.length === 0) {
      return NextResponse.json({ ok: true, sent: false, reason: 'no_matches' });
    }

    const todayIso = getJstTodayIso();
    const tomorrowIso = String(body?.targetDate || addDaysIso(todayIso, 1));

    let notifiedIds: string[] = [];
    if (supabase) {
      const { data } = await supabase
        .from('lifeplan_kv')
        .select('data')
        .eq('key', NOTIFIED_MATCHES_KV_KEY)
        .maybeSingle();
      if (Array.isArray(data?.data)) {
        notifiedIds = data.data as string[];
      }
    }

    const toSend = force
      ? rawMatches
      : rawMatches.filter((m) => {
          const key = m.id || `${tomorrowIso}_${m.title}`;
          return !notifiedIds.includes(key);
        });

    if (toSend.length === 0) {
      return NextResponse.json({ ok: true, sent: false, reason: 'already_notified' });
    }

    const flexMsg = buildMatchFlex(toSend, tomorrowIso);
    const pushRes = await pushLine(userId, [flexMsg]);

    if (pushRes.ok && supabase) {
      const newKeys = toSend.map((m) => m.id || `${tomorrowIso}_${m.title}`);
      const merged = Array.from(new Set([...notifiedIds, ...newKeys])).slice(-100);
      await supabase.from('lifeplan_kv').upsert({
        key: NOTIFIED_MATCHES_KV_KEY,
        data: merged,
        updated_at: new Date().toISOString(),
      });
    }

    return NextResponse.json({
      ok: pushRes.ok,
      sent: pushRes.ok,
      count: toSend.length,
      tomorrowIso,
      detail: pushRes.detail,
    });
  } catch (err) {
    return NextResponse.json({ ok: false, error: String(err) }, { status: 500 });
  }
}

// GET: Vercel Cron からも任意で ICS URL (ATLETICO_CALENDAR_ICS_URL) 経由の自動チェックに対応
export async function GET(req: NextRequest) {
  try {
    const icsUrl = process.env.ATLETICO_CALENDAR_ICS_URL;
    if (!icsUrl) {
      return NextResponse.json({
        ok: true,
        sent: false,
        reason: 'ics_url_not_configured_use_gas_post',
      });
    }
    const userId = process.env.LINE_USER_ID;
    if (!userId) {
      return NextResponse.json({ ok: false, error: 'LINE_USER_ID not configured' }, { status: 500 });
    }

    const res = await fetch(icsUrl, { cache: 'no-store' });
    if (!res.ok) {
      return NextResponse.json({ ok: false, error: `ICS fetch HTTP ${res.status}` }, { status: 502 });
    }
    const icsText = await res.text();
    const todayIso = getJstTodayIso();
    const tomorrowIso = addDaysIso(todayIso, 1);

    const matches = parseIcsMatchesForJstDate(icsText, tomorrowIso);
    if (matches.length === 0) {
      return NextResponse.json({ ok: true, sent: false, tomorrowIso, reason: 'no_match_tomorrow' });
    }

    const force = req.nextUrl.searchParams.get('force') === '1';
    let notifiedIds: string[] = [];
    if (supabase) {
      const { data } = await supabase
        .from('lifeplan_kv')
        .select('data')
        .eq('key', NOTIFIED_MATCHES_KV_KEY)
        .maybeSingle();
      if (Array.isArray(data?.data)) notifiedIds = data.data as string[];
    }
    const toSend = force
      ? matches
      : matches.filter((m) => !notifiedIds.includes(m.id || `${tomorrowIso}_${m.title}`));

    if (toSend.length === 0) {
      return NextResponse.json({ ok: true, sent: false, reason: 'already_notified' });
    }

    const pushRes = await pushLine(userId, [buildMatchFlex(toSend, tomorrowIso)]);
    if (pushRes.ok && supabase) {
      const merged = Array.from(
        new Set([...notifiedIds, ...toSend.map((m) => m.id || `${tomorrowIso}_${m.title}`)])
      ).slice(-100);
      await supabase.from('lifeplan_kv').upsert({
        key: NOTIFIED_MATCHES_KV_KEY,
        data: merged,
        updated_at: new Date().toISOString(),
      });
    }

    return NextResponse.json({ ok: pushRes.ok, sent: pushRes.ok, count: toSend.length, tomorrowIso });
  } catch (err) {
    return NextResponse.json({ ok: false, error: String(err) }, { status: 500 });
  }
}

function parseIcsMatchesForJstDate(icsText: string, targetJstDate: string): MatchEvent[] {
  const unfolded = icsText.replace(/\r?\n[ \t]/g, '');
  const blocks = unfolded.split('BEGIN:VEVENT').slice(1);
  const out: MatchEvent[] = [];
  const MATCH_RE = /アトレティコ|atl[eé]tico|atleti|チャンピオンズリーグ|champions\s*league|\bUCL\b/i;

  for (const b of blocks) {
    const summary = (b.match(/SUMMARY(?:;[^:]*)?:([^\r\n]+)/)?.[1] || '').trim();
    const dtStartRaw = (b.match(/DTSTART(?:;[^:]*)?:([^\r\n]+)/)?.[1] || '').trim();
    const location = (b.match(/LOCATION(?:;[^:]*)?:([^\r\n]+)/)?.[1] || '').trim();
    const description = (b.match(/DESCRIPTION(?:;[^:]*)?:([^\r\n]+)/)?.[1] || '').trim();
    const uid = (b.match(/UID:([^\r\n]+)/)?.[1] || '').trim();

    if (!summary || !dtStartRaw) continue;
    if (!MATCH_RE.test(`${summary} ${description}`)) continue;

    let jstDate = '';
    let timeLabel = '';
    const mUtc = dtStartRaw.match(/^(\d{4})(\d{2})(\d{2})T(\d{2})(\d{2})(\d{2})Z$/);
    const mLocal = dtStartRaw.match(/^(\d{4})(\d{2})(\d{2})(?:T(\d{2})(\d{2}))?/);
    if (mUtc) {
      const utcMs = Date.UTC(+mUtc[1], +mUtc[2] - 1, +mUtc[3], +mUtc[4], +mUtc[5]);
      const jst = new Date(utcMs + 9 * 3600_000);
      jstDate = jst.toISOString().slice(0, 10);
      timeLabel = `${jstDate} ${jst.toISOString().slice(11, 16)} JST`;
    } else if (mLocal) {
      jstDate = `${mLocal[1]}-${mLocal[2]}-${mLocal[3]}`;
      timeLabel = mLocal[4] ? `${jstDate} ${mLocal[4]}:${mLocal[5]} JST` : jstDate;
    }

    if (jstDate === targetJstDate) {
      out.push({
        id: uid || `${jstDate}_${summary}`,
        title: summary.replace(/\\,/g, ','),
        timeLabel,
        location: location ? location.replace(/\\,/g, ',') : undefined,
        description: description || undefined,
      });
    }
  }
  return out;
}
