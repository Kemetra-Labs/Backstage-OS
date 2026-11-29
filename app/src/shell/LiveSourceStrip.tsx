import { useMemo } from 'react';
import { useApp } from '../app/AppContext';
import { useLiveRead } from '../app/useLiveRead';
import { hostCopy } from '../i18n/host';
import { readPortfolio } from '../live/reads';
import { liveSourceStrip, type StripState } from '../view/liveSourceStrip';

/** Existing source-chip classes, so the strip keeps its look: only a current read is green, nothing unknown is. */
const CLASS: Readonly<Record<StripState, string>> = {
  notConnected: 'conn-not_configured fresh-unknown',
  reading: 'fresh-unknown',
  unknown: 'fresh-unknown',
  notReadYet: 'fresh-unknown',
  unavailable: 'conn-unavailable fresh-unknown',
  stale: 'conn-reachable fresh-stale',
  current: 'conn-reachable fresh-current',
};

/**
 * BACK-49: the top-bar source strip of a live build. GitHub shows the real read state (GET /api/portfolio, the read the GitHub
 * reads card shows, worst of its repositories); every other provider has no connection and says so, with no freshness. Replaces
 * the fixture strip, whose states (reachable, current, stale, unreachable) were synthetic.
 */
export function LiveSourceStrip() {
  const { lang, copy, shell } = useApp();
  const read = useLiveRead(readPortfolio, 'source-strip');
  const chips = useMemo(() => liveSourceStrip(read, new Date()), [read]);
  const words = hostCopy('PORTFOLIO_COPY', lang).github.status;
  const word = (s: StripState): string => (s === 'notConnected' ? shell.live.strip.notConnected : s === 'reading' ? shell.live.strip.reading : words[s]);
  return (
    <section className="sources" aria-labelledby="topbar-sources-label">
      <p id="topbar-sources-label" className="sources-label">{shell.live.strip.label}</p>
      <ul data-testid="live-source-strip">
        {chips.map((c) => (
          <li key={c.provider} className={`source ${CLASS[c.state]}`} data-provider={c.provider} data-state={c.state}>
            <bdi dir="ltr" className="source-name">{copy.provider[c.provider]}</bdi>
            <span className="source-dim" data-dim={c.state === 'notConnected' || c.state === 'unavailable' ? 'connectivity' : 'freshness'}>{word(c.state)}</span>
          </li>
        ))}
      </ul>
    </section>
  );
}
