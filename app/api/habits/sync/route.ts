import { NextRequest, NextResponse } from 'next/server';
import { getJstTodayIso, loadHabitStore, saveHabitStore } from '@/lib/habit-tracker';

interface IncomingWorkout {
  type?: string;
  habitId?: string;
  date?: string;
  distanceKm?: number;
  durationMin?: number;
}

function normalizeDateToJstIso(raw?: string): string {
  if (!raw || !raw.trim()) return getJstTodayIso();
  const s = raw.trim();
  const m = s.match(/(\d{4})[\/\-年\.](\d{1,2})[\/\-月\.](\d{1,2})/);
  if (m) {
    return `${m[1]}-${m[2].padStart(2, '0')}-${m[3].padStart(2, '0')}`;
  }
  const parsed = new Date(s);
  if (!Number.isNaN(parsed.getTime())) {
    return new Date(parsed.getTime() + 9 * 3600_000).toISOString().slice(0, 10);
  }
  return getJstTodayIso();
}

function mapWorkoutToHabitId(w: IncomingWorkout): string | null {
  if (w.habitId) return w.habitId;
  const t = (w.type || '').toLowerCase();
  if (
    t.includes('run') ||
    t.includes('ランニング') ||
    t.includes('ジョギング') ||
    t.includes('running')
  ) {
    // 1km以上のルール（距離が送られていない場合はカウント）
    if (typeof w.distanceKm === 'number' && w.distanceKm > 0 && w.distanceKm < 1.0) {
      return null;
    }
    return 'run';
  }
  if (
    t.includes('flex') ||
    t.includes('柔軟') ||
    t.includes('ストレッチ') ||
    t.includes('stretch') ||
    t.includes('mind and body') ||
    t.includes('cooldown') ||
    t.includes('クールダウン')
  ) {
    return 'stretch';
  }
  return null;
}

export async function POST(req: NextRequest) {
  try {
    const contentType = req.headers.get('content-type') || '';
    const rawText = await req.text();
    const workouts: IncomingWorkout[] = [];

    if (contentType.includes('application/json') || rawText.trim().startsWith('{') || rawText.trim().startsWith('[')) {
      try {
        const parsed = JSON.parse(rawText);
        if (Array.isArray(parsed)) {
          workouts.push(...parsed);
        } else if (Array.isArray(parsed?.workouts)) {
          workouts.push(...parsed.workouts);
        } else if (parsed && typeof parsed === 'object') {
          workouts.push(parsed);
        }
      } catch {
        // Fallback to line-based parsing below
      }
    }

    if (workouts.length === 0 && rawText.trim()) {
      // iPhoneショートカットのテキストリスト形式にも対応:
      // 例: "ランニング,2026-12-12,3.4" / "柔軟,2026/12/12,15"
      for (const line of rawText.split(/\r?\n/)) {
        const trimmed = line.trim();
        if (!trimmed) continue;
        const parts = trimmed.split(/[,\t|]+/).map((p) => p.trim());
        const type = parts[0] || '';
        const date = parts[1] || '';
        const distNum = parts[2] ? Number(parts[2].replace(/[^\d.]/g, '')) : undefined;
        workouts.push({
          type,
          date,
          distanceKm: Number.isFinite(distNum) ? distNum : undefined,
        });
      }
    }

    const store = await loadHabitStore();
    let added = 0;
    let skipped = 0;

    for (const w of workouts) {
      const habitId = mapWorkoutToHabitId(w);
      if (!habitId) {
        skipped++;
        continue;
      }
      const date = normalizeDateToJstIso(w.date);
      const exists = store.logs.some((l) => l.habitId === habitId && l.date === date);
      if (exists) {
        skipped++;
        continue;
      }
      store.logs.push({
        id: `hk_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
        habitId,
        date,
        count: 1,
        value: w.distanceKm || w.durationMin,
        source: 'healthkit',
        note: w.type || undefined,
        createdAt: new Date().toISOString(),
      });
      added++;
    }

    store.lastSyncedAt = new Date().toISOString();
    await saveHabitStore(store);

    return NextResponse.json({
      ok: true,
      received: workouts.length,
      added,
      skipped,
      lastSyncedAt: store.lastSyncedAt,
    });
  } catch (err) {
    return NextResponse.json({ ok: false, error: String(err) }, { status: 500 });
  }
}
