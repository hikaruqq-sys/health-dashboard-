import crypto from 'crypto';
import { supabase } from '@/lib/supabase';

const CALENDAR_KEY = 'agy_hub_calendar_v1';
const DONE_OVERRIDES_KEY = 'agy_hub_done_overrides_v1';

export interface LineHubTask {
  id: string;
  date: string;
  icon: string;
  label: string;
  targetApp: string;
  done: boolean;
  overdue: boolean;
  url: string;
}

export function getJstTodayIso(): string {
  const now = new Date();
  const jst = new Date(now.getTime() + 9 * 60 * 60 * 1000);
  return jst.toISOString().slice(0, 10);
}

export function verifyLineSignature(rawBody: string, signature: string | null): boolean {
  const secret = process.env.LINE_CHANNEL_SECRET;
  if (!secret || !signature) return false;
  const expected = crypto
    .createHmac('sha256', secret)
    .update(rawBody)
    .digest('base64');
  try {
    return crypto.timingSafeEqual(Buffer.from(expected), Buffer.from(signature));
  } catch {
    return false;
  }
}

export async function replyLine(replyToken: string, messages: unknown[]): Promise<boolean> {
  const token = process.env.LINE_CHANNEL_ACCESS_TOKEN;
  if (!token || !replyToken) return false;
  const res = await fetch('https://api.line.me/v2/bot/message/reply', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${token}`,
    },
    body: JSON.stringify({ replyToken, messages }),
  });
  return res.ok;
}

export async function pushLine(to: string, messages: unknown[]): Promise<{ ok: boolean; status: number; detail?: string }> {
  const token = process.env.LINE_CHANNEL_ACCESS_TOKEN;
  if (!token || !to) return { ok: false, status: 500, detail: 'LINE env vars not configured' };
  const res = await fetch('https://api.line.me/v2/bot/message/push', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${token}`,
    },
    body: JSON.stringify({ to, messages }),
  });
  if (!res.ok) {
    const detail = await res.text().catch(() => '');
    return { ok: false, status: res.status, detail };
  }
  return { ok: true, status: res.status };
}

export async function fetchLineFileText(messageId: string): Promise<string> {
  const token = process.env.LINE_CHANNEL_ACCESS_TOKEN;
  if (!token) throw new Error('LINE_CHANNEL_ACCESS_TOKEN missing');
  const res = await fetch(`https://api-data.line.me/v2/bot/message/${encodeURIComponent(messageId)}/content`, {
    headers: { Authorization: `Bearer ${token}` },
  });
  if (!res.ok) throw new Error(`LINE content fetch failed: ${res.status}`);
  const buf = Buffer.from(await res.arrayBuffer());
  // Try UTF-8 first; if replacement characters appear heavily, fallback to Shift_JIS
  const utf8 = buf.toString('utf-8');
  const badChars = (utf8.match(/\uFFFD/g) || []).length;
  if (badChars > 3) {
    try {
      return new TextDecoder('shift-jis').decode(buf);
    } catch {
      return utf8;
    }
  }
  return utf8;
}

const WIDGET_SECRET = process.env.WIDGET_SECRET || '0a0b42d75ffabbd9acd1e5fa2fe80df0';

function resolveTaskAction(task: { id: string; label: string; targetApp: string }): { url: string; buttonLabel: string; isCsv: boolean } {
  const txt = `${task.id} ${task.label} ${task.targetApp}`;
  const baseUpload = `https://health-dashboard-dusky-xi.vercel.app/upload?key=${encodeURIComponent(WIDGET_SECRET)}&openExternalBrowser=1`;

  if (/買い物.*CSV|rec_shopping|rec_shop/i.test(txt)) {
    return { url: `${baseUpload}&type=shopping`, buttonLabel: '📤 CSVを選ぶ', isCsv: true };
  }
  if (/食事.*CSV|TANITA|rec_health|rec_meals/i.test(txt)) {
    return { url: `${baseUpload}&type=meals`, buttonLabel: '📤 CSVを選ぶ', isCsv: true };
  }
  if (/思考.*CSV|Daily\s*Log|rec_thought/i.test(txt)) {
    return { url: `${baseUpload}&type=lifelog`, buttonLabel: '📤 CSVを選ぶ', isCsv: true };
  }
  if (/Stocks|決算/i.test(txt)) {
    return { url: 'https://money-dashboard-iota-three.vercel.app/companies', buttonLabel: '🏢 決算ページ', isCsv: false };
  }
  if (/雇用統計|rec_nfp|econ_2026-12-04/i.test(txt)) {
    return { url: 'https://jp.investing.com/economic-calendar/nonfarm-payrolls-227', buttonLabel: '📊 Investing確認', isCsv: false };
  }
  if (/米CPI|rec_cpi|econ_2026-12-10/i.test(txt)) {
    return { url: 'https://jp.investing.com/economic-calendar/cpi-733', buttonLabel: '📊 Investing確認', isCsv: false };
  }
  if (/PPI/i.test(txt)) {
    return { url: 'https://jp.investing.com/economic-calendar/core-ppi-735', buttonLabel: '📊 Investing確認', isCsv: false };
  }
  if (/10年債|rec_yield/i.test(txt)) {
    return { url: 'https://jp.investing.com/rates-bonds/u.s.-10-year-bond-yield', buttonLabel: '📊 10年債確認', isCsv: false };
  }
  if (/短観/i.test(txt)) {
    return { url: 'https://www.boj.or.jp/statistics/tk/', buttonLabel: '🏛️ 日銀短観確認', isCsv: false };
  }
  if (/Macro|経済/i.test(txt)) {
    return { url: 'https://money-dashboard-iota-three.vercel.app/economics', buttonLabel: '📈 経済ページ', isCsv: false };
  }
  if (/Budget|MoneyForward|MF/i.test(txt)) {
    return { url: 'https://money-dashboard-iota-three.vercel.app/budget', buttonLabel: '🧾 家計ページ', isCsv: false };
  }
  if (/Assets/i.test(txt)) {
    return { url: 'https://money-dashboard-iota-three.vercel.app/assets', buttonLabel: '💰 資産ページ', isCsv: false };
  }
  if (/Tennis/i.test(txt)) {
    return { url: 'https://tennis-score-pi.vercel.app', buttonLabel: '🎾 テニス開く', isCsv: false };
  }
  return { url: 'https://health-dashboard-dusky-xi.vercel.app', buttonLabel: '🔗 開く', isCsv: false };
}

function targetAppToUrl(targetApp: string): string {
  return resolveTaskAction({ id: '', label: '', targetApp }).url;
}

function generateRecurringTasksForMonth(year: number, month: number): Omit<LineHubTask, 'overdue' | 'url'>[] {
  const ym = `${year}-${String(month).padStart(2, '0')}`;
  const daysInMonth = new Date(year, month, 0).getDate();
  const fmt = (d: number) => `${ym}-${String(d).padStart(2, '0')}`;

  let firstFri = 1;
  let firstSat = 1;
  let firstSun = 1;
  let lastSun = daysInMonth;
  const allSats: number[] = [];

  for (let d = 1; d <= daysInMonth; d++) {
    const dow = new Date(year, month - 1, d).getDay();
    if (dow === 5 && firstFri === 1 && new Date(year, month - 1, 1).getDay() !== 5) firstFri = d;
    if (dow === 6) {
      if (allSats.length === 0) firstSat = d;
      allSats.push(d);
    }
    if (dow === 0) {
      if (firstSun === 1 && new Date(year, month - 1, 1).getDay() !== 0) firstSun = d;
      lastSun = d;
    }
  }
  if (new Date(year, month - 1, 1).getDay() === 5) firstFri = 1;
  if (new Date(year, month - 1, 1).getDay() === 0) firstSun = 1;

  const hasExactEcon = ym === '2026-12';
  const list: Omit<LineHubTask, 'overdue' | 'url'>[] = [
    { id: `rec_yield_${ym}`, date: fmt(1), icon: '🏦', label: '日米10年債(月初)', targetApp: 'Money: Macro', done: fmt(1) < '2026-11-28' },
    ...(!hasExactEcon
      ? [{ id: `rec_nfp_${ym}`, date: fmt(firstFri), icon: '💼', label: '米雇用統計・失業率', targetApp: 'Money: Macro', done: fmt(firstFri) < '2026-11-28' }]
      : []),
    { id: `rec_health_${ym}`, date: fmt(firstSun), icon: '⚖️', label: 'TANITA体重・食事CSV', targetApp: 'Life: Health', done: fmt(firstSun) < '2026-11-28' },
    { id: `rec_mf_${ym}`, date: fmt(firstSun), icon: '🧾', label: 'MoneyForward取込', targetApp: 'Money: Budget', done: fmt(firstSun) < '2026-11-28' },
    ...(!hasExactEcon
      ? [{ id: `rec_cpi_${ym}`, date: fmt(Math.min(12, daysInMonth)), icon: '📈', label: '米CPI・コアPPI確認', targetApp: 'Money: Macro', done: fmt(12) < '2026-11-28' }]
      : []),
  ];

  allSats.forEach((satDay, idx) => {
    list.push({
      id: `rec_thought_${ym}_w${idx + 1}`,
      date: fmt(satDay),
      icon: '🎙️',
      label: `思考CSV→Podcast (W${idx + 1})`,
      targetApp: 'Life: Podcast',
      done: fmt(satDay) < '2026-11-28',
    });
  });

  if (ym === '2026-12') {
    list.push(
      { id: 'econ_2026-12-04', date: '2026-12-04', icon: '💼', label: '米雇用統計(11月分) 22:30', targetApp: 'Money: Macro', done: false },
      { id: 'econ_2026-12-10', date: '2026-12-10', icon: '📈', label: '米CPI(11月分) 22:30', targetApp: 'Money: Macro', done: false },
      { id: 'econ_2026-12-14', date: '2026-12-14', icon: '🏭', label: '日銀短観(Q4) 08:50', targetApp: 'Money: Macro', done: false }
    );
  }
  return list;
}

export async function loadPendingHubTasks(todayIso = getJstTodayIso()): Promise<LineHubTask[]> {
  const [yStr, mStr] = todayIso.split('-');
  const year = Number(yStr) || 2026;
  const month = Number(mStr) || 12;
  const prevYear = month === 1 ? year - 1 : year;
  const prevMonth = month === 1 ? 12 : month - 1;

  const [calRes, doneRes] = await Promise.all([
    supabase ? supabase.from('lifeplan_kv').select('data').eq('key', CALENDAR_KEY).maybeSingle() : Promise.resolve({ data: null }),
    supabase ? supabase.from('lifeplan_kv').select('data').eq('key', DONE_OVERRIDES_KEY).maybeSingle() : Promise.resolve({ data: null }),
  ]);

  const customRaw = Array.isArray(calRes.data?.data) ? (calRes.data.data as Record<string, unknown>[]) : [];
  const doneMap = (doneRes.data?.data && typeof doneRes.data.data === 'object' ? doneRes.data.data : {}) as Record<string, boolean>;

  const merged = new Map<string, LineHubTask>();

  for (const r of [
    ...generateRecurringTasksForMonth(prevYear, prevMonth),
    ...generateRecurringTasksForMonth(year, month),
  ]) {
    const done = doneMap[r.id] ?? r.done;
    merged.set(r.id, {
      ...r,
      done,
      overdue: !done && r.date < todayIso,
      url: targetAppToUrl(r.targetApp),
    });
  }

  for (const t of customRaw) {
    const id = String(t.id || '');
    if (!id) continue;
    const date = String(t.date || '');
    const done = doneMap[id] ?? Boolean(t.done);
    const targetApp = String(t.targetApp || 'Life: Hub');
    merged.set(id, {
      id,
      date,
      icon: String(t.icon || '📌'),
      label: String(t.label || ''),
      targetApp,
      done,
      overdue: !done && date < todayIso,
      url: targetAppToUrl(targetApp),
    });
  }

  return [...merged.values()]
    .filter((t) => !t.done && t.date >= '2026-11-28' && t.date <= todayIso)
    .sort((a, b) => a.date.localeCompare(b.date));
}

export async function markTaskDoneInSupabase(taskId: string): Promise<boolean> {
  if (!supabase || !taskId) return false;
  const { data } = await supabase
    .from('lifeplan_kv')
    .select('data')
    .eq('key', DONE_OVERRIDES_KEY)
    .maybeSingle();
  const cur = (data?.data && typeof data.data === 'object' ? data.data : {}) as Record<string, boolean>;
  const next = { ...cur, [taskId]: true };
  const { error } = await supabase.from('lifeplan_kv').upsert({
    key: DONE_OVERRIDES_KEY,
    data: next,
    updated_at: new Date().toISOString(),
  });
  return !error;
}

export function buildTasksFlexMessage(tasks: LineHubTask[], todayIso = getJstTodayIso()) {
  const shown = tasks.slice(0, 8);
  const rows = shown.map((t) => {
    const act = resolveTaskAction(t);
    return {
      type: 'box',
      layout: 'vertical',
      spacing: 'sm',
      paddingAll: '10px',
      backgroundColor: t.overdue ? '#3a2420' : '#332d26',
      cornerRadius: '10px',
      contents: [
        {
          type: 'box',
          layout: 'vertical',
          action: {
            type: 'uri',
            label: act.buttonLabel,
            uri: act.url,
          },
          contents: [
            {
              type: 'text',
              text: `${t.icon} ${t.label}`,
              size: 'sm',
              weight: 'bold',
              color: '#f5ede0',
              wrap: true,
            },
            {
              type: 'text',
              text: `${t.date}${t.overdue ? ' ⚠️期限超過' : ' · 本日'} · ${t.targetApp}`,
              size: 'xs',
              color: t.overdue ? '#f59e0b' : '#b8aa98',
              margin: 'xs',
            },
          ],
        },
        {
          type: 'box',
          layout: 'horizontal',
          spacing: 'sm',
          contents: [
            {
              type: 'button',
              style: 'primary',
              color: act.isCsv ? '#c69236' : '#3a7ca5',
              height: 'sm',
              flex: 3,
              action: {
                type: 'uri',
                label: act.buttonLabel,
                uri: act.url,
              },
            },
            {
              type: 'button',
              style: 'primary',
              color: '#2f855a',
              height: 'sm',
              flex: 2,
              action: {
                type: 'postback',
                label: '✅ 完了',
                data: `action=complete_task&id=${encodeURIComponent(t.id)}&label=${encodeURIComponent(t.label.slice(0, 24))}`,
                displayText: `✅ 「${t.label}」を完了にしました`,
              },
            },
          ],
        },
      ],
    };
  });

  const quickUploadUrl = `https://health-dashboard-dusky-xi.vercel.app/upload?type=auto&key=${encodeURIComponent(WIDGET_SECRET)}&openExternalBrowser=1`;

  return {
    type: 'flex',
    altText: `📌 未完了タスクが ${tasks.length} 件あります（${todayIso}）`,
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
            text: `📌 未完了タスク（${tasks.length}件）`,
            weight: 'bold',
            size: 'md',
            color: '#d9a84e',
          },
          {
            type: 'text',
            text: `${todayIso} 時点 · 各タスクから実行ページへ直行できます`,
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
        contents: rows,
      },
      footer: {
        type: 'box',
        layout: 'horizontal',
        spacing: 'sm',
        contents: [
          {
            type: 'button',
            style: 'primary',
            color: '#c69236',
            height: 'sm',
            action: {
              type: 'uri',
              label: '📤 CSVを送る',
              uri: quickUploadUrl,
            },
          },
          {
            type: 'button',
            style: 'secondary',
            height: 'sm',
            action: {
              type: 'uri',
              label: 'Life Hub',
              uri: 'https://health-dashboard-dusky-xi.vercel.app',
            },
          },
        ],
      },
    },
  };
}
