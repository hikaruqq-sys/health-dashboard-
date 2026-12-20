import { supabase } from '@/lib/supabase';

export const HABIT_TRACKER_KV_KEY = 'agy_habit_tracker_v1';

export type HabitSource =
  | 'healthkit_run'
  | 'healthkit_stretch'
  | 'healthkit_other'
  | 'spanish_speaking'
  | 'spanish_quiz'
  | 'manual';

export interface HabitDef {
  id: string;
  name: string;
  icon: string;
  color: string;
  monthlyTarget: number;
  source: HabitSource;
  minThreshold?: number;
  unit?: string;
  active: boolean;
}

export interface HabitLog {
  id: string;
  habitId: string;
  date: string; // YYYY-MM-DD (JST)
  count: number;
  value?: number;
  source: 'healthkit' | 'manual' | 'line' | 'notion' | 'spanish_app';
  note?: string;
  createdAt: string;
}

export interface HealthkitSyncSummary {
  received: number;
  added: number;
  skipped: number;
  sample?: string;
}

export interface HabitTrackerStore {
  habits: HabitDef[];
  logs: HabitLog[];
  // habitId -> { "YYYY-MM": count } (Notion等の月別過去データ)
  monthlyOverrides: Record<string, Record<string, number>>;
  lastSyncedAt?: string;
  lastHealthkitSyncAt?: string;
  lastHealthkitSyncSummary?: HealthkitSyncSummary;
  lastSpanishSyncAt?: string;
}

export const DEFAULT_HABITS: HabitDef[] = [
  {
    id: 'run',
    name: 'ランニング',
    icon: '🏃‍♂️',
    color: '#38bdf8',
    monthlyTarget: 12,
    source: 'healthkit_run',
    minThreshold: 1.0,
    unit: 'km',
    active: true,
  },
  {
    id: 'stretch',
    name: 'ストレッチ',
    icon: '🧘',
    color: '#4ade80',
    monthlyTarget: 20,
    source: 'healthkit_stretch',
    active: true,
  },
  {
    id: 'spanish_speaking',
    name: 'スペイン語スピーキング',
    icon: '🗣️',
    color: '#f59e0b',
    monthlyTarget: 12,
    source: 'spanish_speaking',
    active: true,
  },
  {
    id: 'spanish_quiz',
    name: 'スペイン語クイズ',
    icon: '🇪🇸',
    color: '#ec4899',
    monthlyTarget: 20,
    source: 'spanish_quiz',
    active: true,
  },
];

export function getJstTodayIso(): string {
  return new Date(Date.now() + 9 * 3600_000).toISOString().slice(0, 10);
}

export function addDaysIso(isoDate: string, deltaDays: number): string {
  const [y, m, d] = isoDate.split('-').map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d + deltaDays));
  return dt.toISOString().slice(0, 10);
}

export function getLast12Months(todayIso: string): string[] {
  const [y, m] = todayIso.split('-').map(Number);
  const months: string[] = [];
  for (let i = 11; i >= 0; i--) {
    const dt = new Date(Date.UTC(y, m - 1 - i, 1));
    months.push(`${dt.getUTCFullYear()}-${String(dt.getUTCMonth() + 1).padStart(2, '0')}`);
  }
  return months;
}

export async function loadHabitStore(): Promise<HabitTrackerStore> {
  if (!supabase) {
    return { habits: DEFAULT_HABITS, logs: [], monthlyOverrides: {} };
  }
  const { data } = await supabase
    .from('lifeplan_kv')
    .select('data')
    .eq('key', HABIT_TRACKER_KV_KEY)
    .maybeSingle();

  const raw = data?.data as Partial<HabitTrackerStore> | null | undefined;
  const baseHabits = !raw || !Array.isArray(raw.habits) || raw.habits.length === 0 ? [...DEFAULT_HABITS] : [...raw.habits];
  // Ensure built-in Spanish habits exist even for pre-existing stores
  for (const def of DEFAULT_HABITS) {
    if (!baseHabits.some((h) => h.id === def.id)) {
      baseHabits.push(def);
    }
  }

  return {
    habits: baseHabits,
    logs: Array.isArray(raw?.logs) ? raw.logs : [],
    monthlyOverrides: raw?.monthlyOverrides && typeof raw.monthlyOverrides === 'object' ? raw.monthlyOverrides : {},
    lastSyncedAt: raw?.lastSyncedAt,
    lastHealthkitSyncAt: raw?.lastHealthkitSyncAt,
    lastHealthkitSyncSummary: raw?.lastHealthkitSyncSummary,
    lastSpanishSyncAt: raw?.lastSpanishSyncAt,
  };
}

const SPANISH_SYNC_URL = 'https://spanish-app-kappa-mauve.vercel.app/api/sync';

export async function syncSpanishAppIntoHabitStore(store: HabitTrackerStore): Promise<HabitTrackerStore> {
  try {
    const res = await fetch(SPANISH_SYNC_URL, {
      cache: 'no-store',
      signal: AbortSignal.timeout(5000),
    });
    if (!res.ok) return store;
    const json = await res.json();
    const rec = (json?.record || json || {}) as Record<string, unknown>;
    const backup = (rec.backup && typeof rec.backup === 'object' ? rec.backup : {}) as Record<string, unknown>;

    const speakingDates = new Map<string, string>(); // date -> topic
    if (Array.isArray(backup.sessions)) {
      for (const s of backup.sessions as Record<string, unknown>[]) {
        const dt = String(s?.date || '').slice(0, 10);
        if (/^\d{4}-\d{2}-\d{2}$/.test(dt)) {
          speakingDates.set(dt, String(s?.topic || 'Speaking'));
        }
      }
    }

    const quizDates = new Map<string, string>(); // date -> score summary
    if (Array.isArray(backup.hist)) {
      for (const h of backup.hist as Record<string, unknown>[]) {
        const dt = String(h?.date || '').slice(0, 10);
        if (/^\d{4}-\d{2}-\d{2}$/.test(dt) && Number(h?.total || 0) > 0) {
          quizDates.set(dt, `${h.score ?? 0}/${h.total}`);
        }
      }
    }
    if (rec.quizDone === true && typeof rec.quizDate === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(rec.quizDate)) {
      quizDates.set(rec.quizDate, `${rec.quizScore ?? 0}/${rec.quizTotal ?? 0}`);
    }

    const existingKeys = new Set(store.logs.map((l) => `${l.habitId}|${l.date}`));
    const mergedLogs = [...store.logs];
    const nowIso = new Date().toISOString();
    let changed = false;

    for (const [dt, topic] of speakingDates.entries()) {
      const k = `spanish_speaking|${dt}`;
      if (!existingKeys.has(k)) {
        mergedLogs.push({
          id: `spanish_spk_${dt}`,
          habitId: 'spanish_speaking',
          date: dt,
          count: 1,
          source: 'spanish_app',
          note: topic,
          createdAt: nowIso,
        });
        existingKeys.add(k);
        changed = true;
      }
    }

    for (const [dt, scoreStr] of quizDates.entries()) {
      const k = `spanish_quiz|${dt}`;
      if (!existingKeys.has(k)) {
        mergedLogs.push({
          id: `spanish_quiz_${dt}`,
          habitId: 'spanish_quiz',
          date: dt,
          count: 1,
          source: 'spanish_app',
          note: `クイズ ${scoreStr}`,
          createdAt: nowIso,
        });
        existingKeys.add(k);
        changed = true;
      }
    }

    if (changed) {
      const next: HabitTrackerStore = {
        ...store,
        logs: mergedLogs,
        lastSpanishSyncAt: nowIso,
      };
      await saveHabitStore(next).catch(() => {});
      return next;
    }
    return store;
  } catch {
    return store;
  }
}

export async function saveHabitStore(store: HabitTrackerStore): Promise<void> {
  if (!supabase) return;
  await supabase.from('lifeplan_kv').upsert({
    key: HABIT_TRACKER_KV_KEY,
    data: store,
    updated_at: new Date().toISOString(),
  });
}

export interface HabitStatItem {
  habit: HabitDef;
  todayDone: boolean;
  thisMonthCount: number;
  prevMonthToDateCount: number;
  thisWeekCount: number;
  prevWeekCount: number;
  weeklyAvg: number;
  monthlyAvg: number;
  monthlySeries: { month: string; count: number; fromOverride: boolean }[];
  heatmap: { date: string; count: number }[];
}

// ISO月曜始まりの週初日(YYYY-MM-DD)を返す
export function getMondayIso(isoDate: string): string {
  const [y, m, d] = isoDate.split('-').map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d));
  const dow = dt.getUTCDay(); // 0=Sun, 1=Mon, ...
  const diff = dow === 0 ? -6 : 1 - dow;
  return addDaysIso(isoDate, diff);
}

export function computeHabitStats(store: HabitTrackerStore, todayIso: string): HabitStatItem[] {
  const months = getLast12Months(todayIso);
  const thisMonth = todayIso.slice(0, 7);
  const dayOfMonth = Number(todayIso.slice(8, 10));
  const prevMonth = months[months.length - 2] || thisMonth;
  const thisWeekStart = getMondayIso(todayIso);
  const prevWeekStart = addDaysIso(thisWeekStart, -7);
  const prevWeekEnd = addDaysIso(thisWeekStart, -1);

  // 直近26週(182日)の日付配列
  const heatmapStart = addDaysIso(todayIso, -181);
  const heatmapDates: string[] = [];
  for (let i = 0; i < 182; i++) {
    heatmapDates.push(addDaysIso(heatmapStart, i));
  }

  return store.habits
    .filter((h) => h.active !== false)
    .map((habit) => {
      const hLogs = store.logs.filter((l) => l.habitId === habit.id && (l.count || 0) > 0);
      const byDate = new Map<string, number>();
      for (const l of hLogs) {
        byDate.set(l.date, (byDate.get(l.date) || 0) + (l.count || 1));
      }

      const overrides = store.monthlyOverrides?.[habit.id] || {};

      const monthlySeries = months.map((ym) => {
        let logCount = 0;
        for (const [dt, cnt] of byDate.entries()) {
          if (dt.startsWith(ym)) logCount += cnt > 0 ? 1 : 0;
        }
        const ov = typeof overrides[ym] === 'number' ? overrides[ym] : undefined;
        if (ov !== undefined && ov > logCount) {
          return { month: ym, count: ov, fromOverride: true };
        }
        return { month: ym, count: logCount, fromOverride: false };
      });

      const thisMonthEntry = monthlySeries[monthlySeries.length - 1];
      const thisMonthCount = thisMonthEntry ? thisMonthEntry.count : 0;

      // 先月同日比（日別ログがあれば同日まで、なければ月別オーバーライドの日割り推定）
      let prevMonthToDateCount = 0;
      let hasPrevDaily = false;
      for (const [dt, cnt] of byDate.entries()) {
        if (dt.startsWith(prevMonth) && cnt > 0) {
          hasPrevDaily = true;
          if (Number(dt.slice(8, 10)) <= dayOfMonth) {
            prevMonthToDateCount += 1;
          }
        }
      }
      if (!hasPrevDaily && typeof overrides[prevMonth] === 'number') {
        prevMonthToDateCount = Math.round((overrides[prevMonth] * dayOfMonth) / 30);
      }

      let thisWeekCount = 0;
      let prevWeekCount = 0;
      for (const [dt, cnt] of byDate.entries()) {
        if (cnt <= 0) continue;
        if (dt >= thisWeekStart && dt <= todayIso) thisWeekCount += 1;
        if (dt >= prevWeekStart && dt <= prevWeekEnd) prevWeekCount += 1;
      }

      // 過去8週（今週除く）の週平均
      let past8WeeksTotal = 0;
      const eightWeeksAgo = addDaysIso(thisWeekStart, -56);
      for (const [dt, cnt] of byDate.entries()) {
        if (cnt > 0 && dt >= eightWeeksAgo && dt < thisWeekStart) {
          past8WeeksTotal += 1;
        }
      }
      // 日別ログがまだ少ない場合、月別オーバーライドから週平均を補完
      const nonZeroMonths = monthlySeries.slice(0, -1).filter((m) => m.count > 0);
      const monthlyAvg =
        nonZeroMonths.length > 0
          ? Math.round((nonZeroMonths.reduce((s, m) => s + m.count, 0) / nonZeroMonths.length) * 10) / 10
          : 0;
      const weeklyAvg =
        past8WeeksTotal > 0
          ? Math.round((past8WeeksTotal / 8) * 10) / 10
          : monthlyAvg > 0
          ? Math.round((monthlyAvg / 4.33) * 10) / 10
          : 0;

      const heatmap = heatmapDates.map((d) => ({
        date: d,
        count: byDate.get(d) || 0,
      }));

      return {
        habit,
        todayDone: (byDate.get(todayIso) || 0) > 0,
        thisMonthCount,
        prevMonthToDateCount,
        thisWeekCount,
        prevWeekCount,
        weeklyAvg,
        monthlyAvg,
        monthlySeries,
        heatmap,
      };
    });
}
