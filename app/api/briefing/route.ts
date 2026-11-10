import { NextRequest } from 'next/server';
import {
  type BriefingPaper,
  clipText,
  parseBriefing,
  readCachedBriefing,
  writeCachedBriefing,
} from '@/lib/briefing';

export const runtime = 'nodejs';
export const maxDuration = 60;

function todayUTC(): string {
  return new Date().toISOString().slice(0, 10);
}

function asDay(value: unknown): string {
  if (typeof value === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(value)) return value;
  return todayUTC();
}

function asPapers(value: unknown): BriefingPaper[] {
  if (!Array.isArray(value)) return [];
  const papers: BriefingPaper[] = [];
  for (const item of value) {
    if (papers.length >= 4) break;
    if (!item || typeof item !== 'object') continue;
    const id = clipText(String((item as { id?: unknown }).id ?? ''), 80);
    const title = clipText(String((item as { title?: unknown }).title ?? ''), 300);
    const abstract = clipText(String((item as { abstract?: unknown }).abstract ?? ''), 700);
    if (!id || !title || abstract.length < 40) continue;
    papers.push({ id, title, abstract });
  }
  return papers;
}

function scriptPrompt(categoryLabel: string, sourceLabel: string, papers: BriefingPaper[]): string {
  const notes = papers
    .map((paper) => `Title: ${paper.title}\nAbstract: ${paper.abstract}`)
    .join('\n\n');

  const welcome = `Welcome to today's daily ${sourceLabel} debrief on ${categoryLabel}.`;

  return `Write a short podcast conversation between two hosts, Maya and Theo, about what is new in ${categoryLabel}.

Maya opens the show and keeps asking the questions a listener would ask. Theo has read the notes and answers her. They are colleagues who like each other. This is a conversation, not two people taking turns reading paragraphs.

Notes from today's ${sourceLabel} feed. Do not invent results:

${notes}

Rules:
- Maya's first line is exactly: "${welcome}"
- After that, every line answers the line before it. Maya reacts or asks. Theo explains one idea, then stops.
- Theo never starts a new topic until Maya asks. Maya never explains the work herself.
- Keep turns short. Most lines are one sentence. A few can be two. Under 25 words.
- Sound spoken. Contractions. A "wait", "oh", or "right" is good. Do not stack filler words.
- 10 to 14 lines. Speakers alternate. Maya first, Theo last is fine.
- Only facts from the notes.
- Do not say "first", "second", "finally", "the first paper", "a new study shows", or "these developments".
- No markdown, no stage directions, no speaker names inside the text.
- Return only JSON: {"lines":[{"speaker":"Maya","text":"${welcome}"},{"speaker":"Theo","text":"..."}]}`;
}

async function askGroq(prompt: string): Promise<string> {
  const response = await fetch('https://api.groq.com/openai/v1/chat/completions', {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${process.env.GROQ_API_KEY}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({
      model: 'openai/gpt-oss-20b',
      max_tokens: 1100,
      temperature: 0.9,
      reasoning_effort: 'low',
      messages: [{ role: 'user', content: prompt }],
    }),
    signal: AbortSignal.timeout(45000),
  });

  if (!response.ok) {
    const err = await response.text();
    throw new Error(err.slice(0, 300) || `Groq ${response.status}`);
  }

  const data = (await response.json()) as {
    choices?: { message?: { content?: string; reasoning?: string } }[];
  };
  const message = data.choices?.[0]?.message;
  const content = message?.content ?? '';
  if (content.includes('{')) return content;
  return message?.reasoning ?? content;
}

export async function POST(request: NextRequest) {
  try {
    const body = await request.json();
    const category = clipText(String(body.category ?? ''), 40);
    const categoryLabel = clipText(String(body.categoryLabel ?? category), 80);
    const sourceLabel = body.sourceLabel === 'PubMed' ? 'PubMed' : 'arXiv';
    const day = asDay(body.day);
    const papers = asPapers(body.papers);

    if (!category || papers.length < 2) {
      return Response.json(
        { error: 'Need a category and at least two papers.' },
        { status: 400 }
      );
    }

    const ids = papers.map((paper) => paper.id);
    const cached = readCachedBriefing(category, day, ids);
    if (cached) {
      return Response.json({
        sentences: cached.map((line) => line.text),
        ids,
        day,
        cached: true,
      });
    }

    if (!process.env.GROQ_API_KEY) {
      return Response.json({ error: 'The debrief is not configured.' }, { status: 503 });
    }

    const { takeGroqSlot } = await import('@/lib/listenQuota');
    if (!takeGroqSlot()) {
      return Response.json(
        { error: 'Debriefs are at today’s free limit. Try again tomorrow.' },
        { status: 429 }
      );
    }

    const prompt = scriptPrompt(categoryLabel, sourceLabel, papers);
    const first = await askGroq(prompt);
    let lines = parseBriefing(first);
    if (!lines) {
      console.warn('[briefing] rejected script', first.slice(0, 900));
      const second = await askGroq(
        `${prompt}\n\nThat draft was rejected. Two people must answer each other. Maya's first line must be exactly "Welcome to today's daily ${sourceLabel} debrief on ${categoryLabel}." Return only the JSON object.`
      );
      lines = parseBriefing(second);
      if (!lines) console.warn('[briefing] rejected retry', second.slice(0, 900));
    }

    if (!lines) {
      return Response.json(
        { error: 'Could not write today’s debrief. Try again.' },
        { status: 502 }
      );
    }

    writeCachedBriefing(category, day, ids, lines);
    return Response.json({
      sentences: lines.map((line) => line.text),
      ids,
      day,
      cached: false,
    });
  } catch (error) {
    console.error('[briefing] error:', error);
    return Response.json(
      { error: 'Could not write today’s debrief. Try again.' },
      { status: 500 }
    );
  }
}
