import { NextRequest, NextResponse } from 'next/server';
import { loadWidgetData } from '@/lib/store';
import { supabase } from '@/lib/supabase';

const CALENDAR_KEY = 'agy_hub_calendar_v1';
const DONE_OVERRIDES_KEY = 'agy_hub_done_overrides_v1';

function targetAppToUrl(targetApp: string): string {
  if (/Stocks|決算/i.test(targetApp)) return 'https://money-dashboard-iota-three.vercel.app/companies';
  if (/Macro|経済/i.test(targetApp)) return 'https://money-dashboard-iota-three.vercel.app/economics';
  if (/Budget|MF/i.test(targetApp)) return 'https://money-dashboard-iota-three.vercel.app/budget';
  if (/Assets/i.test(targetApp)) return 'https://money-dashboard-iota-three.vercel.app/assets';
  if (/Tennis/i.test(targetApp)) return 'https://tennis-score-pi.vercel.app';
  return 'https://health-dashboard-dusky-xi.vercel.app';
}

// Read-only endpoint consumed by the Scriptable widget.
// ?key=... -> default health widget
// ?key=...&mode=tasks -> upcoming undone tasks (earnings, econ, CSV) with direct URLs!
export async function GET(req: NextRequest) {
  const secret = process.env.WIDGET_SECRET || '0a0b42d75ffabbd9acd1e5fa2fe80df0';
  const key = req.nextUrl.searchParams.get('key');
  if (key !== secret) {
    return NextResponse.json({ error: 'unauthorized' }, { status: 401 });
  }

  const mode = req.nextUrl.searchParams.get('mode') || 'health';
  if (mode === 'earnings_weight') {
    try {
      const todayIso = new Date(Date.now() + 9 * 3600_000).toISOString().slice(0, 10);
      const [widgetData, calRes] = await Promise.all([
        loadWidgetData().catch(() => null),
        supabase ? supabase.from('lifeplan_kv').select('data').eq('key', CALENDAR_KEY).maybeSingle() : Promise.resolve({ data: null }),
      ]);
      const customTasks = Array.isArray(calRes.data?.data) ? (calRes.data.data as Record<string, unknown>[]) : [];
      const earnings = customTasks
        .filter((t) => String(t.category || '') === 'ir' || /決算/.test(String(t.label || '')))
        .map((t) => ({
          id: String(t.id || ''),
          date: String(t.date || ''),
          label: String(t.label || '').replace(/^決算:\s*/, ''),
        }))
        .filter((e) => e.date >= todayIso)
        .sort((a, b) => a.date.localeCompare(b.date))
        .slice(0, 5);

      const weight = Array.isArray(widgetData?.weight) ? widgetData.weight.slice(-30) : [];
      return NextResponse.json({
        ok: true,
        today: todayIso,
        earnings,
        weight,
        companiesUrl: 'https://money-dashboard-iota-three.vercel.app/companies',
      });
    } catch (e) {
      return NextResponse.json({ ok: false, error: String(e) }, { status: 500 });
    }
  }
  if (mode === 'tasks') {
    try {
      const todayIso = new Date().toISOString().slice(0, 10);
      const [calRes, doneRes] = await Promise.all([
        supabase ? supabase.from('lifeplan_kv').select('data').eq('key', CALENDAR_KEY).maybeSingle() : Promise.resolve({ data: null }),
        supabase ? supabase.from('lifeplan_kv').select('data').eq('key', DONE_OVERRIDES_KEY).maybeSingle() : Promise.resolve({ data: null }),
      ]);
      const customTasks = Array.isArray(calRes.data?.data) ? (calRes.data.data as Record<string, unknown>[]) : [];
      const doneMap = (doneRes.data?.data && typeof doneRes.data.data === 'object' ? doneRes.data.data : {}) as Record<string, boolean>;

      // Merge upcoming recurring milestones + custom/IR tasks
      const tasks = customTasks
        .map((t) => {
          const id = String(t.id || '');
          const done = doneMap[id] ?? Boolean(t.done);
          const targetApp = String(t.targetApp || 'Life: Hub');
          return {
            id,
            date: String(t.date || ''),
            icon: String(t.icon || '📌'),
            label: String(t.label || ''),
            targetApp,
            url: targetAppToUrl(targetApp),
            done,
            overdue: !done && String(t.date || '') < todayIso,
          };
        })
        .filter((t) => !t.done && t.date >= '2026-11-01')
        .sort((a, b) => a.date.localeCompare(b.date))
        .slice(0, 8);

      return NextResponse.json({
        ok: true,
        today: todayIso,
        pendingCount: tasks.length,
        tasks,
        hubUrl: 'https://health-dashboard-dusky-xi.vercel.app',
      });
    } catch (e) {
      return NextResponse.json({ ok: false, error: String(e) }, { status: 500 });
    }
  }

  try {
    const data = await loadWidgetData();
    if (!data) {
      return NextResponse.json({ error: 'no_data', weight: [], pfc: [] }, { status: 404 });
    }
    return NextResponse.json(data);
  } catch (e) {
    return NextResponse.json({ error: 'load_failed', detail: String(e) }, { status: 500 });
  }
}
