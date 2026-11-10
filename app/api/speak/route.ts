import { NextRequest } from 'next/server';
import { clientIp, releaseListenSlot, takeListenSlot } from '@/lib/listenQuota';
import { synthesizeSpeech } from '@/lib/melotts';

export const runtime = 'nodejs';
export const maxDuration = 60;

export async function POST(request: NextRequest) {
  try {
    const body = await request.json();
    const { text } = body as { text?: string };

    if (!text?.trim()) {
      return new Response('Missing text', { status: 400 });
    }

    const ip = clientIp(request.headers);
    const denied = takeListenSlot(ip);
    if (denied) {
      const message =
        denied === 'ip'
          ? 'Limit exceeded. You have used today’s listen limit.'
          : 'Limit exceeded. Try again tomorrow.';
      return new Response(message, { status: 429 });
    }

    const result = await synthesizeSpeech(text);
    if ('error' in result && result.status === 429) {
      releaseListenSlot(ip);
      return new Response(result.error, { status: 429 });
    }
    if ('buffer' in result) {
      return new Response(new Uint8Array(result.buffer), {
        headers: {
          'Content-Type': result.contentType,
          'Cache-Control': 'no-cache, no-store',
        },
      });
    }

    if (result.status === 503) {
      return new Response(result.error, { status: 503 });
    }

    console.error('[speak] Cloudflare TTS failed:', result.status, result.error);
    return new Response('Could not generate speech', { status: 502 });
  } catch (error) {
    console.error('[speak] error:', error);
    const message = error instanceof Error ? error.message : 'Unknown error';
    return new Response(message, { status: 500 });
  }
}
