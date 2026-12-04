'use client';

import { Suspense, useRef, useState } from 'react';
import { useSearchParams } from 'next/navigation';

const TYPE_META: Record<string, { icon: string; title: string; desc: string }> = {
  meals: {
    icon: '🍽️',
    title: '食事・栄養CSVアップロード',
    desc: 'ファイルアプリから食事CSVを選ぶと、Health（栄養タブ）へ自動反映＆タスク完了にします。',
  },
  lifelog: {
    icon: '🎙️',
    title: '思考・Daily Log CSVアップロード',
    desc: 'ファイルアプリからDaily Log CSVを選ぶと、Podcastスペイン語台本を自動生成＆思考マップへ要約反映＋タスク完了にします。',
  },
  shopping: {
    icon: '🍎',
    title: '買い物CSVアップロード',
    desc: 'ファイルアプリから買い物CSVを選ぶと、Lifelog（持ち物・自己分析）へ同期＆タスク完了にします。',
  },
  auto: {
    icon: '📥',
    title: 'CSV自動判別アップロード',
    desc: '食事 / Daily Log / 買い物 のCSVを選ぶだけで中身を自動判別し、該当アプリへ保存＆タスク完了にします。',
  },
};

function UploadContent() {
  const params = useSearchParams();
  const typeParam = (params.get('type') || 'auto').toLowerCase();
  const keyParam = params.get('key') || '';
  const meta = TYPE_META[typeParam] || TYPE_META.auto;

  const fileInputRef = useRef<HTMLInputElement>(null);
  const [status, setStatus] = useState<'idle' | 'uploading' | 'done' | 'error'>('idle');
  const [fileName, setFileName] = useState('');
  const [resultMsg, setResultMsg] = useState('');

  async function handleFileChange(e: React.ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    if (!file) return;
    setFileName(file.name);
    setStatus('uploading');
    setResultMsg('読み込み＆解析中...');

    try {
      const buf = await file.arrayBuffer();
      let text = new TextDecoder('utf-8').decode(buf);
      const badChars = (text.match(/\uFFFD/g) || []).length;
      if (badChars > 3) {
        try {
          text = new TextDecoder('shift-jis').decode(buf);
        } catch {
          // keep utf-8
        }
      }

      const res = await fetch(
        `/api/iphone/csv-upload?key=${encodeURIComponent(keyParam)}`,
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ type: typeParam, csv: text }),
        }
      );
      const data = await res.json().catch(() => ({}));
      if (res.ok && data?.ok) {
        setStatus('done');
        setResultMsg(data.message || '取り込み＆タスク完了にしました！');
      } else {
        setStatus('error');
        setResultMsg(data?.error || `アップロードに失敗しました (HTTP ${res.status})`);
      }
    } catch (err) {
      setStatus('error');
      setResultMsg(`通信エラー: ${String(err)}`);
    } finally {
      if (fileInputRef.current) fileInputRef.current.value = '';
    }
  }

  return (
    <main
      style={{
        minHeight: '100dvh',
        background: '#241f1a',
        color: '#f5ede0',
        display: 'flex',
        alignItems: 'center',
        justifyContent: 'center',
        padding: '20px',
        fontFamily: '-apple-system, BlinkMacSystemFont, "Hiragino Sans", sans-serif',
      }}
    >
      <div
        style={{
          width: '100%',
          maxWidth: '440px',
          background: '#2e2822',
          border: '1.5px solid #52463a',
          borderRadius: '18px',
          padding: '24px 20px',
          boxShadow: '0 12px 32px rgba(0,0,0,0.45)',
        }}
      >
        <div style={{ fontSize: '40px', textAlign: 'center', marginBottom: '8px' }}>{meta.icon}</div>
        <h1
          style={{
            fontSize: '19px',
            fontWeight: 800,
            textAlign: 'center',
            color: '#d9a84e',
            margin: '0 0 10px',
          }}
        >
          {meta.title}
        </h1>
        <p
          style={{
            fontSize: '13.5px',
            lineHeight: 1.65,
            color: '#cbbba6',
            textAlign: 'center',
            margin: '0 0 22px',
          }}
        >
          {meta.desc}
        </p>

        <input
          ref={fileInputRef}
          type="file"
          accept=".csv,text/csv,text/plain,.txt"
          onChange={handleFileChange}
          style={{ display: 'none' }}
        />

        <button
          type="button"
          disabled={status === 'uploading'}
          onClick={() => fileInputRef.current?.click()}
          style={{
            width: '100%',
            padding: '18px 16px',
            borderRadius: '14px',
            border: 'none',
            background: status === 'uploading' ? '#6c5c49' : '#d9a84e',
            color: '#1e1915',
            fontSize: '16px',
            fontWeight: 900,
            cursor: status === 'uploading' ? 'wait' : 'pointer',
            boxShadow: '0 4px 14px rgba(217,168,78,0.35)',
          }}
        >
          {status === 'uploading' ? '⏳ アップロード＆解析中...' : '📁 ファイルアプリからCSVを選ぶ'}
        </button>

        {status !== 'idle' && (
          <div
            style={{
              marginTop: '18px',
              padding: '14px',
              borderRadius: '12px',
              background:
                status === 'done'
                  ? 'rgba(47, 133, 90, 0.22)'
                  : status === 'error'
                  ? 'rgba(220, 38, 38, 0.22)'
                  : 'rgba(255,255,255,0.06)',
              border:
                status === 'done'
                  ? '1px solid #48bb78'
                  : status === 'error'
                  ? '1px solid #f87171'
                  : '1px solid #52463a',
              fontSize: '13.5px',
              lineHeight: 1.6,
            }}
          >
            {fileName && (
              <div style={{ fontSize: '12px', color: '#b8aa98', marginBottom: '4px' }}>
                📄 {fileName}
              </div>
            )}
            <div style={{ fontWeight: 700 }}>{resultMsg}</div>
          </div>
        )}

        <div style={{ marginTop: '20px', textAlign: 'center' }}>
          <a
            href="https://health-dashboard-dusky-xi.vercel.app"
            style={{ fontSize: '12.5px', color: '#8ab4c4', textDecoration: 'none' }}
          >
            🏠 Life Hub を開く ↗
          </a>
        </div>
      </div>
    </main>
  );
}

export default function UploadPage() {
  return (
    <Suspense
      fallback={
        <main style={{ minHeight: '100dvh', background: '#241f1a', color: '#f5ede0', padding: '24px' }}>
          読み込み中...
        </main>
      }
    >
      <UploadContent />
    </Suspense>
  );
}
