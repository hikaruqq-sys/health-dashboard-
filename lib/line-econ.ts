import { supabase } from '@/lib/supabase';
import { getJstTodayIso, markTaskDoneInSupabase } from '@/lib/line';

const SUPABASE_DOC_ID = 'economics_v6_bundle';
const CHAT_HISTORY_KEY = 'agy_line_chat_history_v1';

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

interface ChatTurn {
  role: 'user' | 'assistant';
  text: string;
  at: string;
}

const FIELD_META: Record<
  keyof Omit<MonthlyMetric, 'month' | 'memo'>,
  { label: string; unit: string; taskHints: string[] }
> = {
  usNfp: { label: '米雇用統計', unit: '万人', taskHints: ['rec_nfp_', 'econ_2026-12-04'] },
  usWage: { label: '米平均時給', unit: '%', taskHints: ['rec_nfp_'] },
  usCpi: { label: '米CPI', unit: '%', taskHints: ['rec_cpi_', 'econ_2026-12-10'] },
  usPpi: { label: '米コアPPI', unit: '%', taskHints: ['rec_cpi_'] },
  jpCpi: { label: '日本コアCPI', unit: '%', taskHints: [] },
  usYield: { label: '米10年債', unit: '%', taskHints: ['rec_yield_'] },
  jpYield: { label: '日10年債', unit: '%', taskHints: ['rec_yield_'] },
};

async function saveTurns(history: ChatTurn[], userText: string, assistantText: string) {
  if (!supabase) return;
  const next: ChatTurn[] = [
    ...history,
    { role: 'user' as const, text: userText.slice(0, 300), at: new Date().toISOString() },
    { role: 'assistant' as const, text: assistantText.slice(0, 400), at: new Date().toISOString() },
  ].slice(-6);
  await supabase
    .from('lifeplan_kv')
    .upsert({ key: CHAT_HISTORY_KEY, data: next, updated_at: new Date().toISOString() })
    .then(() => {});
}

export async function tryIngestEconomicMetricFromLine(text: string): Promise<string | null> {
  const q = text.trim();
  if (!supabase || q.length > 260) return null;
  if (/教えて|分析|なぜ|理由|\?|？/.test(q)) return null;

  // Normalize full-width minus & spaces for quick trigger detection
  const norm = q.replace(/[−－ー–—]/g, '-').replace(/[０-９]/g, (c) => String.fromCharCode(c.charCodeAt(0) - 0xfee0));

  const { data: histRes } = await supabase
    .from('lifeplan_kv')
    .select('data')
    .eq('key', CHAT_HISTORY_KEY)
    .maybeSingle();
  const history: ChatTurn[] = Array.isArray(histRes?.data) ? (histRes.data as ChatTurn[]).slice(-6) : [];
  const lastAssistant = [...history].reverse().find((h) => h.role === 'assistant')?.text || '';

  const mentionsEcon = /(?:雇用|NFP|時給|CPI|PPI|10年債|利回り|インフレ|短観)/i.test(norm);
  const isFollowUpCorrection =
    /経済指標/.test(lastAssistant) &&
    /[+\-]?\s*\d+(?:\.\d+)?\s*(?:万人|万|千|k|%|％)/i.test(norm);

  if (!mentionsEcon && !isFollowUpCorrection) return null;

  const apiKey = process.env.GEMINI_API_KEY;
  const todayIso = getJstTodayIso();
  let parsed: {
    isEconInput?: boolean;
    targetMonth?: string;
    updates?: Record<string, number>;
  } | null = null;

  if (apiKey) {
    const prompt = `あなたは経済指標データ登録パーサーです。ユーザーのメッセージ（および直前の会話履歴）から、経済指標の数値登録・訂正を正確なJSONで抽出してください。
今日の日付(JST): ${todayIso}
直前の会話:
${history.map((h) => `${h.role === 'user' ? 'ユーザー' : 'rio'}: ${h.text}`).join('\n')}

今のユーザー発言:
${q}

重要ルール:
1. 「12/4発表」などの発表日は指標の値ではない！絶対に日付を値にしないこと。
2. 単位換算に注意：
   - usNfp（米雇用統計）の単位は「万人」。「-6千」「-6K」は -0.6、「+165千」「165K」は 16.5、「-0.6万人」は -0.6。
   - usWage（米平均時給）、usCpi（米CPI）、usPpi（米コアPPI）、jpCpi（日本コアCPI）、usYield（米10年債）、jpYield（日10年債）の単位は「%」。
3. targetMonth（対象月 YYYY-MM）:
   - 明示がなければ、NFP/CPI/PPIは発表月の前月（例: 12月発表なら 2026-11）、10年債は発表月（2026-12）。
   - 直前の会話で登録した値の訂正（「−0.6万人ね」等）なら、直前の対象月と指標を引き継ぐこと。
4. 経済指標の登録・訂正ではない単なる雑談・質問なら {"isEconInput": false} を返すこと。

JSONのみ出力:
{"isEconInput": true, "targetMonth": "YYYY-MM", "updates": {"usNfp": -0.6}}`;

    for (const model of ['gemini-3-flash-preview', 'gemini-flash-latest', 'gemini-2.5-flash-lite']) {
      try {
        const res = await fetch(
          `https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent?key=${apiKey}`,
          {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
              contents: [{ role: 'user', parts: [{ text: prompt }] }],
              generationConfig: { responseMimeType: 'application/json', temperature: 0 },
            }),
            signal: AbortSignal.timeout(12000),
          }
        );
        if (!res.ok) continue;
        const j = await res.json();
        const raw = String(j?.candidates?.[0]?.content?.parts?.[0]?.text || '')
          .replace(/^```json\s*/i, '')
          .replace(/```\s*$/i, '')
          .trim();
        parsed = JSON.parse(raw);
        break;
      } catch {
        continue;
      }
    }
  }

  if (!parsed?.isEconInput || !parsed.updates || typeof parsed.updates !== 'object') {
    return null;
  }

  const validEntries: { field: keyof Omit<MonthlyMetric, 'month' | 'memo'>; value: number }[] = [];
  for (const [k, v] of Object.entries(parsed.updates)) {
    if (k in FIELD_META && typeof v === 'number' && Number.isFinite(v)) {
      validEntries.push({ field: k as keyof Omit<MonthlyMetric, 'month' | 'memo'>, value: v });
    }
  }
  if (validEntries.length === 0) return null;

  const targetYm =
    parsed.targetMonth && /^\d{4}-\d{2}$/.test(parsed.targetMonth)
      ? parsed.targetMonth
      : (() => {
          const d = new Date(`${todayIso}T00:00:00Z`);
          d.setUTCMonth(d.getUTCMonth() - 1);
          return d.toISOString().slice(0, 7);
        })();

  const { data } = await supabase
    .from('macro_indicators')
    .select('summary')
    .eq('id', SUPABASE_DOC_ID)
    .maybeSingle();

  let bundle: { version?: number; monthly?: MonthlyMetric[]; quarterly?: unknown[]; memos?: unknown[]; lastSavedAt?: string } = {
    version: 6,
    monthly: [],
    quarterly: [],
    memos: [],
  };
  if (data?.summary) {
    try {
      bundle = JSON.parse(String(data.summary));
    } catch {}
  }

  const list: MonthlyMetric[] = Array.isArray(bundle.monthly) ? [...bundle.monthly] : [];
  let row = list.find((m) => m.month === targetYm);
  if (!row) {
    row = { month: targetYm };
    list.push(row);
  }
  for (const u of validEntries) {
    row[u.field] = u.value;
  }
  list.sort((a, b) => a.month.localeCompare(b.month));
  bundle.version = 6;
  bundle.monthly = list;
  bundle.lastSavedAt = new Date().toISOString();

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
      updated_at: new Date().toISOString(),
    },
    { onConflict: 'id' }
  );

  const curYm = todayIso.slice(0, 7);
  const doneIds = new Set<string>();
  for (const u of validEntries) {
    for (const h of FIELD_META[u.field].taskHints) {
      doneIds.add(h.endsWith('_') ? `${h}${curYm}` : h);
    }
  }
  for (const id of doneIds) {
    await markTaskDoneInSupabase(id).catch(() => {});
  }

  const summaryLines = validEntries
    .map((u) => `・${FIELD_META[u.field].label}: ${u.value}${FIELD_META[u.field].unit}`)
    .join('\n');
  const reply =
    `📈 経済指標（${targetYm}分）を Money Dashboard へ反映したよ！\n\n` +
    `${summaryLines}\n\n` +
    `✅ 該当タスクも完了にしておいたよ！\n` +
    `グラフ確認: https://money-dashboard-iota-three.vercel.app/economics`;

  await saveTurns(history, q, reply);
  return reply;
}
