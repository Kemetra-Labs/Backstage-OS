import { useEffect, useMemo, useState } from 'react';
import { useApp } from '../app/AppContext';
import { useLiveRead } from '../app/useLiveRead';
import { readPortfolio } from '../live/reads';
import { liveSourceStrip, type StripState } from '../view/liveSourceStrip';

/** How often the strip re-ages the read it holds. */
const TICK_MS = 30_000;

/** Existing source-chip classes, so the strip keeps its look: only a verified read is green, nothing unknown or partial is. */
const CLASS: Readonly<Record<StripState, string>> = {
  notApplicable: 'conn-not_configured fresh-unknown',
  reading: 'fresh-unknown',
  unknown: 'fresh-unknown',
  partial: 'conn-reachable fresh-unknown',
  unavailable: 'conn-unavailable fresh-unknown',
  failed: 'conn-unavailable fresh-unknown',
  stale: 'conn-reachable fresh-stale',
  verified: 'conn-reachable fresh-current',
};

/**
 * BACK-49: the top-bar source strip of a live build. GitHub shows the real read state (GET /api/portfolio, the read the GitHub
 * reads card shows, worst of its repositories); every other provider has no connection and says so, with no freshness. Replaces
 * the fixture strip, whose states (reachable, current, stale, unreachable) were synthetic.
 */
export function LiveSourceStrip() {
  const { copy, shell } = useApp();
  const read = useLiveRead(readPortfolio, 'source-strip');
  // The strip lives for the whole session and is read once, so its age must keep moving: a read that was current when it came in
  // turns stale on its own (no request is made by the tick).
  const [now, setNow] = useState(() => new Date());
  useEffect(() => {
    const t = setInterval(() => setNow(new Date()), TICK_MS);
    return () => clearInterval(t);
  }, []);
  const chips = useMemo(() => liveSourceStrip(read, now), [read, now]);
  // LI-A04: a provider with no connection says "Not connected" (its trust state is not applicable); the rest use the trust words.
  const word = (s: StripState): string => (s === 'notApplicable' ? shell.live.strip.notConnected : s === 'reading' ? shell.live.strip.reading : copy.trust[s]);
  return (
    <section className="sources" aria-labelledby="topbar-sources-label">
      <p id="topbar-sources-label" className="sources-label">{shell.live.strip.label}</p>
      <ul data-testid="live-source-strip">
        {chips.map((c) => (
          <li key={c.provider} className={`source ${CLASS[c.state]}`} data-provider={c.provider} data-state={c.state}>
            <bdi dir="ltr" className="source-name">{copy.provider[c.provider]}</bdi>
            <span className="source-dim" data-dim={c.state === 'notApplicable' || c.state === 'unavailable' || c.state === 'failed' ? 'connectivity' : 'freshness'}>{word(c.state)}</span>
          </li>
        ))}
      </ul>
    </section>
  );
}
