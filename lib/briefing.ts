import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'fs';
import { join } from 'path';

export interface BriefingPaper {
  id: string;
  title: string;
  abstract: string;
}

export interface BriefingLine {
  speaker: 'Maya' | 'Theo';
  text: string;
}

const CACHE_DIR = process.env.VERCEL
  ? join('/tmp', 'briefings')
  : join(process.cwd(), '.cache', 'briefings');

const STIFF =
  /\b(?:the\s+)?(?:first|second|third|fourth)\s+papers?\b|\bpapers?\s+(?:one|two|three|four|[1-4])\b|\bfirst up\b|\bfinally\b|here(?:'|’)s what(?:'|’)s new|one thing that stood out|a new study shows|these developments|researchers are using|over on the practical side|the other piece of news/i;

export function clipText(value: string, max: number): string {
  const cleaned = value.replace(/\s+/g, ' ').trim();
  if (cleaned.length <= max) return cleaned;
  return cleaned.slice(0, max).trim();
}

function softenSentence(sentence: string): string {
  const text = sentence
    .replace(/^(?:meanwhile|next up|moving on),?\s+/i, '')
    .replace(/^takeaway:\s*/i, '')
    .replace(/\s+/g, ' ')
    .trim();
  if (!text) return '';
  return text.charAt(0).toUpperCase() + text.slice(1);
}

export function parseBriefing(raw: string): BriefingLine[] | null {
  const start = raw.indexOf('{');
  const end = raw.lastIndexOf('}');
  if (start < 0 || end <= start) return null;

  let data: unknown;
  try {
    data = JSON.parse(raw.slice(start, end + 1));
  } catch {
    return null;
  }

  const lines = (data as { lines?: unknown }).lines;
  if (!Array.isArray(lines)) return null;

  const parsed: BriefingLine[] = [];
  for (const item of lines) {
    if (!item || typeof item !== 'object') return null;
    const who = String((item as { speaker?: unknown }).speaker ?? '').trim().toLowerCase();
    const speaker = who === 'maya' ? 'Maya' : who === 'theo' ? 'Theo' : null;
    const text = clipText(softenSentence(String((item as { text?: unknown }).text ?? '')), 240);
    if (!speaker || text.length < 2) return null;
    if (STIFF.test(text)) return null;
    const previous = parsed[parsed.length - 1];
    if (previous && previous.speaker === speaker) return null;
    parsed.push({ speaker, text });
  }

  if (parsed.length < 8 || parsed.length > 16) return null;
  if (parsed[0].speaker !== 'Maya') return null;
  if (!/welcome to today'?s daily (arxiv|pubmed) debrief on /i.test(parsed[0].text)) return null;
  return parsed;
}

function cacheKey(category: string, day: string, ids: string[]): string {
  return `${day}__${category}__${ids.join('_')}`.replace(/[^a-zA-Z0-9._-]/g, '_').slice(0, 160);
}

function scriptFile(category: string, day: string, ids: string[]): string {
  return join(CACHE_DIR, `${cacheKey(category, day, ids)}.v8.json`);
}

function audioFile(category: string, day: string, ids: string[], index: number): string {
  return join(CACHE_DIR, `${cacheKey(category, day, ids)}-${index}.v8.audio`);
}

export function readCachedBriefing(
  category: string,
  day: string,
  ids: string[]
): BriefingLine[] | null {
  try {
    const file = scriptFile(category, day, ids);
    if (!existsSync(file)) return null;
    const data = JSON.parse(readFileSync(file, 'utf8')) as { lines?: BriefingLine[] };
    if (!Array.isArray(data.lines) || data.lines.length < 8) return null;
    return data.lines;
  } catch {
    return null;
  }
}

export function writeCachedBriefing(
  category: string,
  day: string,
  ids: string[],
  lines: BriefingLine[]
): void {
  mkdirSync(CACHE_DIR, { recursive: true });
  writeFileSync(scriptFile(category, day, ids), JSON.stringify({ lines }));
}

export function readCachedAudio(
  category: string,
  day: string,
  ids: string[],
  index: number
): { buffer: Buffer; contentType: string } | null {
  try {
    const file = audioFile(category, day, ids, index);
    if (!existsSync(file) || !existsSync(`${file}.type`)) return null;
    return {
      buffer: readFileSync(file),
      contentType: readFileSync(`${file}.type`, 'utf8').trim() || 'audio/mpeg',
    };
  } catch {
    return null;
  }
}

export function writeCachedAudio(
  category: string,
  day: string,
  ids: string[],
  index: number,
  buffer: Buffer,
  contentType: string
): void {
  mkdirSync(CACHE_DIR, { recursive: true });
  const file = audioFile(category, day, ids, index);
  writeFileSync(file, buffer);
  writeFileSync(`${file}.type`, contentType);
}
