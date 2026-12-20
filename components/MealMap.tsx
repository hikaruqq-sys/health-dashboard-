'use client';

import { useMemo, useState } from 'react';
import {
  BarChart,
  Bar,
  XAxis,
  YAxis,
  CartesianGrid,
  Tooltip,
  ResponsiveContainer,
  ScatterChart,
  Scatter,
  ZAxis,
  ReferenceLine,
  Cell,
  LabelList,
} from 'recharts';
import type { DailyNutrition, MealCategory } from '@/types';
import {
  MEAL_CATEGORIES,
  MEAL_CATEGORY_MAP,
  classifyMealCategory,
  isSkippableFoodName,
} from '@/lib/meal-categories';

type ScopeFilter = 'main' | 'all';

interface MonthBucket {
  month: string; // YYYY-MM
  label: string; // 2月
  total: number;
  counts: Record<MealCategory, number>;
  pct: Record<MealCategory, number>;
  // 4-quadrant coordinates (-100 .. +100)
  xBalance: number; // healthy/fish (-) vs fried/snack (+)
  yProtein: number; // carb/snack (-) vs meat/fish (+)
  topFoods: { name: string; count: number; category: MealCategory }[];
}

function normalizeFoodTitle(name: string): string {
  return name
    .replace(/\s+/g, ' ')
    .replace(/[、,].*$/, '')
    .trim()
    .slice(0, 24);
}

export default function MealMap({ nutrition }: { nutrition: DailyNutrition[] }) {
  const [scope, setScope] = useState<ScopeFilter>('main');
  const [selectedMonth, setSelectedMonth] = useState<string | 'latest'>('latest');

  const months = useMemo<MonthBucket[]>(() => {
    const byMonth = new Map<
      string,
      { counts: Record<MealCategory, number>; total: number; foodFreq: Map<string, { count: number; category: MealCategory }> }
    >();

    for (const day of nutrition) {
      if (!Array.isArray(day.meals) || day.meals.length === 0) continue;
      const ym = day.date.slice(0, 7);
      if (!byMonth.has(ym)) {
        byMonth.set(ym, {
          counts: { fried: 0, meat: 0, carb: 0, fish: 0, healthy: 0, snack: 0 },
          total: 0,
          foodFreq: new Map(),
        });
      }
      const bucket = byMonth.get(ym)!;

      for (const m of day.meals) {
        if (isSkippableFoodName(m.foodName)) continue;
        if (scope === 'main' && (m.mealType === 'breakfast' || m.mealType === 'snack')) continue;

        const cat = classifyMealCategory(m.foodName, m.mealType, m.category);
        bucket.counts[cat] += 1;
        bucket.total += 1;

        const key = normalizeFoodTitle(m.foodName);
        if (key) {
          const prev = bucket.foodFreq.get(key);
          if (prev) prev.count += 1;
          else bucket.foodFreq.set(key, { count: 1, category: cat });
        }
      }
    }

    const sortedKeys = Array.from(byMonth.keys()).sort();
    return sortedKeys
      .map((ym) => {
        const b = byMonth.get(ym)!;
        const t = Math.max(1, b.total);
        const pct = {
          fried: Math.round((b.counts.fried / t) * 100),
          meat: Math.round((b.counts.meat / t) * 100),
          carb: Math.round((b.counts.carb / t) * 100),
          fish: Math.round((b.counts.fish / t) * 100),
          healthy: Math.round((b.counts.healthy / t) * 100),
          snack: Math.round((b.counts.snack / t) * 100),
        };
        // X: healthy/fish (-100) <-> fried/snack (+100)
        const xRaw =
          ((b.counts.fried * 1.1 + b.counts.snack * 0.7 + b.counts.meat * 0.2 - b.counts.healthy * 1.0 - b.counts.fish * 0.7) /
            t) *
          100;
        // Y: carb/snack (-100) <-> meat/fish (+100)
        const yRaw =
          ((b.counts.meat * 1.0 + b.counts.fish * 1.0 + b.counts.healthy * 0.3 - b.counts.carb * 1.0 - b.counts.snack * 0.8) /
            t) *
          100;

        const topFoods = Array.from(b.foodFreq.entries())
          .map(([name, info]) => ({ name, count: info.count, category: info.category }))
          .sort((a, c) => c.count - a.count)
          .slice(0, 8);

        return {
          month: ym,
          label: `${Number(ym.slice(5, 7))}月`,
          total: b.total,
          counts: b.counts,
          pct,
          xBalance: Math.max(-95, Math.min(95, Math.round(xRaw))),
          yProtein: Math.max(-95, Math.min(95, Math.round(yRaw))),
          topFoods,
        };
      })
      .filter((m) => m.total > 0);
  }, [nutrition, scope]);

  if (months.length === 0) {
    return (
      <div className="rounded-2xl border p-5" style={{ background: 'var(--bg-card)', borderColor: 'var(--border)' }}>
        <h2 className="text-sm font-semibold uppercase tracking-wide" style={{ color: 'var(--text-sub)' }}>
          🗺️ 食事マップ（月別の食事傾向）
        </h2>
        <p className="text-xs mt-2" style={{ color: 'var(--text-muted)' }}>
          食品名付きの食事データが取り込まれると、月ごとのカテゴリ構成比（肉系・揚げ物・魚・麺類など）がここに表示されます。
        </p>
      </div>
    );
  }

  const latest = months[months.length - 1];
  const prev = months.length >= 2 ? months[months.length - 2] : null;
  const active =
    selectedMonth === 'latest'
      ? latest
      : months.find((m) => m.month === selectedMonth) ?? latest;

  const stackedData = months.map((m) => ({
    label: m.label,
    month: m.month,
    total: m.total,
    fried: m.pct.fried,
    meat: m.pct.meat,
    carb: m.pct.carb,
    fish: m.pct.fish,
    healthy: m.pct.healthy,
    snack: m.pct.snack,
    _counts: m.counts,
  }));

  const scatterData = months.map((m, idx) => ({
    x: m.xBalance,
    y: m.yProtein,
    z: m.month === active.month ? 220 : 100,
    label: m.label,
    month: m.month,
    isActive: m.month === active.month,
    isLatest: idx === months.length - 1,
  }));

  const dominantCat = MEAL_CATEGORIES.reduce((best, c) =>
    active.pct[c.id] > active.pct[best.id] ? c : best,
  );
  const heavyPct = active.pct.fried + active.pct.meat;
  const prevHeavyPct = prev ? prev.pct.fried + prev.pct.meat : null;
  const heavyDiff = prevHeavyPct !== null && active.month === latest.month ? heavyPct - prevHeavyPct : null;

  const lightPct = active.pct.fish + active.pct.healthy;
  const prevLightPct = prev ? prev.pct.fish + prev.pct.healthy : null;
  const lightDiff = prevLightPct !== null && active.month === latest.month ? lightPct - prevLightPct : null;

  return (
    <div className="rounded-2xl border p-5 flex flex-col gap-5" style={{ background: 'var(--bg-card)', borderColor: 'var(--border)' }}>
      {/* Header & Filter */}
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <h2 className="text-sm font-semibold uppercase tracking-wide" style={{ color: 'var(--text-sub)' }}>
            🗺️ 食事マップ（月別の傾向・構成比）
          </h2>
          <p className="text-xs mt-0.5" style={{ color: 'var(--text-muted)' }}>
            どのジャンルに寄っているかを月ごとの割合（%）とバランス座標で可視化
          </p>
        </div>
        <div className="flex items-center gap-1.5 rounded-full p-1 border" style={{ background: 'var(--bg-card2)', borderColor: 'var(--border)' }}>
          <button
            type="button"
            onClick={() => setScope('main')}
            className="text-xs px-3 py-1 rounded-full font-medium transition-colors"
            style={{
              background: scope === 'main' ? 'var(--accent)' : 'transparent',
              color: scope === 'main' ? '#fff' : 'var(--text-sub)',
            }}
          >
            昼・夜メイン
          </button>
          <button
            type="button"
            onClick={() => setScope('all')}
            className="text-xs px-3 py-1 rounded-full font-medium transition-colors"
            style={{
              background: scope === 'all' ? 'var(--accent)' : 'transparent',
              color: scope === 'all' ? '#fff' : 'var(--text-sub)',
            }}
          >
            全食事
          </button>
        </div>
      </div>

      {/* Summary Cards for Active Month */}
      <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
        <div className="rounded-xl border p-3" style={{ background: 'var(--bg-card2)', borderColor: 'var(--border)' }}>
          <div className="text-[11px]" style={{ color: 'var(--text-muted)' }}>
            {active.label}の最多ジャンル（計{active.total}食）
          </div>
          <div className="mt-1 flex items-center gap-2">
            <span className="text-lg">{dominantCat.icon}</span>
            <span className="text-sm font-bold" style={{ color: dominantCat.color }}>
              {dominantCat.label}
            </span>
            <span className="ml-auto text-base font-extrabold" style={{ color: 'var(--text)' }}>
              {active.pct[dominantCat.id]}%
            </span>
          </div>
        </div>

        <div className="rounded-xl border p-3" style={{ background: 'var(--bg-card2)', borderColor: 'var(--border)' }}>
          <div className="text-[11px]" style={{ color: 'var(--text-muted)' }}>
            🍤 揚げ物 ＋ 🥩 肉系
          </div>
          <div className="mt-1 flex items-baseline justify-between">
            <span className="text-lg font-extrabold" style={{ color: '#f97316' }}>
              {heavyPct}%
            </span>
            {heavyDiff !== null && (
              <span
                className="text-xs font-bold"
                style={{ color: heavyDiff > 0 ? '#f43f5e' : heavyDiff < 0 ? '#10b981' : 'var(--text-muted)' }}
              >
                先月比 {heavyDiff > 0 ? `+${heavyDiff}%` : `${heavyDiff}%`}
              </span>
            )}
          </div>
        </div>

        <div className="rounded-xl border p-3" style={{ background: 'var(--bg-card2)', borderColor: 'var(--border)' }}>
          <div className="text-[11px]" style={{ color: 'var(--text-muted)' }}>
            🐟 魚・和食 ＋ 🥗 ヘルシー
          </div>
          <div className="mt-1 flex items-baseline justify-between">
            <span className="text-lg font-extrabold" style={{ color: '#10b981' }}>
              {lightPct}%
            </span>
            {lightDiff !== null && (
              <span
                className="text-xs font-bold"
                style={{ color: lightDiff > 0 ? '#10b981' : lightDiff < 0 ? '#f43f5e' : 'var(--text-muted)' }}
              >
                先月比 {lightDiff > 0 ? `+${lightDiff}%` : `${lightDiff}%`}
              </span>
            )}
          </div>
        </div>
      </div>

      {/* 100% Stacked Bar Chart */}
      <div>
        <div className="flex flex-wrap items-center justify-between gap-2 mb-2">
          <h3 className="text-xs font-semibold" style={{ color: 'var(--text-sub)' }}>
            📊 月別カテゴリ構成比（100%積み上げ）
          </h3>
          <div className="flex flex-wrap gap-2.5 text-[11px]">
            {MEAL_CATEGORIES.map((c) => (
              <span key={c.id} className="inline-flex items-center gap-1" style={{ color: 'var(--text-sub)' }}>
                <span className="inline-block w-2.5 h-2.5 rounded-sm" style={{ background: c.color }} />
                {c.icon} {c.shortLabel}
              </span>
            ))}
          </div>
        </div>

        <ResponsiveContainer width="100%" height={240}>
          <BarChart data={stackedData} margin={{ top: 8, right: 8, left: -20, bottom: 0 }}>
            <CartesianGrid strokeDasharray="3 3" stroke="var(--border)" />
            <XAxis dataKey="label" tick={{ fontSize: 11, fill: 'var(--text-muted)' }} />
            <YAxis
              domain={[0, 100]}
              tickFormatter={(v) => `${v}%`}
              tick={{ fontSize: 10, fill: 'var(--text-muted)' }}
            />
            <Tooltip
              contentStyle={{
                borderRadius: 12,
                border: '1px solid var(--border)',
                background: 'var(--bg-card)',
                color: 'var(--text)',
                fontSize: 12,
              }}
              formatter={(value, name, props) => {
                const key = String(name) as MealCategory;
                const meta = MEAL_CATEGORY_MAP[key];
                const cnt = props?.payload?._counts?.[key] ?? 0;
                return [`${value}% (${cnt}回)`, meta ? `${meta.icon} ${meta.label}` : String(name)];
              }}
              labelFormatter={(label, payload) => {
                const total = payload?.[0]?.payload?.total ?? 0;
                return `${label}（計 ${total}食）`;
              }}
            />
            {MEAL_CATEGORIES.map((c) => (
              <Bar key={c.id} dataKey={c.id} stackId="meal" fill={c.color} radius={[0, 0, 0, 0]} />
            ))}
          </BarChart>
        </ResponsiveContainer>
      </div>

      {/* 4-Quadrant Balance Map + Top Foods for Selected Month */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-4 pt-2 border-t" style={{ borderColor: 'var(--border)' }}>
        {/* Left: 4-Quadrant Scatter Map */}
        <div>
          <div className="flex items-center justify-between mb-2">
            <h3 className="text-xs font-semibold" style={{ color: 'var(--text-sub)' }}>
              🧭 4象限バランス・マップ（月別ポジション）
            </h3>
            <span className="text-[11px]" style={{ color: 'var(--text-muted)' }}>
              ● 選択月: {active.label}
            </span>
          </div>
          <div className="relative rounded-xl border p-2" style={{ background: 'var(--bg-card2)', borderColor: 'var(--border)' }}>
            <div className="flex justify-between text-[10px] px-2 pt-0.5" style={{ color: 'var(--text-muted)' }}>
              <span>↖ 🥗ヘルシー × 🥩高タンパク</span>
              <span>↗ 🍤揚げ物 × 🥩肉系</span>
            </div>
            <ResponsiveContainer width="100%" height={200}>
              <ScatterChart margin={{ top: 14, right: 18, bottom: 10, left: -12 }}>
                <CartesianGrid strokeDasharray="3 3" stroke="var(--border)" />
                <XAxis
                  type="number"
                  dataKey="x"
                  domain={[-100, 100]}
                  tick={{ fontSize: 9, fill: 'var(--text-muted)' }}
                  tickFormatter={(v) => (v === -100 ? 'ヘルシー' : v === 100 ? '揚げ物' : String(v))}
                />
                <YAxis
                  type="number"
                  dataKey="y"
                  domain={[-100, 100]}
                  tick={{ fontSize: 9, fill: 'var(--text-muted)' }}
                  tickFormatter={(v) => (v === 100 ? '高P' : v === -100 ? '炭水' : String(v))}
                />
                <ZAxis type="number" dataKey="z" range={[70, 240]} />
                <ReferenceLine x={0} stroke="var(--text-muted)" strokeDasharray="3 3" />
                <ReferenceLine y={0} stroke="var(--text-muted)" strokeDasharray="3 3" />
                <Tooltip
                  cursor={{ strokeDasharray: '3 3' }}
                  contentStyle={{
                    borderRadius: 10,
                    border: '1px solid var(--border)',
                    background: 'var(--bg-card)',
                    color: 'var(--text)',
                    fontSize: 12,
                  }}
                  formatter={(v, name) => [
                    String(v),
                    name === 'x' ? '脂質・ジャンク度' : name === 'y' ? '高タンパク度' : String(name),
                  ]}
                  labelFormatter={(_, payload) => payload?.[0]?.payload?.label ?? ''}
                />
                <Scatter data={scatterData}>
                  {scatterData.map((entry) => (
                    <Cell
                      key={entry.month}
                      fill={entry.isActive ? '#f59e0b' : entry.isLatest ? '#38bdf8' : '#6366f1'}
                      fillOpacity={entry.isActive ? 1 : 0.6}
                    />
                  ))}
                  <LabelList dataKey="label" position="top" style={{ fontSize: 10, fill: 'var(--text-sub)' }} />
                </Scatter>
              </ScatterChart>
            </ResponsiveContainer>
            <div className="flex justify-between text-[10px] px-2 pb-0.5" style={{ color: 'var(--text-muted)' }}>
              <span>↙ 🥗ヘルシー × 🍝炭水化物</span>
              <span>↘ 🍤揚げ物 × 🍝麺・甘味</span>
            </div>
          </div>
        </div>

        {/* Right: Month selector + Top Foods */}
        <div className="flex flex-col gap-2">
          <div className="flex items-center justify-between gap-2">
            <h3 className="text-xs font-semibold" style={{ color: 'var(--text-sub)' }}>
              🍽️ {active.label}によく食べたメニュー
            </h3>
            <select
              value={active.month}
              onChange={(e) => setSelectedMonth(e.target.value)}
              className="text-xs px-2.5 py-1 rounded-lg border"
              style={{ background: 'var(--bg-card2)', color: 'var(--text)', borderColor: 'var(--border)' }}
            >
              {months.map((m) => (
                <option key={m.month} value={m.month}>
                  {m.month} ({m.total}食)
                </option>
              ))}
            </select>
          </div>

          <div className="flex flex-wrap gap-1.5">
            {MEAL_CATEGORIES.map((c) => (
              <span
                key={c.id}
                className="text-[11px] px-2 py-0.5 rounded-full border"
                style={{
                  borderColor: `${c.color}55`,
                  background: `${c.color}18`,
                  color: c.color,
                }}
              >
                {c.icon} {c.shortLabel} {active.pct[c.id]}%
              </span>
            ))}
          </div>

          <div className="grid grid-cols-2 gap-2 mt-1">
            {active.topFoods.map((f, i) => {
              const meta = MEAL_CATEGORY_MAP[f.category];
              return (
                <div
                  key={`${f.name}-${i}`}
                  className="flex items-center justify-between gap-2 rounded-lg border px-2.5 py-1.5 text-xs"
                  style={{ background: 'var(--bg-card2)', borderColor: 'var(--border)' }}
                >
                  <span className="truncate" style={{ color: 'var(--text)' }} title={f.name}>
                    {meta.icon} {f.name}
                  </span>
                  <span className="font-bold flex-shrink-0" style={{ color: meta.color }}>
                    {f.count}回
                  </span>
                </div>
              );
            })}
          </div>
        </div>
      </div>
    </div>
  );
}
