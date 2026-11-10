import {
  auraNeurons,
  isNeuronLimitError,
  pinNeurons,
  refundNeurons,
  reserveNeurons,
  VOICE_LIMIT_MESSAGE,
} from '@/lib/listenQuota';

const MAX_CHARS = 700;

export function clipForSpeech(text: string): string {
  const cleaned = text.replace(/\s+/g, ' ').trim();
  if (cleaned.length <= MAX_CHARS) return cleaned;
  const slice = cleaned.slice(0, MAX_CHARS);
  const lastStop = Math.max(
    slice.lastIndexOf('. '),
    slice.lastIndexOf('? '),
    slice.lastIndexOf('! ')
  );
  return (lastStop > 200 ? slice.slice(0, lastStop + 1) : slice).trim();
}

function audioFromCfPayload(data: unknown): Buffer | null {
  const rec = data as Record<string, unknown> | null;
  const result = rec?.result as Record<string, unknown> | string | undefined;
  const b64 =
    (typeof result === 'object' && result && typeof result.audio === 'string' && result.audio) ||
    (typeof result === 'string' && result) ||
    (typeof rec?.audio === 'string' && rec.audio) ||
    '';
  if (!b64) return null;
  return Buffer.from(b64, 'base64');
}

const AURA_MODEL = '@cf/deepgram/aura-2-en';
const HOST_VOICE = { Maya: 'luna', Theo: 'orion' } as const;

async function runAura(
  accountId: string,
  token: string,
  text: string,
  speaker: keyof typeof HOST_VOICE
): Promise<{ buffer: Buffer; contentType: string } | { error: string; status: number }> {
  const cfRes = await fetch(
    `https://api.cloudflare.com/client/v4/accounts/${accountId}/ai/run/${AURA_MODEL}`,
    {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${token}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        text: clipForSpeech(text),
        speaker: HOST_VOICE[speaker],
        encoding: 'mp3',
      }),
      signal: AbortSignal.timeout(25000),
    }
  );

  if (!cfRes.ok) {
    const err = await cfRes.text();
    return { error: err.slice(0, 400), status: cfRes.status };
  }

  const contentType = cfRes.headers.get('content-type') ?? '';
  if (contentType.includes('audio/') || contentType.includes('application/octet-stream')) {
    return {
      buffer: Buffer.from(await cfRes.arrayBuffer()),
      contentType: contentType.includes('audio/') ? contentType : 'audio/mpeg',
    };
  }

  const data = await cfRes.json();
  const buffer = audioFromCfPayload(data);
  if (!buffer) return { error: 'empty audio', status: 502 };
  const isWav = buffer.length >= 4 && buffer.subarray(0, 4).toString('ascii') === 'RIFF';
  return { buffer, contentType: isWav ? 'audio/wav' : 'audio/mpeg' };
}

/** Maya or Theo. Refuses before Cloudflare once today's free neuron ceiling is reached. */
export async function synthesizeHostLine(
  text: string,
  speaker: 'Maya' | 'Theo'
): Promise<{ buffer: Buffer; contentType: string } | { error: string; status: number }> {
  const accountId = process.env.CF_ACCOUNT_ID;
  const token = process.env.CF_API_TOKEN;
  if (!accountId || !token) {
    return { error: 'Speech is not configured', status: 503 };
  }

  const spoken = clipForSpeech(text);
  const cost = auraNeurons(spoken.length);
  if (!reserveNeurons(cost)) {
    return { error: VOICE_LIMIT_MESSAGE, status: 429 };
  }

  try {
    const aura = await runAura(accountId, token, spoken, speaker);
    if ('buffer' in aura && aura.buffer.length > 500) return aura;
    if ('error' in aura && isNeuronLimitError(aura.status, aura.error)) {
      pinNeurons();
      return { error: VOICE_LIMIT_MESSAGE, status: 429 };
    }
    refundNeurons(cost);
    return 'error' in aura ? aura : { error: 'empty audio', status: 502 };
  } catch (error) {
    refundNeurons(cost);
    const message = error instanceof Error ? error.message : 'Speech failed';
    return { error: message, status: 502 };
  }
}

/** Maya's voice for a paper's Listen button. */
export async function synthesizeSpeech(
  text: string
): Promise<{ buffer: Buffer; contentType: string } | { error: string; status: number }> {
  return synthesizeHostLine(text, 'Maya');
}
