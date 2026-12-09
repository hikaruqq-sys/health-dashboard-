'use client';

import { Suspense, useEffect, useState } from 'react';
import { useSearchParams } from 'next/navigation';

interface ReaderEpisode {
  id: string;
  title: string;
  description?: string;
  publishDate?: string;
  theme?: string;
  script?: string;
  recordingGuide?: string;
}

interface RecentRef {
  id: string;
  title: string;
  publishDate?: string;
}

function PodcastReaderContent() {
  const params = useSearchParams();
  const keyParam = params.get('key') || '';
  const initialId = params.get('id') || '';

  const [selectedId, setSelectedId] = useState(initialId);
  const [ep, setEp] = useState<ReaderEpisode | null>(null);
  const [recent, setRecent] = useState<RecentRef[]>([]);
  const [loading, setLoading] = useState(true);
  const [mode, setMode] = useState<'script' | 'guide'>('script');
  const [fontSize, setFontSize] = useState(21);
  const [copied, setCopied] = useState(false);
  const [copiedTitle, setCopiedTitle] = useState(false);

  useEffect(() => {
    let active = true;
    setLoading(true);
    const qs = new URLSearchParams();
    if (keyParam) qs.set('key', keyParam);
    if (selectedId) qs.set('id', selectedId);
    fetch(`/api/podcast/latest?${qs.toString()}`)
      .then((r) => r.json())
      .then((d) => {
        if (!active) return;
        if (d?.ok) {
          setEp(d.episode || null);
          setRecent(Array.isArray(d.recent) ? d.recent : []);
        }
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, [keyParam, selectedId]);

  const rawText = mode === 'guide' && ep?.recordingGuide ? ep.recordingGuide : ep?.script || '';
  const lines = rawText
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter(Boolean);

  return (
    <main
      style={{
        minHeight: '100dvh',
        background: '#191511',
        color: '#f7efe2',
        fontFamily: '-apple-system, BlinkMacSystemFont, "Hiragino Sans", sans-serif',
        paddingBottom: '72px',
      }}
    >
      {/* Sticky compact vertical-mode controls */}
      <header
        style={{
          position: 'sticky',
          top: 0,
          zIndex: 30,
          background: 'rgba(25, 21, 17, 0.96)',
          backdropFilter: 'blur(8px)',
          borderBottom: '1px solid #3c3329',
          padding: '10px 14px',
        }}
      >
        <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: '8px', marginBottom: '8px' }}>
          <span style={{ fontSize: '12px', fontWeight: 900, color: '#d9a84e' }}>
            🎙️ Mi Vecino Salaryman
          </span>
          <div style={{ display: 'flex', alignItems: 'center', gap: '6px' }}>
            <button
              type="button"
              onClick={() => setFontSize((s) => Math.max(15, s - 2))}
              style={{
                padding: '4px 10px',
                borderRadius: '8px',
                border: '1px solid #52463a',
                background: '#2a241d',
                color: '#f7efe2',
                fontSize: '13px',
                fontWeight: 800,
              }}
            >
              A-
            </button>
            <button
              type="button"
              onClick={() => setFontSize((s) => Math.min(30, s + 2))}
              style={{
                padding: '4px 10px',
                borderRadius: '8px',
                border: '1px solid #52463a',
                background: '#2a241d',
                color: '#f7efe2',
                fontSize: '13px',
                fontWeight: 800,
              }}
            >
              A+
            </button>
          </div>
        </div>

        <div style={{ display: 'flex', gap: '6px', alignItems: 'center' }}>
          <button
            type="button"
            onClick={() => setMode('script')}
            style={{
              flex: 1,
              padding: '7px 8px',
              borderRadius: '9px',
              border: mode === 'script' ? '1.5px solid #d9a84e' : '1px solid #453a2f',
              background: mode === 'script' ? 'rgba(217,168,78,0.22)' : '#26201a',
              color: mode === 'script' ? '#f5d284' : '#b8aa98',
              fontSize: '12.5px',
              fontWeight: 800,
            }}
          >
            🗣️ 純スペイン語台本
          </button>
          <button
            type="button"
            onClick={() => setMode('guide')}
            disabled={!ep?.recordingGuide}
            style={{
              flex: 1,
              padding: '7px 8px',
              borderRadius: '9px',
              border: mode === 'guide' ? '1.5px solid #60a5fa' : '1px solid #453a2f',
              background: mode === 'guide' ? 'rgba(96,165,250,0.2)' : '#26201a',
              color: !ep?.recordingGuide ? '#665b4f' : mode === 'guide' ? '#93c5fd' : '#b8aa98',
              fontSize: '12.5px',
              fontWeight: 800,
            }}
          >
            🧭 録音ガイド
          </button>
        </div>

        {recent.length > 1 && (
          <select
            value={ep?.id || ''}
            onChange={(e) => setSelectedId(e.target.value)}
            style={{
              width: '100%',
              marginTop: '8px',
              padding: '6px 10px',
              borderRadius: '8px',
              border: '1px solid #453a2f',
              background: '#26201a',
              color: '#e5dac8',
              fontSize: '12px',
              fontWeight: 700,
            }}
          >
            {recent.map((r) => (
              <option key={r.id} value={r.id}>
                {(r.publishDate || '日付未設定')} — {r.title}
              </option>
            ))}
          </select>
        )}
      </header>

      {/* Main vertical portrait reading body */}
      <article style={{ maxWidth: '640px', margin: '0 auto', padding: '18px 16px' }}>
        {loading ? (
          <div style={{ padding: '40px 0', textAlign: 'center', color: '#b8aa98', fontSize: '14px' }}>
            台本を読み込み中...
          </div>
        ) : !ep ? (
          <div style={{ padding: '40px 0', textAlign: 'center', color: '#b8aa98', fontSize: '14px' }}>
            エピソードが見つかりません。
          </div>
        ) : (
          <>
            <div style={{ marginBottom: '20px', paddingBottom: '14px', borderBottom: '1px solid #3c3329' }}>
              <div style={{ fontSize: '12px', color: '#b8aa98', marginBottom: '4px' }}>
                {ep.publishDate || '日付未設定'}{ep.theme ? ` · ${ep.theme}` : ''}
              </div>
              <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: '10px' }}>
                <h1 style={{ margin: 0, fontSize: '21px', lineHeight: 1.35, fontWeight: 900, color: '#f3d285', flex: 1 }}>
                  {ep.title}
                </h1>
                <button
                  type="button"
                  onClick={() => {
                    navigator.clipboard.writeText(ep.title || '');
                    setCopiedTitle(true);
                    setTimeout(() => setCopiedTitle(false), 1800);
                  }}
                  style={{
                    padding: '6px 10px',
                    borderRadius: '8px',
                    border: '1px solid #52463a',
                    background: '#2a241d',
                    color: '#f5ede0',
                    fontSize: '12px',
                    fontWeight: 700,
                    flexShrink: 0,
                  }}
                >
                  {copiedTitle ? '✓ コピー済' : '📋 コピー'}
                </button>
              </div>
            </div>

            {lines.length === 0 ? (
              <p style={{ color: '#b8aa98', fontSize: '15px' }}>
                台本がまだ生成されていません。Podcast管理ページから「✨ Geminiで台本生成」を押してください。
              </p>
            ) : (
              <div style={{ display: 'flex', flexDirection: 'column', gap: '16px' }}>
                {lines.map((line, idx) => {
                  const isHeader = /^\(|^#|^[0-9]+\.\s/.test(line);
                  return (
                    <p
                      key={idx}
                      style={{
                        margin: 0,
                        fontSize: isHeader ? `${Math.max(15, fontSize - 3)}px` : `${fontSize}px`,
                        lineHeight: 1.75,
                        fontWeight: isHeader ? 800 : 600,
                        color: isHeader ? '#d9a84e' : '#faf4ea',
                        padding: isHeader ? '8px 12px' : '2px 0',
                        borderRadius: isHeader ? '8px' : undefined,
                        background: isHeader ? 'rgba(217,168,78,0.12)' : undefined,
                        borderLeft: isHeader ? '3px solid #d9a84e' : undefined,
                        letterSpacing: '0.01em',
                      }}
                    >
                      {line}
                    </p>
                  );
                })}
              </div>
            )}

            {ep.description && (
              <section
                style={{
                  marginTop: '32px',
                  padding: '14px',
                  borderRadius: '12px',
                  background: '#241e18',
                  border: '1px solid #3c3329',
                }}
              >
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '8px' }}>
                  <span style={{ fontSize: '12px', fontWeight: 800, color: '#8ab4c4' }}>📝 Description</span>
                  <button
                    type="button"
                    onClick={() => {
                      navigator.clipboard.writeText(ep.description || '');
                      setCopied(true);
                      setTimeout(() => setCopied(false), 1800);
                    }}
                    style={{
                      padding: '4px 10px',
                      borderRadius: '6px',
                      border: '1px solid #52463a',
                      background: '#2f2720',
                      color: '#f5ede0',
                      fontSize: '11.5px',
                      fontWeight: 700,
                    }}
                  >
                    {copied ? '✓ コピー済' : '📋 コピー'}
                  </button>
                </div>
                <p style={{ margin: 0, fontSize: '13px', lineHeight: 1.65, color: '#cbbba6', whiteSpace: 'pre-wrap' }}>
                  {ep.description}
                </p>
              </section>
            )}
          </>
        )}
      </article>
    </main>
  );
}

export default function PodcastReadPage() {
  return (
    <Suspense
      fallback={
        <main style={{ minHeight: '100dvh', background: '#191511', color: '#f7efe2', padding: '24px' }}>
          読み込み中...
        </main>
      }
    >
      <PodcastReaderContent />
    </Suspense>
  );
}
