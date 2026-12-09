import { supabase } from '@/lib/supabase';
import { getJstTodayIso, markTaskDoneInSupabase } from '@/lib/line';

const SUPABASE_DOC_ID = 'economics_v6_bundle';

interface MonthlyMetric {
  month: string;
  usNfp?: number;
  usWage?: number;
  usCpi?: number;
  usPpi?: number;
  jpCpi?: number;
  usYield?: number;
  jpYield?: number;
  memo?: string;
}

const FIELD_PATTERNS: {
  field: keyof Omit<MonthlyMetric, 'month' | 'memo'>;
  label: string;
  unit: string;
  taskHints: string[];
  regex: RegExp;
}[] = [
  {
    field: 'usNfp',
    label: '米雇用統計',
    unit: '万人',
    taskHints: ['rec_nfp_', 'econ_2026-12-04'],
    regex: /(?:米?雇用(?:統計)?|NFP|非農業)[^\d+\-]{0,12}([+\-]?\d+(?:\.\d+)?)\s*(?:万人|万|千|k)?/i,
  },
  {
    field: 'usWage',
    label: '米平均時給',
    unit: '%',
    taskHints: ['rec_nfp_'],
    regex: /(?:米?平均?時給|賃金)[^\d+\-]{0,10}([+\-]?\d+(?:\.\d+)?)\s*%?/i,
  },
  {
    field: 'usCpi',
    label: '米CPI',
    unit: '%',
    taskHints: ['rec_cpi_', 'econ_2026-12-10'],
    regex: /(?:米(?:国)?(?:消費者物価|CPI))[^\d+\-]{0,12}([+\-]?\d+(?:\.\d+)?)\s*%?/i,
  },
  {
    field: 'usPpi',
    label: '米コアPPI',
    unit: '%',
    taskHints: ['rec_cpi_'],
    regex: /(?:米?(?:コア)?PPI|生産者物価)[^\d+\-]{0,12}([+\-]?\d+(?:\.\d+)?)\s*%?/i,
  },
  {
    field: 'jpCpi',
    label: '日本コアCPI',
    unit: '%',
    taskHints: [],
    regex: /(?:日(?:本)?(?:全国)?(?:コア)?CPI)[^\d+\-]{0,12}([+\-]?\d+(?:\.\d+)?)\s*%?/i,
  },
  {
    field: 'usYield',
    label: '米10年債',
    unit: '%',
    taskHints: ['rec_yield_'],
    regex: /(?:米(?:国)?10年(?:債|国債|利回り)?)[^\d+\-]{0,10}([+\-]?\d+(?:\.\d+)?)\s*%?/i,
  },
  {
    field: 'jpYield',
    label: '日10年債',
    unit: '%',
    taskHints: ['rec_yield_'],
    regex: /(?:日(?:本)?10年(?:債|国債|利回り)?)[^\d+\-]{0,10}([+\-]?\d+(?:\.\d+)?)\s*%?/i,
  },
];

export async function tryIngestEconomicMetricFromLine(text: string): Promise<string | null> {
  const q = text.trim();
  if (!supabase || q.length > 260) return null;
  // Don't hijack analytical questions like "米CPIの傾向教えて"
  if (/教えて|分析|どう|なぜ|理由|\?|？/.test(q)) return null;

  const updates: { field: keyof Omit<MonthlyMetric, 'month' | 'memo'>; label: string; unit: string; value: number; taskHints: string[] }[] = [];
  for (const fp of FIELD_PATTERNS) {
    const m = q.match(fp.regex);
    if (m) {
      let val = Number(m[1]);
      if (!Number.isFinite(val)) continue;
      // Convert 165千 / 165k -> 16.5万人 if user pasted Investing.com "165K"
      if (fp.field === 'usNfp' && /千|k/i.test(m[0]) && Math.abs(val) > 50) {
        val = Math.round((val / 10) * 10) / 10;
      }
      updates.push({ field: fp.field, label: fp.label, unit: fp.unit, value: val, taskHints: fp.taskHints });
    }
  }

  if (updates.length === 0) return null;

  const todayIso = getJstTodayIso();
  const curY = Number(todayIso.slice(0, 4));
  const curM = Number(todayIso.slice(5, 7));

  // Determine target month: explicit "YYYY-MM" or "X月", otherwise previous month for NFP/CPI/PPI, current month for yields
  let targetYm = '';
  const mFull = q.match(/(20\d{2})[年\/\-](\d{1,2})月?/);
  const mMon = q.match(/(\d{1,2})月/);
  if (mFull) {
    targetYm = `${mFull[1]}-${mFull[2].padStart(2, '0')}`;
  } else if (mMon) {
    const rm = Number(mMon[1]);
    const y = rm > curM ? curY - 1 : curY;
    targetYm = `${y}-${String(rm).padStart(2, '0')}`;
  } else {
    const isYieldOnly = updates.every((u) => u.field === 'usYield' || u.field === 'jpYield');
    if (isYieldOnly) {
      targetYm = todayIso.slice(0, 7);
    } else {
      const d = new Date(`${todayIso}T00:00:00Z`);
      d.setUTCMonth(d.getUTCMonth() - 1);
      targetYm = d.toISOString().slice(0, 7);
    }
  }

  // Load economics_v6_bundle from macro_indicators
  const { data } = await supabase
    .from('macro_indicators')
    .select('summary')
    .eq('id', SUPABASE_DOC_ID)
    .maybeSingle();

  let bundle: { monthlyMetrics?: MonthlyMetric[]; tankanQuarters?: unknown[]; insights?: unknown[] } = {
    monthlyMetrics: [],
    tankanQuarters: [],
    insights: [],
  };
  if (data?.summary) {
    try {
      bundle = JSON.parse(String(data.summary));
    } catch {
      // keep default
    }
  }

  const list: MonthlyMetric[] = Array.isArray(bundle.monthlyMetrics) ? [...bundle.monthlyMetrics] : [];
  let row = list.find((m) => m.month === targetYm);
  if (!row) {
    row = { month: targetYm };
    list.push(row);
  }
  for (const u of updates) {
    row[u.field] = u.value;
  }
  list.sort((a, b) => a.month.localeCompare(b.month));
  bundle.monthlyMetrics = list;

  const nowIso = new Date().toISOString();
  await supabase.from('macro_indicators').upsert(
    {
      id: SUPABASE_DOC_ID,
      country: 'US_JP',
      name: 'Economics V6 Bundle',
      unit: 'JSON',
      signed: false,
      freq: 'all',
      summary: JSON.stringify(bundle),
      reason: 'Updated via LINE Bot (rio)',
      history: [],
      next_date: '',
      forecast: '',
      sort: 9999,
      updated_at: nowIso,
    },
    { onConflict: 'id' }
  );

  // Auto-mark matching hub calendar tasks done
  const curYm = todayIso.slice(0, 7);
  const doneIds = new Set<string>();
  for (const u of updates) {
    for (const h of u.taskHints) {
      doneIds.add(h.endsWith('_') ? `${h}${curYm}` : h);
    }
  }
  for (const id of doneIds) {
    await markTaskDoneInSupabase(id).catch(() => {});
  }

  const summaryLines = updates.map((u) => `・${u.label}: ${u.value}${u.unit}`).join('\n');
  return (
    `📈 経済指標（${targetYm}分）を Money Dashboard へ反映したよ！\n\n` +
    `${summaryLines}\n\n` +
    `✅ 該当タスクも完了にしておいたよ！\n` +
    `グラフ確認: https://money-dashboard-iota-three.vercel.app/economics`
  );
}
