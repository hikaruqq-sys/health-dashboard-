import { NextRequest, NextResponse } from 'next/server';
import { generatePodcastFromMemo } from '@/lib/podcast-generator';

export const maxDuration = 60;

export async function POST(req: NextRequest) {
  try {
    const body = await req.json();
    const memo = String(body.memo || body.sourceMemo || '').trim();
    if (!memo) {
      return NextResponse.json({ ok: false, error: '元の思考メモが空です' }, { status: 400 });
    }
    const generated = await generatePodcastFromMemo(memo);
    if (!generated) {
      return NextResponse.json(
        { ok: false, error: 'Gemini台本生成に失敗しました（タイムアウトまたはAPIキー未設定）' },
        { status: 502 }
      );
    }
    return NextResponse.json({ ok: true, generated });
  } catch (e) {
    return NextResponse.json({ ok: false, error: String(e) }, { status: 500 });
  }
}
