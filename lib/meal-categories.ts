import type { MealCategory } from '@/types';

export interface MealCategoryMeta {
  id: MealCategory;
  label: string;
  shortLabel: string;
  icon: string;
  color: string;
  desc: string;
}

export const MEAL_CATEGORIES: MealCategoryMeta[] = [
  {
    id: 'fried',
    label: '揚げ物・ジャンク',
    shortLabel: '揚げ物',
    icon: '🍤',
    color: '#f43f5e',
    desc: '唐揚げ・トンカツ・カツ丼・フライ・ハンバーガー・ポテチ',
  },
  {
    id: 'meat',
    label: '肉系・中華炒め',
    shortLabel: '肉系',
    icon: '🥩',
    color: '#f97316',
    desc: 'ハンバーグ・焼肉・生姜焼き・牛丼・麻婆豆腐・餃子',
  },
  {
    id: 'carb',
    label: '麺・パン・カレー',
    shortLabel: '麺・パン',
    icon: '🍝',
    color: '#eab308',
    desc: 'ラーメン・うどん・そば・パスタ・パン・カレー・チャーハン・おにぎり',
  },
  {
    id: 'fish',
    label: '魚・和食・鍋',
    shortLabel: '魚・和食',
    icon: '🐟',
    color: '#38bdf8',
    desc: '焼き魚・刺身・寿司・海鮮丼・黒酢あん・鍋・おでん・居酒屋和食',
  },
  {
    id: 'healthy',
    label: 'ヘルシー・自炊',
    shortLabel: 'ヘルシー',
    icon: '🥗',
    color: '#10b981',
    desc: 'オートミール・ヨーグルト・プロテイン・納豆ご飯・サラダ・おかゆ',
  },
  {
    id: 'snack',
    label: '間食・スイーツ・酒',
    shortLabel: '甘味・酒',
    icon: '🍰',
    color: '#a855f7',
    desc: 'アイス・チョコ・ケーキ・ドーナツ・フラペチーノ・飲み会',
  },
];

export const MEAL_CATEGORY_MAP: Record<MealCategory, MealCategoryMeta> = Object.fromEntries(
  MEAL_CATEGORIES.map((c) => [c.id, c])
) as Record<MealCategory, MealCategoryMeta>;

const NON_MEAL_RE = /^(なし|無し|特になし|何も食べてない|none|-|ー)$/i;

export function isSkippableFoodName(name: string): boolean {
  const t = name.trim();
  if (!t) return true;
  if (NON_MEAL_RE.test(t)) return true;
  // Exclude obvious diary/non-food notes accidentally entered in Streaks
  if (/出向仲間|同僚も子会社/.test(t)) return true;
  return false;
}

/**
 * Classify a Japanese meal description into one of 6 dietary tendency categories.
 * Order matters: fried/junk -> meat -> fish -> healthy -> carb -> snack.
 */
export function classifyMealCategory(
  foodName: string,
  mealType?: 'breakfast' | 'lunch' | 'dinner' | 'snack',
  explicit?: string,
): MealCategory {
  if (explicit && explicit in MEAL_CATEGORY_MAP) {
    return explicit as MealCategory;
  }
  const s = foodName.toLowerCase();

  // 1. 揚げ物・ジャンク
  if (
    /唐揚げ|からあげ|鶏から|鶏のから|フライ|トンカツ|とんかつ|ロースカツ|ヒレカツ|カツ丼|カツカレー|カツサンド|メンチ|コロッケ|天ぷら|天丼|かき揚げ|磯辺揚げ|ナナチキ|揚げどり|揚げ物|揚げパン|チキン南蛮|油淋鶏|ハンバーガー|チーズバーガー|ビックマック|照り焼きバーガー|フィレオフィッシュ|チキンバーガー|チキンフィレオ|チキンタツタ|モスバーガー|朝マック|マクドナルド|ケンタッキー|ポテト|ポテチ|ピザ/.test(
      s,
    )
  ) {
    return 'fried';
  }

  // 2. 肉系・中華炒め
  if (
    /ハンバーグ|ステーキ|焼肉|牛タン|カルビ|ラム肉|しゃぶしゃぶ|生姜焼き|肉野菜|肉やさい|肉炒め|肉えのき|肉白菜|肉もやし|肉たまご|肉味噌|肉じゃが|牛丼|豚丼|鶏の麹焼き|鳥の麹焼き|鳥のグリル|グリルチキン|タンドリーチキン|照り焼き|焼き鳥|ソーセージ|麻婆豆腐|餃子|もつ|バーベキュー|肉まん/.test(
      s,
    )
  ) {
    return 'meat';
  }

  // 3. 魚・和食・鍋
  if (
    /鯖|さば|鮭|しゃけ|シャケ|マグロ|まぐろ|刺身|寿司|すし|にぎり|海鮮|鰻|うな重|うな丼|穴子|サーモン|カツオ|白身魚|あじ|アジ|カレイ|ほっけ|カキ|イカ|鍋|おでん|黒酢あん|麦トロ|和食|居酒屋|和風コース/.test(
      s,
    )
  ) {
    return 'fish';
  }

  // 4. ヘルシー・自炊（オートミール・納豆ご飯・プロテイン・サラダ・おかゆ等）
  if (
    /オートミール|ヨーグルト|ザバス|プロテイン|納豆|サラダ|おかゆ|お粥|スープ|味噌汁|ウィダー|完全飯|モス野菜/.test(
      s,
    )
  ) {
    return 'healthy';
  }

  // 5. 麺・パン・カレー・米系
  if (
    /ラーメン|らーめん|つけ麺|まぜそば|担々麺|ちゃんぽん|うどん|そば|蕎麦|アーサー麺|パスタ|スパゲッティ|焼きそば|パン|サンド|コッペ|クロワッサン|ベーグル|パニーニ|フレンチトースト|カレー|ハヤシライス|オムライス|チャーハン|炒飯|ガパオ|パエリア|パッタイ|おにぎり|親子丼|天津丼|しらす丼|ビリヤ/.test(
      s,
    )
  ) {
    return 'carb';
  }

  // 6. 間食・スイーツ・酒
  if (
    mealType === 'snack' ||
    /アイス|ジェラート|ソフトクリーム|ハーゲンダッツ|パルム|モナ王|チョコ|シュークリーム|ケーキ|タルト|ワッフル|プリン|パフェ|バーム|クッキー|ティラミス|カステラ|饅頭|大福|おはぎ|杏仁豆腐|ゼリー|ドーナツ|フレンチクルーラー|カロリーメイト|カラリーメイト|バランスパワー|スニッカーズ|sneakers|グミ|カントリーマアム|じゃがりこ|ポップコーン|飲み会|ビール|レモンサワー|ハイボール/.test(
      s,
    )
  ) {
    return 'snack';
  }

  // Fallback by mealType
  if (mealType === 'breakfast') return 'healthy';
  return 'carb';
}
