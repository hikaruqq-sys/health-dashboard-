import { NextRequest, NextResponse } from 'next/server';
import { supabase } from '@/lib/supabase';

const PURCHASES_KEY = 'agy_email_purchases_v1';
const INBOX_KEY = 'agy_lifelog_inbox_v1';

export interface LifelogInboxItem {
  id: string;
  dest: 'pantry' | 'gear' | 'book_unread' | 'thought_node';
  date: string;
  store?: string;
  title: string;
  amount?: number;
  assetType?: string;
  note?: string;
  axisDomain?: string;
  createdAt: string;
}

export async function GET() {
  if (!supabase) return NextResponse.json({ ok: false, items: [] });
  const { data } = await supabase.from('lifeplan_kv').select('data').eq('key', INBOX_KEY).maybeSingle();
  const items = Array.isArray(data?.data) ? (data.data as LifelogInboxItem[]) : [];
  return NextResponse.json({ ok: true, items });
}

export async function POST(req: NextRequest) {
  try {
    if (!supabase) {
      return NextResponse.json({ ok: false, error: 'Supabase not configured' }, { status: 500 });
    }
    const body = await req.json();
    const purchaseId = String(body.purchaseId || '');
    const dest = String(body.dest || 'pantry') as LifelogInboxItem['dest'];
    const title = String(body.title || body.itemName || '').trim();
    const date = String(body.date || new Date().toISOString().slice(0, 10));
    const store = String(body.store || 'ネット購入');
    const amount = Number(body.amount || 0);

    if (!title) {
      return NextResponse.json({ ok: false, error: 'title required' }, { status: 400 });
    }

    // Determine gear category if dest === 'gear'
    let assetType = 'APPLIANCE';
    if (dest === 'gear') {
      if (/スニーカー|靴|シューズ|ブーツ|サンダル/i.test(title)) assetType = 'SHOES';
      else if (/バッグ|バック|リュック|トート|財布|ウォレット|ポーチ/i.test(title)) assetType = 'BAG';
      else if (/シャツ|パンツ|ジャケット|コート|ニット|スウェット|服|パーカー|デニム|ボクサー|下着|ソックス/i.test(title))
        assetType = 'CLOTHING';
    }

    const inboxItem: LifelogInboxItem = {
      id: `inbox_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
      dest,
      date,
      store,
      title: title.slice(0, 100),
      amount,
      assetType,
      createdAt: new Date().toISOString(),
    };

    // 1. Append to agy_lifelog_inbox_v1
    const { data: inboxData } = await supabase
      .from('lifeplan_kv')
      .select('data')
      .eq('key', INBOX_KEY)
      .maybeSingle();
    const existingInbox: LifelogInboxItem[] = Array.isArray(inboxData?.data)
      ? (inboxData.data as LifelogInboxItem[])
      : [];
    await supabase.from('lifeplan_kv').upsert({
      key: INBOX_KEY,
      data: [...existingInbox, inboxItem],
      updated_at: new Date().toISOString(),
    });

    // 2. Remove from agy_email_purchases_v1 if purchaseId given
    let remainingPurchases: unknown[] = [];
    if (purchaseId) {
      const { data: pData } = await supabase
        .from('lifeplan_kv')
        .select('data')
        .eq('key', PURCHASES_KEY)
        .maybeSingle();
      const existingP = Array.isArray(pData?.data) ? (pData.data as { id?: string }[]) : [];
      remainingPurchases = existingP.filter((p) => p.id !== purchaseId);
      await supabase.from('lifeplan_kv').upsert({
        key: PURCHASES_KEY,
        data: remainingPurchases,
        updated_at: new Date().toISOString(),
      });
    }

    return NextResponse.json({ ok: true, inboxItem, remainingPurchases });
  } catch (e) {
    return NextResponse.json({ ok: false, error: String(e) }, { status: 500 });
  }
}

export async function DELETE(req: NextRequest) {
  try {
    if (!supabase) return NextResponse.json({ ok: false });
    const idsParam = req.nextUrl.searchParams.get('ids') || '';
    const idSet = new Set(idsParam.split(',').filter(Boolean));
    const { data } = await supabase.from('lifeplan_kv').select('data').eq('key', INBOX_KEY).maybeSingle();
    const existing: LifelogInboxItem[] = Array.isArray(data?.data) ? (data.data as LifelogInboxItem[]) : [];
    const next = idSet.size > 0 ? existing.filter((x) => !idSet.has(x.id)) : [];
    await supabase.from('lifeplan_kv').upsert({
      key: INBOX_KEY,
      data: next,
      updated_at: new Date().toISOString(),
    });
    return NextResponse.json({ ok: true, remaining: next.length });
  } catch (e) {
    return NextResponse.json({ ok: false, error: String(e) }, { status: 500 });
  }
}
