import { NextRequest, NextResponse } from 'next/server';
import { pushLine } from '@/lib/line';
import { supabase } from '@/lib/supabase';
import {
  addDaysIso,
  computeHabitStats,
  getJstTodayIso,
  getMondayIso,
  loadHabitStore,
} from '@/lib/habit-tracker';

const LAST_HABIT_REPORT_KEY = 'agy_line_habit_report_date_v1';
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
      const { data: lastRes } = await supabase
        .from('lifeplan_kv')
        .select('data')
        .eq('key', LAST_HABIT_REPORT_KEY)
        .maybeSingle();
      if (lastRes?.data === todayIso) {
        return NextResponse.json({ ok: true, sent: false, reason: 'already_sent_today' });
      }
    }

    const store = await loadHabitStore();
    const stats = computeHabitStats(store, todayIso);
    const weekStart = getMondayIso(todayIso);
    const weekEnd = addDaysIso(weekStart, 6);
    const rangeLabel = `${Number(weekStart.slice(5, 7))}/${Number(weekStart.slice(8, 10))}〜${Number(weekEnd.slice(5, 7))}/${Number(weekEnd.slice(8, 10))}`;

    const habitRows = stats.map((s) => {
      const diffWeek = s.thisWeekCount - s.prevWeekCount;
      const diffStr = diffWeek > 0 ? `+${diffWeek} ↗` : diffWeek < 0 ? `${diffWeek} ↘` : '±0 →';
      const diffColor = diffWeek > 0 ? '#4ade80' : diffWeek < 0 ? '#f87171' : '#b8aa98';
      const vsAvg =
        s.weeklyAvg > 0
          ? s.thisWeekCount >= s.weeklyAvg
            ? `週平均 ${s.weeklyAvg}回を上回り✨`
            : `週平均 ${s.weeklyAvg}回`
          : '集計開始中';

      return {
        type: 'box',
        layout: 'vertical',
        backgroundColor: '#1f1b17',
        cornerRadius: 'md',
        paddingAll: 'md',
        spacing: 'xs',
        contents: [
          {
            type: 'box',
            layout: 'horizontal',
            contents: [
              {
                type: 'text',
                text: `${s.habit.icon} ${s.habit.name}`,
                weight: 'bold',
                size: 'sm',
                color: '#f5ede0',
                flex: 3,
              },
              {
                type: 'text',
                text: `${s.thisWeekCount}回`,
                weight: 'bold',
                size: 'md',
                color: s.habit.color || '#d9a84e',
                align: 'end',
                flex: 1,
              },
            ],
          },
          {
            type: 'box',
            layout: 'horizontal',
            contents: [
              {
                type: 'text',
                text: `前週比 ${diffStr}`,
                size: 'xs',
                color: diffColor,
                flex: 1,
              },
              {
                type: 'text',
                text: `${vsAvg}`,
                size: 'xs',
                color: '#b8aa98',
                align: 'end',
                flex: 2,
              },
            ],
          },
          {
            type: 'text',
            text: `今月累計: ${s.thisMonthCount} / ${s.habit.monthlyTarget}回`,
            size: 'xxs',
            color: '#a99b88',
          },
        ],
      };
    });

    const totalThisWeek = stats.reduce((sum, s) => sum + s.thisWeekCount, 0);
    const totalPrevWeek = stats.reduce((sum, s) => sum + s.prevWeekCount, 0);
    const cheerMsg =
      totalThisWeek > totalPrevWeek
        ? '先週よりペースアップできてるね！このリズムのまま来週も積み上げよう 🔥'
        : totalThisWeek > 0
        ? '今週もしっかり習慣を継続できたね！無理なく来週もコツコツいこう 💪'
        : '今週はひと休み週だったね！来週はまず1回から気軽にスタートしよう 🌱';

    const habitsUrl = `https://health-dashboard-dusky-xi.vercel.app/habits?key=${encodeURIComponent(WIDGET_SECRET)}&openExternalBrowser=1`;

    const flexMsg = {
      type: 'flex',
      altText: `🔥 今週の習慣レポート (${rangeLabel}): 合計${totalThisWeek}回`,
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
              text: '🔥 今週の習慣レポート',
              weight: 'bold',
              size: 'md',
              color: '#d9a84e',
            },
            {
              type: 'text',
              text: `${rangeLabel} · 日曜17:00 振り返り`,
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
            ...habitRows,
            {
              type: 'text',
              text: `💡 rio: ${cheerMsg}`,
              size: 'xs',
              color: '#e2d6c4',
              wrap: true,
              margin: 'md',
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
                label: '📊 月別グラフ・履歴を見る',
                uri: habitsUrl,
              },
            },
          ],
        },
      },
    };

    const pushRes = await pushLine(userId, [flexMsg]);
    if (pushRes.ok && supabase) {
      await supabase.from('lifeplan_kv').upsert({
        key: LAST_HABIT_REPORT_KEY,
        data: todayIso,
        updated_at: new Date().toISOString(),
      });
    }

    return NextResponse.json({
      ok: pushRes.ok,
      sent: pushRes.ok,
      todayIso,
      rangeLabel,
      totalThisWeek,
      detail: pushRes.detail,
    });
  } catch (err) {
    return NextResponse.json({ ok: false, error: String(err) }, { status: 500 });
  }
}
