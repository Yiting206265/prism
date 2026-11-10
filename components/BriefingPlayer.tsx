'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { beginPlayback, endPlayback } from '@/lib/playback';

interface BriefingPaper {
  id: string;
  title: string;
  abstract: string;
}

interface Props {
  categoryCode: string;
  categoryLabel: string;
  sourceLabel: string;
  feedDate: string | null;
  papers: BriefingPaper[];
  ready: boolean;
}

function todayISO(): string {
  return new Date().toISOString().slice(0, 10);
}

const SILENT_WAV =
  'data:audio/wav;base64,UklGRiQAAABXQVZFZm10IBAAAAABAAEAQB8AAEAfAAABAAgAZGF0YQAAAAA=';

function waitForClip(
  audio: HTMLAudioElement,
  url: string,
  run: number,
  runRef: { current: number }
): Promise<void> {
  return new Promise((resolve, reject) => {
    if (runRef.current !== run) {
      resolve();
      return;
    }

    let settled = false;
    const finish = (failed?: Error) => {
      if (settled) return;
      settled = true;
      audio.removeEventListener('ended', onEnded);
      window.clearInterval(watch);
      if (failed && runRef.current === run) reject(failed);
      else resolve();
    };
    const onEnded = () => finish();
    const watch = window.setInterval(() => {
      if (runRef.current !== run) {
        audio.pause();
        finish();
      }
    }, 60);

    audio.addEventListener('ended', onEnded);
    audio.src = url;
    void audio.play().catch(() => {
      finish(new Error('The browser blocked the voice. Press play again.'));
    });
  });
}

export default function BriefingPlayer({
  categoryCode,
  categoryLabel,
  sourceLabel,
  feedDate,
  papers,
  ready,
}: Props) {
  const [status, setStatus] = useState<'idle' | 'writing' | 'ready' | 'preparing' | 'playing' | 'error'>('idle');
  const [sentences, setSentences] = useState<string[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [attempt, setAttempt] = useState(0);

  const statusRef = useRef(status);
  const sentencesRef = useRef<string[]>([]);
  const idsRef = useRef<string[]>([]);
  const dayRef = useRef('');
  const audioRef = useRef<HTMLAudioElement | null>(null);
  const urlsRef = useRef<string[]>([]);
  const papersRef = useRef(papers);
  const runRef = useRef(0);
  const papersKey = papers.map((paper) => paper.id).join('|');

  statusRef.current = status;
  sentencesRef.current = sentences;
  papersRef.current = papers;

  const releaseClips = useCallback(() => {
    for (const url of urlsRef.current) URL.revokeObjectURL(url);
    urlsRef.current = [];
  }, []);

  const stop = useCallback(() => {
    runRef.current += 1;
    const audio = audioRef.current;
    if (audio) {
      audio.pause();
      audio.removeAttribute('src');
      audio.load();
    }
    releaseClips();
    setStatus(sentencesRef.current.length > 0 ? 'ready' : 'idle');
    endPlayback(stop);
  }, [releaseClips]);

  useEffect(() => {
    const run = ++runRef.current;
    const audio = audioRef.current;
    if (audio) {
      audio.pause();
      audio.removeAttribute('src');
      audio.load();
    }
    releaseClips();
    setSentences([]);
    setError(null);
    idsRef.current = [];
    if (!ready || papers.length < 2) {
      setStatus('idle');
      return;
    }

    setStatus('writing');
    const day = feedDate ?? todayISO();
    dayRef.current = day;
    const sourcePapers = papersRef.current;

    (async () => {
      try {
        const res = await fetch('/api/briefing', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            category: categoryCode,
            categoryLabel,
            sourceLabel,
            day,
            papers: sourcePapers.slice(0, 4).map((paper) => ({
              id: paper.id,
              title: paper.title,
              abstract: paper.abstract,
            })),
          }),
        });
        const data = await res.json().catch(() => ({}));
        if (runRef.current !== run) return;
        if (!res.ok) throw new Error(data.error || 'Could not write today’s debrief.');
        const next = Array.isArray(data.sentences)
          ? data.sentences.filter((item: unknown): item is string => typeof item === 'string')
          : [];
        if (next.length < 6) throw new Error('Could not write today’s debrief.');
        idsRef.current = Array.isArray(data.ids)
          ? data.ids
          : sourcePapers.slice(0, 4).map((paper) => paper.id);
        dayRef.current = typeof data.day === 'string' ? data.day : day;
        setSentences(next);
        setStatus('ready');
      } catch (err) {
        if (runRef.current !== run) return;
        setStatus('error');
        setError(err instanceof Error ? err.message : 'Could not write today’s debrief.');
      }
    })();
  }, [categoryCode, categoryLabel, sourceLabel, feedDate, papersKey, ready, attempt]);

  async function play() {
    if (sentencesRef.current.length === 0) return;

    const audio = audioRef.current ?? new Audio();
    audioRef.current = audio;
    audio.src = SILENT_WAV;
    void audio.play().catch(() => {});

    const run = ++runRef.current;
    beginPlayback(stop);
    releaseClips();
    setError(null);
    setStatus('preparing');

    const clips = new Array<string | undefined>(sentencesRef.current.length);

    async function load(index: number) {
      if (clips[index] || runRef.current !== run) return;
      const res = await fetch('/api/briefing/audio', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          category: categoryCode,
          day: dayRef.current,
          ids: idsRef.current,
          index,
        }),
      });
      if (runRef.current !== run) return;
      if (!res.ok) {
        const message =
          res.status === 429
            ? (await res.text()).trim() || 'Limit exceeded'
            : 'Could not play this debrief.';
        throw new Error(message);
      }
      const url = URL.createObjectURL(await res.blob());
      if (runRef.current !== run) {
        URL.revokeObjectURL(url);
        return;
      }
      urlsRef.current.push(url);
      clips[index] = url;
    }

    try {
      const pending = clips.map((_, index) => load(index).catch(() => {}));
      await load(0);
      if (runRef.current !== run) return;

      setStatus('playing');
      for (let index = 0; index < clips.length; index++) {
        if (runRef.current !== run) return;
        if (!clips[index]) await load(index);
        const url = clips[index];
        if (runRef.current !== run || !url) return;
        await waitForClip(audio, url, run, runRef);
      }
      if (runRef.current !== run) return;
      await Promise.all(pending);
      setStatus('ready');
      endPlayback(stop);
    } catch (err) {
      if (runRef.current !== run) return;
      const current = audioRef.current;
      if (current) current.pause();
      setStatus('error');
      setError(err instanceof Error ? err.message : 'Could not play this debrief.');
      endPlayback(stop);
    }
  }

  const moving = status === 'preparing' || status === 'playing';
  const limitExceeded = /limit exceeded/i.test(error ?? '');
  const label = limitExceeded
    ? 'Limit exceeded'
    : status === 'writing'
      ? 'Writing…'
      : moving
        ? 'Stop'
        : 'Play debrief';

  return (
    <div className="hero-briefing">
      <div className="hero-briefing-row">
        <button
          type="button"
          className="hero-briefing-btn"
          onClick={() => {
            if (statusRef.current === 'preparing' || statusRef.current === 'playing') {
              stop();
              return;
            }
            if (statusRef.current === 'error' && sentencesRef.current.length === 0) {
              setAttempt((n) => n + 1);
              return;
            }
            void play();
          }}
          disabled={status === 'idle' || status === 'writing' || limitExceeded}
        >
          {limitExceeded ? 'Limit exceeded' : status === 'error' && sentences.length === 0 ? 'Try again' : label}
        </button>
      </div>

      {error && <p className="hero-briefing-error">{error}</p>}
    </div>
  );
}
