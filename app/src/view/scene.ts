// BACK-122 (VIE-04): the pure, authorized scene model. One projection of the Code Review Room's evidence (BACK-121) into what any
// renderer draws: entities with stable ids, the relations between them, and each entity's read state and health. It is not a
// truth source: every value comes from the room view (githubReadView.ts), which comes from the evidence. No React, DOM, canvas,
// WebGL or layout here; geometry belongs to a renderer (BACK-123, gated on owner review).
//
// Authorization happens first and only here: reviewScene() scopes the view to the persona (authorize.ts `isWithheld`, the one rule)
// before anything is mapped. `Scene` is a branded type and the port (scenePort.ts) takes only a Scene, so a renderer is not handed a
// raw view by accident. The brand is a convention the type checker helps keep, not a guarantee: scene.test.ts fails if any other
// module casts to Scene. Persona is a display switch over synthetic data, not access control.
//
// Non-disclosure (labels, counts, geometry): the scene of a view holding a withheld pull request equals the scene of the same view
// where that pull request never existed. It is removed, not blanked (the replay precedent in authorize.ts); its list count is
// reduced by the number withheld, keeping the count's kind; nothing carries a position or index, so removal leaves no gap.
import type { CountView } from '../contract/rules';
import type { DisplayLabel, Health, Persona } from '../contract/types';
import type { ChecksView, DraftState, FailureReason, GitHubPanelState, ReadStatus, ReviewRoomView, ReviewsView, ReviewSource } from './githubReadView';
import type { Triad } from './world';
import { isWithheld } from './authorize';

declare const AUTHORIZED: unique symbol;

/** What an entity shows, for any renderer. `down`: its source could not be reached. Unknown is never healthy. */
export type EntityState = 'current' | 'stale' | 'unknown' | 'down';

export interface SourceEntity {
  readonly kind: 'source';
  /** Stable across reads and renderers: `src:<sourceId>`. */
  readonly id: string;
  readonly sourceId: string;
  readonly externalRef: string;
  readonly status: ReadStatus;
  readonly failure: FailureReason | null;
  readonly ageMinutes: number | null;
  /** The pull request list as this persona may see it: whole, a lower bound, or not read. */
  readonly pullRequests: CountView;
  readonly state: EntityState;
  /** A source is a read, not a component: it never claims health. */
  readonly health: 'unknown';
}

export interface PrEntity {
  readonly kind: 'pr';
  /** Stable across reads and renderers, and the same as the route's selection: `pr:<sourceId>:<number>`. */
  readonly id: string;
  readonly sourceId: string;
  readonly number: number;
  readonly title: string;
  readonly draft: DraftState;
  readonly open: boolean | null;
  readonly idleMinutes: number | null;
  readonly record: DisplayLabel;
  /** BACK-181 evidence: source, freshness, health and confidence, as triadOf resolved them. */
  readonly triad: Triad;
  readonly link: string | null;
  /** BACK-143: read facts about the head commit's check runs and the reviews. Present only for a current read: otherwise not read. */
  readonly checks: ChecksView;
  readonly reviews: ReviewsView;
  readonly state: EntityState;
  readonly health: Health;
}

export type SceneEntity = SourceEntity | PrEntity;

/** A source contains its pull requests. */
export interface SceneRelation {
  readonly kind: 'contains';
  readonly from: string;
  readonly to: string;
}

/**
 * `unavailable`: there is no authorized view to draw (live mode has no read yet, or the view was revoked). It holds nothing, so
 * no earlier scene survives a revocation.
 */
export type SceneAvailability = 'available' | 'unavailable';

export interface SceneData {
  readonly availability: SceneAvailability;
  readonly panel: GitHubPanelState;
  readonly demo: boolean;
  readonly incomplete: boolean;
  readonly project: { readonly id: string; readonly name: string } | null;
  /** Each source followed by its pull requests, in read order. */
  readonly entities: readonly SceneEntity[];
  readonly relations: readonly SceneRelation[];
}

/** A scene built by reviewScene() for one persona. The brand makes it the only thing a renderer can be given. */
export type Scene = SceneData & { readonly [AUTHORIZED]: true };

export const sourceEntityId = (sourceId: string): string => `src:${sourceId}`;
export const prEntityId = (sourceId: string, number: number): string => `pr:${sourceId}:${number}`;

const sourceState = (s: ReadStatus): EntityState =>
  s === 'unavailable' ? 'down' : s === 'current' || s === 'stale' ? s : 'unknown';

const prState = (t: Triad): EntityState => (t.connectivity === 'unavailable' ? 'down' : t.freshness);

const EMPTY: SceneData = {
  availability: 'unavailable', panel: 'empty', demo: false, incomplete: false, project: null, entities: [], relations: [],
};

/**
 * One source as this persona may see it. A withheld pull request is removed, and the list count drops by the number removed,
 * keeping its kind: a whole list stays whole for what may be seen, a lower bound stays a lower bound. Both equal what a read
 * without that pull request would have said.
 */
function scopeSource(s: ReviewSource, persona: Persona): ReviewSource {
  const prs = s.prs.filter((p) => !isWithheld(p, persona));
  const withheld = s.prs.length - prs.length;
  if (withheld === 0) return s;
  const c = s.row.pullRequests;
  const pullRequests: CountView = c.kind === 'notRead' ? c : { ...c, value: Math.max(prs.length, c.value - withheld) };
  return { row: { ...s.row, pullRequests }, prs };
}

function mapSource({ row, prs }: ReviewSource): { entities: SceneEntity[]; relations: SceneRelation[] } {
  const src: SourceEntity = {
    kind: 'source',
    id: sourceEntityId(row.id),
    sourceId: row.id,
    externalRef: row.externalRef,
    status: row.status,
    failure: row.failure,
    ageMinutes: row.ageMinutes,
    pullRequests: row.pullRequests,
    state: sourceState(row.status),
    health: 'unknown',
  };
  const children = prs.map((p): PrEntity => {
    const state = prState(p.triad);
    // Only a current read can carry a verdict; anything else is unknown, whatever the input says, in the triad a renderer draws too.
    const triad: Triad = state === 'current' ? p.triad : { ...p.triad, health: 'unknown', basis: 'unknown' };
    // Counts from a stale or unreachable read are not shown as if current: they are not read, like the verdict above.
    const unread = { read: false, reason: null } as const;
    return {
      kind: 'pr',
      id: prEntityId(p.sourceId, p.number),
      sourceId: p.sourceId,
      number: p.number,
      title: p.title,
      draft: p.draft,
      open: p.open,
      idleMinutes: p.idleMinutes,
      record: p.record,
      triad,
      link: p.link,
      checks: state === 'current' ? p.checks : unread,
      reviews: state === 'current' ? p.reviews : unread,
      state,
      health: triad.health,
    };
  });
  return {
    entities: [src, ...children],
    relations: children.map((c) => ({ kind: 'contains', from: src.id, to: c.id })),
  };
}

/**
 * The scene for one persona: the view scoped first, then mapped. Pure and deterministic: the same view and persona give an equal
 * scene. No view (live mode, or revoked) gives an empty, unavailable scene.
 */
export function reviewScene(view: ReviewRoomView | null, persona: Persona): Scene {
  if (!view) return EMPTY as Scene;
  const mapped = view.sources.map((s) => mapSource(scopeSource(s, persona)));
  // Ids are unique: a repeated source or pull request (the parser does not dedupe) keeps its first entry, and the scene says it is
  // incomplete rather than dropping it silently.
  const seen = new Set<string>();
  const entities = mapped.flatMap((m) => m.entities).filter((e) => !seen.has(e.id) && seen.add(e.id));
  const related = new Set<string>();
  const relations = mapped.flatMap((m) => m.relations).filter((r) => !related.has(r.to) && related.add(r.to));
  const data: SceneData = {
    availability: 'available',
    panel: view.state,
    demo: view.demo,
    incomplete: view.incomplete || entities.length < mapped.reduce((n, m) => n + m.entities.length, 0),
    project: view.project,
    entities,
    relations,
  };
  return data as Scene;
}

export const sourcesOf = (scene: Scene): readonly SourceEntity[] =>
  scene.entities.filter((e): e is SourceEntity => e.kind === 'source');

/** The pull requests a source contains, in read order. */
export function prsOf(scene: Scene, sourceEntity: string): readonly PrEntity[] {
  const ids = new Set(scene.relations.filter((r) => r.from === sourceEntity).map((r) => r.to));
  return scene.entities.filter((e): e is PrEntity => e.kind === 'pr' && ids.has(e.id));
}

/** One pull request by entity id; undefined when this scene does not hold it (never read, or withheld: the same answer). */
export const prById = (scene: Scene, id: string | null): PrEntity | undefined =>
  id === null ? undefined : scene.entities.find((e): e is PrEntity => e.kind === 'pr' && e.id === id);
