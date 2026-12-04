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
              '🤖 Life Hub Bot 使い方\n\n' +
              '1️⃣ 「タスク」と送信\n→ 未完了タスクをカード表示＆ワンタップで完了\n\n' +
              '2️⃣ CSVファイルをそのまま送信\n→ 食事 / Life Log（思考＆Podcast台本）/ 買い物 を自動判別して各アプリへ保存＆タスク完了\n\n' +
              '⏰ 毎朝8:00に未完了タスクがある日だけ自動通知します！',
          },
        ]);
        continue;
      }

      await replyLine(replyToken, [
        {
          type: 'text',
          text: '「タスク」と送ると未完了タスクを確認できます。\nCSVファイル（食事 / Life Log / 買い物）を送ると自動で各アプリへ取り込みます！',
        },
      ]);
    }
  }

  return NextResponse.json({ ok: true });
}
