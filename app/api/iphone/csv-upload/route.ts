import { NextRequest, NextResponse } from 'next/server';
import { supabase } from '@/lib/supabase';
import { generatePodcastFromMemo } from '@/lib/podcast-generator';
import { pushLine } from '@/lib/line';
import { parseCSV, groupByDay, normalizeDailyNutritionList } from '@/lib/meals';
import { estimateNutrition } from '@/lib/anthropic';
import { isSkippableFoodName } from '@/lib/meal-categories';
import type { DailyNutrition, MealEntry } from '@/types';

export const maxDuration = 60;

const MEALS_KV_KEY = 'health_meal_nutrition';
const PODCAST_KV_KEY = 'agy_podcast_ops_v2';
const SHOPPING_CSV_QUEUE_KEY = 'agy_iphone_csv_queue_v1';
const INBOX_KEY = 'agy_lifelog_inbox_v1';
const DONE_OVERRIDES_KEY = 'agy_hub_done_overrides_v1';
const WIDGET_SECRET = process.env.WIDGET_SECRET || '0a0b42d75ffabbd9acd1e5fa2fe80df0';

async function markHubTaskDone(taskIds: string[]) {
  if (!supabase || taskIds.length === 0) return;
  try {
    const { data } = await supabase
      .from('lifeplan_kv')
      .select('data')
      .eq('key', DONE_OVERRIDES_KEY)
      .maybeSingle();
    const cur = (data?.data && typeof data.data === 'object' ? data.data : {}) as Record<string, boolean>;
    const next = { ...cur };
    for (const id of taskIds) next[id] = true;
    await supabase.from('lifeplan_kv').upsert({
      key: DONE_OVERRIDES_KEY,
      data: next,
      updated_at: new Date().toISOString(),
    });
  } catch {}
}

async function generateWeeklyPodcastWithGemini(
  weeklyMemo: string
): Promise<{ title: string; script: string; thoughtTitle?: string; thoughtSummary?: string; thoughtAxis?: string } | null> {
  const apiKey = process.env.GEMINI_API_KEY;
  if (!apiKey || !weeklyMemo.trim()) return null;

  const prompt = `# Podcast Script Generator — "Mi Vecino Salaryman"
You are the head scriptwriter for the Mexican Spanish podcast "Mi Vecino Salaryman" hosted by a 40-year-old Japanese salaryman in Tokyo ("Más japonés que el sushi, pero con corazón mexicano", father of a 7-year-old son "mi hijo", DELE B1 conversational Mexican Spanish, interests: tennis, F1, Atlético de Madrid, asset building, tech).
Strict Privacy: Anonymize all company/client/real names.

Based on this week's daily log (Sunday to Saturday):
${weeklyMemo.slice(0, 6000)}

Return JSON ONLY with these keys:
{
  "title": "Catchy 3-5 Spanish word Mexican Spanish title (e.g. ¡Qué padre semana en Tokio!)",
  "script": "Full 3-section script: 1. Video Metadata (Título, Descripción del Podcast, #VivirEnJapon #Salaryman #Mexico #VidaEnJapon #AprenderEspanol) + 2. Subtitle & Audio Alignment Script (clean Mexican Spanish, 10-15 words/line) + 3. Recording & Practice Guide (timed sections with Japanese translation)",
  "thoughtTitle": "15文字以内の日本語の週次思考見出し",
  "thoughtSummary": "今週の気づきを箇条書き3点・120文字以内で簡潔に要約した日本語テキスト",
  "thoughtAxis": "AI・データ設計 | 経済・インフレ・価値 | 哲学・自己理解 | 家族・健康・体験 のいずれか1つ"
}`;

  try {
    const res = await fetch(
      `https://generativelanguage.googleapis.com/v1beta/models/gemini-2.5-flash:generateContent?key=${apiKey}`,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          contents: [{ parts: [{ text: prompt }] }],
          generationConfig: { responseMimeType: 'application/json' },
        }),
        signal: AbortSignal.timeout(25000),
      }
    );
    if (!res.ok) return null;
    const json = await res.json();
    const text = json?.candidates?.[0]?.content?.parts?.[0]?.text || '';
    const parsed = JSON.parse(text);
    if (parsed?.title && parsed?.script) {
      return {
        title: String(parsed.title).slice(0, 80),
        script: String(parsed.script),
        thoughtTitle: parsed.thoughtTitle ? String(parsed.thoughtTitle).slice(0, 28) : undefined,
        thoughtSummary: parsed.thoughtSummary ? String(parsed.thoughtSummary).slice(0, 220) : undefined,
        thoughtAxis: parsed.thoughtAxis ? String(parsed.thoughtAxis) : undefined,
      };
    }
  } catch {}
  return null;
}

export async function GET() {
  if (!supabase) return NextResponse.json({ ok: false, queue: [] });
  const { data } = await supabase
    .from('lifeplan_kv')
    .select('data')
    .eq('key', SHOPPING_CSV_QUEUE_KEY)
    .maybeSingle();
  const queue = Array.isArray(data?.data) ? data.data : [];
  return NextResponse.json({ ok: true, queue });
}

export async function POST(req: NextRequest) {
  try {
    if (!supabase) {
      return NextResponse.json({ ok: false, error: 'Supabase not configured' }, { status: 500 });
    }

    const contentType = req.headers.get('content-type') || '';
    let type = (req.nextUrl.searchParams.get('type') || 'auto').toLowerCase();
    let csvText = '';

    if (contentType.includes('application/json')) {
      const body = await req.json();
      type = String(body.type || type || 'auto').toLowerCase();
      csvText = String(body.csv || body.text || body.data || '').trim();
    } else {
      csvText = (await req.text()).trim();
    }

    if (!csvText) {
      return NextResponse.json({ ok: false, error: 'CSV content is empty' }, { status: 400 });
    }

    const lines = csvText
      .replace(/^\uFEFF/, '')
      .split(/\r?\n/)
      .map((l) => l.trim())
      .filter(Boolean);

    if (type === 'auto') {
      const head = lines.slice(0, 8).join('\n');
      if (
        /カロリー|たんぱく質|タンパク質|脂質|炭水化物|kcal|protein|朝ご飯|昼ご飯|夜ご飯|朝食|昼食|夕食|間食|完食|オートミール|プロテイン/i.test(
          head
        )
      ) {
        type = 'meals';
      } else if (/^\d{4}[\/\-]\d{1,2}[\/\-]\d{1,2},[^,]+,[^,]+,\d/.test(lines[0] || '')) {
        type = 'shopping';
      } else {
        type = 'lifelog';
      }
    }

    const now = new Date();
    const ym = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}`;
    const todayIso = now.toISOString().slice(0, 10);

    // 1. MEALS CSV -> Health (nutrition) + Auto-complete monthly meals task
    if (type === 'meals' || type === 'meal' || type === '食事') {
      const { data } = await supabase.from('lifeplan_kv').select('data').eq('key', MEALS_KV_KEY).maybeSingle();
      const existing = normalizeDailyNutritionList(data?.data);
      const byDate = new Map<string, DailyNutrition>(existing.map((r) => [r.date, r]));

      // Check if this is a food-name CSV (e.g. Streaks export: "2026/02/01 18:33,夜ご飯,ハンバーグ定食")
      const parsedFoodEntries = parseCSV(csvText).filter((e) => !isSkippableFoodName(e.foodName));
      let added = 0;

      if (parsedFoodEntries.length > 0) {
        const dateGroups = new Map<string, MealEntry[]>();
        for (const e of parsedFoodEntries) {
          if (!dateGroups.has(e.date)) dateGroups.set(e.date, []);
          dateGroups.get(e.date)!.push(e);
        }
        const nowJST = new Date(Date.now() + 9 * 60 * 60 * 1000).toISOString().slice(0, 10);
        const datesToEstimate: string[] = [];
        for (const d of Array.from(dateGroups.keys()).sort()) {
          const exist = byDate.get(d);
          const incoming = dateGroups.get(d)!;
          if (!exist || exist.totalCalories === 0 || exist.meals.length === 0) {
            datesToEstimate.push(d);
          } else {
            const diffDays = (new Date(nowJST).getTime() - new Date(d).getTime()) / (1000 * 60 * 60 * 24);
            if (diffDays <= 7 && exist.meals.length !== incoming.length) {
              datesToEstimate.push(d);
            }
          }
        }
        // Estimate up to latest 10 days per upload to stay within serverless timeout
        const targetDates = datesToEstimate.slice(-10);
        const estimated: MealEntry[] = [];
        for (let i = 0; i < targetDates.length; i += 3) {
          const chunk = targetDates.slice(i, i + 3);
          const res = await Promise.all(
            chunk.map(async (date) => {
              const foods = dateGroups.get(date)!.map((e) => ({ mealType: e.mealType, name: e.foodName }));
              try {
                return await estimateNutrition(foods, date);
              } catch {
                return dateGroups.get(date)!;
              }
            }),
          );
          estimated.push(...res.flat());
        }
        if (estimated.length > 0) {
          for (const d of groupByDay(estimated)) {
            byDate.set(d.date, d);
            added++;
          }
        }
        for (const [date, rawFoods] of dateGroups.entries()) {
          if (!byDate.has(date)) {
            const dummy = groupByDay(rawFoods)[0];
            if (dummy) {
              byDate.set(date, dummy);
              added++;
            }
          }
        }
      } else {
        for (const line of lines) {
          const cols = line.split(',').map((c) => c.replace(/^"|"$/g, '').trim());
          const mDate = (cols[0] || '').match(/(\d{4})[\/\-](\d{1,2})[\/\-](\d{1,2})/);
          if (!mDate) continue;
          const iso = `${mDate[1]}-${mDate[2].padStart(2, '0')}-${mDate[3].padStart(2, '0')}`;
          const nums = cols.slice(1).map((v) => Number(v.replace(/[^\d.]/g, '')) || 0);
          byDate.set(iso, {
            date: iso,
            totalCalories: nums[0] || 0,
            totalProtein: nums[1] || 0,
            totalFat: nums[2] || 0,
            totalCarbs: nums[3] || 0,
            totalFiber: 0,
            totalSodium: 0,
            meals: [],
          });
          added++;
        }
      }

      const merged = Array.from(byDate.values()).sort((a, b) => a.date.localeCompare(b.date));
      await supabase.from('lifeplan_kv').upsert({
        key: MEALS_KV_KEY,
        data: merged,
        updated_at: new Date().toISOString(),
      });
      await markHubTaskDone([`rec_meals_${ym}`, `rec_health_${ym}`]);
      return NextResponse.json({
        ok: true,
        type: 'meals',
        added,
        taskCompleted: `rec_meals_${ym}`,
        message: `🍽️ 食事データ ${added}日分を栄養アプリへ反映＆タスク完了にしました！`,
      });
    }

    // 2. DAILY LOG CSV -> BOTH Thinking Map (Lifelog Inbox) AND Podcast Auto-Script (strict latest 7-day window via Gemini) + Auto-complete weekly task
    if (type === 'lifelog' || type === 'thought' || type === 'podcast' || type === '思考') {
      // Proper RFC-4180 CSV parser so quoted multi-line memos stay attached to their row's date
      const parseCsvRecords = (src: string): string[][] => {
        const rows: string[][] = [];
        let row: string[] = [];
        let field = '';
        let inQuotes = false;
        const text = src.replace(/^\uFEFF/, '');
        for (let i = 0; i < text.length; i++) {
          const ch = text[i];
          if (inQuotes) {
            if (ch === '"') {
              if (text[i + 1] === '"') {
                field += '"';
                i++;
              } else {
                inQuotes = false;
              }
            } else {
              field += ch;
            }
          } else {
            if (ch === '"') {
              inQuotes = true;
            } else if (ch === ',') {
              row.push(field.trim());
              field = '';
            } else if (ch === '\r') {
              if (text[i + 1] === '\n') i++;
              row.push(field.trim());
              if (row.some((c) => c.length > 0)) rows.push(row);
              row = [];
              field = '';
            } else if (ch === '\n') {
              row.push(field.trim());
              if (row.some((c) => c.length > 0)) rows.push(row);
              row = [];
              field = '';
            } else {
              field += ch;
            }
          }
        }
        row.push(field.trim());
        if (row.some((c) => c.length > 0)) rows.push(row);
        return rows;
      };

      const extractIsoDate = (cell: string): string => {
        const s = cell.trim();
        let m = s.match(/(\d{4})[\/\-年](\d{1,2})[\/\-月](\d{1,2})/);
        if (m) return `${m[1]}-${m[2].padStart(2, '0')}-${m[3].padStart(2, '0')}`;
        m = s.match(/^(\d{2})[\/\-](\d{1,2})[\/\-](\d{1,2})/);
        if (m) return `20${m[1]}-${m[2].padStart(2, '0')}-${m[3].padStart(2, '0')}`;
        m = s.match(/^(\d{4})(\d{2})(\d{2})$/);
        if (m) return `${m[1]}-${m[2]}-${m[3]}`;
        return '';
      };

      const records = parseCsvRecords(csvText);
      const startIdx =
        records[0] && /date|日時|日付|title|タイトル|memo|メモ|content|本文/i.test(records[0].join(' ')) ? 1 : 0;

      // Strict JST 7-day window (inclusive of todayIso and 7 days prior)
      const [ty, tm, td] = todayIso.split('-').map(Number);
      const sevenDaysAgo = new Date(Date.UTC(ty, tm - 1, td - 7)).toISOString().slice(0, 10);

      const datedEntries: { date: string; text: string }[] = [];
      const allEntries: string[] = [];

      for (let i = startIdx; i < records.length; i++) {
        const cols = records[i];
        let entryDate = '';
        let dateColIdx = -1;
        for (let c = 0; c < cols.length; c++) {
          const d = extractIsoDate(cols[c] || '');
          if (d) {
            entryDate = d;
            dateColIdx = c;
            break;
          }
        }
        const bodyCols = cols.filter((_, idx) => idx !== dateColIdx && cols[idx].length > 0);
        const textBody = (bodyCols.length > 0 ? bodyCols.join(' / ') : cols.join(' / ')).replace(/\s+/g, ' ').trim();
        if (!textBody) continue;

        const formatted = entryDate ? `[${entryDate}] ${textBody}` : textBody;
        allEntries.push(formatted);
        if (entryDate) {
          datedEntries.push({ date: entryDate, text: formatted });
        }
      }

      // Strictly filter dated entries to the latest 7 days; if none in last 7 days, take the latest 7 dated entries
      let selected: string[] = datedEntries
        .filter((e) => e.date >= sevenDaysAgo && e.date <= todayIso)
        .sort((a, b) => a.date.localeCompare(b.date))
        .map((e) => e.text);

      if (selected.length === 0 && datedEntries.length > 0) {
        selected = [...datedEntries]
          .sort((a, b) => a.date.localeCompare(b.date))
          .slice(-10)
          .map((e) => e.text);
      }

      const weeklyMemo = (selected.length > 0 ? selected : allEntries.slice(-10)).join('\n');

      // 2a. Auto-generate Mi Vecino Salaryman Spanish Podcast script via Gemini (exact skill spec)!
      const generated = await generatePodcastFromMemo(weeklyMemo);
      const { data: podData } = await supabase
        .from('lifeplan_kv')
        .select('data')
        .eq('key', PODCAST_KV_KEY)
        .maybeSingle();
      const existingPods = Array.isArray(podData?.data) ? (podData.data as Record<string, unknown>[]) : [];
      const maxNo = existingPods.reduce((m, e) => Math.max(m, Number(e.epNo || 0)), 0);

      const epId = `ep_weekly_${Date.now()}`;
      const newEp = {
        id: epId,
        epNo: maxNo + 1,
        title: generated?.title || `Weekly Reflection (${todayIso})`,
        description: generated?.description || '',
        publishDate: todayIso,
        status: generated ? 'SCRIPTING' : 'NOT_STARTED',
        theme: generated?.theme || '',
        reflection: '',
        sourceMemo: weeklyMemo.slice(-3000),
        script: generated?.script || '',
        recordingGuide: generated?.recordingGuide || '',
        ytViews: 0,
        spotifyPlays: 0,
        updatedAt: new Date().toISOString(),
      };

      await supabase.from('lifeplan_kv').upsert({
        key: PODCAST_KV_KEY,
        data: [newEp, ...existingPods],
        updated_at: new Date().toISOString(),
      });

      // Notify LINE (rio) with direct 1-tap mobile vertical fullscreen script link!
      const lineUserId = process.env.LINE_USER_ID;
      if (lineUserId && generated) {
        const readUrl = `https://health-dashboard-dusky-xi.vercel.app/podcast/read?id=${encodeURIComponent(epId)}&key=${encodeURIComponent(WIDGET_SECRET)}&openExternalBrowser=1`;
        await pushLine(lineUserId, [
          {
            type: 'flex',
            altText: `🎙️ 明日のPodcast台本ができたよ！『${newEp.title}』`,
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
                  { type: 'text', text: '🎙️ 明日のPodcast台本ができたよ！', weight: 'bold', size: 'md', color: '#d9a84e' },
                  { type: 'text', text: `${todayIso} · Mi Vecino Salaryman`, size: 'xs', color: '#b8aa98', margin: 'xs' },
                ],
              },
              body: {
                type: 'box',
                layout: 'vertical',
                spacing: 'sm',
                contents: [
                  { type: 'text', text: newEp.title, weight: 'bold', size: 'md', color: '#f5ede0', wrap: true },
                  ...(newEp.theme ? [{ type: 'text', text: `テーマ: ${newEp.theme}`, size: 'xs', color: '#8ab4c4' }] : []),
                  {
                    type: 'text',
                    text: '日曜朝に下のボタンをタップすると、スマホ縦持ち・全画面で見やすい録音台本が開くよ ☀️',
                    size: 'xs',
                    color: '#cbbba6',
                    wrap: true,
                  },
                ],
              },
              footer: {
                type: 'box',
                layout: 'vertical',
                contents: [
                  {
                    type: 'button',
                    style: 'primary',
                    color: '#c69236',
                    height: 'sm',
                    action: {
                      type: 'uri',
                      label: '📖 スマホ全画面で台本を読む',
                      uri: readUrl,
                    },
                  },
                ],
              },
            },
          },
        ]).catch(() => {});
      }

      // 2b. Also enqueue into Lifelog Inbox -> Thinking Map!
      const { data: inboxData } = await supabase
        .from('lifeplan_kv')
        .select('data')
        .eq('key', INBOX_KEY)
        .maybeSingle();
      const existingInbox = Array.isArray(inboxData?.data) ? (inboxData.data as Record<string, unknown>[]) : [];
      const thoughtInboxItem = {
        id: `thought_${Date.now()}`,
        dest: 'thought_node',
        date: todayIso,
        title: (generated?.thoughtTitle || generated?.title || `週次思考要約 (${todayIso})`).slice(0, 28),
        note: (generated?.thoughtSummary || weeklyMemo.slice(0, 180)).slice(0, 240),
        axisDomain: generated?.thoughtAxis || 'AUTO',
        createdAt: new Date().toISOString(),
      };
      await supabase.from('lifeplan_kv').upsert({
        key: INBOX_KEY,
        data: [...existingInbox, thoughtInboxItem],
        updated_at: new Date().toISOString(),
      });

      // 2c. Mark current Saturday's thought task done
      const satDate = new Date(now);
      const diffToSat = (6 - satDate.getDay() + 7) % 7;
      satDate.setDate(satDate.getDate() + (satDate.getDay() === 0 ? -1 : diffToSat));
      const satIso = satDate.toISOString().slice(0, 10);
      await markHubTaskDone([`rec_thought_${satIso}`, `rec_thought_${todayIso}`]);

      return NextResponse.json({
        ok: true,
        type: 'lifelog',
        podcastTitle: newEp.title,
        aiGenerated: Boolean(generated),
        queuedToThinkingMap: true,
        message: generated
          ? `🎙️ Podcast台本「${newEp.title}」を自動生成＆🧭思考マップへ送信＋週次タスク完了！`
          : `📥 Daily LogをPodcast＆思考マップへ取り込みました！`,
      });
    }

    // 3. SHOPPING CSV -> Queue + Auto-complete monthly shopping CSV task
    const { data } = await supabase
      .from('lifeplan_kv')
      .select('data')
      .eq('key', SHOPPING_CSV_QUEUE_KEY)
      .maybeSingle();
    const existing = Array.isArray(data?.data) ? (data.data as Record<string, unknown>[]) : [];
    const entry = {
      id: `csv_${Date.now()}`,
      csv: csvText,
      rowCount: lines.length,
      uploadedAt: new Date().toISOString(),
    };
    const next = [entry, ...existing].slice(0, 20);
    await supabase.from('lifeplan_kv').upsert({
      key: SHOPPING_CSV_QUEUE_KEY,
      data: next,
      updated_at: new Date().toISOString(),
    });
    await markHubTaskDone([`rec_shop_${ym}`, `rec_shopping_${ym}`]);
    return NextResponse.json({
      ok: true,
      type: 'shopping',
      rowCount: lines.length,
      message: `🍎 買い物CSV (${lines.length}行) を同期キューへ追加＆タスク完了にしました！`,
    });
  } catch (e) {
    return NextResponse.json({ ok: false, error: String(e) }, { status: 500 });
  }
}
