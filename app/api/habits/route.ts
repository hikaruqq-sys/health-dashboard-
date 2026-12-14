import { NextRequest, NextResponse } from 'next/server';
import {
  computeHabitStats,
  getJstTodayIso,
  loadHabitStore,
  saveHabitStore,
  syncSpanishAppIntoHabitStore,
  type HabitDef,
  type HabitSource,
} from '@/lib/habit-tracker';

const WIDGET_SECRET = process.env.WIDGET_SECRET || '0a0b42d75ffabbd9acd1e5fa2fe80df0';

export async function GET() {
  try {
    const todayIso = getJstTodayIso();
    const rawStore = await loadHabitStore();
    const store = await syncSpanishAppIntoHabitStore(rawStore);
    const stats = computeHabitStats(store, todayIso);
    return NextResponse.json({
      ok: true,
      todayIso,
      store,
      stats,
      syncUrl: `https://health-dashboard-dusky-xi.vercel.app/api/habits/sync?key=${WIDGET_SECRET}`,
    });
  } catch (err) {
    return NextResponse.json({ ok: false, error: String(err) }, { status: 500 });
  }
}

export async function POST(req: NextRequest) {
  try {
    const body = await req.json();
    const action = String(body?.action || '');
    const store = await loadHabitStore();
    const todayIso = getJstTodayIso();

    if (action === 'toggle_log') {
      const habitId = String(body.habitId || '').trim();
      const date = String(body.date || todayIso).slice(0, 10);
      if (!habitId || !/^\d{4}-\d{2}-\d{2}$/.test(date)) {
        return NextResponse.json({ ok: false, error: 'invalid habitId or date' }, { status: 400 });
      }
      const existingIdx = store.logs.findIndex((l) => l.habitId === habitId && l.date === date);
      let done = false;
      if (existingIdx >= 0) {
        store.logs.splice(existingIdx, 1);
        done = false;
      } else {
        store.logs.push({
          id: `log_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
          habitId,
          date,
          count: 1,
          source: 'manual',
          createdAt: new Date().toISOString(),
        });
        done = true;
      }
      await saveHabitStore(store);
      return NextResponse.json({
        ok: true,
        done,
        stats: computeHabitStats(store, todayIso),
      });
    }

    if (action === 'add_habit') {
      const name = String(body.name || '').trim();
      if (!name) {
        return NextResponse.json({ ok: false, error: 'name required' }, { status: 400 });
      }
      const id = `habit_${Date.now().toString(36)}`;
      const newHabit: HabitDef = {
        id,
        name: name.slice(0, 40),
        icon: String(body.icon || '✨').slice(0, 8),
        color: String(body.color || '#d9a84e'),
        monthlyTarget: Math.max(1, Math.min(31, Number(body.monthlyTarget) || 15)),
        source: (body.source as HabitSource) || 'manual',
        active: true,
      };
      store.habits.push(newHabit);
      await saveHabitStore(store);
      return NextResponse.json({ ok: true, habit: newHabit, stats: computeHabitStats(store, todayIso) });
    }

    if (action === 'update_habit') {
      const id = String(body.id || '');
      const target = store.habits.find((h) => h.id === id);
      if (!target) {
        return NextResponse.json({ ok: false, error: 'habit not found' }, { status: 404 });
      }
      if (body.name) target.name = String(body.name).trim().slice(0, 40);
      if (body.icon) target.icon = String(body.icon).slice(0, 8);
      if (body.color) target.color = String(body.color);
      if (body.monthlyTarget !== undefined) {
        target.monthlyTarget = Math.max(1, Math.min(31, Number(body.monthlyTarget) || 10));
      }
      await saveHabitStore(store);
      return NextResponse.json({ ok: true, stats: computeHabitStats(store, todayIso) });
    }

    if (action === 'delete_habit') {
      const id = String(body.id || '');
      store.habits = store.habits.filter((h) => h.id !== id);
      await saveHabitStore(store);
      return NextResponse.json({ ok: true, stats: computeHabitStats(store, todayIso) });
    }

    if (action === 'import_notion') {
      const habitId = String(body.habitId || '').trim();
      if (!habitId) {
        return NextResponse.json({ ok: false, error: 'habitId required' }, { status: 400 });
      }
      if (!store.monthlyOverrides[habitId]) {
        store.monthlyOverrides[habitId] = {};
      }
      let imported = 0;

      // 1) Structured rows: [{ month: "2026-01", count: 10 }]
      if (Array.isArray(body.rows)) {
        for (const r of body.rows) {
          const ym = normalizeYearMonth(String(r?.month || ''));
          const cnt = Number(r?.count);
          if (ym && Number.isFinite(cnt) && cnt >= 0) {
            store.monthlyOverrides[habitId][ym] = Math.round(cnt);
            imported++;
          }
        }
      }

      // 2) Raw CSV / TSV / pasted text lines: "2026-01, 10" or "2026/1\t8" or "2026年1月 12回"
      if (typeof body.rawText === 'string' && body.rawText.trim()) {
        const lines = body.rawText.split(/\r?\n/);
        for (const line of lines) {
          const trimmed = line.trim();
          if (!trimmed) continue;
          const m = trimmed.match(/(\d{4})[\/\-年\.](\d{1,2})[^\d]*(\d+)/);
          if (m) {
            const ym = `${m[1]}-${m[2].padStart(2, '0')}`;
            const cnt = Number(m[3]);
            if (Number.isFinite(cnt) && cnt >= 0) {
              store.monthlyOverrides[habitId][ym] = Math.round(cnt);
              imported++;
            }
          }
        }
      }

      await saveHabitStore(store);
      return NextResponse.json({
        ok: true,
        imported,
        stats: computeHabitStats(store, todayIso),
      });
    }

    return NextResponse.json({ ok: false, error: 'unknown action' }, { status: 400 });
  } catch (err) {
    return NextResponse.json({ ok: false, error: String(err) }, { status: 500 });
  }
}

function normalizeYearMonth(raw: string): string | null {
  const m = raw.trim().match(/^(\d{4})[\/\-年\.](\d{1,2})/);
  if (!m) return null;
  return `${m[1]}-${m[2].padStart(2, '0')}`;
}
