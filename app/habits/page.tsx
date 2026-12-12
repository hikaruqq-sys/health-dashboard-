'use client';

import { useCallback, useEffect, useState } from 'react';
import Link from 'next/link';
import type { HabitDef, HabitSource, HabitStatItem } from '@/lib/habit-tracker';

interface HabitsApiResponse {
  ok: boolean;
  todayIso: string;
  syncUrl: string;
  store: {
    habits: HabitDef[];
    lastSyncedAt?: string;
  };
  stats: HabitStatItem[];
}

const COLOR_PRESETS = ['#38bdf8', '#4ade80', '#d9a84e', '#f472b6', '#a78bfa', '#fb923c'];
const ICON_PRESETS = ['🏃‍♂️', '🧘', '🎾', '💪', '📚', '🇪🇸', '💧', '🛌', '🎸', '✨'];

export default function HabitsPage() {
  const [data, setData] = useState<HabitsApiResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [selectedHabitId, setSelectedHabitId] = useState<string>('run');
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
        if (json.stats.length > 0 && !json.stats.some((s) => s.habit.id === selectedHabitId)) {
          setSelectedHabitId(json.stats[0].habit.id);
        }
      }
    } catch {
      showToast('⚠️ データの読み込みに失敗しました');
    } finally {
      setLoading(false);
    }
  }, [selectedHabitId]);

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
      if (out.habit?.id) setSelectedHabitId(out.habit.id);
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
  const activeStat = stats.find((s) => s.habit.id === selectedHabitId) || stats[0];
  const last12Months = activeStat?.monthlySeries.map((m) => m.month) || [];

  const maxMonthlyCount = Math.max(
    activeStat?.habit.monthlyTarget || 10,
    ...(activeStat?.monthlySeries.map((m) => m.count) || [1]),
    4
  );

  // Build 26-week columns for heatmap
  const heatmapWeeks: { date: string; count: number }[][] = [];
  if (activeStat) {
    for (let i = 0; i < activeStat.heatmap.length; i += 7) {
      heatmapWeeks.push(activeStat.heatmap.slice(i, i + 7));
    }
  }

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
                if (activeStat) setImportHabitId(activeStat.habit.id);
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
                iPhone の「ショートカット」アプリ →「オートメーション」→「＋」→「時刻」で <strong>毎日 22:30（すぐに実行）</strong> を作成。
              </li>
              <li>
                アクション1: <strong>「ヘルスケアサンプルを検索」</strong> → 種類：<strong>ワークアウト</strong> / フィルタ：開始日が「過去7日間」。
              </li>
              <li>
                アクション2: <strong>「各項目を繰り返す」</strong> の中で「テキスト」を追加：
                <code className="ml-1 rounded bg-black/40 px-1.5 py-0.5 text-[#d9a84e]">
                  [繰り返し項目(タイプ)],[繰り返し項目(開始日:YYYY-MM-DD)],[繰り返し項目(距離)]
                </code>
              </li>
              <li>
                アクション3: 繰り返しの外で <strong>「テキストを結合（改行）」</strong> → <strong>「URLの内容を取得」</strong>（方法: <code className="text-[#38bdf8]">POST</code> / 要求本文: ファイル → 結合されたテキスト / URL: 上記URL）。
              </li>
            </ol>
            {data?.store.lastSyncedAt && (
              <div className="text-[11px] text-[#4ade80]">
                ✅ 最終自動同期: {new Date(data.store.lastSyncedAt).toLocaleString('ja-JP')}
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
                const isSelected = activeStat?.habit.id === s.habit.id;
                return (
                  <article
                    key={s.habit.id}
                    onClick={() => setSelectedHabitId(s.habit.id)}
                    className={`cursor-pointer rounded-2xl border p-4 transition ${
                      isSelected
                        ? 'border-[#d9a84e] bg-[#2a231c] shadow-lg'
                        : 'border-[#3a3228] bg-[#241f1a] hover:border-[#5a4c3c]'
                    }`}
                  >
                    <div className="flex items-start justify-between gap-2">
                      <div className="flex items-center gap-2">
                        <span className="text-2xl">{s.habit.icon}</span>
                        <div>
                          <h2 className="text-sm font-extrabold text-[#f5ede0]">{s.habit.name}</h2>
                          <span className="text-[10px] text-[#a99b88]">
                            {s.habit.source.startsWith('healthkit') ? '⌚ Appleヘルスケア自動' : '✍️ 手動 / LINE'}
                          </span>
                        </div>
                      </div>
                      {s.habit.id !== 'run' && s.habit.id !== 'stretch' && (
                        <button
                          type="button"
                          onClick={(e) => {
                            e.stopPropagation();
                            handleDeleteHabit(s.habit.id, s.habit.name);
                          }}
                          className="text-xs text-[#a99b88] hover:text-red-400"
                          title="削除"
                        >
                          🗑️
                        </button>
                      )}
                    </div>

                    <div className="mt-3 flex items-baseline justify-between">
                      <div>
                        <span className="text-3xl font-black" style={{ color: s.habit.color }}>
                          {s.thisMonthCount}
                        </span>
                        <span className="ml-1 text-xs text-[#a99b88]">
                          / {s.habit.monthlyTarget}回（今月）
                        </span>
                      </div>
                      <span
                        className={`rounded-full px-2 py-0.5 text-[11px] font-bold ${
                          diffMonth > 0
                            ? 'bg-emerald-500/15 text-emerald-400'
                            : diffMonth < 0
                            ? 'bg-rose-500/15 text-rose-400'
                            : 'bg-white/5 text-[#a99b88]'
                        }`}
                      >
                        先月同日比 {diffMonth > 0 ? `+${diffMonth} ↗` : diffMonth < 0 ? `${diffMonth} ↘` : '±0'}
                      </span>
                    </div>

                    {/* Progress bar */}
                    <div className="mt-2 h-2 w-full overflow-hidden rounded-full bg-[#1a1714]">
                      <div
                        className="h-full rounded-full transition-all duration-300"
                        style={{ width: `${pct}%`, background: s.habit.color }}
                      />
                    </div>

                    <div className="mt-3 flex items-center justify-between text-[11px] text-[#b8aa98]">
                      <span>今週: {s.thisWeekCount}回（先週 {s.prevWeekCount}）</span>
                      <span>週平均: {s.weeklyAvg}回</span>
                    </div>

                    <button
                      type="button"
                      onClick={(e) => {
                        e.stopPropagation();
                        toggleDate(s.habit.id, data?.todayIso);
                      }}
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

            {/* Section 2: Monthly Trend Bar Chart (12 Months) */}
            {activeStat && (
              <section className="rounded-2xl border border-[#3a3228] bg-[#241f1a] p-4 md:p-5">
                <div className="mb-4 flex flex-wrap items-center justify-between gap-2">
                  <div>
                    <h2 className="text-sm font-extrabold text-[#f5ede0] md:text-base">
                      📊 {activeStat.habit.icon} {activeStat.habit.name} — 月別カウント推移（過去12ヶ月）
                    </h2>
                    <p className="text-xs text-[#a99b88]">
                      月間目標: {activeStat.habit.monthlyTarget}回 · 過去月平均: {activeStat.monthlyAvg}回
                    </p>
                  </div>
                  <div className="flex flex-wrap gap-1.5">
                    {stats.map((s) => (
                      <button
                        key={s.habit.id}
                        type="button"
                        onClick={() => setSelectedHabitId(s.habit.id)}
                        className={`rounded-full px-3 py-1 text-xs font-bold transition ${
                          activeStat.habit.id === s.habit.id
                            ? 'bg-[#d9a84e] text-[#1a1714]'
                            : 'border border-[#4a3f32] bg-[#1a1714] text-[#b8aa98]'
                        }`}
                      >
                        {s.habit.icon} {s.habit.name}
                      </button>
                    ))}
                  </div>
                </div>

                {/* Bar chart with target & average reference lines */}
                <div className="relative mt-2 h-56 w-full pt-6">
                  {/* Target dashed line */}
                  <div
                    className="pointer-events-none absolute left-0 right-0 border-t border-dashed border-[#d9a84e]/50"
                    style={{
                      bottom: `${28 + (activeStat.habit.monthlyTarget / maxMonthlyCount) * 168}px`,
                    }}
                  >
                    <span className="absolute right-0 -top-4 text-[10px] font-bold text-[#d9a84e]">
                      目標 {activeStat.habit.monthlyTarget}回
                    </span>
                  </div>

                  {/* Average dashed line */}
                  {activeStat.monthlyAvg > 0 && (
                    <div
                      className="pointer-events-none absolute left-0 right-0 border-t border-dotted border-white/30"
                      style={{
                        bottom: `${28 + (activeStat.monthlyAvg / maxMonthlyCount) * 168}px`,
                      }}
                    >
                      <span className="absolute left-0 -top-4 text-[10px] text-[#b8aa98]">
                        平均 {activeStat.monthlyAvg}
                      </span>
                    </div>
                  )}

                  <div className="flex h-full items-end justify-between gap-1.5 sm:gap-2.5">
                    {activeStat.monthlySeries.map((m) => {
                      const barH = Math.max(4, Math.round((m.count / maxMonthlyCount) * 168));
                      const isCurrent = m.month === data?.todayIso.slice(0, 7);
                      return (
                        <div key={m.month} className="flex flex-1 flex-col items-center">
                          <span
                            className="mb-1 text-[11px] font-extrabold"
                            style={{ color: m.count > 0 ? activeStat.habit.color : '#6b6054' }}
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
                                  ? activeStat.habit.color
                                  : `${activeStat.habit.color}bb`,
                              border: isCurrent ? '1px solid #fff' : 'none',
                            }}
                            title={`${m.month}: ${m.count}回${m.fromOverride ? ' (Notion取込)' : ''}`}
                          />
                          <span className="mt-1.5 text-[10px] text-[#a99b88]">
                            {Number(m.month.slice(5, 7))}月
                          </span>
                        </div>
                      );
                    })}
                  </div>
                </div>
              </section>
            )}

            {/* Section 3: 26-Week Heatmap */}
            {activeStat && (
              <section className="rounded-2xl border border-[#3a3228] bg-[#241f1a] p-4 md:p-5">
                <div className="mb-3 flex items-center justify-between">
                  <h2 className="text-sm font-extrabold text-[#f5ede0]">
                    🗓️ {activeStat.habit.icon} {activeStat.habit.name} — 直近6ヶ月ヒートマップ
                  </h2>
                  <span className="text-[11px] text-[#a99b88]">マスをタップすると記録を切替できます</span>
                </div>
                <div className="overflow-x-auto pb-1">
                  <div className="inline-flex gap-1">
                    {heatmapWeeks.map((week, wIdx) => (
                      <div key={wIdx} className="flex flex-col gap-1">
                        {week.map((day) => (
                          <button
                            key={day.date}
                            type="button"
                            onClick={() => toggleDate(activeStat.habit.id, day.date)}
                            title={`${day.date}: ${day.count > 0 ? `${day.count}回` : '未実施'}`}
                            className="h-3.5 w-3.5 rounded-[3px] transition hover:scale-125"
                            style={{
                              background: day.count > 0 ? activeStat.habit.color : '#1a1714',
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
              </section>
            )}
          </>
        )}
      </div>
    </div>
  );
}
