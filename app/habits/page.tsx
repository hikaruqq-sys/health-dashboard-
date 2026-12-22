'use client';

import { useCallback, useEffect, useState } from 'react';
import Link from 'next/link';
import type { HabitDef, HabitSource, HabitStatItem, HealthkitSyncSummary } from '@/lib/habit-tracker';

interface HabitsApiResponse {
  ok: boolean;
  todayIso: string;
  syncUrl: string;
  store: {
    habits: HabitDef[];
    lastSyncedAt?: string;
    lastHealthkitSyncAt?: string;
    lastHealthkitSyncSummary?: HealthkitSyncSummary;
    lastSpanishSyncAt?: string;
  };
  stats: HabitStatItem[];
}

const COLOR_PRESETS = ['#38bdf8', '#4ade80', '#d9a84e', '#f472b6', '#a78bfa', '#fb923c'];
const ICON_PRESETS = ['🏃‍♂️', '🧘', '🎾', '💪', '📚', '🇪🇸', '💧', '🛌', '🎸', '✨'];

function TrendArrowIcon({
  direction,
  size = 'md',
}: {
  direction: 'up' | 'down' | 'flat';
  size?: 'sm' | 'md' | 'lg';
}) {
  const dim = size === 'lg' ? 'h-6 w-6' : size === 'md' ? 'h-5 w-5' : 'h-3.5 w-3.5';
  if (direction === 'up') {
    return (
      <svg viewBox="0 0 24 24" fill="none" className={dim} aria-hidden="true">
        <path
          d="M5 19L19 5M19 5H9M19 5V15"
          stroke="currentColor"
          strokeWidth="3.2"
          strokeLinecap="round"
          strokeLinejoin="round"
        />
      </svg>
    );
  }
  if (direction === 'down') {
    return (
      <svg viewBox="0 0 24 24" fill="none" className={dim} aria-hidden="true">
        <path
          d="M5 5L19 19M19 19H9M19 19V9"
          stroke="currentColor"
          strokeWidth="3.2"
          strokeLinecap="round"
          strokeLinejoin="round"
        />
      </svg>
    );
  }
  return (
    <svg viewBox="0 0 24 24" fill="none" className={dim} aria-hidden="true">
      <path
        d="M5 12H19M19 12L13 6M19 12L13 18"
        stroke="currentColor"
        strokeWidth="3"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </svg>
  );
}

export default function HabitsPage() {
  const [data, setData] = useState<HabitsApiResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [toast, setToast] = useState<string>('');

  // Panels
  const [showAddForm, setShowAddForm] = useState(false);
  const [showNotionImport, setShowNotionImport] = useState(false);
  const [showSyncGuide, setShowSyncGuide] = useState(false);

  // Add Habit form state
  const [newName, setNewName] = useState('');
  const [newIcon, setNewIcon] = useState('✨');
  const [newColor, setNewColor] = useState('#d9a84e');
  const [newTarget, setNewTarget] = useState(15);
  const [newSource, setNewSource] = useState<HabitSource>('manual');

  // Notion Import state
  const [importHabitId, setImportHabitId] = useState('run');
  const [importText, setImportText] = useState('');
  const [gridValues, setGridValues] = useState<Record<string, string>>({});

  const showToast = (msg: string) => {
    setToast(msg);
    setTimeout(() => setToast(''), 3200);
  };

  const getApiUrl = () => {
    if (typeof window === 'undefined') return '/api/habits';
    const k = new URLSearchParams(window.location.search).get('key');
    return k ? `/api/habits?key=${encodeURIComponent(k)}` : '/api/habits';
  };

  const load = useCallback(async () => {
    try {
      const res = await fetch(getApiUrl(), { cache: 'no-store' });
      const json: HabitsApiResponse = await res.json();
      if (json.ok) {
        setData(json);
      }
    } catch {
      showToast('⚠️ データの読み込みに失敗しました');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    load();
  }, [load]);

  const toggleDate = async (habitId: string, date?: string) => {
    try {
      const res = await fetch(getApiUrl(), {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: 'toggle_log', habitId, date }),
      });
      const out = await res.json();
      if (out.ok) {
        setData((prev) => (prev ? { ...prev, stats: out.stats } : prev));
        showToast(out.done ? '✅ 記録しました！' : '↩️ 記録を取り消しました');
      }
    } catch {
      showToast('⚠️ 更新に失敗しました');
    }
  };

  const handleAddHabit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!newName.trim()) return;
    const res = await fetch(getApiUrl(), {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        action: 'add_habit',
        name: newName.trim(),
        icon: newIcon,
        color: newColor,
        monthlyTarget: newTarget,
        source: newSource,
      }),
    });
    const out = await res.json();
    if (out.ok) {
      setNewName('');
      setShowAddForm(false);
      setData((prev) => (prev ? { ...prev, stats: out.stats } : prev));
      showToast(`✨ 「${out.habit?.name}」を追加しました`);
    }
  };

  const handleDeleteHabit = async (id: string, name: string) => {
    if (!window.confirm(`「${name}」を削除しますか？`)) return;
    const res = await fetch(getApiUrl(), {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ action: 'delete_habit', id }),
    });
    const out = await res.json();
    if (out.ok) {
      setData((prev) => (prev ? { ...prev, stats: out.stats } : prev));
      showToast(`🗑️ 「${name}」を削除しました`);
    }
  };

  const handleNotionImport = async () => {
    const rows = Object.entries(gridValues)
      .filter(([, v]) => v.trim() !== '' && !Number.isNaN(Number(v)))
      .map(([month, v]) => ({ month, count: Number(v) }));

    const res = await fetch(getApiUrl(), {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        action: 'import_notion',
        habitId: importHabitId,
        rows,
        rawText: importText,
      }),
    });
    const out = await res.json();
    if (out.ok) {
      setData((prev) => (prev ? { ...prev, stats: out.stats } : prev));
      setImportText('');
      setGridValues({});
      setShowNotionImport(false);
      showToast(`📥 ${out.imported}ヶ月分の過去データを取り込みました！`);
    } else {
      showToast(`⚠️ 取込失敗: ${out.error}`);
    }
  };

  const stats = data?.stats || [];
  const last12Months = stats[0]?.monthlySeries.map((m) => m.month) || [];

  return (
    <div
      className="min-h-screen px-4 py-5 md:px-8"
      style={{ background: '#1a1714', color: '#f5ede0' }}
    >
      <div className="mx-auto max-w-5xl space-y-5">
        {/* Header */}
        <header className="flex flex-wrap items-center justify-between gap-3 border-b border-[#3a3228] pb-4">
          <div className="flex items-center gap-3">
            <Link
              href="/"
              className="rounded-lg border border-[#4a3f32] bg-[#241f1a] px-3 py-1.5 text-xs font-bold text-[#d9a84e] hover:bg-[#2f2820]"
            >
              ← Life Hub
            </Link>
            <div>
              <h1 className="text-lg font-extrabold tracking-tight text-[#f5ede0] md:text-xl">
                🔥 Habit Hub — 習慣トラッカー
              </h1>
              <p className="text-xs text-[#a99b88]">
                Apple ヘルスケア自動同期 · 月別推移グラフ · 毎週日曜17:00 LINEレポート
              </p>
            </div>
          </div>

          <div className="flex flex-wrap gap-2">
            <button
              type="button"
              onClick={() => {
                setShowAddForm((v) => !v);
                setShowNotionImport(false);
                setShowSyncGuide(false);
              }}
              className="rounded-lg border border-[#d9a84e]/50 bg-[#2b241b] px-3 py-1.5 text-xs font-bold text-[#d9a84e] hover:bg-[#382f23]"
            >
              ＋ 習慣を追加
            </button>
            <button
              type="button"
              onClick={() => {
                setShowNotionImport((v) => !v);
                setShowAddForm(false);
                setShowSyncGuide(false);
                if (stats[0]) setImportHabitId(stats[0].habit.id);
              }}
              className="rounded-lg border border-[#4a3f32] bg-[#241f1a] px-3 py-1.5 text-xs font-bold text-[#e2d6c4] hover:bg-[#2f2820]"
            >
              📥 Notion過去データ取込
            </button>
            <button
              type="button"
              onClick={() => {
                setShowSyncGuide((v) => !v);
                setShowAddForm(false);
                setShowNotionImport(false);
              }}
              className="rounded-lg border border-[#38bdf8]/40 bg-[#1c262e] px-3 py-1.5 text-xs font-bold text-[#38bdf8] hover:bg-[#24323d]"
            >
              📱 iPhone自動同期設定
            </button>
          </div>
        </header>

        {toast && (
          <div className="fixed right-4 top-4 z-50 rounded-xl border border-[#d9a84e] bg-[#241f1a]/95 px-4 py-2.5 text-sm font-bold text-[#f5ede0] shadow-xl">
            {toast}
          </div>
        )}

        {/* Drawer: Add Habit */}
        {showAddForm && (
          <form
            onSubmit={handleAddHabit}
            className="rounded-2xl border border-[#d9a84e]/40 bg-[#241f1a] p-4 space-y-3"
          >
            <div className="flex items-center justify-between">
              <h2 className="text-sm font-bold text-[#d9a84e]">✨ 新しい習慣を追加</h2>
              <button
                type="button"
                onClick={() => setShowAddForm(false)}
                className="text-xs text-[#a99b88]"
              >
                閉じる ✕
              </button>
            </div>
            <div className="grid gap-3 sm:grid-cols-2 md:grid-cols-4">
              <div>
                <label className="mb-1 block text-xs text-[#a99b88]">習慣名</label>
                <input
                  type="text"
                  required
                  value={newName}
                  onChange={(e) => setNewName(e.target.value)}
                  placeholder="例: スペイン語学習 / 読書"
                  className="w-full rounded-lg border border-[#4a3f32] bg-[#1a1714] px-3 py-2 text-sm text-[#f5ede0]"
                />
              </div>
              <div>
                <label className="mb-1 block text-xs text-[#a99b88]">月間目標（回）</label>
                <input
                  type="number"
                  min={1}
                  max={31}
                  value={newTarget}
                  onChange={(e) => setNewTarget(Number(e.target.value))}
                  className="w-full rounded-lg border border-[#4a3f32] bg-[#1a1714] px-3 py-2 text-sm text-[#f5ede0]"
                />
              </div>
              <div>
                <label className="mb-1 block text-xs text-[#a99b88]">記録方法</label>
                <select
                  value={newSource}
                  onChange={(e) => setNewSource(e.target.value as HabitSource)}
                  className="w-full rounded-lg border border-[#4a3f32] bg-[#1a1714] px-3 py-2 text-sm text-[#f5ede0]"
                >
                  <option value="manual">手動 / LINEで記録</option>
                  <option value="healthkit_other">Appleヘルスケア自動連携</option>
                </select>
              </div>
              <div className="flex items-end">
                <button
                  type="submit"
                  className="w-full rounded-lg bg-[#d9a84e] px-4 py-2 text-sm font-extrabold text-[#1a1714] hover:opacity-90"
                >
                  追加する
                </button>
              </div>
            </div>
            <div className="flex flex-wrap items-center gap-4 pt-1">
              <div className="flex items-center gap-1.5">
                <span className="text-xs text-[#a99b88]">アイコン:</span>
                {ICON_PRESETS.map((ic) => (
                  <button
                    key={ic}
                    type="button"
                    onClick={() => setNewIcon(ic)}
                    className={`rounded-md px-1.5 py-1 text-base ${
                      newIcon === ic ? 'bg-[#d9a84e]/30 ring-1 ring-[#d9a84e]' : 'hover:bg-[#2f2820]'
                    }`}
                  >
                    {ic}
                  </button>
                ))}
              </div>
              <div className="flex items-center gap-1.5">
                <span className="text-xs text-[#a99b88]">カラー:</span>
                {COLOR_PRESETS.map((c) => (
                  <button
                    key={c}
                    type="button"
                    onClick={() => setNewColor(c)}
                    className={`h-5 w-5 rounded-full ${
                      newColor === c ? 'ring-2 ring-white ring-offset-2 ring-offset-[#241f1a]' : ''
                    }`}
                    style={{ background: c }}
                  />
                ))}
              </div>
            </div>
          </form>
        )}

        {/* Drawer: Notion Historical Data Import */}
        {showNotionImport && (
          <div className="rounded-2xl border border-[#d9a84e]/40 bg-[#241f1a] p-4 space-y-4">
            <div className="flex items-center justify-between">
              <h2 className="text-sm font-bold text-[#d9a84e]">📥 Notion 過去月別データの一括取込</h2>
              <button
                type="button"
                onClick={() => setShowNotionImport(false)}
                className="text-xs text-[#a99b88]"
              >
                閉じる ✕
              </button>
            </div>
            <div className="flex flex-wrap items-center gap-3">
              <label className="text-xs text-[#a99b88]">対象の習慣:</label>
              <select
                value={importHabitId}
                onChange={(e) => setImportHabitId(e.target.value)}
                className="rounded-lg border border-[#4a3f32] bg-[#1a1714] px-3 py-1.5 text-sm text-[#f5ede0]"
              >
                {stats.map((s) => (
                  <option key={s.habit.id} value={s.habit.id}>
                    {s.habit.icon} {s.habit.name}
                  </option>
                ))}
              </select>
            </div>

            <div>
              <p className="mb-2 text-xs text-[#a99b88]">
                方法A: 月ごとの回数を直接入力（空欄の月は変更されません）
              </p>
              <div className="grid grid-cols-3 gap-2 sm:grid-cols-4 md:grid-cols-6">
                {last12Months.map((ym) => (
                  <div key={ym} className="rounded-lg border border-[#3a3228] bg-[#1a1714] p-2">
                    <div className="text-[11px] text-[#a99b88]">{ym}</div>
                    <input
                      type="number"
                      min={0}
                      max={31}
                      placeholder="回数"
                      value={gridValues[ym] ?? ''}
                      onChange={(e) =>
                        setGridValues((prev) => ({ ...prev, [ym]: e.target.value }))
                      }
                      className="mt-1 w-full rounded bg-[#241f1a] px-2 py-1 text-sm font-bold text-[#f5ede0]"
                    />
                  </div>
                ))}
              </div>
            </div>

            <div>
              <p className="mb-1 text-xs text-[#a99b88]">
                方法B: Notion からコピペ貼り付け（例: <code className="text-[#d9a84e]">2026-01, 10</code> / <code className="text-[#d9a84e]">2026年2月 14回</code>）
              </p>
              <textarea
                rows={4}
                value={importText}
                onChange={(e) => setImportText(e.target.value)}
                placeholder={'2026-01, 8\n2026-02, 11\n2026-03, 9'}
                className="w-full rounded-lg border border-[#4a3f32] bg-[#1a1714] p-2.5 font-mono text-xs text-[#f5ede0]"
              />
            </div>

            <div className="flex justify-end">
              <button
                type="button"
                onClick={handleNotionImport}
                className="rounded-lg bg-[#d9a84e] px-5 py-2 text-sm font-extrabold text-[#1a1714] hover:opacity-90"
              >
                グラフへ反映する
              </button>
            </div>
          </div>
        )}

        {/* Drawer: iPhone Shortcut Automation Guide */}
        {showSyncGuide && (
          <div className="rounded-2xl border border-[#38bdf8]/40 bg-[#1c2228] p-4 space-y-3 text-xs leading-relaxed">
            <div className="flex items-center justify-between">
              <h2 className="text-sm font-bold text-[#38bdf8]">
                📱 iPhone「ショートカット」自動同期セットアップ（Apple Watch / Seconds Pro → 自動カウント）
              </h2>
              <button
                type="button"
                onClick={() => setShowSyncGuide(false)}
                className="text-xs text-[#a99b88]"
              >
                閉じる ✕
              </button>
            </div>
            <p className="text-[#d5e3ef]">
              Apple ヘルスケアに記録された <strong>ランニング（1km以上）</strong> と <strong>柔軟（Seconds Pro）</strong> を毎日自動で送信します（重複は自動排除されます）。
            </p>
            <div className="rounded-lg border border-[#38bdf8]/30 bg-[#14191e] p-2.5">
              <div className="mb-1 text-[11px] text-[#94a3b8]">送信先 API URL（POST）:</div>
              <div className="flex flex-wrap items-center gap-2">
                <code className="break-all font-mono text-[11px] text-[#38bdf8]">
                  {data?.syncUrl}
                </code>
                <button
                  type="button"
                  onClick={() => {
                    if (data?.syncUrl) {
                      navigator.clipboard.writeText(data.syncUrl);
                      showToast('📋 同期URLをコピーしました');
                    }
                  }}
                  className="rounded bg-[#38bdf8]/20 px-2 py-1 text-[11px] font-bold text-[#38bdf8]"
                >
                  コピー
                </button>
              </div>
            </div>
            <ol className="list-decimal space-y-1.5 pl-4 text-[#d5e3ef]">
              <li>
                iPhone の「ショートカット」アプリ →「オートメーション」→「＋」→ <strong>「ワークアウト」</strong> を選択（<strong>追加アプリ不要・アクション1個だけ</strong>）。
              </li>
              <li>
                <strong>ランニング用</strong>: 種類＝<strong>屋外ランニング / 屋内ランニング</strong> → <strong>「終了」</strong> → <strong>「すぐに実行」</strong>。アクションは <strong>「URLの内容を取得」</strong>（方法: <code className="text-[#38bdf8]">POST</code> / URL: 上記URL / 要求本文: <code className="text-[#d9a84e]">JSON</code> / フィールド: <code className="text-[#d9a84e]">habitId</code> = <code className="text-[#d9a84e]">run</code>）。
              </li>
              <li>
                <strong>ストレッチ用（Seconds Pro 利用時）</strong>: iOS の「ワークアウト」オートメーションは Apple Watch 標準ワークアウトのみ反応し、Seconds Pro 等の外部アプリ書き込みでは発火しません。オートメーションで <strong>「アプリ」→「Seconds Pro」→「閉じられたとき」→「すぐに実行」</strong> を選び、<strong>「URLの内容を取得」</strong> で <code className="text-[#d9a84e]">habitId</code> = <code className="text-[#d9a84e]">stretch</code> を送信してください（1日1回で重複排除されます）。Apple Watch 標準ワークアウトで記録する場合のみ「ワークアウト（柔軟）終了」が使えます。
              </li>
              <li>
                ※ 過去7日分をまとめて一括同期したい場合のみ、App Store の無料アプリ <strong>「Actions」</strong> を入れると「ワークアウトを検索」アクションが使えます。
              </li>
            </ol>
            {data?.store.lastHealthkitSyncAt ? (
              <div className="space-y-1 text-[11px] text-[#4ade80]">
                <div>
                  ✅ Appleヘルスケア最終受信: {new Date(data.store.lastHealthkitSyncAt).toLocaleString('ja-JP')}
                </div>
                {data.store.lastHealthkitSyncSummary && (
                  <div className="text-[#94a3b8]">
                    受信 {data.store.lastHealthkitSyncSummary.received}件 / 追加 {data.store.lastHealthkitSyncSummary.added}件 / スキップ {data.store.lastHealthkitSyncSummary.skipped}件
                  </div>
                )}
              </div>
            ) : (
              <div className="rounded-lg border border-amber-500/40 bg-amber-500/10 p-2 text-[11px] text-amber-300">
                ⚠️ Appleヘルスケア（iPhoneショートカット）からの受信履歴がまだありません。上の手順でオートメーションを設定するか、テスト実行してください。
              </div>
            )}
            {data?.store.lastSpanishSyncAt && (
              <div className="text-[11px] text-[#94a3b8]">
                🇪🇸 スペイン語アプリ最終同期: {new Date(data.store.lastSpanishSyncAt).toLocaleString('ja-JP')}
              </div>
            )}
          </div>
        )}

        {loading ? (
          <div className="rounded-2xl border border-[#3a3228] bg-[#241f1a] p-10 text-center text-sm text-[#a99b88]">
            読み込み中...
          </div>
        ) : (
          <>
            {/* Section 1: Monthly Summary Cards */}
            <section className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
              {stats.map((s) => {
                const pct = Math.min(100, Math.round((s.thisMonthCount / Math.max(1, s.habit.monthlyTarget)) * 100));
                const diffMonth = s.thisMonthCount - s.prevMonthToDateCount;
                const monthDir: 'up' | 'down' | 'flat' =
                  diffMonth > 0 ? 'up' : diffMonth < 0 ? 'down' : 'flat';
                const diffWeek = s.thisWeekCount - s.prevWeekCount;
                const weekDir: 'up' | 'down' | 'flat' =
                  diffWeek > 0 ? 'up' : diffWeek < 0 ? 'down' : 'flat';
                return (
                  <article
                    key={s.habit.id}
                    className={`rounded-2xl border bg-[#241f1a] p-4 transition hover:border-[#5a4c3c] ${
                      monthDir === 'up'
                        ? 'border-emerald-500/35'
                        : monthDir === 'down'
                        ? 'border-rose-500/35'
                        : 'border-[#3a3228]'
                    }`}
                  >
                    <div className="flex items-start justify-between gap-2">
                      <div className="flex items-center gap-2">
                        <span className="text-2xl">{s.habit.icon}</span>
                        <div>
                          <h2 className="text-sm font-extrabold text-[#f5ede0]">{s.habit.name}</h2>
                          <span className="text-[10px] text-[#a99b88]">
                            {s.habit.id === 'run'
                              ? '⌚ Appleヘルスケア自動（1.0km以上で完了）'
                              : s.habit.source.startsWith('healthkit')
                              ? '⌚ Appleヘルスケア自動（柔軟）'
                              : s.habit.source === 'spanish_speaking' || s.habit.source === 'spanish_quiz'
                              ? '🇪🇸 スペイン語アプリ自動同期'
                              : '✍️ 手動 / LINE'}
                          </span>
                        </div>
                      </div>
                      {!['run', 'stretch', 'spanish_speaking', 'spanish_quiz'].includes(s.habit.id) && (
                        <button
                          type="button"
                          onClick={() => handleDeleteHabit(s.habit.id, s.habit.name)}
                          className="text-xs text-[#a99b88] hover:text-red-400"
                          title="削除"
                        >
                          🗑️
                        </button>
                      )}
                    </div>

                    <div className="mt-3 flex items-center justify-between gap-2">
                      <div className="flex items-baseline">
                        <span className="text-4xl font-black leading-none" style={{ color: s.habit.color }}>
                          {s.thisMonthCount}
                        </span>
                        <span className="ml-1 text-xs text-[#a99b88]">
                          / {s.habit.monthlyTarget}回（今月）
                        </span>
                      </div>

                      {/* Prominent Trend Badge */}
                      <div
                        className={`flex items-center gap-2 rounded-xl border px-2.5 py-1.5 ${
                          monthDir === 'up'
                            ? 'border-emerald-400/60 bg-emerald-500/20 text-emerald-300 shadow-[0_0_16px_rgba(52,211,153,0.22)]'
                            : monthDir === 'down'
                            ? 'border-rose-400/60 bg-rose-500/20 text-rose-300 shadow-[0_0_16px_rgba(251,113,133,0.22)]'
                            : 'border-white/15 bg-white/5 text-[#b8aa98]'
                        }`}
                        title={`先月同日比: ${diffMonth > 0 ? `+${diffMonth}` : diffMonth}回（先月同日 ${s.prevMonthToDateCount}回）`}
                      >
                        <span
                          className={`flex h-9 w-9 shrink-0 items-center justify-center rounded-lg ${
                            monthDir === 'up'
                              ? 'bg-emerald-400 text-[#052e16]'
                              : monthDir === 'down'
                              ? 'bg-rose-400 text-[#4c0519]'
                              : 'bg-white/15 text-[#f5ede0]'
                          }`}
                        >
                          <TrendArrowIcon direction={monthDir} size="lg" />
                        </span>
                        <div className="leading-tight">
                          <div className="text-[10px] font-bold opacity-85">先月同日比</div>
                          <div className="text-base font-black tracking-tight">
                            {diffMonth > 0 ? `+${diffMonth}` : diffMonth < 0 ? `${diffMonth}` : '±0'}
                          </div>
                        </div>
                      </div>
                    </div>

                    {/* Progress bar */}
                    <div className="mt-3 h-2 w-full overflow-hidden rounded-full bg-[#1a1714]">
                      <div
                        className="h-full rounded-full transition-all duration-300"
                        style={{ width: `${pct}%`, background: s.habit.color }}
                      />
                    </div>

                    <div className="mt-3 flex items-center justify-between gap-2 text-[11px] text-[#b8aa98]">
                      <span className="inline-flex items-center gap-1.5">
                        <span>今週: <strong className="text-[#f5ede0]">{s.thisWeekCount}回</strong>（先週 {s.prevWeekCount}）</span>
                        <span
                          className={`inline-flex items-center gap-0.5 rounded-md px-1.5 py-0.5 text-[10px] font-extrabold ${
                            weekDir === 'up'
                              ? 'bg-emerald-500/20 text-emerald-300'
                              : weekDir === 'down'
                              ? 'bg-rose-500/20 text-rose-300'
                              : 'bg-white/10 text-[#b8aa98]'
                          }`}
                        >
                          <TrendArrowIcon direction={weekDir} size="sm" />
                          {diffWeek > 0 ? `+${diffWeek}` : diffWeek < 0 ? `${diffWeek}` : '±0'}
                        </span>
                      </span>
                      <span>週平均: {s.weeklyAvg}回</span>
                    </div>

                    <button
                      type="button"
                      onClick={() => toggleDate(s.habit.id, data?.todayIso)}
                      className={`mt-3 w-full rounded-xl py-2 text-xs font-extrabold transition ${
                        s.todayDone
                          ? 'border border-emerald-500/50 bg-emerald-500/15 text-emerald-300'
                          : 'border border-[#4a3f32] bg-[#1a1714] text-[#f5ede0] hover:border-[#d9a84e]'
                      }`}
                    >
                      {s.todayDone ? '✅ 今日は完了済み（タップで取消）' : '＋ 今日やった！を記録'}
                    </button>
                  </article>
                );
              })}
            </section>

            {/* Section 2 & 3: Stacked Monthly Trend Charts & 6-Month Heatmaps for ALL Habits */}
            <div className="space-y-6">
              {stats.map((s) => {
                const maxCount = Math.max(
                  s.habit.monthlyTarget || 10,
                  ...s.monthlySeries.map((m) => m.count),
                  4
                );
                const weeks: { date: string; count: number }[][] = [];
                for (let i = 0; i < s.heatmap.length; i += 7) {
                  weeks.push(s.heatmap.slice(i, i + 7));
                }
                return (
                  <section
                    key={`viz-${s.habit.id}`}
                    className="rounded-2xl border border-[#3a3228] bg-[#241f1a] p-4 md:p-5 space-y-5"
                  >
                    {/* Monthly Bar Chart */}
                    <div>
                      <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
                        <div>
                          <h2 className="text-sm font-extrabold text-[#f5ede0] md:text-base">
                            📊 {s.habit.icon} {s.habit.name} — 月別カウント推移（過去12ヶ月）
                          </h2>
                          <p className="text-xs text-[#a99b88]">
                            月間目標: {s.habit.monthlyTarget}回 · 過去月平均: {s.monthlyAvg}回
                            {s.habit.id === 'run' ? ' · 達成条件: 1.0km以上' : ''}
                          </p>
                        </div>
                        <div className="flex items-center gap-2">
                          {(() => {
                            const diffMonth = s.thisMonthCount - s.prevMonthToDateCount;
                            const dir: 'up' | 'down' | 'flat' =
                              diffMonth > 0 ? 'up' : diffMonth < 0 ? 'down' : 'flat';
                            return (
                              <span
                                className={`inline-flex items-center gap-1.5 rounded-full border px-2.5 py-1 text-xs font-black ${
                                  dir === 'up'
                                    ? 'border-emerald-400/60 bg-emerald-500/20 text-emerald-300'
                                    : dir === 'down'
                                    ? 'border-rose-400/60 bg-rose-500/20 text-rose-300'
                                    : 'border-white/15 bg-white/5 text-[#b8aa98]'
                                }`}
                              >
                                <TrendArrowIcon direction={dir} size="sm" />
                                先月同日比 {diffMonth > 0 ? `+${diffMonth}` : diffMonth < 0 ? `${diffMonth}` : '±0'}
                              </span>
                            );
                          })()}
                          <span
                            className="rounded-full px-3 py-1 text-xs font-extrabold"
                            style={{
                              background: `${s.habit.color}22`,
                              color: s.habit.color,
                              border: `1px solid ${s.habit.color}55`,
                            }}
                          >
                            今月 {s.thisMonthCount}回
                          </span>
                        </div>
                      </div>

                      <div className="relative mt-2 h-52 w-full pt-6">
                        <div
                          className="pointer-events-none absolute left-0 right-0 border-t border-dashed border-[#d9a84e]/50"
                          style={{
                            bottom: `${28 + (s.habit.monthlyTarget / maxCount) * 156}px`,
                          }}
                        >
                          <span className="absolute right-0 -top-4 text-[10px] font-bold text-[#d9a84e]">
                            目標 {s.habit.monthlyTarget}回
                          </span>
                        </div>

                        {s.monthlyAvg > 0 && (
                          <div
                            className="pointer-events-none absolute left-0 right-0 border-t border-dotted border-white/30"
                            style={{
                              bottom: `${28 + (s.monthlyAvg / maxCount) * 156}px`,
                            }}
                          >
                            <span className="absolute left-0 -top-4 text-[10px] text-[#b8aa98]">
                              平均 {s.monthlyAvg}
                            </span>
                          </div>
                        )}

                        <div className="flex h-full items-end justify-between gap-1.5 sm:gap-2.5">
                          {s.monthlySeries.map((m) => {
                            const barH = Math.max(4, Math.round((m.count / maxCount) * 156));
                            const isCurrent = m.month === data?.todayIso.slice(0, 7);
                            return (
                              <div key={m.month} className="flex flex-1 flex-col items-center">
                                <span
                                  className="mb-1 text-[11px] font-extrabold"
                                  style={{ color: m.count > 0 ? s.habit.color : '#6b6054' }}
                                >
                                  {m.count}
                                </span>
                                <div
                                  className="w-full max-w-[36px] rounded-t-md transition-all duration-300"
                                  style={{
                                    height: `${barH}px`,
                                    background:
                                      m.count === 0
                                        ? '#2f2820'
                                        : isCurrent
                                        ? s.habit.color
                                        : `${s.habit.color}bb`,
                                    border: isCurrent ? '1px solid #fff' : 'none',
                                  }}
                                  title={`${m.month}: ${m.count}回`}
                                />
                                <span className="mt-1.5 text-[10px] text-[#a99b88]">
                                  {Number(m.month.slice(5, 7))}月
                                </span>
                              </div>
                            );
                          })}
                        </div>
                      </div>
                    </div>

                    {/* 6-Month Heatmap */}
                    <div className="border-t border-[#3a3228] pt-4">
                      <div className="mb-2.5 flex items-center justify-between">
                        <h3 className="text-xs font-extrabold text-[#e2d6c4]">
                          🗓️ {s.habit.icon} {s.habit.name} — 直近6ヶ月ヒートマップ
                        </h3>
                        <span className="text-[11px] text-[#a99b88]">
                          マスをタップで記録切替
                        </span>
                      </div>
                      <div className="overflow-x-auto pb-1">
                        <div className="inline-flex gap-1">
                          {weeks.map((week, wIdx) => (
                            <div key={wIdx} className="flex flex-col gap-1">
                              {week.map((day) => (
                                <button
                                  key={day.date}
                                  type="button"
                                  onClick={() => toggleDate(s.habit.id, day.date)}
                                  title={`${day.date}: ${day.count > 0 ? `${day.count}回` : '未実施'}`}
                                  className="h-3.5 w-3.5 rounded-[3px] transition hover:scale-125"
                                  style={{
                                    background: day.count > 0 ? s.habit.color : '#1a1714',
                                    border:
                                      day.date === data?.todayIso
                                        ? '1px solid #d9a84e'
                                        : '1px solid rgba(255,255,255,0.06)',
                                  }}
                                />
                              ))}
                            </div>
                          ))}
                        </div>
                      </div>
                    </div>
                  </section>
                );
              })}
            </div>
          </>
        )}
      </div>
    </div>
  );
}
