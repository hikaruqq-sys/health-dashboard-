import { NextRequest, NextResponse } from 'next/server';
import {
  buildTasksFlexMessage,
  getJstTodayIso,
  loadPendingHubTasks,
  pushLine,
} from '@/lib/line';
import { supabase } from '@/lib/supabase';

const LAST_NOTIFY_KEY = 'agy_line_last_notified_date_v1';

export async function GET(req: NextRequest) {
  try {
    const userId = process.env.LINE_USER_ID;
    if (!userId) {
      return NextResponse.json({ ok: false, error: 'LINE_USER_ID not configured' }, { status: 500 });
    }

    const todayIso = getJstTodayIso();
    const force = req.nextUrl.searchParams.get('force') === '1';

    // 1日1回ガード（force=1以外で同日送信済みなら重複送信しない）
    if (!force && supabase) {
      const { data: lastRes } = await supabase
        .from('lifeplan_kv')
        .select('data')
        .eq('key', LAST_NOTIFY_KEY)
        .maybeSingle();
      if (lastRes?.data === todayIso) {
        return NextResponse.json({
          ok: true,
          sent: false,
          today: todayIso,
          reason: 'already_notified_today',
        });
      }
    }

    const pending = await loadPendingHubTasks(todayIso);

    if (pending.length === 0 && !force) {
      return NextResponse.json({
        ok: true,
        sent: false,
        today: todayIso,
        pendingCount: 0,
        reason: 'no_pending_tasks',
      });
    }

    const message =
      pending.length > 0
        ? buildTasksFlexMessage(pending, todayIso)
        : {
            type: 'text',
            text: `☀️ おはようございます！（${todayIso}）\n現在、未完了タスクはありません 🎉`,
          };

    const res = await pushLine(userId, [message]);
    if (!res.ok) {
      return NextResponse.json(
        { ok: false, error: 'LINE push failed', status: res.status, detail: res.detail },
        { status: 502 }
      );
    }

    if (supabase) {
      await supabase.from('lifeplan_kv').upsert({
        key: LAST_NOTIFY_KEY,
        data: todayIso,
        updated_at: new Date().toISOString(),
      });
    }

    return NextResponse.json({
      ok: true,
      sent: true,
      today: todayIso,
      pendingCount: pending.length,
    });
  } catch (e) {
    return NextResponse.json({ ok: false, error: String(e) }, { status: 500 });
  }
}

export async function POST(req: NextRequest) {
  return GET(req);
}
