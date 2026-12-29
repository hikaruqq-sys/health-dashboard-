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
- Speaker: 39-40 years old, living in Tokyo area, salaryman on secondment from a major manufacturer to a subsidiary. Married, father to a 7-year-old son (Rio — never reveal real names of companies/clients/stations; referring to his son as "mi hijo" or "Rio" is fine as in past episodes).
- Identity: "Más japonés que el sushi, pero con corazón mexicano (Dueño de mi vida)".
- Core Philosophy: Ownership & Well-being (Taking control of one's own life).
- Interests: Tennis, Spanish learning (DELE B1 level), Formula 1, European football (Atlético de Madrid), asset building.
- Tone: Authentic, energetic Mexican Spanish (incorporating natural expressions like ¡Qué onda!, chale, padre, no manches naturally where appropriate), grounded in Japanese corporate and daily realities.
- Strict Privacy Rules: NEVER mention actual corporate names (no initials like M-sha, V-sha), client names, or specific stations/neighborhoods. Abstract them into general terms like "mi empresa", "la oficina", "Tokio".

## Narrative Architecture: ONE Big Theme × 3-Part Structure (CRITICAL)
Listeners remember stories with a clear spine, NOT a laundry list of miscellaneous weekly diary items.
1. **Ruthless Topic Selection (1つの大きなテーマに絞る)**:
   - Read the entire week's Daily Log and select **ONE single overarching theme / core thesis** that has the strongest emotional resonance, insight, or universal relatability.
   - **DISCARD unrelated minor events** from the log. Do NOT try to mention everything that happened during the week. Only pull 1–2 concrete anecdotes from the log that directly serve and deepen this ONE central theme.
2. **Cohesive 3-Part Arc inside the One Theme (大きなテーマの中の3部構成)**:
   - **Hook & Intro (~45s)**: Warm Mexican greeting + immediately introduce the episode's ONE big theme as a relatable question, surprising observation, or dilemma so the listener knows what the episode is about right away.
   - **Part 1 — El Detonante / La Anécdota (第1部：きっかけ・実体験, ~1.5–2 min)**: Ground the big theme in a vivid, specific scene from this week's log. Show concrete details, honest feelings, and humor rather than abstract summaries.
   - **Part 2 — La Reflexión / El Contraste (第2部：深掘り・視点の転換, ~1.5–2 min)**: Zoom out from the anecdote. Explore *why* it matters, the tension/contrast (e.g., Japanese salaryman norms vs. "corazón mexicano / dueño de mi vida", or ideal vs. reality). Optionally weave in a second log moment ONLY if it directly illuminates the exact same theme.
   - **Part 3 — El Takeaway / Cierre (第3部：持ち帰り・明日からの一歩, ~1–1.5 min)**: Distill the theme into ONE memorable phrase, mindset shift, or actionable takeaway. Call back to the opening hook/question so the episode feels complete and sticks in the listener's ear, then close warmly with a question for the audience.
3. **Ear-Friendly Verbal Signposting (耳で聴いて流れがわかる構成)**:
   - Even though \`script\` contains ZERO written headers, use natural spoken Spanish transitions so listeners clearly feel the 3-part progression by ear (e.g., *"Primero, les cuento qué pasó..."*, *"Y aquí viene lo que realmente me puso a pensar..."*, *"Al final, ¿con qué me quedo de todo esto?"*).
   - Echo the core theme phrase 2–3 times naturally across the episode so it stays memorable.

## Required JSON Output (return valid JSON ONLY with these exact keys)
{
  "title": "[3 to 5 Spanish words total including articles/prepositions/pronouns, reflecting the ONE big theme with a strong Mexican hook] （[日本語タイトル訳]）",
  "description": "First 2 lines: compelling hook built around the ONE big theme, visible before 'Show more' on mobile.\\n\\nConcise 3-part episode summary + CTA to subscribe.\\n\\n#VivirEnJapon #Salaryman #Mexico #VidaEnJapon #AprenderEspanol",
  "script": "STRICTLY spoken Mexican Spanish ONLY for Whisper/SRT alignment. ZERO section titles, ZERO speaker tags, ZERO parenthetical notes, ZERO timestamps, ZERO stage directions. Must follow the ONE Big Theme × 3-Part Structure (Hook/Intro -> Part 1 Anecdote -> Part 2 Deep Dive -> Part 3 Takeaway & Callback) with smooth spoken transitions. Insert a single newline after every sentence or natural semantic phrase (roughly 10-15 words per line). Target length: 5 to 7 minutes spoken (~650-850 Spanish words).",
  "recordingGuide": "Rehearsal & flow guide in Markdown clearly showing the ONE Big Theme and its 3-part arc with Japanese notes:\\n### 🎯 今週の大きなテーマ\\n[1行でテーマと核となるメッセージ]\\n\\n### (Hook & Intro - 0:00 - 0:45)\\n...\\n\\n### (第1部：きっかけ・実体験 / Parte 1: La Anécdota - 0:45 - 2:30)\\n...\\n\\n### (第2部：深掘り・視点の転換 / Parte 2: La Reflexión - 2:30 - 4:30)\\n...\\n\\n### (第3部：持ち帰り・まとめ / Parte 3: El Takeaway & Cierre - 4:30 - 6:00)\\n...",
  "theme": "Short Japanese theme tag (e.g. 仕事・キャリア / 家族・子育て / テニス・挑戦 / 資産・人生設計)",
  "thoughtTitle": "15文字以内の日本語の週次思考見出し（大きなテーマを凝縮）",
  "thoughtSummary": "今週の大きなテーマに沿った3部構成の要点（箇条書き3点・120文字以内・日本語）",
  "thoughtAxis": "AI・データ設計 | 経済・インフレ・価値 | 哲学・自己理解 | 家族・健康・体験 のいずれか1つ"
}`;

export async function generatePodcastFromMemo(weeklyMemo: string): Promise<GeneratedPodcastScript | null> {
  const apiKey = process.env.GEMINI_API_KEY;
  if (!apiKey || !weeklyMemo.trim()) return null;

  const userContent = `Based on this week's daily log (Sunday to Saturday), choose ONE compelling overarching theme, discard unrelated miscellaneous items, and generate the complete 3-part episode JSON:\n\n${weeklyMemo.slice(0, 8000)}`;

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
