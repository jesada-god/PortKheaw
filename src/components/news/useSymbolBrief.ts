'use client';
import { useEffect, useState } from 'react';
import { newsBriefSchema, type NewsBrief } from '@/src/lib/news/types';

/** Another reader's request is writing it: look again this often, this many times. */
const POLL_MS = 3_000;
const POLLS = 12;
/** A quick "nothing to do" must not flash a placeholder. */
const SHOW_WRITING_AFTER_MS = 500;

export interface SymbolBriefSource { brief?: NewsBrief | null; briefDue?: boolean }

/**
 * The summary of one stock's news, and whether a newer one is on its way.
 *
 * `source` is what the list request answered. When it says a summary is due, a
 * signed-in reader's page asks for it once per answer; signed out, whatever is
 * stored is shown and nothing is asked. Any failure is silent: the stories below
 * are the content, and this is an extra.
 */
export function useSymbolBrief(symbol: string, source: SymbolBriefSource | undefined, signedIn: boolean) {
  const [written, setWritten] = useState<{ symbol: string; brief: NewsBrief }>();
  const [writingFor, setWritingFor] = useState<string | null>(null);

  useEffect(() => {
    if (!source?.briefDue || !signedIn) return;
    let active = true;
    let poll: ReturnType<typeof setTimeout> | undefined;
    const show = setTimeout(() => setWritingFor(symbol), SHOW_WRITING_AFTER_MS);
    const finish = () => { clearTimeout(show); setWritingFor(null); };
    const ask = async (left: number) => {
      try {
        const response = await fetch(`/api/news/brief/${encodeURIComponent(symbol)}`, { method: 'POST' });
        const body = await response.json() as { brief?: unknown; state?: string };
        if (!active) return;
        const brief = newsBriefSchema.safeParse(body.brief);
        if (brief.success) setWritten({ symbol, brief: brief.data });
        if (response.ok && body.state === 'writing' && left > 0) {
          poll = setTimeout(() => void ask(left - 1), POLL_MS);
          return;
        }
      } catch {
        if (!active) return;
      }
      finish();
    };
    void ask(POLLS);
    return () => { active = false; clearTimeout(poll); finish(); };
  }, [source, symbol, signedIn]);

  // The list answer may come from a shared cache a few minutes old, so the newer one wins.
  const stored = source?.brief ?? null;
  const own = written?.symbol === symbol ? written.brief : null;
  const brief = own && (!stored || Date.parse(own.generated_at) >= Date.parse(stored.generated_at)) ? own : stored;
  return { brief, writing: writingFor === symbol };
}
