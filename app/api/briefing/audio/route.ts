import { NextRequest } from 'next/server';
import { clipText, readCachedAudio, readCachedBriefing, writeCachedAudio } from '@/lib/briefing';
import { VOICE_LIMIT_MESSAGE } from '@/lib/listenQuota';
import { synthesizeHostLine } from '@/lib/melotts';

export const runtime = 'nodejs';
export const maxDuration = 60;

const inflight = new Map<string, Promise<{ buffer: Buffer; contentType: string }>>();

function asIds(value: unknown): string[] {
  if (!Array.isArray(value)) return [];
  return value
    .slice(0, 4)
    .map((item) => clipText(String(item ?? ''), 80))
    .filter(Boolean);
}

export async function POST(request: NextRequest) {
  try {
    const body = await request.json();
    const category = clipText(String(body.category ?? ''), 40);
    const day = typeof body.day === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(body.day) ? body.day : '';
    const ids = asIds(body.ids);
    const index = Number(body.index);

    const lines = category && day && ids.length >= 2 ? readCachedBriefing(category, day, ids) : null;
    const line = lines && Number.isInteger(index) ? lines[index] : undefined;
    if (!line) {
      return new Response('That line is not in today’s debrief.', { status: 404 });
    }

    const cached = readCachedAudio(category, day, ids, index);
    if (cached) {
      return new Response(new Uint8Array(cached.buffer), {
        headers: {
          'Content-Type': cached.contentType,
          'Cache-Control': 'public, max-age=86400',
        },
      });
    }

    const key = `${category}:${day}:${ids.join(',')}:${index}`;
    let job = inflight.get(key);
    if (!job) {
      job = (async () => {
        const result = await synthesizeHostLine(line.text, line.speaker);
        if (!('buffer' in result)) {
          const err = new Error(
            result.status === 429 ? result.error || VOICE_LIMIT_MESSAGE : 'Could not play this debrief.'
          ) as Error & { status?: number };
          err.status = result.status;
          throw err;
        }
        writeCachedAudio(category, day, ids, index, result.buffer, result.contentType);
        return { buffer: result.buffer, contentType: result.contentType };
      })().finally(() => {
        inflight.delete(key);
      });
      inflight.set(key, job);
    }

    const spoken = await job;
    return new Response(new Uint8Array(spoken.buffer), {
      headers: {
        'Content-Type': spoken.contentType,
        'Cache-Control': 'public, max-age=86400',
      },
    });
  } catch (error) {
    const status =
      typeof error === 'object' && error && 'status' in error
        ? Number((error as { status?: number }).status)
        : 0;
    if (status === 429) {
      const message = error instanceof Error && error.message ? error.message : VOICE_LIMIT_MESSAGE;
      return new Response(message, { status: 429 });
    }
    console.error('[briefing/audio] error:', error);
    return new Response('Could not play this debrief.', { status: 502 });
  }
}
