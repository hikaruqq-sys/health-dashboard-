import { NextRequest, NextResponse } from 'next/server';
import {
  buildTasksFlexMessage,
  fetchLineFileText,
  getJstTodayIso,
  loadPendingHubTasks,
  markTaskDoneInSupabase,
  replyLine,
  verifyLineSignature,
} from '@/lib/line';
import { answerWithPersonalAI } from '@/lib/line-ai';
import { tryIngestEconomicMetricFromLine } from '@/lib/line-econ';

export const maxDuration = 30;

const WIDGET_SECRET = process.env.WIDGET_SECRET || '0a0b42d75ffabbd9acd1e5fa2fe80df0';

interface LineWebhookEvent {
  type: string;
  replyToken?: string;
  message?: {
    id: string;
    type: string;
    text?: string;
    fileName?: string;
  };
  postback?: {
    data?: string;
  };
}

export async function POST(req: NextRequest) {
  const rawBody = await req.text();
  const signature = req.headers.get('x-line-signature');

  if (!verifyLineSignature(rawBody, signature)) {
    return NextResponse.json({ ok: false, error: 'Invalid signature' }, { status: 401 });
  }

  let body: { events?: LineWebhookEvent[] } = {};
  try {
    body = JSON.parse(rawBody);
  } catch {
    return NextResponse.json({ ok: true });
  }

  const events = Array.isArray(body.events) ? body.events : [];
  const todayIso = getJstTodayIso();
  const origin = req.nextUrl.origin;

  for (const ev of events) {
    const replyToken = ev.replyToken;
    if (!replyToken) continue;

    // 1. ポストバック（ボタンタップでタスク完了）
    if (ev.type === 'postback' && ev.postback?.data) {
      const params = new URLSearchParams(ev.postback.data);
      const action = params.get('action');
      if (action === 'complete_task') {
        const id = params.get('id') || '';
        const label = params.get('label') || 'タスク';
        await markTaskDoneInSupabase(id);
        const remaining = await loadPendingHubTasks(todayIso);
        if (remaining.length === 0) {
          await replyLine(replyToken, [
            {
              type: 'text',
              text: `✅ 「${label}」を完了にしました！\n🎉 これで未完了タスクはすべて完了です！`,
            },
          ]);
        } else {
          await replyLine(replyToken, [
            {
              type: 'text',
              text: `✅ 「${label}」を完了にしました！（残り ${remaining.length} 件）`,
            },
            buildTasksFlexMessage(remaining, todayIso),
          ]);
        }
        continue;
      }
    }

    // 2. ファイル送信（CSV自動判別 → 食事 / Life Log→思考マップ＆Podcast台本 / 買い物 へ自動アップロード）
    if (ev.type === 'message' && ev.message?.type === 'file') {
      const fileName = ev.message.fileName || 'upload.csv';
      try {
        const csvText = await fetchLineFileText(ev.message.id);
        const uploadRes = await fetch(
          `${origin}/api/iphone/csv-upload?key=${encodeURIComponent(WIDGET_SECRET)}`,
          {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ type: 'auto', csv: csvText }),
          }
        );
        const result = await uploadRes.json().catch(() => ({}));
        if (uploadRes.ok && result?.ok) {
          const detected = result.type || result.detectedType || 'shopping';
          const kind =
            detected === 'meals'
              ? '🍽 食事データ → Health（栄養アプリ）'
              : detected === 'lifelog'
              ? '🎙️ Life Log → 思考マップ要約＆Podcast台本'
              : '🍎 買い物データ → Lifelog（持ち物・自己分析）';
          const detail = result.message || `${result.importedCount ?? result.added ?? result.rowCount ?? ''}件を反映しました`;
          await replyLine(replyToken, [
            {
              type: 'text',
              text: `📥 「${fileName}」を取り込みました！\n\n振分先: ${kind}\n結果: ${detail}\n✅ 対応するカレンダーのタスクも自動完了にしました！`,
            },
          ]);
        } else {
          await replyLine(replyToken, [
            {
              type: 'text',
              text: `⚠️ 「${fileName}」の取り込みに失敗しました：${result?.error || `HTTP ${uploadRes.status}`}`,
            },
          ]);
        }
      } catch (err) {
        await replyLine(replyToken, [
          {
            type: 'text',
            text: `⚠️ ファイル読み取り中にエラーが発生しました：${String(err)}`,
          },
        ]);
      }
      continue;
    }

    // 3. テキストメッセージ（タスク確認・ヘルプ）
    if (ev.type === 'message' && ev.message?.type === 'text') {
      const txt = (ev.message.text || '').trim();
      if (/^(タスク|task|tasks|未完了|予定|確認)/i.test(txt)) {
        const pending = await loadPendingHubTasks(todayIso);
        if (pending.length === 0) {
          await replyLine(replyToken, [
            {
              type: 'text',
              text: `🎉 ${todayIso} 時点で未完了タスクはありません！`,
            },
          ]);
        } else {
          await replyLine(replyToken, [buildTasksFlexMessage(pending, todayIso)]);
        }
        continue;
      }

      if (/^(ヘルプ|help|使い方|\?|？)/i.test(txt)) {
        await replyLine(replyToken, [
          {
            type: 'text',
            text:
              '🤖 rio（専属AIアシスタント）使い方\n\n' +
              '1️⃣ 「タスク」と送信\n→ 未完了タスクをカード表示＆実行ページ直行・ワンタップ完了\n\n' +
              '2️⃣ 自由に相談・分析を依頼\n・例：「10月の支出分析して」\n・例：「今どんな靴やアウター持ってる？」\n・例：「最近の感情や思考の傾向から気づきを教えて」\n・例：「最近観た作品や本の傾向は？」\n\n' +
              '3️⃣ CSVファイルを送信\n→ 食事 / Life Log / 買い物 を自動判別して各アプリへ保存＆タスク完了\n\n' +
              '⏰ 毎朝8:00に未完了タスクがある日だけ自動通知します！',
          },
        ]);
        continue;
      }

      // 4. 経済指標の数値入力（例: 「米CPI 3.5%」「米10年債 4.85 日10年債 2.8」）→ Money Dashboardへ直接保存＆タスク完了
      const econReply = await tryIngestEconomicMetricFromLine(txt);
      if (econReply) {
        await replyLine(replyToken, [{ type: 'text', text: econReply }]);
        continue;
      }

      // 5. 自由な質問・分析・振り返りは Gemini + Supabase実データで回答！
      const aiReply = await answerWithPersonalAI(txt);
      await replyLine(replyToken, [{ type: 'text', text: aiReply }]);
    }
  }

  return NextResponse.json({ ok: true });
}
