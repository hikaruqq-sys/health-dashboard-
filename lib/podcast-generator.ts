export interface GeneratedPodcastScript {
  title: string;
  description: string;
  script: string;
  recordingGuide: string;
  theme?: string;
  thoughtTitle?: string;
  thoughtSummary?: string;
  thoughtAxis?: string;
}

const PODCAST_SKILL_PROMPT = `# Podcast Script Generator — "Mi Vecino Salaryman"

You generate podcast scripts, YouTube/Spotify metadata, and audio-alignment subtitles for the Spanish podcast "Mi Vecino Salaryman" based on raw Japanese Life Logs.

## Speaker Profile & Channel Concept
- Speaker: 39-40 years old, living in Tokyo area, salaryman on secondment from a major manufacturer to a subsidiary. Married, father to a 7-year-old son (Rio).
- Identity: "Más japonés que el sushi, pero con corazón mexicano (Dueño de mi vida)".
- Core Philosophy: Ownership & Well-being (Taking control of one's own life).
- Interests: Tennis, Spanish learning (DELE B1 level), Formula 1, European football (Atlético de Madrid), asset building.
- Tone: Authentic, energetic Mexican Spanish (incorporating natural expressions like ¡Qué onda!, chale, padre, no manches naturally where appropriate), grounded in Japanese corporate and daily realities.
- Strict Privacy Rules: NEVER mention actual corporate names (no initials like M-sha, V-sha), client names, or specific stations/neighborhoods. Abstract them into general terms like "mi empresa", "la oficina", "Tokio".

## Required JSON Output (return valid JSON ONLY with these exact keys)
{
  "title": "[3 to 5 Spanish words total including articles/prepositions/pronouns, strong hook/Mexican flavor] （[日本語タイトル訳]）",
  "description": "First 2 lines: compelling hook visible before 'Show more' on mobile.\\n\\nConcise episode summary + CTA to subscribe.\\n\\n#VivirEnJapon #Salaryman #Mexico #VidaEnJapon #AprenderEspanol",
  "script": "STRICTLY spoken Mexican Spanish ONLY for Whisper/SRT alignment. ZERO section titles, ZERO speaker tags, ZERO parenthetical notes, ZERO timestamps, ZERO stage directions. Insert a single newline after every sentence or natural semantic phrase (roughly 10-15 words per line). Target length: 5 to 7 minutes spoken (~650-850 Spanish words).",
  "recordingGuide": "Rehearsal & flow guide in Markdown with timed sections:\\n(Audio Hook - 0:00 - 0:15)\\n...\\n(Intro - 0:15 - 1:00)\\n...\\n(Segmento 1: [Topic 1] - 1:00 - 3:00)\\n...\\n(Segmento 2: [Topic 2] - 3:00 - 5:15)\\n...\\n(Segmento 3: [Topic 3] - 5:15 - 7:00)\\n...\\n(Cierre - 7:00 - 7:30)\\n...",
  "theme": "Short Japanese theme tag (e.g. 仕事・キャリア / 家族・子育て / テニス・挑戦 / 資産・人生設計)",
  "thoughtTitle": "15文字以内の日本語の週次思考見出し",
  "thoughtSummary": "今週の気づきを箇条書き3点・120文字以内で簡潔に要約した日本語テキスト",
  "thoughtAxis": "AI・データ設計 | 経済・インフレ・価値 | 哲学・自己理解 | 家族・健康・体験 のいずれか1つ"
}`;

export async function generatePodcastFromMemo(weeklyMemo: string): Promise<GeneratedPodcastScript | null> {
  const apiKey = process.env.GEMINI_API_KEY;
  if (!apiKey || !weeklyMemo.trim()) return null;

  const userContent = `Based on this week's daily log (Sunday to Saturday), generate the complete episode JSON:\n\n${weeklyMemo.slice(0, 8000)}`;

  const MODELS = ['gemini-3-flash-preview', 'gemini-flash-latest', 'gemini-2.5-flash-lite'];
  for (const model of MODELS) {
    try {
      const res = await fetch(
        `https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent?key=${apiKey}`,
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            systemInstruction: { parts: [{ text: PODCAST_SKILL_PROMPT }] },
            contents: [{ role: 'user', parts: [{ text: userContent }] }],
            generationConfig: {
              responseMimeType: 'application/json',
              temperature: 0.7,
              maxOutputTokens: 4096,
            },
          }),
          signal: AbortSignal.timeout(45000),
        }
      );
      if (!res.ok) continue;
      const json = await res.json();
      const raw = json?.candidates?.[0]?.content?.parts?.[0]?.text || '';
      const cleaned = raw.replace(/^```json\s*/i, '').replace(/```\s*$/i, '').trim();
      const parsed = JSON.parse(cleaned);
      if (parsed?.title && parsed?.script) {
        return {
          title: String(parsed.title).trim().slice(0, 110),
          description: String(parsed.description || '').trim(),
          script: String(parsed.script).trim(),
          recordingGuide: String(parsed.recordingGuide || '').trim(),
          theme: parsed.theme ? String(parsed.theme).trim().slice(0, 30) : undefined,
          thoughtTitle: parsed.thoughtTitle ? String(parsed.thoughtTitle).trim().slice(0, 28) : undefined,
          thoughtSummary: parsed.thoughtSummary ? String(parsed.thoughtSummary).trim().slice(0, 240) : undefined,
          thoughtAxis: parsed.thoughtAxis ? String(parsed.thoughtAxis).trim() : undefined,
        };
      }
    } catch {
      // try next model
    }
  }
  return null;
}
