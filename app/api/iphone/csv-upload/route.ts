import { NextRequest, NextResponse } from 'next/server';
import { supabase } from '@/lib/supabase';

const MEALS_KV_KEY = 'health_meal_nutrition';
const PODCAST_KV_KEY = 'agy_podcast_ops_v2';
const SHOPPING_CSV_QUEUE_KEY = 'agy_iphone_csv_queue_v1';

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

    // Auto-detect CSV type if not explicitly specified
    if (type === 'auto') {
      const head = lines.slice(0, 3).join('\n');
      if (/カロリー|たんぱく質|タンパク質|脂質|炭水化物|kcal|protein/i.test(head)) {
        type = 'meals';
      } else if (/^\d{4}[\/\-]\d{1,2}[\/\-]\d{1,2},[^,]+,[^,]+,\d/.test(lines[0] || '')) {
        type = 'shopping';
      } else {
        type = 'lifelog';
      }
    }

    // 1. MEALS CSV (e.g. Asuken / daily nutrition) -> health_meal_nutrition
    if (type === 'meals' || type === 'meal' || type === '食事') {
      const { data } = await supabase.from('lifeplan_kv').select('data').eq('key', MEALS_KV_KEY).maybeSingle();
      const existing = Array.isArray(data?.data) ? (data.data as Record<string, unknown>[]) : [];
      const byDate = new Map<string, Record<string, unknown>>();
      for (const r of existing) {
        if (r.date) byDate.set(String(r.date), r);
      }

      let added = 0;
      for (const line of lines) {
        const cols = line.split(',').map((c) => c.replace(/^"|"$/g, '').trim());
        const mDate = (cols[0] || '').match(/(\d{4})[\/\-](\d{1,2})[\/\-](\d{1,2})/);
        if (!mDate) continue;
        const iso = `${mDate[1]}-${mDate[2].padStart(2, '0')}-${mDate[3].padStart(2, '0')}`;
        const nums = cols.slice(1).map((v) => Number(v.replace(/[^\d.]/g, '')) || 0);
        byDate.set(iso, {
          date: iso,
          calories: nums[0] || 0,
          protein: nums[1] || 0,
          fat: nums[2] || 0,
          carbs: nums[3] || 0,
          meals: [],
        });
        added++;
      }

      const merged = Array.from(byDate.values()).sort((a, b) => String(a.date).localeCompare(String(b.date)));
      await supabase.from('lifeplan_kv').upsert({
        key: MEALS_KV_KEY,
        data: merged,
        updated_at: new Date().toISOString(),
      });
      return NextResponse.json({ ok: true, type: 'meals', added, total: merged.length });
    }

    // 2. LIFELOG / THOUGHT CSV -> Podcast Tab (agy_podcast_ops_v2)
    if (type === 'lifelog' || type === 'thought' || type === 'podcast' || type === '思考') {
      const { data } = await supabase.from('lifeplan_kv').select('data').eq('key', PODCAST_KV_KEY).maybeSingle();
      const existing = Array.isArray(data?.data) ? (data.data as Record<string, unknown>[]) : [];
      const existingTitles = new Set(existing.map((e) => String(e.title || '')));
      let maxNo = existing.reduce((m, e) => Math.max(m, Number(e.epNo || 0)), 0);
      const startIdx = /date|日時|title|タイトル|memo|メモ/i.test(lines[0] || '') ? 1 : 0;
      const addedItems: Record<string, unknown>[] = [];

      for (let i = startIdx; i < lines.length; i++) {
        const cols = lines[i].split(',').map((c) => c.replace(/^"|"$/g, '').trim());
        const title = (cols.length >= 2 ? cols[1] || cols[0] : cols[0]).slice(0, 70);
        const memo = cols.length >= 3 ? cols.slice(2).join(' / ') : cols[0];
        if (!title || existingTitles.has(title)) continue;
        existingTitles.add(title);
        maxNo++;
        addedItems.push({
          id: `ep_csv_${Date.now()}_${i}`,
          epNo: maxNo,
          title,
          publishDate: new Date().toISOString().slice(0, 10),
          status: 'NOT_STARTED',
          sourceMemo: memo,
          script: '',
          ytViews: 0,
          spotifyPlays: 0,
          updatedAt: new Date().toISOString(),
        });
      }

      const next = [...addedItems, ...existing];
      await supabase.from('lifeplan_kv').upsert({
        key: PODCAST_KV_KEY,
        data: next,
        updated_at: new Date().toISOString(),
      });
      return NextResponse.json({ ok: true, type: 'lifelog', added: addedItems.length, total: next.length });
    }

    // 3. SHOPPING CSV -> Queue for kaimono-lifelog auto-import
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
    return NextResponse.json({ ok: true, type: 'shopping', rowCount: lines.length });
  } catch (e) {
    return NextResponse.json({ ok: false, error: String(e) }, { status: 500 });
  }
}
