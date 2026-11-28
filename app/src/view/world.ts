// Shared lookups and truth helpers over the synthetic world. Screens call these; they never decide health themselves.
import { effectiveFreshness, freshnessOf, resolveHealth, resolveLabel, worstFreshness } from '../contract/rules';
import type {
  Connectivity, DisplayLabel, DisplayState, EvidenceReference, Freshness, Health, Lang, Persona, Provider, SourceAuthority,
} from '../contract/types';
import type {
  ByPersonaL10n, Decision, InvestigationSummary, L10n, World, WorldComponent, WorldProject,
} from '../contract/world';

export interface Triad {
  readonly connectivity: Connectivity;
  readonly freshness: Freshness;
  /** Resolved by the contract: unknown unless current Observed evidence supports healthy. */
  readonly health: Health;
  readonly ageMinutes: number | null;
  /** BACK-181: providers of the read evidence behind the verdict, each once, sorted. Empty means nothing was read. */
  readonly sources: readonly Provider[];
  /**
   * BACK-181: confidence in the verdict, as the truth label of its strongest read evidence. Unknown whenever the health
   * resolved to unknown, so a stale "observed" read never sits beside an unknown verdict looking like proof.
   */
  readonly basis: DisplayLabel;
}

/** Strongest first. Unknown is not ranked: it is what remains when no read evidence supports the verdict. */
const LABEL_RANK: readonly DisplayLabel[] = ['observed', 'approved', 'correlated', 'proposed', 'hypothesis'];

function basisOf(health: Health, read: readonly EvidenceReference[]): DisplayLabel {
  if (health === 'unknown') return 'unknown';
  const labels = new Set(read.map(resolveLabel));
  return LABEL_RANK.find((l) => labels.has(l)) ?? 'unknown';
}

/**
 * Connectivity, freshness and health kept as three independent values, plus the evidence behind the verdict (sources and
 * confidence). Unread basis gives unknown freshness. The world is already scoped per persona (authorize.ts), so a withheld
 * item never reaches here and its provider is never named.
 */
export function triadOf(state: DisplayState): Triad {
  const read = state.basis.filter((r) => r.observation !== null);
  const ages = read.map((r) => r.observation?.source.ageMinutes).filter((a): a is number => typeof a === 'number');
  const health = resolveHealth(state);
  const sources = [...new Set(read.flatMap((r) => (r.observation ? [r.observation.source.provider] : [])))].sort((a, b) => a.localeCompare(b));
  return {
    connectivity: state.connectivity,
    freshness: worstFreshness(read.map(effectiveFreshness)),
    health,
    ageMinutes: ages.length ? Math.max(...ages) : null,
    sources,
    basis: basisOf(health, read),
  };
}

export interface SourceSummary {
  readonly total: number;
  readonly current: number;
  readonly stale: number;
  readonly unknown: number;
  readonly unavailable: number;
  readonly notConfigured: number;
}

export function sourceSummary(sources: readonly SourceAuthority[]): SourceSummary {
  const f = sources.map(freshnessOf);
  return {
    total: sources.length,
    current: f.filter((x) => x === 'current').length,
    stale: f.filter((x) => x === 'stale').length,
    unknown: f.filter((x) => x === 'unknown').length,
    unavailable: sources.filter((s) => s.connectivity === 'unavailable').length,
    notConfigured: sources.filter((s) => s.connectivity === 'not_configured').length,
  };
}

export const tr = (t: L10n, lang: Lang): string => t[lang];
export const trp = (t: ByPersonaL10n, persona: Persona, lang: Lang): string => t[persona][lang];

export const projectById = (w: World, id: string): WorldProject | undefined => w.projects.find((p) => p.id === id);
export const investigationById = (w: World, id: string): InvestigationSummary | undefined =>
  w.investigations.find((i) => i.id === id);
export const decisionById = (w: World, id: string): Decision | undefined => w.decisions.find((d) => d.id === id);
/** A catalogued evidence item: a read of a source itself (World.sourceProbes) is not in the catalogue, so it is undefined here. */
export const evidenceById = (w: World, id: string): EvidenceReference | undefined =>
  w.sourceProbes.includes(id) ? undefined : w.evidence[id];

/** The evidence catalogue the demo search and the Evidence Explorer list: every record except the source probes, in world order. */
export const catalogueEvidence = (w: World): readonly EvidenceReference[] =>
  Object.values(w.evidence).filter((e) => !w.sourceProbes.includes(e.id));

const caseMemo = new WeakMap<World, readonly EvidenceReference[]>();

/**
 * The mission's case evidence, as the records this world holds: the evidence of the investigation the mission follows, then the
 * source probes. A record the world does not hold (withheld from the persona) is absent, so this never names one.
 */
export function caseEvidence(w: World): readonly EvidenceReference[] {
  let list = caseMemo.get(w);
  if (!list) {
    const ids = [...(investigationById(w, w.investigationId)?.evidence.map((e) => e.id) ?? []), ...w.sourceProbes];
    list = [...new Set(ids)].flatMap((id) => { const e = w.evidence[id]; return e ? [e] : []; });
    caseMemo.set(w, list);
  }
  return list;
}
export const componentById = (p: WorldProject, id: string): WorldComponent | undefined => p.components.find((c) => c.id === id);

/** The project and investigation that cite an evidence item, for "return to context" links. */
export function contextOfEvidence(w: World, evidenceId: string): { investigation?: InvestigationSummary; project?: WorldProject } {
  const investigation = w.investigations.find((i) => i.evidence.some((e) => e.id === evidenceId));
  const project = investigation ? projectById(w, investigation.projectId) : undefined;
  return { ...(investigation ? { investigation } : {}), ...(project ? { project } : {}) };
}
