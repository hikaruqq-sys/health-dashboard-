import { gunzipSync } from 'zlib';
import { NextRequest, NextResponse } from 'next/server';
import { pushLine } from '@/lib/line';
import { supabase } from '@/lib/supabase';
import { loadWidgetData } from '@/lib/store';
import {
  addDaysIso,
  computeHabitStats,
  getJstTodayIso,
  getMondayIso,
  loadHabitStore,
  syncSpanishAppIntoHabitStore,
} from '@/lib/habit-tracker';

const LAST_HABIT_REPORT_KEY = 'agy_line_habit_report_date_v1';
const BACKUP_KEY = 'kaimono_lifelog_backup_latest';
const MEALS_KEY = 'health_meal_nutrition';
const WIDGET_SECRET = process.env.WIDGET_SECRET || '0a0b42d75ffabbd9acd1e5fa2fe80df0';

type Row = Record<string, unknown>;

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

    const weekStart = getMondayIso(todayIso);
    const weekEnd = addDaysIso(weekStart, 6);
    const prevWeekStart = addDaysIso(weekStart, -7);
    const prevWeekEnd = addDaysIso(weekStart, -1);
    const curYm = todayIso.slice(0, 7);
    const rangeLabel = `${Number(weekStart.slice(5, 7))}/${Number(weekStart.slice(8, 10))}〜${Number(weekEnd.slice(5, 7))}/${Number(weekEnd.slice(8, 10))}`;

    // Load all weekly life data in parallel
    const [rawStore, backupRes, mealsRes, widgetData] = await Promise.all([
      loadHabitStore(),
      supabase ? supabase.from('lifeplan_kv').select('data').eq('key', BACKUP_KEY).maybeSingle() : Promise.resolve({ data: null }),
      supabase ? supabase.from('lifeplan_kv').select('data').eq('key', MEALS_KEY).maybeSingle() : Promise.resolve({ data: null }),
      loadWidgetData().catch(() => null),
    ]);

    const store = await syncSpanishAppIntoHabitStore(rawStore);
    const stats = computeHabitStats(store, todayIso);

    // 1. Decode kaimono lifelog backup for Books & Documentaries/Movies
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
    const weekWatched = watchLogs.filter((w) => {
      const dt = String(w.watched_date || w.date || '').slice(0, 10);
      return dt >= weekStart && dt <= weekEnd;
    });
    const monthWatchedCount = watchLogs.filter((w) => String(w.watched_date || w.date || '').startsWith(curYm)).length;
    const watchedTitles = [...new Set(weekWatched.map((w) => String(w.title || '').trim()).filter(Boolean))].slice(0, 3);

    const bookLogs = tables.ASSET_BOOK_LOGS || [];
    const readBooks = bookLogs.filter((b) => String(b.status || '').toUpperCase() !== 'UNREAD');
    const weekBooks = readBooks.filter((b) => {
      const dt = String(b.finished_date || b.read_date || b.updated_at || '').slice(0, 10);
      return dt >= weekStart && dt <= weekEnd;
    });
    const monthBooksCount = readBooks.filter((b) =>
      String(b.finished_date || b.read_date || b.updated_at || '').startsWith(curYm)
    ).length;
    const yearBooksCount = readBooks.filter((b) =>
      String(b.finished_date || b.read_date || b.updated_at || '').startsWith(todayIso.slice(0, 4))
    ).length;

    // 2. Weight summary (this week avg vs prev week avg)
    const weightArr = Array.isArray(widgetData?.weight) ? (widgetData.weight as { date: string; weight: number }[]) : [];
    const weekWeights = weightArr.filter((w) => w.date >= weekStart && w.date <= weekEnd && Number(w.weight) > 0);
    const prevWeights = weightArr.filter((w) => w.date >= prevWeekStart && w.date <= prevWeekEnd && Number(w.weight) > 0);
    const latestWeight = weightArr.length > 0 ? Number(weightArr[weightArr.length - 1].weight) : null;
    const avgW = weekWeights.length > 0 ? weekWeights.reduce((s, w) => s + Number(w.weight), 0) / weekWeights.length : null;
    const prevAvgW = prevWeights.length > 0 ? prevWeights.reduce((s, w) => s + Number(w.weight), 0) / prevWeights.length : null;
    const weightSummary =
      avgW !== null
        ? `週平均 ${avgW.toFixed(1)}kg` +
          (prevAvgW !== null ? ` (前週比 ${avgW - prevAvgW >= 0 ? '+' : ''}${(avgW - prevAvgW).toFixed(1)}kg)` : '') +
          (latestWeight !== null ? ` / 最新 ${latestWeight.toFixed(1)}kg` : '')
        : latestWeight !== null
        ? `最新 ${latestWeight.toFixed(1)}kg（今週測定なし）`
        : '今週の記録なし';

    // 3. Meals summary (this week logged days, avg kcal, avg protein)
    const mealsArr = Array.isArray(mealsRes.data?.data) ? (mealsRes.data.data as Row[]) : [];
    const getKcal = (m: Row) => Number(m.totalCalories ?? m.calories ?? 0) || 0;
    const getProt = (m: Row) => Number(m.totalProtein ?? m.protein ?? 0) || 0;
    const weekMeals = mealsArr.filter((m) => {
      const dt = String(m.date || '').slice(0, 10);
      return dt >= weekStart && dt <= weekEnd && (getKcal(m) > 0 || getProt(m) > 0);
    });
    const kcalDays = weekMeals.filter((m) => getKcal(m) > 0);
    const avgKcal =
      kcalDays.length > 0 ? Math.round(kcalDays.reduce((s, m) => s + getKcal(m), 0) / kcalDays.length) : null;
    const protDays = weekMeals.filter((m) => getProt(m) > 0);
    const avgProt =
      protDays.length > 0 ? Math.round(protDays.reduce((s, m) => s + getProt(m), 0) / protDays.length) : null;
    const mealsSummary =
      weekMeals.length > 0
        ? `記録 ${weekMeals.length}日` +
          (avgKcal !== null ? ` / 平均 ${avgKcal}kcal` : '') +
          (avgProt !== null ? ` / P ${avgProt}g` : '')
        : '今週の食事CSV未記録（下のボタンから渡してね）';

    // 4. Build Habit rows (Run, Stretch, Spanish Speaking, Spanish Quiz, etc.)
    const habitRows = stats.map((s) => {
      const diffWeek = s.thisWeekCount - s.prevWeekCount;
      const diffStr = diffWeek > 0 ? `+${diffWeek} ↗` : diffWeek < 0 ? `${diffWeek} ↘` : '±0 →';
      const diffColor = diffWeek > 0 ? '#4ade80' : diffWeek < 0 ? '#f87171' : '#b8aa98';
      const vsAvg =
        s.weeklyAvg > 0
          ? s.thisWeekCount >= s.weeklyAvg
            ? `週平均 ${s.weeklyAvg}回超え✨`
            : `週平均 ${s.weeklyAvg}回`
          : '集計中';

      return {
        type: 'box',
        layout: 'vertical',
        backgroundColor: '#1f1b17',
        cornerRadius: 'md',
        paddingAll: 'sm',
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
                size: 'sm',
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
                size: 'xxs',
                color: diffColor,
                flex: 1,
              },
              {
                type: 'text',
                text: `${vsAvg} · 今月 ${s.thisMonthCount}/${s.habit.monthlyTarget}`,
                size: 'xxs',
                color: '#b8aa98',
                align: 'end',
                flex: 2,
              },
            ],
          },
        ],
      };
    });

    const lifeSummaryBox = {
      type: 'box',
      layout: 'vertical',
      backgroundColor: '#1f1b17',
      cornerRadius: 'md',
      paddingAll: 'md',
      spacing: 'xs',
      margin: 'sm',
      contents: [
        {
          type: 'text',
          text: '📊 今週のライフ＆インプットまとめ',
          weight: 'bold',
          size: 'xs',
          color: '#d9a84e',
        },
        {
          type: 'text',
          text: `🎬 視聴・ドキュメンタリー: 今週 ${weekWatched.length}件（今月 ${monthWatchedCount}件）${watchedTitles.length ? `\n   └ ${watchedTitles.join(' / ')}` : ''}`,
          size: 'xs',
          color: '#f5ede0',
          wrap: true,
        },
        {
          type: 'text',
          text: `📚 読書: 今週 ${weekBooks.length}冊 / 今月 ${monthBooksCount}冊（年間 ${yearBooksCount}冊）`,
          size: 'xs',
          color: '#f5ede0',
          wrap: true,
        },
        {
          type: 'text',
          text: `⚖️ 体重: ${weightSummary}`,
          size: 'xs',
          color: '#f5ede0',
          wrap: true,
        },
        {
          type: 'text',
          text: `🍽️ 食事: ${mealsSummary}`,
          size: 'xs',
          color: '#f5ede0',
          wrap: true,
        },
      ],
    };

    const totalThisWeek = stats.reduce((sum, s) => sum + s.thisWeekCount, 0);
    const totalPrevWeek = stats.reduce((sum, s) => sum + s.prevWeekCount, 0);
    const cheerMsg =
      totalThisWeek > totalPrevWeek
        ? '先週よりペースアップできてるね！このリズムのまま来週も積み上げよう 🔥'
        : totalThisWeek > 0
        ? '今週もしっかり継続できたね！無理なく来週もコツコツいこう 💪'
        : '今週はひと休み週だったね！来週はまず1回から気軽にスタートしよう 🌱';

    const habitsUrl = `https://health-dashboard-dusky-xi.vercel.app/habits?key=${encodeURIComponent(WIDGET_SECRET)}&openExternalBrowser=1`;
    const mealsUploadUrl = `https://health-dashboard-dusky-xi.vercel.app/upload?type=meals&key=${encodeURIComponent(WIDGET_SECRET)}&openExternalBrowser=1`;

    const flexMsg = {
      type: 'flex',
      altText: `🔥 週次ライフ＆習慣レポート (${rangeLabel}): 習慣${totalThisWeek}回 / 視聴${weekWatched.length}件 / 読書${weekBooks.length}冊`,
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
              text: '🔥 週次ライフ＆習慣レポート',
              weight: 'bold',
              size: 'md',
              color: '#d9a84e',
            },
            {
              type: 'text',
              text: `${rangeLabel} · 日曜17:00 総合振り返り`,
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
            lifeSummaryBox,
            {
              type: 'text',
              text: cheerMsg,
              size: 'xs',
              color: '#e5dac8',
              wrap: true,
              margin: 'md',
            },
          ],
        },
        footer: {
          type: 'box',
          layout: 'vertical',
          spacing: 'sm',
          contents: [
            {
              type: 'button',
              style: 'primary',
              color: '#d9a84e',
              height: 'sm',
              action: {
                type: 'uri',
                label: '🍽️ 今週の食事データを渡す',
                uri: mealsUploadUrl,
              },
            },
            {
              type: 'button',
              style: 'secondary',
              height: 'sm',
              action: {
                type: 'uri',
                label: '🔥 習慣・グラフ詳細を開く',
                uri: habitsUrl,
              },
            },
          ],
        },
      },
    };

    const res = await pushLine(userId, [flexMsg]);
    if (!res.ok) {
      return NextResponse.json({ ok: false, error: res.detail || `HTTP ${res.status}` }, { status: 500 });
    }

    if (supabase && !force) {
      await supabase.from('lifeplan_kv').upsert({
        key: LAST_HABIT_REPORT_KEY,
        data: todayIso,
        updated_at: new Date().toISOString(),
      });
    }

    return NextResponse.json({
      ok: true,
      sent: true,
      rangeLabel,
      habits: stats.map((s) => ({
        id: s.habit.id,
        thisWeek: s.thisWeekCount,
        prevWeek: s.prevWeekCount,
        weeklyAvg: s.weeklyAvg,
        thisMonth: s.thisMonthCount,
      })),
      summary: {
        weekWatched: weekWatched.length,
        weekBooks: weekBooks.length,
        weightSummary,
        mealsSummary,
      },
    });
  } catch (err) {
    return NextResponse.json({ ok: false, error: String(err) }, { status: 500 });
  }
}
