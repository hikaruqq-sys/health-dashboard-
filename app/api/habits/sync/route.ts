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

function parseDistanceKm(raw?: string | number): number | undefined {
  if (typeof raw === 'number') {
    return Number.isFinite(raw) ? raw : undefined;
  }
  if (!raw || typeof raw !== 'string') return undefined;
  const s = raw.trim().toLowerCase().replace(/,/g, '');
  if (!s) return undefined;
  const numMatch = s.match(/(\d+(?:\.\d+)?)/);
  if (!numMatch) return undefined;
  const val = Number(numMatch[1]);
  if (!Number.isFinite(val)) return undefined;
  // "3400 m" or "3400m" (not "km") -> convert to km
  if (/(^|\s|\d)m(?!i|a|o)/.test(s) && !s.includes('km')) {
    return val / 1000;
  }
  return val;
}

function mapWorkoutToHabitId(w: IncomingWorkout): string | null {
  if (w.habitId) return w.habitId;
  const t = (w.type || '').toLowerCase();
  if (
    t.includes('run') ||
    t.includes('ランニング') ||
    t.includes('ジョギング') ||
    t.includes('トレッドミル') ||
    t.includes('treadmill') ||
    t.includes('jog')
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
    t.includes('mind & body') ||
    t.includes('マインド') ||
    t.includes('cooldown') ||
    t.includes('cool down') ||
    t.includes('クールダウン')
  ) {
    return 'stretch';
  }
  return null;
}

function parseLineToWorkout(line: string): IncomingWorkout | null {
  const trimmed = line.trim();
  if (!trimmed) return null;
  const parts = trimmed.split(/[,\t|]+/).map((p) => p.trim());
  const type = parts[0] || '';
  const date = parts[1] || '';
  const distanceKm = parseDistanceKm(parts[2]);
  return { type, date, distanceKm };
}

export async function GET() {
  try {
    const store = await loadHabitStore();
    const healthkitSyncedCount = store.logs.filter((l) => l.id.startsWith('hk_')).length;
    return NextResponse.json({
      ok: true,
      healthkitSyncedCount,
      lastHealthkitSyncAt: store.lastHealthkitSyncAt || null,
      lastHealthkitSyncSummary: store.lastHealthkitSyncSummary || null,
      lastSpanishSyncAt: store.lastSpanishSyncAt || null,
    });
  } catch (err) {
    return NextResponse.json({ ok: false, error: String(err) }, { status: 500 });
  }
}

export async function POST(req: NextRequest) {
  try {
    const contentType = (req.headers.get('content-type') || '').toLowerCase();
    const workouts: IncomingWorkout[] = [];
    let rawSample = '';

    if (contentType.includes('multipart/form-data') || contentType.includes('application/x-www-form-urlencoded')) {
      const form = await req.formData();
      const entries: string[] = [];
      for (const [k, v] of form.entries()) {
        const text = typeof v === 'string' ? v : await v.text();
        if (text.trim()) entries.push(text.trim());
        if (!rawSample && text.trim()) rawSample = `${k}=${text.trim()}`.slice(0, 200);
      }
      for (const block of entries) {
        if (block.startsWith('{') || block.startsWith('[')) {
          try {
            const parsed = JSON.parse(block);
            if (Array.isArray(parsed)) workouts.push(...parsed);
            else if (Array.isArray(parsed?.workouts)) workouts.push(...parsed.workouts);
            else if (parsed && typeof parsed === 'object') workouts.push(parsed);
            continue;
          } catch {
            // fallback to line parsing
          }
        }
        for (const line of block.split(/\r?\n/)) {
          const w = parseLineToWorkout(line);
          if (w) workouts.push(w);
        }
      }
    } else {
      const rawText = await req.text();
      rawSample = rawText.trim().slice(0, 200);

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
          const w = parseLineToWorkout(line);
          if (w) workouts.push(w);
        }
      }
    }

    const store = await loadHabitStore();
    let added = 0;
    let skipped = 0;
    const skippedReasons: string[] = [];

    for (const w of workouts) {
      const normalizedW: IncomingWorkout = {
        ...w,
        distanceKm: parseDistanceKm(w.distanceKm),
      };
      const habitId = mapWorkoutToHabitId(normalizedW);
      if (!habitId) {
        skipped++;
        if (skippedReasons.length < 5) {
          skippedReasons.push(`unmatched:${w.type || '(empty)'}:${normalizedW.distanceKm ?? ''}`);
        }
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
        value: normalizedW.distanceKm || normalizedW.durationMin,
        source: 'healthkit',
        note: w.type || undefined,
        createdAt: new Date().toISOString(),
      });
      added++;
    }

    const nowIso = new Date().toISOString();
    store.lastSyncedAt = nowIso;
    store.lastHealthkitSyncAt = nowIso;
    store.lastHealthkitSyncSummary = {
      received: workouts.length,
      added,
      skipped,
      ...(rawSample ? { sample: rawSample } : {}),
    };
    await saveHabitStore(store);

    return NextResponse.json({
      ok: true,
      received: workouts.length,
      added,
      skipped,
      skippedReasons,
      lastSyncedAt: store.lastHealthkitSyncAt,
      lastHealthkitSyncAt: store.lastHealthkitSyncAt,
      lastHealthkitSyncSummary: store.lastHealthkitSyncSummary,
    });
  } catch (err) {
    return NextResponse.json({ ok: false, error: String(err) }, { status: 500 });
  }
}
