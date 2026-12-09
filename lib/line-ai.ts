import { gunzipSync } from 'zlib';
import { supabase } from '@/lib/supabase';
import { getJstTodayIso, loadPendingHubTasks } from '@/lib/line';

const BACKUP_KEY = 'kaimono_lifelog_backup_latest';
const PODCAST_KEY = 'agy_podcast_ops_v2';
const MEALS_KEY = 'health_meal_nutrition';
const CHAT_HISTORY_KEY = 'agy_line_chat_history_v1';

type Row = Record<string, unknown>;

interface ChatTurn {
  role: 'user' | 'assistant';
  text: string;
  at: string;
}

function parseTargetYearMonth(query: string, todayIso: string): string | null {
  const mFull = query.match(/(20\d{2})[年\/\-](\d{1,2})月?/);
  if (mFull) return `${mFull[1]}-${mFull[2].padStart(2, '0')}`;
  const mMonth = query.match(/(\d{1,2})月/);
  if (mMonth) {
    const reqM = Number(mMonth[1]);
    if (reqM >= 1 && reqM <= 12) {
      const curY = Number(todayIso.slice(0, 4));
      const curM = Number(todayIso.slice(5, 7));
      const y = reqM > curM ? curY - 1 : curY;
      return `${y}-${String(reqM).padStart(2, '0')}`;
    }
  }
  if (/先月/.test(query)) {
    const d = new Date(`${todayIso}T00:00:00Z`);
    d.setUTCMonth(d.getUTCMonth() - 1);
    return d.toISOString().slice(0, 7);
  }
  if (/今月/.test(query)) {
    return todayIso.slice(0, 7);
  }
  return null;
}

function summarizeMonthSpending(
  ym: string,
  receiptById: Map<string, Row>,
  purchaseItems: Row[]
): string {
  const byCat = new Map<string, number>();
  const byStore = new Map<string, number>();
  const items: { date: string; store: string; name: string; cat: string; price: number }[] = [];
  let total = 0;

  for (const it of purchaseItems) {
    const rec = receiptById.get(String(it.receipt_id || ''));
    const dt = String(rec?.purchase_date || '');
    if (!dt.startsWith(ym)) continue;
    const price = Number(it.effective_price || it.recorded_price || 0);
    if (!Number.isFinite(price) || price <= 0) continue;
    const cat = String(it.domain_category || it.sub_category || 'その他');
    const store = String(rec?.raw_store_name || '不明');
    const name = String(it.raw_item_name || '');
    total += price;
    byCat.set(cat, (byCat.get(cat) || 0) + price);
    byStore.set(store, (byStore.get(store) || 0) + price);
    items.push({ date: dt, store, name, cat, price });
  }

  if (items.length === 0) {
    return `${ym}: 買い物データなし`;
  }

  const catLines = [...byCat.entries()]
    .sort((a, b) => b[1] - a[1])
    .slice(0, 10)
    .map(([k, v]) => `  - ${k}: ¥${Math.round(v).toLocaleString()} (${Math.round((v / total) * 100)}%)`)
    .join('\n');

  const storeLines = [...byStore.entries()]
    .sort((a, b) => b[1] - a[1])
    .slice(0, 8)
    .map(([k, v]) => `  - ${k}: ¥${Math.round(v).toLocaleString()}`)
    .join('\n');

  const topItems = items
    .sort((a, b) => b.price - a.price)
    .slice(0, 12)
    .map((x) => `  - ${x.date} ${x.name} (${x.store} / ${x.cat}): ¥${Math.round(x.price).toLocaleString()}`)
    .join('\n');

  return [
    `【${ym} 買い物詳細データ集計】合計 ¥${Math.round(total).toLocaleString()}（${items.length}点）`,
    `カテゴリ別:\n${catLines}`,
    `店舗別TOP:\n${storeLines}`,
    `高額購入TOP:\n${topItems}`,
  ].join('\n');
}

export async function answerWithPersonalAI(userMessage: string): Promise<string> {
  const apiKey = process.env.GEMINI_API_KEY;
  if (!apiKey) {
    return '⚠️ GEMINI_API_KEY が設定されていないためAI分析を実行できません。';
  }

  const todayIso = getJstTodayIso();
  const q = userMessage.trim();

  // Parallel load from Supabase
  const [backupRes, podRes, mealsRes, histRes, pendingTasks] = await Promise.all([
    supabase ? supabase.from('lifeplan_kv').select('data').eq('key', BACKUP_KEY).maybeSingle() : Promise.resolve({ data: null }),
    supabase ? supabase.from('lifeplan_kv').select('data').eq('key', PODCAST_KEY).maybeSingle() : Promise.resolve({ data: null }),
    supabase ? supabase.from('lifeplan_kv').select('data').eq('key', MEALS_KEY).maybeSingle() : Promise.resolve({ data: null }),
    supabase ? supabase.from('lifeplan_kv').select('data').eq('key', CHAT_HISTORY_KEY).maybeSingle() : Promise.resolve({ data: null }),
    loadPendingHubTasks(todayIso).catch(() => []),
  ]);

  let tables: Record<string, Row[]> = {};
  try {
    const doc = backupRes.data?.data as { payload?: string } | undefined;
    if (doc?.payload) {
      tables = JSON.parse(gunzipSync(Buffer.from(doc.payload, 'base64')).toString('utf-8')) as Record<string, Row[]>;
    }
  } catch {
    tables = {};
  }

  const receipts = tables.RECEIPTS || [];
  const purchaseItems = tables.PURCHASE_ITEMS || [];
  const assets = tables.ASSETS || [];
  const bookLogs = tables.ASSET_BOOK_LOGS || [];
  const thoughts = tables.THOUGHT_NODES || [];
  const watchLogs = tables.MEDIA_WATCH_LOGS || [];
  const profileSpecs = tables.USER_PROFILE_SPECS || [];
  const gifts = tables.GIFT_WISHLIST || [];
  const pods = Array.isArray(podRes.data?.data) ? (podRes.data.data as Row[]) : [];
  const meals = Array.isArray(mealsRes.data?.data) ? (mealsRes.data.data as Row[]) : [];
  const history: ChatTurn[] = Array.isArray(histRes.data?.data) ? (histRes.data.data as ChatTurn[]).slice(-6) : [];

  const receiptById = new Map<string, Row>();
  for (const r of receipts) {
    receiptById.set(String(r.receipt_id || ''), r);
  }

  // Build targeted context blocks based on user intent + compact global overview
  const blocks: string[] = [];
  blocks.push(`今日の日付(JST): ${todayIso}`);
  blocks.push(
    `未完了タスク(${pendingTasks.length}件): ${pendingTasks
      .slice(0, 6)
      .map((t) => `${t.date} ${t.label}`)
      .join(' / ') || 'なし'}`
  );

  // 1. Monthly spending overview (last 4 months always, plus deep dive if spending/month asked)
  const monthTotals = new Map<string, number>();
  for (const it of purchaseItems) {
    const rec = receiptById.get(String(it.receipt_id || ''));
    const ym = String(rec?.purchase_date || '').slice(0, 7);
    if (!ym || ym.length !== 7) continue;
    monthTotals.set(ym, (monthTotals.get(ym) || 0) + Number(it.effective_price || it.recorded_price || 0));
  }
  const recentMonths = [...monthTotals.keys()].sort().slice(-6);
  blocks.push(
    `直近月別買い物総額: ${recentMonths
      .map((m) => `${m}=¥${Math.round(monthTotals.get(m) || 0).toLocaleString()}`)
      .join(', ')}`
  );

  const targetYm = parseTargetYearMonth(q, todayIso);
  const wantsSpending = /支出|出費|お金|買い物|家計|いくら|使っ|食費|節約|分析|月/.test(q) || Boolean(targetYm);
  if (wantsSpending) {
    const ymToAnalyze = targetYm || recentMonths[recentMonths.length - 1] || todayIso.slice(0, 7);
    blocks.push(summarizeMonthSpending(ymToAnalyze, receiptById, purchaseItems));
    // Also include previous month for MoM comparison
    const prevDate = new Date(`${ymToAnalyze}-01T00:00:00Z`);
    prevDate.setUTCMonth(prevDate.getUTCMonth() - 1);
    const prevYm = prevDate.toISOString().slice(0, 7);
    if (monthTotals.has(prevYm)) {
      blocks.push(summarizeMonthSpending(prevYm, receiptById, purchaseItems));
    }
  }

  // 2. Gear / Belongings (持ち物リスト) + Profile Specs
  const wantsGear = /持ち物|持ってる|持って|服|靴|バッグ|カバン|ガジェット|家電|買う|欲しい|スペック|手放|処分|クローゼット|装備/.test(q);
  const activeGear = assets.filter((a) => a.asset_type !== 'BOOK' && a.status !== 'DISPOSED');
  const disposedGear = assets.filter((a) => a.status === 'DISPOSED');
  if (wantsGear || activeGear.length <= 120) {
    const gearLines = activeGear
      .slice(0, wantsGear ? 120 : 35)
      .map(
        (a) =>
          `- [${a.asset_type}] ${a.asset_name} (${a.brand_or_author || '-'} / ${a.season || '-'} / ¥${Number(a.acquisition_cost || 0).toLocaleString()} / ${a.acquired_date || ''})`
      )
      .join('\n');
    blocks.push(`【現在の持ち物リスト（全${activeGear.length}点中）】\n${gearLines}`);
  }
  if (wantsGear && disposedGear.length > 0) {
    blocks.push(
      `【過去に手放したもの（${disposedGear.length}点）】\n` +
        disposedGear
          .slice(0, 20)
          .map((a) => `- ${a.asset_name} (${a.asset_type})`)
          .join('\n')
    );
  }
  if (wantsGear && profileSpecs.length > 0) {
    blocks.push(
      `【マイ基本スペック】\n` +
        profileSpecs
          .slice(0, 25)
          .map((p) => `- ${p.item_label || p.category}: ${p.device_or_app} (${p.memo || ''})`)
          .join('\n')
    );
  }
  if (wantsGear && gifts.length > 0) {
    blocks.push(
      `【欲しいもの・プレゼント候補（最新15件 / 全${gifts.length}件）】\n` +
        gifts
          .slice(0, 15)
          .map((g) => `- ${g.title} (¥${Number(g.price || 0).toLocaleString()} / 対象:${g.recipients})`)
          .join('\n')
    );
  }

  // 3. Emotions, Thoughts & Podcast Diaries (感情・思考・気づき)
  const wantsEmotion = /感情|気持ち|思考|過去|気づき|気付|傾向|振り返|ストレス|疲れ|悩み|モチベ|最近|自分|価値観|アドバイス|分析|どう/.test(q);
  if (thoughts.length > 0) {
    blocks.push(
      `【思考マップ・月次思考ノード（全${thoughts.length}件）】\n` +
        thoughts
          .slice(0, 20)
          .map(
            (t) =>
              `- [${t.year_month} / ${t.axis_domain}] ${t.node_title}: ${String(t.thought_summary || '').slice(0, 220)}`
          )
          .join('\n')
    );
  }
  if (pods.length > 0 && (wantsEmotion || /podcast|ポッドキャスト|スペイン|エピソード/i.test(q))) {
    const podLines = pods
      .slice(0, 12)
      .map((p) => {
        const memo = String(p.sourceMemo || '').replace(/\s+/g, ' ').slice(0, 320);
        return `- [${p.publishDate || '日付未設定'}] ${p.title}${memo ? ` | 元の感想メモ: ${memo}` : ''}`;
      })
      .join('\n');
    blocks.push(`【Podcastエピソード＆元の感想・感情メモ（直近12件）】\n${podLines}`);
  }

  // 4. Books & Watch history
  if (/本|読書|積読|映画|ドラマ|netflix|prime|視聴/i.test(q) || wantsEmotion) {
    const bookLogByAsset = new Map<string, Row>();
    for (const bl of bookLogs) bookLogByAsset.set(String(bl.asset_id || ''), bl);
    const finishedBooks = assets
      .filter((a) => a.asset_type === 'BOOK' && String(bookLogByAsset.get(String(a.asset_id))?.reading_status || 'UNREAD') === 'FINISHED')
      .slice(0, 20);
    const unreadCount = assets.filter((a) => a.asset_type === 'BOOK').length - finishedBooks.length;
    blocks.push(
      `【読書（読了直近20冊 / 積読約${Math.max(0, unreadCount)}冊）】\n` +
        finishedBooks
          .map((b) => `- ${b.asset_name} (${b.book_genre || 'その他'})`)
          .join('\n')
    );
    if (watchLogs.length > 0) {
      blocks.push(
        `【直近の映画・ドラマ視聴（最新20件 / 全${watchLogs.length}件）】\n` +
          watchLogs
            .slice(0, 20)
            .map((w) => `- ${w.watched_date} [${w.service}] ${w.title}`)
            .join('\n')
      );
    }
  }

  // 5. Meals / Nutrition
  if (/食事|栄養|カロリー|たんぱく|タンパク|健康|食べ|体重/.test(q) && meals.length > 0) {
    blocks.push(
      `【直近の食事・栄養記録（最新14日）】\n` +
        meals
          .slice(-14)
          .map((m) => `- ${m.date}: ${m.calories}kcal (P:${m.protein}g F:${m.fat}g C:${m.carbs}g)`)
          .join('\n')
    );
  }

  const historyText =
    history.length > 0
      ? `【直近のLINE会話履歴】\n` +
        history.map((h) => `${h.role === 'user' ? 'ユーザー' : 'rio'}: ${h.text.slice(0, 240)}`).join('\n')
      : '';

  const systemPrompt = `あなたはユーザー専属のパーソナルAIアシスタント＆自己理解コーチ「rio」です。
以下のユーザーの実データ（買い物・持ち物・思考＆感情ログ・Podcast感想メモ・読書・視聴・食事・タスク）を根拠に、LINEで読みやすく柔軟かつ鋭く回答してください。

ルール:
1. データに根拠のある具体的な数字・品名・エピソードを挙げて答える（データにない数字は捏造しない。買い物詳細DBの集計であることを必要に応じ軽く補足する）。
2. 過去の感情や思考のパターン・行動のクセ・持ち物との重複などから、本人がハッとする「💡 気づき・提案」を必ず1〜2点添える。
3. スマホのLINEで読みやすいように、Markdownの表や **太字記号** は使わず、絵文字・改行・箇条書き（・）でスッキリまとめる。
4. 長すぎないように原則350〜650文字程度に凝縮する（ただし詳しく聞かれた場合は必要十分に答える）。
5. 親しみやすく知的で誠実なトーン（「〜だよ」「〜だね」または丁寧すぎない自然な日本語）。`;

  const userPrompt = `${blocks.join('\n\n')}\n\n${historyText}\n\n【ユーザーからの今のメッセージ】\n${q}`;

  const MODELS = ['gemini-3-flash-preview', 'gemini-flash-latest', 'gemini-2.5-flash-lite'];
  let answer = '';
  let lastErr = '';

  for (const model of MODELS) {
    try {
      const res = await fetch(
        `https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent?key=${apiKey}`,
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            systemInstruction: { parts: [{ text: systemPrompt }] },
            contents: [{ role: 'user', parts: [{ text: userPrompt }] }],
            generationConfig: {
              temperature: 0.6,
              maxOutputTokens: 4096,
            },
          }),
          signal: AbortSignal.timeout(22000),
        }
      );
      if (!res.ok) {
        lastErr = `${model} HTTP ${res.status}`;
        continue;
      }
      const json = await res.json();
      const parts = Array.isArray(json?.candidates?.[0]?.content?.parts)
        ? json.candidates[0].content.parts
        : [];
      const textOut = parts
        .filter((p: { thought?: boolean; text?: string }) => !p?.thought && typeof p?.text === 'string')
        .map((p: { text?: string }) => p.text)
        .join('')
        .trim();
      if (textOut) {
        answer = textOut;
        break;
      }
    } catch (err) {
      lastErr = `${model}: ${String(err).slice(0, 60)}`;
    }
  }

  if (!answer) {
    // Guaranteed helpful fallback instead of raw error
    const recentSpendText = recentMonths
      .slice(-3)
      .map((m) => `・${m}: ¥${Math.round(monthTotals.get(m) || 0).toLocaleString()}`)
      .join('\n');
    return (
      `いまAIモデルの応答が少し混み合っているみたい（${lastErr}）🙏\n` +
      `手元の最新データだけ先に共有するね：\n` +
      `・持ち物登録数: ${activeGear.length}点\n` +
      `・直近の買い物合計:\n${recentSpendText || 'データなし'}\n\n` +
      `もう少ししたらもう一度送ってみてね！`
    );
  }

  // Persist short conversation memory for follow-ups
  if (supabase) {
    const nextHistory: ChatTurn[] = [
      ...history,
      { role: 'user' as const, text: q.slice(0, 300), at: new Date().toISOString() },
      { role: 'assistant' as const, text: String(answer).slice(0, 400), at: new Date().toISOString() },
    ].slice(-6);
    await supabase
      .from('lifeplan_kv')
      .upsert({
        key: CHAT_HISTORY_KEY,
        data: nextHistory,
        updated_at: new Date().toISOString(),
      })
      .then(() => {});
  }

  return answer.slice(0, 4500);
}
