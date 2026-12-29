'use client';

import { useEffect, useMemo, useRef, useState } from 'react';
import { supabase } from '@/lib/supabase';

type EpStatus = 'NOT_STARTED' | 'SCRIPTING' | 'RECORDED' | 'PUBLISHED';

interface PodcastEpisode {
  id: string;
  epNo: number;
  title: string;
  publishDate: string;
  status: EpStatus;
  theme?: string;
  reflection?: string;
  sourceMemo?: string;
  description: string; // Separated Description / Metadata
  script: string; // Separated Pure Spanish SRT Script
  recordingGuide?: string; // Separated Recording & Practice Guide
  ytViews?: number;
  ytVideoId?: string;
  spotifyPlays?: number;
  updatedAt: string;
}

function normTitleKey(t: string): string {
  return (t || '')
    .normalize('NFC')
    .toLowerCase()
    .replace(/[\s　・!！?？:：\-―—.,、。「」『』()（）\[\]【】]+/g, '')
    .trim();
}

const PODCAST_KV_KEY = 'agy_podcast_ops_v2';

const STATUS_META: Record<EpStatus, { label: string; color: string; bg: string }> = {
  NOT_STARTED: { label: '○ 未着手', color: 'var(--text-sub)', bg: 'var(--bg-card2)' },
  SCRIPTING: { label: '✍️ 台本中', color: 'var(--zelda-cyan)', bg: 'rgba(106,174,192,0.16)' },
  RECORDED: { label: '🎙️ 収録済', color: 'var(--zelda-gold)', bg: 'rgba(217,168,78,0.18)' },
  PUBLISHED: { label: '🚀 公開済', color: 'var(--zelda-zonai)', bg: 'rgba(111,176,135,0.2)' },
};

const INITIAL_EPISODES: PodcastEpisode[] = [
  {
    id: 'ep_20261115',
    epNo: 26,
    title: '¡Qué padre semana en Tokio!',
    publishDate: '2026-11-15',
    status: 'PUBLISHED',
    sourceMemo: '今週の東京は秋晴れが最高。ユニクロの定番服の耐久性、上司のモチベーション、湾岸BBQと息子との時間。',
    description: `¿Cómo sobrevivir a la rutina de oficina en Japón sin perder la chispa?
Te cuento cómo una buena carne asada con viejos amigos y jugar con mi hijo me devolvieron toda la energía esta semana.

#VivirEnJapon #Salaryman #Mexico #VidaEnJapon #AprenderEspanol`,
    script: `¡Qué onda, amigos!
¿Alguna vez han sentido que el clima perfecto te dan ganas de escaparte de la oficina?
Esta semana en Tokio el otoño estuvo increíble y me dejó muchas lecciones.
Bienvenidos a un episodio más de Mi Vecino Salaryman.
Soy un salaryman japonés, más japonés que el sushi, pero con corazón mexicano.
Hoy quiero platicarles sobre mi última semana y cómo recuperar el control de nuestro bienestar.
Primero, hablemos de la vida de oficina y las cosas cotidianas.
Esta semana me di cuenta de algo muy curioso sobre la ropa.
Compré prendas en una tienda económica, pero al año ya no sirven.
En cambio, la durabilidad de marcas básicas japonesas como Uniqlo es realmente impresionante.
A veces lo simple y bien hecho es lo que más dura en la vida.`,
    ytViews: 10,
    spotifyPlays: 96,
    updatedAt: '2026-11-15T10:00:00Z',
  },
];

function splitLegacyScript(rawScript: string, existingDesc: string): { description: string; script: string } {
  if (existingDesc && existingDesc.trim()) {
    return { description: existingDesc, script: rawScript };
  }
  if (!rawScript) return { description: '', script: '' };
  // If old combined format had `---` separator between Description and Script
  const sepIdx = rawScript.indexOf('\n---');
  if (sepIdx > 0 && /Descripci[oó]n|T[ií]tulo|#VivirEnJapon/i.test(rawScript.slice(0, sepIdx))) {
    return {
      description: rawScript.slice(0, sepIdx).trim(),
      script: rawScript.slice(sepIdx).replace(/^\n---+\s*/, '').trim(),
    };
  }
  return { description: '', script: rawScript };
}

function normalizeEpisode(raw: Record<string, unknown>, idx: number): PodcastEpisode {
  const rawScript = String(
    raw.script ||
      [raw.alignmentScript, raw.recordingGuide]
        .map((v) => String(v || '').trim())
        .filter(Boolean)
        .join('\n\n') ||
      ''
  );
  const { description, script } = splitLegacyScript(
    rawScript,
    String(raw.description || raw.videoMetadata || '')
  );
  const rawStatus = String(raw.status || 'NOT_STARTED');
  const status: EpStatus =
    rawStatus === 'PUBLISHED' || rawStatus === 'RECORDED' || rawStatus === 'SCRIPTING'
      ? rawStatus
      : rawStatus === 'EDITED'
        ? 'RECORDED'
        : 'NOT_STARTED';
  return {
    id: String(raw.id || `ep_${idx}`),
    epNo: Number(raw.epNo || idx + 1),
    title: String(raw.title || 'Untitled'),
    publishDate: String(raw.publishDate || ''),
    status,
    theme: String(raw.theme || ''),
    reflection: String(raw.reflection || ''),
    sourceMemo: String(raw.sourceMemo || ''),
    description,
    script,
    recordingGuide: String(raw.recordingGuide || ''),
    ytViews: Number(raw.ytViews || 0),
    ytVideoId: raw.ytVideoId ? String(raw.ytVideoId) : undefined,
    spotifyPlays: Number(raw.spotifyPlays || 0),
    updatedAt: String(raw.updatedAt || new Date().toISOString()),
  };
}

function buildMiVecinoSalarymanPrompt(ep: PodcastEpisode): string {
  const memo = (ep.sourceMemo || '').trim() || ep.title;
  return `# Podcast Script Generator — "Mi Vecino Salaryman"

You are the head scriptwriter for the Mexican Spanish podcast **"Mi Vecino Salaryman"** hosted by a Japanese salaryman living in Tokyo.

## Speaker Profile
- **Identity**: 40-year-old Japanese salaryman in Tokyo. Catchphrase: *"Más japonés que el sushi, pero con corazón mexicano."*
- **Family**: Father of a 7-year-old son (never mention real names — refer to him naturally as "mi hijo").
- **Spanish Level**: DELE B1 (warm, conversational Mexican Spanish — *¡Qué onda!, ¡Qué padre!, chamba, recargar pilas*).
- **Interests**: Tennis, F1, Atlético de Madrid, asset building, technology, Japanese culture & work life.
- **Strict Privacy**: Anonymize all company, client, and colleague names.

## Source Topic / Memo
${memo}

## Narrative Architecture: ONE Big Theme × 3-Part Structure
- Choose **ONE single overarching theme** from the memo and **discard unrelated miscellaneous items** so the episode stays focused and memorable.
- Structure the episode as a cohesive 3-part arc inside that one theme:
  1. **Hook & Intro (~45s)**: Pose the big theme as a hook/question.
  2. **Part 1 — La Anécdota (きっかけ・実体験)**: Vivid concrete story from the memo.
  3. **Part 2 — La Reflexión (深掘り・視点の転換)**: Deeper insight, contrast, and perspective.
  4. **Part 3 — El Takeaway & Cierre (持ち帰り・まとめ)**: One memorable takeaway that calls back to the hook.
- Use natural spoken Spanish transitions so listeners feel the 3-part flow by ear.

## Required 3-Section Output Format
1. **Video Metadata**: Catchy 3-5 Spanish word Título reflecting the ONE big theme + Descripción del Podcast + 5 hashtags: \`#VivirEnJapon #Salaryman #Mexico #VidaEnJapon #AprenderEspanol\`
2. **Subtitle & Audio Alignment Script**: Clean plain Mexican Spanish text ONLY (10-15 words/line, no timestamps/headers/JP, following the 1-theme × 3-part arc).
3. **Recording & Practice Guide**: Timed 3-part guide (~5-6 min) showing the Core Theme + Parts 1/2/3 with Japanese notes & key Mexican Spanish expressions.`;
}

export default function PodcastTab() {
  const [episodes, setEpisodes] = useState<PodcastEpisode[]>(INITIAL_EPISODES);
  const [selectedId, setSelectedId] = useState<string>(INITIAL_EPISODES[0].id);
  const [searchQuery, setSearchQuery] = useState('');
  const [sortMode, setSortMode] = useState<'date' | 'plays'>('date');
  const [ytSyncing, setYtSyncing] = useState(false);
  const [generatingAi, setGeneratingAi] = useState(false);
  const [showSpotifyModal, setShowSpotifyModal] = useState(false);
  const [spotifyPasteText, setSpotifyPasteText] = useState('');
  const [mobileShowDetail, setMobileShowDetail] = useState(false);
  const [readerMode, setReaderMode] = useState(false);
  const [readerFontPx, setReaderFontPx] = useState(20);
  const [toast, setToast] = useState<string | null>(null);
  const csvInputRef = useRef<HTMLInputElement | null>(null);

  const notify = (msg: string) => {
    setToast(msg);
    setTimeout(() => setToast((cur) => (cur === msg ? null : cur)), 2800);
  };

  useEffect(() => {
    try {
      const raw = localStorage.getItem(PODCAST_KV_KEY);
      if (raw) {
        const parsed = JSON.parse(raw);
        if (Array.isArray(parsed) && parsed.length > 0) {
          const norm = parsed.map((x, i) => normalizeEpisode(x, i));
          setEpisodes(norm);
          setSelectedId(norm[0].id);
        }
      }
    } catch {}

    if (supabase) {
      supabase
        .from('lifeplan_kv')
        .select('data')
        .eq('key', PODCAST_KV_KEY)
        .maybeSingle()
        .then(
          ({ data }) => {
            if (Array.isArray(data?.data) && data.data.length > 0) {
              const norm = (data.data as Record<string, unknown>[]).map((x, i) => normalizeEpisode(x, i));
              setEpisodes(norm);
              setSelectedId((cur) => (norm.some((e) => e.id === cur) ? cur : norm[0].id));
              try {
                localStorage.setItem(PODCAST_KV_KEY, JSON.stringify(norm));
              } catch {}
            }
          },
          () => {}
        );
    }
  }, []);

  const persist = (next: PodcastEpisode[]) => {
    setEpisodes(next);
    try {
      localStorage.setItem(PODCAST_KV_KEY, JSON.stringify(next));
    } catch {}
    if (supabase) {
      supabase
        .from('lifeplan_kv')
        .upsert({
          key: PODCAST_KV_KEY,
          data: next,
          updated_at: new Date().toISOString(),
        })
        .then();
    }
  };

  const updateSelected = (patch: Partial<PodcastEpisode>) => {
    persist(
      episodes.map((ep) =>
        ep.id === selectedId ? { ...ep, ...patch, updatedAt: new Date().toISOString() } : ep
      )
    );
  };

  const handleYouTubeSync = async () => {
    setYtSyncing(true);
    try {
      const res = await fetch('/api/podcast/youtube-sync');
      const d = await res.json();
      if (!d?.ok || !Array.isArray(d.videos)) {
        notify(`⚠️ YouTube同期失敗: ${d?.error || '取得エラー'}`);
        return;
      }
      const ytMap = new Map<
        string,
        { videoId: string; title: string; views: number; publishDate: string }
      >();
      for (const v of d.videos) {
        ytMap.set(v.normalizedTitle, v);
      }

      let matchedCount = 0;
      const seenKeys = new Set<string>();
      const updated = episodes.map((ep) => {
        const key = normTitleKey(ep.title);
        seenKeys.add(key);
        const hit = ytMap.get(key);
        if (hit) {
          matchedCount++;
          return {
            ...ep,
            ytViews: hit.views,
            ytVideoId: hit.videoId,
            publishDate: ep.publishDate || hit.publishDate || '',
            status: 'PUBLISHED' as EpStatus,
            updatedAt: new Date().toISOString(),
          };
        }
        return ep;
      });

      let maxNo = updated.reduce((m, e) => Math.max(m, e.epNo), 0);
      const added: PodcastEpisode[] = [];
      for (const v of d.videos) {
        if (!seenKeys.has(v.normalizedTitle)) {
          maxNo++;
          added.push({
            id: `ep_yt_${v.videoId}`,
            epNo: maxNo,
            title: v.title,
            publishDate: v.publishDate || '',
            status: 'PUBLISHED',
            sourceMemo: '',
            description: '',
            script: '',
            ytViews: v.views,
            ytVideoId: v.videoId,
            spotifyPlays: 0,
            updatedAt: new Date().toISOString(),
          });
        }
      }

      const merged = [...added, ...updated];
      persist(merged);
      if (added.length > 0) setSelectedId(added[0].id);
      notify(`▶️ YouTube同期完了！既存 ${matchedCount}本更新 / 新規 ${added.length}本追加 (合計 ${d.totalViews}再生)`);
    } catch {
      notify('⚠️ YouTube同期中に通信エラーが発生しました');
    } finally {
      setYtSyncing(false);
    }
  };

  const createNewEpisode = () => {
    const maxNo = episodes.reduce((m, e) => Math.max(m, e.epNo), 0);
    const newEp: PodcastEpisode = {
      id: `ep_${Date.now()}`,
      epNo: maxNo + 1,
      title: '新しいエピソード',
      publishDate: new Date().toISOString().slice(0, 10),
      status: 'NOT_STARTED',
      sourceMemo: '',
      description: '',
      script: '',
      ytViews: 0,
      spotifyPlays: 0,
      updatedAt: new Date().toISOString(),
    };
    persist([newEp, ...episodes]);
    setSelectedId(newEp.id);
    setMobileShowDetail(true);
    notify('＋ 新しいエピソードを追加しました');
  };

  const handleCsvImport = async (file: File) => {
    const text = await file.text();
    const lines = text.split(/\r?\n/).map((l) => l.trim()).filter(Boolean);
    if (lines.length === 0) return;

    const startIdx = /date|日時|title|タイトル|memo|メモ/i.test(lines[0]) ? 1 : 0;
    const maxNo = episodes.reduce((m, e) => Math.max(m, e.epNo), 0);
    const added: PodcastEpisode[] = [];

    lines.slice(startIdx).forEach((line, idx) => {
      const cols = line.split(',').map((c) => c.replace(/^"|"$/g, '').trim());
      const title = cols.length >= 2 ? cols[1] || cols[0] : cols[0];
      const memo = cols.length >= 3 ? cols.slice(2).join(' / ') : cols[0];
      if (!title) return;
      added.push({
        id: `ep_csv_${Date.now()}_${idx}`,
        epNo: maxNo + idx + 1,
        title: title.slice(0, 70),
        publishDate: new Date().toISOString().slice(0, 10),
        status: 'NOT_STARTED',
        sourceMemo: memo,
        description: '',
        script: '',
        ytViews: 0,
        spotifyPlays: 0,
        updatedAt: new Date().toISOString(),
      });
    });

    if (added.length > 0) {
      persist([...added, ...episodes]);
      setSelectedId(added[0].id);
      notify(`📥 CSVから ${added.length}件を取り込みました`);
    }
  };

  const handleGenerateWithGemini = async () => {
    if (!selectedEp) return;
    const memo = (selectedEp.sourceMemo || selectedEp.script || '').trim();
    if (!memo) {
      notify('⚠️ 元の思考メモまたはテキストを入力してから実行してください');
      return;
    }
    setGeneratingAi(true);
    try {
      const res = await fetch('/api/podcast/generate', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ memo }),
      });
      const d = await res.json();
      if (!res.ok || !d?.ok || !d.generated) {
        notify(`⚠️ 台本生成失敗: ${d?.error || 'エラー'}`);
        return;
      }
      const g = d.generated;
      updateSelected({
        title: g.title || selectedEp.title,
        description: g.description || selectedEp.description,
        script: g.script || selectedEp.script,
        recordingGuide: g.recordingGuide || selectedEp.recordingGuide || '',
        theme: g.theme || selectedEp.theme || '',
        sourceMemo: selectedEp.sourceMemo || memo,
        status: selectedEp.status === 'NOT_STARTED' ? 'SCRIPTING' : selectedEp.status,
      });
      notify('✨ スキル準拠でタイトル・概要・SRT台本・録音ガイドを生成しました！');
    } catch {
      notify('⚠️ 通信エラーが発生しました');
    } finally {
      setGeneratingAi(false);
    }
  };

  const handleSpotifyPasteImport = () => {
    const raw = spotifyPasteText.trim();
    if (!raw) return;
    const lines = raw
      .split(/\r?\n/)
      .map((l) => l.trim())
      .filter(Boolean);

    // Match each episode title against lines, then find play count on same line or next 1-5 lines
    let updatedCount = 0;
    const next = episodes.map((ep) => {
      const epNorm = normTitleKey(ep.title.replace(/[（(][^）)]*[）)]/g, ''));
      const epShort = epNorm.slice(0, 16);
      if (epShort.length < 4) return ep;

      for (let i = 0; i < lines.length; i++) {
        const lNorm = normTitleKey(lines[i]);
        if (!lNorm) continue;
        if (lNorm.includes(epShort) || epNorm.includes(lNorm.slice(0, 16))) {
          // Check same line first (e.g. "Title\t123" or "Title 123再生")
          const sameLineNum = lines[i].match(/(?:\t|\s{2,})(\d{1,6})(?:\s*回|\s*再生|\s*plays?)?\s*$/i);
          if (sameLineNum) {
            updatedCount++;
            return { ...ep, spotifyPlays: Number(sameLineNum[1]), updatedAt: new Date().toISOString() };
          }
          // Check next 1..5 lines for a standalone play count (skipping dates like 2026/11/15 and durations like 05:12)
          for (let j = i + 1; j <= Math.min(lines.length - 1, i + 5); j++) {
            const cand = lines[j];
            if (/\d{1,2}:\d{2}|\d{4}[\/\-]\d{1,2}|\d+月\d+日/.test(cand)) continue;
            const mNum = cand.match(/^([\d,]{1,7})(?:\s*(?:回|再生|plays?|streams?))?$/i);
            if (mNum) {
              const plays = Number(mNum[1].replace(/,/g, ''));
              if (Number.isFinite(plays) && plays >= 0 && plays < 1000000) {
                updatedCount++;
                return { ...ep, spotifyPlays: plays, updatedAt: new Date().toISOString() };
              }
            }
          }
        }
      }
      return ep;
    });

    if (updatedCount > 0) {
      persist(next);
      setSpotifyPasteText('');
      setShowSpotifyModal(false);
      notify(`🎧 Spotify再生数を ${updatedCount}本 のエピソードへ一括反映しました！`);
    } else {
      notify('⚠️ 一致するエピソードと再生数が見つかりませんでした（Spotifyのエピソード一覧をそのままコピーして貼ってください）');
    }
  };

  // Sort by publishDate DESC OR Total Plays (YT + Spotify) DESC
  const visible = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return episodes
      .filter(
        (e) =>
          !q ||
          e.title.toLowerCase().includes(q) ||
          (e.theme || '').toLowerCase().includes(q) ||
          e.description.toLowerCase().includes(q) ||
          e.script.toLowerCase().includes(q)
      )
      .sort((a, b) => {
        if (sortMode === 'plays') {
          const pa = (a.ytViews || 0) + (a.spotifyPlays || 0);
          const pb = (b.ytViews || 0) + (b.spotifyPlays || 0);
          if (pb !== pa) return pb - pa;
        }
        const da = a.publishDate || '0000-00-00';
        const db = b.publishDate || '0000-00-00';
        if (db !== da) return db.localeCompare(da);
        return b.epNo - a.epNo;
      });
  }, [episodes, searchQuery, sortMode]);

  const totalYt = useMemo(() => episodes.reduce((s, e) => s + (e.ytViews || 0), 0), [episodes]);
  const totalSp = useMemo(() => episodes.reduce((s, e) => s + (e.spotifyPlays || 0), 0), [episodes]);

  const selectedEp = episodes.find((e) => e.id === selectedId) || visible[0] || null;

  // FULLSCREEN TELEPROMPTER / MOBILE READER MODE
  if (readerMode && selectedEp) {
    return (
      <div
        className="fixed inset-0 z-50 overflow-y-auto px-4 py-4 pb-20"
        style={{ background: '#1c1814', color: '#f6eedc' }}
      >
        <div className="max-w-3xl mx-auto space-y-4">
          <div className="sticky top-0 py-2.5 flex items-center justify-between gap-2 border-b" style={{ background: '#1c1814', borderColor: '#3f372f' }}>
            <button
              type="button"
              onClick={() => setReaderMode(false)}
              className="px-3 py-1.5 rounded-lg border font-black text-xs"
              style={{ borderColor: '#d9a84e', color: '#d9a84e' }}
            >
              ✕ 編集に戻る
            </button>
            <div className="flex items-center gap-1.5">
              <button
                type="button"
                onClick={() => setReaderFontPx((p) => Math.max(14, p - 2))}
                className="px-2.5 py-1 rounded border text-xs font-bold"
                style={{ borderColor: '#4a4036' }}
              >
                A-
              </button>
              <span className="text-xs font-mono opacity-80">{readerFontPx}px</span>
              <button
                type="button"
                onClick={() => setReaderFontPx((p) => Math.min(28, p + 2))}
                className="px-2.5 py-1 rounded border text-xs font-bold"
                style={{ borderColor: '#4a4036' }}
              >
                A+
              </button>
            </div>
          </div>

          <h1 className="text-xl font-black" style={{ color: '#d9a84e' }}>
            {selectedEp.title}
          </h1>
          <div className="text-xs opacity-70">{selectedEp.publishDate || '日付未設定'}</div>

          <div
            className="whitespace-pre-wrap font-medium tracking-wide"
            style={{ fontSize: `${readerFontPx}px`, lineHeight: 1.85 }}
          >
            {selectedEp.script || '（台本がまだ入力されていません）'}
          </div>
        </div>
      </div>
    );
  }

  return (
    <div className="max-w-[1360px] mx-auto space-y-3 text-xs" style={{ color: 'var(--text)' }}>
      {toast && (
        <div
          className="fixed bottom-16 right-4 z-50 px-3.5 py-2 rounded-lg border-2 font-bold shadow-xl"
          style={{ background: 'var(--bg-card)', borderColor: 'var(--zelda-gold)', color: 'var(--text)' }}
        >
          {toast}
        </div>
      )}

      <input
        ref={csvInputRef}
        type="file"
        accept=".csv,.tsv,.txt"
        hidden
        onChange={async (e) => {
          const f = e.target.files?.[0];
          if (f) {
            await handleCsvImport(f);
            e.target.value = '';
          }
        }}
      />

      {/* HEADER */}
      <div
        className="px-3.5 py-2.5 rounded-lg border flex flex-wrap items-center justify-between gap-2"
        style={{ background: 'var(--bg-card)', borderColor: 'var(--border)' }}
      >
        <div className="flex flex-wrap items-center gap-2">
          <span className="text-base font-black">📻 Mi Vecino Salaryman</span>
          <span className="text-[11px] font-bold px-2 py-0.5 rounded-full" style={{ background: 'var(--bg-card2)', color: 'var(--zelda-gold)' }}>
            全{episodes.length}本 · 🔥 累計 {(totalYt + totalSp).toLocaleString()}回 (▶️{totalYt} + 🎧{totalSp})
          </span>
        </div>
        <div className="flex flex-wrap items-center gap-1.5">
          <button
            type="button"
            onClick={createNewEpisode}
            className="px-3 py-1.5 rounded-lg font-black text-xs"
            style={{ background: 'var(--accent)', color: '#1e1a16' }}
          >
            ＋ 新規
          </button>
          <button
            type="button"
            onClick={handleYouTubeSync}
            disabled={ytSyncing}
            className="px-2.5 py-1.5 rounded-lg border font-black text-xs"
            style={{ borderColor: '#f87171', color: '#f87171', background: 'rgba(248,113,113,0.12)' }}
          >
            {ytSyncing ? '⏳ 同期中...' : '▶️ YT再生同期'}
          </button>
          <button
            type="button"
            onClick={() => setShowSpotifyModal((v) => !v)}
            className="px-2.5 py-1.5 rounded-lg border font-black text-xs"
            style={{ borderColor: '#4ade80', color: '#4ade80', background: 'rgba(74,222,128,0.12)' }}
          >
            🎧 Spotifyコピペ取込
          </button>
          <button
            type="button"
            onClick={() => csvInputRef.current?.click()}
            className="hidden sm:inline-flex px-2.5 py-1.5 rounded-lg border font-bold text-xs"
            style={{ borderColor: 'var(--zelda-gold)', color: 'var(--zelda-gold)' }}
          >
            📥 思考CSV取込
          </button>
        </div>
      </div>

      {/* SPOTIFY PASTE BULK IMPORT BOX */}
      {showSpotifyModal && (
        <div className="p-3.5 rounded-lg border space-y-2" style={{ background: 'var(--bg-card)', borderColor: '#4ade80' }}>
          <div className="flex items-center justify-between">
            <span className="font-black text-xs" style={{ color: '#4ade80' }}>
              🎧 Spotify for Creators のエピソード一覧をそのままコピペ（⌘A → ⌘C → 貼り付け）
            </span>
            <button type="button" onClick={() => setShowSpotifyModal(false)} className="text-xs opacity-70">✕ 閉じる</button>
          </div>
          <textarea
            rows={5}
            value={spotifyPasteText}
            onChange={(e) => setSpotifyPasteText(e.target.value)}
            placeholder="Spotify for Creators のエピソード一覧画面を全選択コピーしてそのまま貼り付けると、各タイトルと再生数を自動照合して一括更新します..."
            className="w-full p-2.5 rounded border text-xs"
            style={{ background: 'var(--bg-card2)', borderColor: 'var(--border)' }}
          />
          <div className="flex justify-end gap-2">
            <a
              href="https://creators.spotify.com/"
              target="_blank"
              rel="noopener noreferrer"
              className="px-2.5 py-1.5 rounded border text-xs"
              style={{ borderColor: 'var(--border)', color: 'var(--text-sub)' }}
            >
              Spotify for Creators を開く ↗
            </a>
            <button
              type="button"
              onClick={handleSpotifyPasteImport}
              className="px-3.5 py-1.5 rounded-lg font-black text-xs"
              style={{ background: '#4ade80', color: '#14261a' }}
            >
              ⚡ 再生数を一括反映
            </button>
          </div>
        </div>
      )}

      {/* 2-PANE LAYOUT (Desktop: side-by-side / Mobile: full-width list OR full-width reader) */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-3 items-start">
        {/* LEFT: EPISODE LIST (hidden on mobile when viewing detail) */}
        <div
          className={`lg:col-span-4 rounded-lg border overflow-hidden ${mobileShowDetail ? 'hidden lg:block' : 'block'}`}
          style={{ background: 'var(--bg-card)', borderColor: 'var(--border)' }}
        >
          <div className="p-2 border-b space-y-1.5" style={{ borderColor: 'var(--border)', background: 'var(--bg-card2)' }}>
            <input
              type="text"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder="🔍 タイトル・テーマ・台本を検索..."
              className="w-full px-2.5 py-1.5 rounded border text-xs"
              style={{ background: 'var(--bg-card)', borderColor: 'var(--border)' }}
            />
            <div className="flex gap-1.5">
              <button
                type="button"
                onClick={() => setSortMode('date')}
                className="flex-1 py-1 rounded text-[11px] font-black border"
                style={{
                  borderColor: sortMode === 'date' ? 'var(--zelda-gold)' : 'var(--border)',
                  background: sortMode === 'date' ? 'rgba(217,168,78,0.18)' : 'transparent',
                  color: sortMode === 'date' ? 'var(--zelda-gold)' : 'var(--text-muted)',
                }}
              >
                📅 公開日順
              </button>
              <button
                type="button"
                onClick={() => setSortMode('plays')}
                className="flex-1 py-1 rounded text-[11px] font-black border"
                style={{
                  borderColor: sortMode === 'plays' ? '#f59e0b' : 'var(--border)',
                  background: sortMode === 'plays' ? 'rgba(245,158,11,0.18)' : 'transparent',
                  color: sortMode === 'plays' ? '#fbbf24' : 'var(--text-muted)',
                }}
              >
                🔥 人気順（YT+SP合計）
              </button>
            </div>
          </div>

          <div className="divide-y lg:max-h-[75vh] lg:overflow-y-auto" style={{ borderColor: 'var(--border)' }}>
            {visible.map((ep, idx) => {
              const isSel = selectedEp?.id === ep.id;
              const sumPlays = (ep.ytViews || 0) + (ep.spotifyPlays || 0);
              return (
                <button
                  key={ep.id}
                  type="button"
                  onClick={() => {
                    setSelectedId(ep.id);
                    setMobileShowDetail(true);
                  }}
                  className="w-full text-left px-3 py-3 transition-colors flex items-center justify-between gap-2"
                  style={{
                    background: isSel ? 'rgba(217,168,78,0.16)' : 'transparent',
                    borderLeft: isSel ? '3px solid var(--zelda-gold)' : '3px solid transparent',
                  }}
                >
                  <div className="min-w-0 flex-1">
                    <div className="font-black text-xs sm:text-sm truncate">
                      {sortMode === 'plays' ? `#${idx + 1} ` : ''}
                      {ep.title}
                    </div>
                    <div className="flex flex-wrap items-center gap-1.5 mt-1 text-[11px]" style={{ color: 'var(--text-muted)' }}>
                      <span className="font-mono">{ep.publishDate || '日付未設定'}</span>
                      <span
                        className="px-1.5 rounded font-bold"
                        style={{ background: STATUS_META[ep.status].bg, color: STATUS_META[ep.status].color }}
                      >
                        {STATUS_META[ep.status].label}
                      </span>
                      {sumPlays > 0 && (
                        <span className="font-black px-1.5 rounded" style={{ background: 'rgba(245,158,11,0.16)', color: '#fbbf24' }}>
                          🔥 {sumPlays}回 <span className="font-normal opacity-80">(▶{ep.ytViews || 0}/🎧{ep.spotifyPlays || 0})</span>
                        </span>
                      )}
                    </div>
                  </div>
                  <span className="lg:hidden text-xs opacity-60">›</span>
                </button>
              );
            })}
          </div>
        </div>

        {/* RIGHT: EPISODE EDITOR & FULL MOBILE SCRIPT VIEW */}
        <div
          className={`lg:col-span-8 rounded-lg border p-3.5 sm:p-4 space-y-3.5 ${!mobileShowDetail ? 'hidden lg:block' : 'block'}`}
          style={{ background: 'var(--bg-card)', borderColor: 'var(--border)' }}
        >
          {selectedEp ? (
            <>
              {/* Mobile back button + Big Reader Mode trigger */}
              <div className="flex flex-wrap items-center justify-between gap-2">
                <button
                  type="button"
                  onClick={() => setMobileShowDetail(false)}
                  className="lg:hidden px-2.5 py-1 rounded border font-bold text-xs"
                  style={{ borderColor: 'var(--border)', color: 'var(--text-sub)' }}
                >
                  ◀ 一覧に戻る
                </button>
                <button
                  type="button"
                  onClick={() => setReaderMode(true)}
                  className="px-3.5 py-1.5 rounded-lg font-black text-xs shadow-sm"
                  style={{ background: 'var(--zelda-gold)', color: '#1e1a16' }}
                >
                  📖 録音モード（全画面で大きく読む）
                </button>
              </div>

              {/* 1. タイトル + 日付 + ステータス + Gemini自動生成 */}
              <div className="space-y-2 border-b pb-3" style={{ borderColor: 'var(--border)' }}>
                <div className="flex items-center justify-between">
                  <label className="block text-[10.5px] font-black" style={{ color: 'var(--text-muted)' }}>
                    1️⃣ タイトル (Título)
                  </label>
                  <button
                    type="button"
                    onClick={() => {
                      navigator.clipboard?.writeText(selectedEp.title).catch(() => {});
                      notify('📋 タイトルをコピーしました');
                    }}
                    className="px-2 py-0.5 rounded border text-[10.5px]"
                    style={{ borderColor: 'var(--border)' }}
                  >
                    📋 コピー
                  </button>
                </div>
                <div className="flex items-center gap-2">
                  <input
                    type="text"
                    value={selectedEp.title}
                    onChange={(e) => updateSelected({ title: e.target.value })}
                    placeholder="エピソードタイトル"
                    className="flex-1 min-w-0 text-base sm:text-lg font-black px-2.5 py-1.5 rounded border"
                    style={{ background: 'var(--bg-card2)', borderColor: 'var(--border)', color: 'var(--text)' }}
                  />
                  <button
                    type="button"
                    onClick={() => {
                      navigator.clipboard?.writeText(selectedEp.title).catch(() => {});
                      notify('📋 タイトルをコピーしました');
                    }}
                    className="px-2.5 py-2 rounded border text-xs font-bold shrink-0"
                    style={{ borderColor: 'var(--border)', background: 'var(--bg-card2)' }}
                  >
                    📋 コピー
                  </button>
                </div>
                <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
                  <div className="flex flex-wrap items-center gap-2">
                    <input
                      type="date"
                      value={selectedEp.publishDate}
                      onChange={(e) => updateSelected({ publishDate: e.target.value })}
                      className="px-2 py-1 rounded border text-xs"
                      style={{ background: 'var(--bg-card2)', borderColor: 'var(--border)' }}
                    />
                    <select
                      value={selectedEp.status}
                      onChange={(e) => updateSelected({ status: e.target.value as EpStatus })}
                      className="px-2 py-1 rounded border text-xs font-bold"
                      style={{
                        background: STATUS_META[selectedEp.status].bg,
                        borderColor: STATUS_META[selectedEp.status].color,
                        color: STATUS_META[selectedEp.status].color,
                      }}
                    >
                      {(Object.keys(STATUS_META) as EpStatus[]).map((k) => (
                        <option key={k} value={k}>{STATUS_META[k].label}</option>
                      ))}
                    </select>
                    <span className="px-2 py-1 rounded border text-[11px] font-black" style={{ borderColor: '#f59e0b', color: '#fbbf24' }}>
                      🔥 計 {(selectedEp.ytViews || 0) + (selectedEp.spotifyPlays || 0)}回
                    </span>
                    <label className="flex items-center gap-1 text-[11px]">
                      <span style={{ color: '#4ade80' }}>🎧SP:</span>
                      <input
                        type="number"
                        value={selectedEp.spotifyPlays || 0}
                        onChange={(e) => updateSelected({ spotifyPlays: Number(e.target.value) || 0 })}
                        className="w-16 px-1.5 py-0.5 rounded border text-xs font-bold"
                        style={{ background: 'var(--bg-card2)', borderColor: 'var(--border)' }}
                      />
                    </label>
                    {selectedEp.ytVideoId && (
                      <a
                        href={`https://www.youtube.com/watch?v=${selectedEp.ytVideoId}`}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="px-2 py-1 rounded border text-[11px] font-bold"
                        style={{ borderColor: '#f87171', color: '#f87171' }}
                      >
                        ▶️ {selectedEp.ytViews || 0}回 ↗
                      </a>
                    )}
                  </div>

                  <div className="flex items-center gap-1.5">
                    <button
                      type="button"
                      onClick={handleGenerateWithGemini}
                      disabled={generatingAi}
                      className="px-2.5 py-1 rounded font-black text-[11px]"
                      style={{ background: 'var(--accent)', color: '#1e1a16' }}
                    >
                      {generatingAi ? '⏳ 生成中...' : '✨ Geminiで台本自動生成'}
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        if (!window.confirm(`「${selectedEp.title}」を削除しますか？`)) return;
                        const next = episodes.filter((x) => x.id !== selectedEp.id);
                        persist(next);
                        setSelectedId(next[0]?.id || '');
                        setMobileShowDetail(false);
                        notify('🗑️ 削除しました');
                      }}
                      className="px-2 py-1 rounded border text-[11px]"
                      style={{ borderColor: 'var(--f1-soft)', color: 'var(--f1-soft)' }}
                    >
                      🗑 削除
                    </button>
                  </div>
                </div>

                {/* Notion風 テーマ & 振り返りメモ */}
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 pt-1">
                  <input
                    type="text"
                    value={selectedEp.theme || ''}
                    onChange={(e) => updateSelected({ theme: e.target.value })}
                    placeholder="🏷️ テーマ（例：仕事・家族・テニス）"
                    className="px-2.5 py-1 rounded border text-xs"
                    style={{ background: 'var(--bg-card2)', borderColor: 'var(--border)' }}
                  />
                  <input
                    type="text"
                    value={selectedEp.reflection || ''}
                    onChange={(e) => updateSelected({ reflection: e.target.value })}
                    placeholder="💡 振り返りメモ（伸びた理由・改善点など）"
                    className="px-2.5 py-1 rounded border text-xs"
                    style={{ background: 'var(--bg-card2)', borderColor: 'var(--border)' }}
                  />
                </div>
              </div>

              {/* 2. Description (概要・ハッシュタグ) */}
              <div className="space-y-1.5">
                <div className="flex items-center justify-between">
                  <span className="text-[11px] font-black" style={{ color: 'var(--zelda-cyan)' }}>
                    2️⃣ Description（概要・ハッシュタグ）
                  </span>
                  <button
                    type="button"
                    onClick={() => {
                      navigator.clipboard?.writeText(selectedEp.description).catch(() => {});
                      notify('📋 Descriptionをコピーしました');
                    }}
                    className="px-2 py-0.5 rounded border text-[10.5px]"
                    style={{ borderColor: 'var(--border)' }}
                  >
                    📋 コピー
                  </button>
                </div>
                <textarea
                  rows={4}
                  value={selectedEp.description}
                  onChange={(e) => updateSelected({ description: e.target.value })}
                  placeholder="Descripción del Podcast ＆ #VivirEnJapon #Salaryman #Mexico #VidaEnJapon #AprenderEspanol"
                  className="w-full p-2.5 rounded-lg border text-xs sm:text-sm leading-relaxed"
                  style={{ background: 'var(--bg-card2)', borderColor: 'var(--border)' }}
                />
              </div>

              {/* 3. 字幕・SRT用 純スペイン語台本 */}
              <div className="space-y-1.5">
                <div className="flex items-center justify-between gap-2">
                  <span className="text-[11px] font-black" style={{ color: 'var(--zelda-gold)' }}>
                    3️⃣ 字幕・SRT用 純スペイン語台本（ト書きなし）
                  </span>
                  <div className="flex items-center gap-1.5">
                    <button
                      type="button"
                      onClick={() => {
                        navigator.clipboard?.writeText(selectedEp.script).catch(() => {});
                        notify('📋 台本をコピーしました');
                      }}
                      className="px-2 py-0.5 rounded border text-[10.5px]"
                      style={{ borderColor: 'var(--border)' }}
                    >
                      📋 全文コピー
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        const blob = new Blob([selectedEp.script || ''], { type: 'text/plain;charset=utf-8' });
                        const url = URL.createObjectURL(blob);
                        const a = document.createElement('a');
                        a.href = url;
                        a.download = `${selectedEp.publishDate || 'episode'}_script.txt`;
                        a.click();
                        URL.revokeObjectURL(url);
                      }}
                      className="px-2 py-0.5 rounded border text-[10.5px]"
                      style={{ borderColor: 'var(--zelda-gold)', color: 'var(--zelda-gold)' }}
                    >
                      ⬇️ .txt保存
                    </button>
                  </div>
                </div>

                {/* Mobile: Full unclipped readable view */}
                <div
                  className="sm:hidden p-3.5 rounded-lg border whitespace-pre-wrap text-[16px] leading-[1.85]"
                  style={{ background: 'var(--bg-card2)', borderColor: 'var(--border)', color: 'var(--text)' }}
                >
                  {selectedEp.script || '（台本がまだありません）'}
                </div>

                <textarea
                  rows={Math.max(14, (selectedEp.script || '').split('\n').length + 2)}
                  value={selectedEp.script}
                  onChange={(e) => updateSelected({ script: e.target.value })}
                  placeholder="字幕・SRT生成用の純スペイン語スクリプト..."
                  className="hidden sm:block w-full p-3.5 rounded-lg border text-sm leading-relaxed"
                  style={{ background: 'var(--bg-card2)', borderColor: 'var(--border)' }}
                />
              </div>

              {/* 4. 録音・練習ガイド */}
              <details
                open={Boolean(selectedEp.recordingGuide)}
                className="rounded-lg border p-2.5"
                style={{ background: 'var(--bg-card2)', borderColor: 'var(--border)' }}
              >
                <summary className="cursor-pointer font-black text-[11px]" style={{ color: '#93c5fd' }}>
                  4️⃣ 録音・練習ガイド（タイムスタンプ＆構成）
                </summary>
                <textarea
                  rows={8}
                  value={selectedEp.recordingGuide || ''}
                  onChange={(e) => updateSelected({ recordingGuide: e.target.value })}
                  placeholder="(Audio Hook - 0:00 - 0:15) ..."
                  className="mt-2 w-full p-2.5 rounded border text-xs leading-relaxed"
                  style={{ background: 'var(--bg-card)', borderColor: 'var(--border)' }}
                />
              </details>

              {/* OPTIONAL COLLAPSIBLE MEMO & STATS */}
              <details className="rounded-lg border p-2.5" style={{ background: 'var(--bg-card2)', borderColor: 'var(--border)' }}>
                <summary className="cursor-pointer font-bold text-[11px]" style={{ color: 'var(--text-muted)' }}>
                  ▸ オプション（元の思考メモ / 視聴数：▶️{selectedEp.ytViews || 0}・🎧{selectedEp.spotifyPlays || 0}）
                </summary>
                <div className="mt-2.5 space-y-2">
                  <input
                    type="text"
                    value={selectedEp.sourceMemo || ''}
                    onChange={(e) => updateSelected({ sourceMemo: e.target.value })}
                    placeholder="元の思考メモ（Geminiプロンプトに渡すネタ）"
                    className="w-full px-2.5 py-1.5 rounded border text-xs"
                    style={{ background: 'var(--bg-card)', borderColor: 'var(--border)' }}
                  />
                  <div className="grid grid-cols-2 gap-2">
                    <label className="flex items-center gap-2 text-[11px]">
                      <span>▶️ YouTube再生:</span>
                      <input
                        type="number"
                        value={selectedEp.ytViews || 0}
                        onChange={(e) => updateSelected({ ytViews: Number(e.target.value) || 0 })}
                        className="w-24 px-2 py-1 rounded border text-xs"
                        style={{ background: 'var(--bg-card)', borderColor: 'var(--border)' }}
                      />
                    </label>
                    <label className="flex items-center gap-2 text-[11px]">
                      <span>🎧 Spotify再生:</span>
                      <input
                        type="number"
                        value={selectedEp.spotifyPlays || 0}
                        onChange={(e) => updateSelected({ spotifyPlays: Number(e.target.value) || 0 })}
                        className="w-24 px-2 py-1 rounded border text-xs"
                        style={{ background: 'var(--bg-card)', borderColor: 'var(--border)' }}
                      />
                    </label>
                  </div>
                </div>
              </details>
            </>
          ) : (
            <div className="py-12 text-center" style={{ color: 'var(--text-muted)' }}>
              左のリストからエピソードを選ぶか、「＋ 新規」を押してください。
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
