import { NextRequest, NextResponse } from 'next/server';
import { supabase } from '@/lib/supabase';

const CALENDAR_KEY = 'agy_hub_calendar_v1';
const PURCHASES_KEY = 'agy_email_purchases_v1';
const PROCESSED_KEYS_KV = 'agy_email_processed_keys_v1';

function cleanPurchaseTitle(name: string): string {
  return String(name || '')
    .replace(/\s*\(?\s*https?:\/\/\S*\)?\s*/gi, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 120);
}

function normalizePurchaseKey(name: string): string {
  return cleanPurchaseTitle(name)
    .toLowerCase()
    .replace(/[\s　【】\[\]()（）「」『』・\-–—:：/／,，.。…!！?？]+/g, '')
    .slice(0, 28);
}

export interface HubCalendarTask {
  id: string;
  date: string; // "YYYY-MM-DD"
  icon: string;
  label: string;
  targetApp: string;
  kvKey: string;
  category: 'ir' | 'econ' | 'csv' | 'health' | 'money' | 'media' | 'custom';
  done: boolean;
  recurrence?: string;
  note?: string;
}

export interface EmailPurchaseItem {
  id: string;
  date: string;
  store: string;
  itemName: string;
  amount: number;
  pointsUsed?: number;
  netAmount?: number;
  isBook?: boolean;
  syncedToLifelog: boolean;
  capturedAt: string;
}

function parseRakutenIrEmail(subject: string, body: string): HubCalendarTask[] {
  const results: HubCalendarTask[] = [];
  // Matches: 武田薬品(4502):2026/10/29 or サイバーエージェント(4751):2026/11/11
  const regex = /([^\n\r:：()（）]+)\((\d{4})\)\s*[:：]\s*(\d{4})[\/\-](\d{1,2})[\/\-](\d{1,2})/g;
  let m: RegExpExecArray | null;
  while ((m = regex.exec(body)) !== null) {
    const company = m[1].trim();
    const code = m[2].trim();
    const yyyy = m[3];
    const mm = m[4].padStart(2, '0');
    const dd = m[5].padStart(2, '0');
    const isoDate = `${yyyy}-${mm}-${dd}`;
    results.push({
      id: `ir_${code}_${isoDate}`,
      date: isoDate,
      icon: '🏢',
      label: `決算: ${company}(${code})`,
      targetApp: 'Money: Stocks',
      kvKey: `ir_${code}_${yyyy}${mm}`,
      category: 'ir',
      done: false,
      note: `楽天証券メールより自動登録 (${subject})`,
    });
  }
  return results;
}

function extractAmazonOrderItems(subject: string, body: string, dateStr: string): EmailPurchaseItem[] {
  const items: EmailPurchaseItem[] = [];
  const lines = body
    .replace(/\r\n/g, '\n')
    .split('\n')
    .map((l) => l.trim());

  const NOISE_RE =
    /^(販売業者|販売|出品者|お届け先|お届け予定|注文番号|注文合計|商品の小計|小計|配送料|手数料|請求額|合計|支払い方法|配送先|数量|コンディション|状態|領収書|確認|詳細|キャンセル|返品|Amazon\.co\.jp|http|https|---|===|\*+$)/i;

  const isPriceLine = (s: string) =>
    /^(?:[¥￥]\s*[0-9,]+|[0-9,]+\s*(?:JPY|円))$/i.test(s) ||
    /(?:[¥￥]\s*[0-9,]{2,}|[0-9,]{2,}\s*(?:JPY|円))/i.test(s);

  const parsePrice = (s: string) => {
    const m = s.match(/(?:[¥￥]\s*([0-9,]+)|([0-9,]+)\s*(?:JPY|円))/i);
    return m ? Number((m[1] || m[2] || '0').replace(/,/g, '')) : 0;
  };

  // Strategy 1: Bullet or line followed within 1-4 lines by `数量:` and/or a price
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    if (!line) continue;

    if (/^数量\s*[:：]?\s*\d+/.test(line)) {
      // Look backwards 1..3 lines for the product title
      let title = '';
      for (let b = i - 1; b >= Math.max(0, i - 3); b--) {
        const cand = lines[b].replace(/^[\*\-・•\s]+/, '').trim();
        if (cand.length >= 4 && !NOISE_RE.test(cand) && !isPriceLine(cand)) {
          title = cand;
          break;
        }
      }
      // Look forwards 1..3 lines for item price
      let price = 0;
      for (let f = i + 1; f <= Math.min(lines.length - 1, i + 4); f++) {
        if (isPriceLine(lines[f]) && !/小計|配送料|合計|請求/.test(lines[f])) {
          price = parsePrice(lines[f]);
          if (price > 0) break;
        }
      }
      if (title) {
        items.push({
          id: `mail_buy_${Date.now()}_${items.length}_${Math.random().toString(36).slice(2, 5)}`,
          date: dateStr,
          store: 'Amazon',
          itemName: title.slice(0, 90),
          amount: price,
          pointsUsed: 0,
          netAmount: price,
          isBook: /文庫|新書|単行本|書籍|教本|入門|ガイドブック|kindle|小説|コミック|漫画|出版|著/i.test(title),
          syncedToLifelog: false,
          capturedAt: new Date().toISOString(),
        });
      }
    }
  }

  // Strategy 2: Lines starting with `* ` followed by price on next 1..3 lines (if Strategy 1 found 0)
  if (items.length === 0) {
    for (let i = 0; i < lines.length; i++) {
      if (/^[\*・•]\s+.{4,}/.test(lines[i])) {
        const cand = lines[i].replace(/^[\*・•\s]+/, '').trim();
        if (NOISE_RE.test(cand)) continue;
        let price = 0;
        for (let f = i + 1; f <= Math.min(lines.length - 1, i + 3); f++) {
          if (isPriceLine(lines[f]) && !/小計|配送料|合計/.test(lines[f])) {
            price = parsePrice(lines[f]);
            if (price > 0) break;
          }
        }
        if (price > 0) {
          items.push({
            id: `mail_buy_${Date.now()}_${items.length}_${Math.random().toString(36).slice(2, 5)}`,
            date: dateStr,
            store: 'Amazon',
            itemName: cand.slice(0, 90),
            amount: price,
            pointsUsed: 0,
            netAmount: price,
            isBook: /文庫|新書|単行本|書籍|教本|入門|ガイドブック|kindle|小説|コミック|漫画|出版|著/i.test(cand),
            syncedToLifelog: false,
            capturedAt: new Date().toISOString(),
          });
        }
      }
    }
  }

  // Deduplicate by itemName within same email
  const seen = new Set<string>();
  return items.filter((it) => {
    const k = it.itemName.slice(0, 30);
    if (seen.has(k)) return false;
    seen.add(k);
    return true;
  });
}

function parseShoppingEmailItems(subject: string, from: string, body: string): EmailPurchaseItem[] {
  const text = `${subject}\n${body}`;
  const fromLower = from.toLowerCase();
  const subjLower = subject.toLowerCase();

  // Store detection (wide EC coverage + From display-name fallback)
  let store = '';
  const knownStores: [RegExp, string][] = [
    [/amazon/i, 'Amazon'],
    [/mercari|メルカリ/i, 'メルカリ'],
    [/rakuten|楽天/i, '楽天市場'],
    [/yahoo|paypayモール|ヤフー/i, 'Yahoo!ショッピング'],
    [/zozo/i, 'ZOZOTOWN'],
    [/yodobashi|ヨドバシ/i, 'ヨドバシ.com'],
    [/biccamera|ビックカメラ/i, 'ビックカメラ'],
    [/uniqlo|ユニクロ/i, 'ユニクロ'],
    [/muji|無印良品/i, '無印良品'],
    [/apple\.com|apple store/i, 'Apple'],
    [/nike/i, 'Nike'],
    [/iherb/i, 'iHerb'],
    [/valuebooks|バリューブックス/i, 'バリューブックス'],
    [/kinokuniya|紀伊國屋/i, '紀伊國屋書店'],
    [/jal|JALショッピング/i, 'JALショッピング'],
    [/qoo10/i, 'Qoo10'],
    [/base\.in|thebase/i, 'BASE'],
    [/stores\.jp/i, 'STORES'],
    [/shopify/i, 'Shopify'],
  ];
  for (const [re, label] of knownStores) {
    if (re.test(fromLower) || re.test(subjLower)) {
      store = label;
      break;
    }
  }
  if (!store) {
    const fromName = from.replace(/<[^>]+>/g, '').replace(/^["'\s]+|["'\s]+$/g, '').trim();
    const bracketMatch = subject.match(/[【\[]([^】\]]+)[】\]]/);
    if (fromName && !/@/.test(fromName) && fromName.length <= 28) {
      store = fromName;
    } else if (bracketMatch) {
      store = bracketMatch[1].slice(0, 24);
    } else {
      const domainMatch = from.match(/@([a-z0-9.-]+)/i);
      store = domainMatch ? domainMatch[1].split('.').slice(-2, -1)[0] || 'ネット購入' : 'ネット購入';
    }
  }

  // Date detection
  let dateStr = new Date().toISOString().slice(0, 10);
  const jpDate = text.match(/(\d{4})年\s*(\d{1,2})月\s*(\d{1,2})日/);
  const slashDate = text.match(/(\d{4})[\/\-](\d{1,2})[\/\-](\d{1,2})/);
  if (jpDate) {
    dateStr = `${jpDate[1]}-${jpDate[2].padStart(2, '0')}-${jpDate[3].padStart(2, '0')}`;
  } else if (slashDate) {
    dateStr = `${slashDate[1]}-${slashDate[2].padStart(2, '0')}-${slashDate[3].padStart(2, '0')}`;
  }

  // Multi-item Amazon extraction first!
  if (store === 'Amazon') {
    const multi = extractAmazonOrderItems(subject, body, dateStr);
    if (multi.length > 0) return multi;
  }

  // Single-item extraction fallback (JAL, Mercari, Rakuten, general EC)
  let itemName = '';
  const subjQuote = subject.match(/「([^」\n]{3,80})」/);
  if (store === 'Amazon' && subjQuote && subjQuote[1]?.trim()) {
    itemName = subjQuote[1].trim();
  }
  const patterns = [
    /(?:^|\n)\s*1[\.．]\s*([^\n\r]+)/,
    /(?:商品名|ご注文商品|購入商品|商品内容|アイテム名|Item)\s*[:：]\s*([^\n\r]+)/i,
    /(?:^|\n)\s*・\s*([^\n\r]{4,80})(?:\s*[×xX]\s*\d+|\s*[¥￥]\s*[0-9,]+)/,
    /「([^」\n]{4,70})」/,
  ];
  if (!itemName) {
    for (const re of patterns) {
      const m = body.match(re);
      const cand = m?.[1]?.trim() || '';
      if (cand && !/^(販売業者|出品者|お届け先|注文番号|領収書|確認)$/.test(cand)) {
        itemName = cand;
        break;
      }
    }
  }
  if (!itemName) {
    itemName =
      subject
        .replace(/[【\[][^】\]]+[】\]]/g, '')
        .replace(/ご注文ありがとう.*|ご注文確認.*|注文内容ご確認.*|ご購入ありがとう.*|購入が完了.*/g, '')
        .trim() || `${store}購入品`;
  }

  const totalMatch = body.match(
    /(?:商品金額合計|商品合計|商品代金|小計|価格|合計金額|合計|Subtotal|Total)\s*[:：]?\s*[¥￥]?\s*([0-9,]{2,})\s*(?:円|JPY)?/i
  );
  const netMatch = body.match(
    /(?:注文金額合計|注文合計|お支払い合計|お支払合計|お支払い金額|支払金額|請求金額|決済金額|総合計|Grand Total|Order Total)\s*[:：]?\s*[¥￥]?\s*([0-9,]{2,})\s*(?:円|JPY)?/i
  );
  const anyYenMatch = body.match(/[¥￥]\s*([0-9,]{2,})|([0-9,]{3,})\s*(?:円|JPY)/i);
  const pointMatch = body.match(/(?:ポイント使用|ポイント利用|クーポン[^\n]*値引き)[^\d]*([0-9,]+)/);

  const fallbackYen = anyYenMatch ? Number((anyYenMatch[1] || anyYenMatch[2] || '0').replace(/,/g, '')) : 0;
  const amount = totalMatch
    ? Number(totalMatch[1].replace(/,/g, ''))
    : netMatch
      ? Number(netMatch[1].replace(/,/g, ''))
      : fallbackYen;
  const netAmount = netMatch ? Number(netMatch[1].replace(/,/g, '')) : amount;
  const pointsUsed = pointMatch ? Number(pointMatch[1].replace(/,/g, '')) : 0;

  if (!itemName && amount === 0) return [];

  const isBook = /文庫|新書|単行本|書籍|教本|入門|ガイドブック|kindle|小説|コミック|漫画|マンガ|出版|ビジネス書|技術書|全巻|ハードカバー|ペーパーバック|絵本|事典|辞典/i.test(
    `${itemName} ${subject} ${body.slice(0, 600)}`
  );

  return [
    {
      id: `mail_buy_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
      date: dateStr,
      store,
      itemName: itemName.slice(0, 90),
      amount,
      pointsUsed,
      netAmount,
      isBook,
      syncedToLifelog: false,
      capturedAt: new Date().toISOString(),
    },
  ];
}

export async function GET() {
  if (!supabase) return NextResponse.json({ ok: false, purchases: [] });
  const { data } = await supabase
    .from('lifeplan_kv')
    .select('data')
    .eq('key', PURCHASES_KEY)
    .maybeSingle();
  const purchases = Array.isArray(data?.data) ? (data.data as EmailPurchaseItem[]) : [];
  return NextResponse.json({ ok: true, purchases });
}

export async function POST(req: NextRequest) {
  try {
    const body = await req.json();
    const subject = String(body.subject || '');
    const from = String(body.from || '');
    const text = String(body.body || body.text || '');
    const mode = String(body.mode || 'auto'); // 'auto' | 'ir' | 'purchase'

    if (!supabase) {
      return NextResponse.json({ ok: false, error: 'Supabase not configured' }, { status: 500 });
    }

    const isIr =
      mode === 'ir' ||
      (mode === 'auto' &&
        (/決算発表|決算カレンダー|rakuten-sec/i.test(`${subject} ${from} ${text}`) ||
          /\(\d{4}\)\s*[:：]\s*\d{4}\/\d{1,2}\/\d{1,2}/.test(text)));

    if (isIr) {
      const irTasks = parseRakutenIrEmail(subject, text);
      if (irTasks.length === 0) {
        return NextResponse.json({ ok: false, error: '決算予定日が見つかりませんでした' }, { status: 400 });
      }
      const { data } = await supabase
        .from('lifeplan_kv')
        .select('data')
        .eq('key', CALENDAR_KEY)
        .maybeSingle();
      const existing: HubCalendarTask[] = Array.isArray(data?.data) ? (data.data as HubCalendarTask[]) : [];
      const existingIds = new Set(existing.map((t) => t.id));
      const added = irTasks.filter((t) => !existingIds.has(t.id));
      const next = [...existing, ...added];

      await supabase.from('lifeplan_kv').upsert({
        key: CALENDAR_KEY,
        data: next,
        updated_at: new Date().toISOString(),
      });

      return NextResponse.json({ ok: true, type: 'ir', addedCount: added.length, items: irTasks });
    }

    // Purchase email (supports multi-item Amazon orders + manual "Life Hub" label fallback!)
    let purchasesFound = parseShoppingEmailItems(subject, from, text)
      .map((p) => ({ ...p, itemName: cleanPurchaseTitle(p.itemName) }))
      .filter((p) => p.itemName.length >= 2);

    if (purchasesFound.length === 0 && (body.manualLabel === true || mode === 'purchase')) {
      const fallbackTitle = cleanPurchaseTitle(
        subject
          .replace(/^(Re:|Fwd:|【[^】]+】|\[[^\]]+\])\s*/gi, '')
          .trim() || text.split('\n').map((l) => l.trim()).find((l) => l.length >= 4) || 'メール購入品'
      );
      const amtMatch = text.match(/(?:合計|請求額|お支払い|小計|金額)[^\d¥￥]{0,12}[¥￥]?\s*([0-9,]{2,})/) || text.match(/[¥￥]\s*([0-9,]{2,})/);
      const fallbackAmount = amtMatch ? Number(amtMatch[1].replace(/,/g, '')) || 0 : 0;
      const storeFrom = from.replace(/<[^>]+>/g, '').replace(/["']/g, '').trim() || 'Gmail';
      const todayJst = new Date(Date.now() + 9 * 3600_000).toISOString().slice(0, 10);
      purchasesFound = [
        {
          id: `mail_buy_${Date.now()}_0`,
          date: todayJst,
          store: storeFrom.slice(0, 40),
          itemName: fallbackTitle,
          amount: fallbackAmount,
          isBook: /本|書籍|Kindle|単行本|文庫|新書|コミック|漫画|Book/i.test(`${subject} ${text.slice(0, 400)}`),
          syncedToLifelog: false,
          capturedAt: new Date().toISOString(),
        },
      ];
    }

    if (purchasesFound.length === 0) {
      return NextResponse.json({ ok: false, error: '購入明細を抽出できませんでした' }, { status: 400 });
    }

    const [{ data }, { data: procData }] = await Promise.all([
      supabase.from('lifeplan_kv').select('data').eq('key', PURCHASES_KEY).maybeSingle(),
      supabase.from('lifeplan_kv').select('data').eq('key', PROCESSED_KEYS_KV).maybeSingle(),
    ]);
    const existing: EmailPurchaseItem[] = Array.isArray(data?.data) ? (data.data as EmailPurchaseItem[]) : [];
    const processedKeys = new Set<string>(Array.isArray(procData?.data) ? (procData.data as string[]) : []);

    // Deduplicate existing queue by normalized product key (preferring priced entry over ¥0)
    const byNorm = new Map<string, EmailPurchaseItem>();
    for (const ex of existing) {
      const cleaned = { ...ex, itemName: cleanPurchaseTitle(ex.itemName) };
      const nk = normalizePurchaseKey(cleaned.itemName);
      if (!nk || processedKeys.has(nk)) continue;
      const prev = byNorm.get(nk);
      if (!prev || (prev.amount === 0 && cleaned.amount > 0)) {
        byNorm.set(nk, cleaned);
      }
    }

    let addedCount = 0;
    for (const p of purchasesFound) {
      const nk = normalizePurchaseKey(p.itemName);
      if (!nk || processedKeys.has(nk)) continue;
      const prev = byNorm.get(nk);
      if (!prev) {
        byNorm.set(nk, p);
        addedCount++;
      } else if (prev.amount === 0 && p.amount > 0) {
        byNorm.set(nk, { ...prev, amount: p.amount, date: p.date || prev.date });
      }
    }

    const next = Array.from(byNorm.values()).sort((a, b) => (b.date || '').localeCompare(a.date || ''));

    await supabase.from('lifeplan_kv').upsert({
      key: PURCHASES_KEY,
      data: next,
      updated_at: new Date().toISOString(),
    });

    return NextResponse.json({
      ok: true,
      type: 'purchase',
      addedCount,
      skippedDuplicates: purchasesFound.length - addedCount,
      item: purchasesFound[0],
      items: purchasesFound,
      purchases: next,
    });
  } catch (e) {
    return NextResponse.json({ ok: false, error: String(e) }, { status: 500 });
  }
}

export async function DELETE(req: NextRequest) {
  try {
    if (!supabase) return NextResponse.json({ ok: false, error: 'Supabase not configured' }, { status: 500 });
    const id = req.nextUrl.searchParams.get('id');
    if (!id) return NextResponse.json({ ok: false, error: 'id is required' }, { status: 400 });

    const [{ data }, { data: procData }] = await Promise.all([
      supabase.from('lifeplan_kv').select('data').eq('key', PURCHASES_KEY).maybeSingle(),
      supabase.from('lifeplan_kv').select('data').eq('key', PROCESSED_KEYS_KV).maybeSingle(),
    ]);
    const existing: EmailPurchaseItem[] = Array.isArray(data?.data) ? (data.data as EmailPurchaseItem[]) : [];
    const target = existing.find((p) => p.id === id);
    const targetNorm = target ? normalizePurchaseKey(target.itemName) : '';
    const next = existing.filter((p) => p.id !== id && (!targetNorm || normalizePurchaseKey(p.itemName) !== targetNorm));

    const processedArr = Array.isArray(procData?.data) ? (procData.data as string[]) : [];
    const nextProcessed = targetNorm
      ? Array.from(new Set([targetNorm, ...processedArr])).slice(0, 300)
      : processedArr;

    await Promise.all([
      supabase.from('lifeplan_kv').upsert({
        key: PURCHASES_KEY,
        data: next,
        updated_at: new Date().toISOString(),
      }),
      supabase.from('lifeplan_kv').upsert({
        key: PROCESSED_KEYS_KV,
        data: nextProcessed,
        updated_at: new Date().toISOString(),
      }),
    ]);

    return NextResponse.json({ ok: true, purchases: next });
  } catch (e) {
    return NextResponse.json({ ok: false, error: String(e) }, { status: 500 });
  }
}
