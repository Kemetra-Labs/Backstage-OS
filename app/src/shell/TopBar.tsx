import { useApp } from '../app/AppContext';
import { freshnessOf, needsDemoMarker } from '../contract/rules';
import { LIVE } from '../live/reads';
import type { Persona } from '../contract/types';
import { SOURCES } from '../fixture/inv-demo-7';
import { SourceChip } from '../components/SourceChip';
import { Segmented } from '../components/Segmented';
import { Text } from '../components/Text';
import { DemoSearch } from './DemoSearch';
import { LiveSourceStrip } from './LiveSourceStrip';
import { SourcesMenu } from './SourcesMenu';

const PERSONAS: readonly Persona[] = ['owner', 'technical', 'nontechnical'];
const STRIP_SOURCES = Object.values(SOURCES);
/** Only a reachable, current source counts as current: unknown is never healthy. */
const STRIP_CURRENT = STRIP_SOURCES.filter((s) => s.connectivity === 'reachable' && freshnessOf(s) === 'current').length;
/** Each source's one top-bar word: not set up and unavailable first, then its freshness. */
type Gap = 'stale' | 'unavailable' | 'not_configured' | 'unknown' | 'current';
const gapOf = (s: (typeof STRIP_SOURCES)[number]): Gap =>
  s.connectivity === 'not_configured' ? 'not_configured' : s.connectivity === 'unavailable' ? 'unavailable' : freshnessOf(s);
const STRIP_GAPS = (['stale', 'unavailable', 'not_configured', 'unknown'] as const).map((g) => ({ g, n: STRIP_SOURCES.filter((s) => gapOf(s) === g).length }));

interface Props {
  readonly menuOpen: boolean;
  readonly onMenu: () => void;
}

/**
 * One row: brand, demo marker, search, the two demo switches and the sources button, which always shows how many sources are
 * current and opens the full strip (connectivity + freshness). The row wraps on narrow screens.
 */
export function TopBar({ menuOpen, onMenu }: Props) {
  const { persona, lang, copy, shell, world, setPersona, setLang } = useApp();
  /** The product these sources belong to, read from the data so the label cannot name the wrong one. */
  const stripProduct = world.projects.find((p) => STRIP_SOURCES.every((s) => p.sources.includes(s)))?.name;
  return (
    <header className="topbar">
      <div className="top-row">
        <div className="brand-row">
          <a className="brand" href="#/"><bdi dir="ltr">Kawalys</bdi></a>
          {/* Live mode: the strip below is the server's, not the fixture's, and each fixture region carries its own marker. */}
          {!LIVE && needsDemoMarker(STRIP_SOURCES) && <span className="demo">{copy.demo}</span>}
          <button type="button" className="btn btn-quiet menu-btn" aria-expanded={menuOpen} aria-controls="sidenav" onClick={onMenu}>
            {shell.menu}
          </button>
        </div>
        <DemoSearch />
      </div>
      <div className="controls">
        <Segmented
          label={copy.viewAs}
          value={persona}
          options={PERSONAS.map((p) => ({ value: p, label: copy.persona[p] }))}
          onChange={setPersona}
        />
        <Segmented
          label={copy.language}
          value={lang}
          options={[{ value: 'en', label: 'EN', lang: 'en' }, { value: 'ar', label: 'عربي', lang: 'ar' }]}
          onChange={setLang}
        />
      </div>
      {/* Default build: these chips are one product's sources only; the label names it, so they never read as the whole workspace. */}
      {LIVE ? <LiveSourceStrip /> : (
        <SourcesMenu
          current={STRIP_CURRENT}
          total={STRIP_SOURCES.length}
          gaps={STRIP_GAPS.map(({ g, n }) => ({ n, label: g === 'stale' || g === 'unknown' ? copy.freshness[g] : copy.connectivity[g] }))}
        >
          <section className="sources" aria-labelledby="topbar-sources-label">
            {stripProduct && <p id="topbar-sources-label" className="sources-label"><Text s={shell.sourcesFor(stripProduct)} /></p>}
            <ul>
              {STRIP_SOURCES.map((s) => <SourceChip key={s.provider} source={s} copy={copy} lang={lang} />)}
            </ul>
          </section>
        </SourcesMenu>
      )}
    </header>
  );
}
