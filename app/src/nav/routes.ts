import type { Provider } from '../contract/types';

// Hash routes. No router library: nine screens, static build, and ?persona=&lang= stays in the search part untouched.
export type Route =
  | { readonly name: 'home' }
  | { readonly name: 'portfolio' }
  /** BACK-230 item 2a: the Living City, list first. */
  | { readonly name: 'city' }
  /** Workspace Anatomy, first slice: one building of the Living City, opened as a page of its own (`#/city/<productId>`). */
  | { readonly name: 'anatomy'; readonly productId: string }
  /** Mission Control first slice: the ratified experience's front page, grouping cases, decisions, governance and the Flight Deck. */
  | { readonly name: 'mission' }
  | { readonly name: 'map'; readonly scope?: MapScope; readonly node?: string }
  | { readonly name: 'project'; readonly projectId: string; readonly componentId?: string }
  | { readonly name: 'investigation'; readonly id: string; readonly view?: 'replay'; readonly evt?: string }
  | { readonly name: 'evidence'; readonly id: string; readonly from?: string }
  | { readonly name: 'decisions' }
  | { readonly name: 'decision'; readonly id: string }
  | { readonly name: 'agents'; readonly view?: 'deck'; readonly msn?: string }
  | { readonly name: 'sources'; readonly view?: 'observatory'; readonly src?: Provider }
  | { readonly name: 'shadow' }
  | { readonly name: 'access' }
  /** BACK-204 H0: the deployment registry (committed synthetic fixture, no request). */
  | { readonly name: 'deployments' }
  /** BACK-121: the Code Review Room; with a source id and a pull request number, that pull request is selected. */
  | { readonly name: 'review'; readonly sourceId?: string; readonly number?: number }
  | { readonly name: 'notFound'; readonly path: string };

export type RouteName = Route['name'];

/** BACK-87: the scopes of the Mission Map lens (lens map scope ids). `#/map/<scope>/<node>`; an unknown scope is notFound, never a guess. */
export const MAP_SCOPES = ['all', 'retail-tower', 'khepri', 'seshat-bi'] as const;
export type MapScope = (typeof MAP_SCOPES)[number];
const PROVIDERS: readonly Provider[] = ['github', 'jira', 'confluence', 'sentry', 'datadog', 'port'];
const isProvider = (v: string | undefined): v is Provider => v !== undefined && (PROVIDERS as readonly string[]).includes(v);
const isMapScope = (v: string | undefined): v is MapScope => v !== undefined && (MAP_SCOPES as readonly string[]).includes(v);

const ID = /^[A-Za-z0-9._-]{1,64}$/;
/** The one id shape for path segments and query values (also the view context, nav/context.ts). */
export const isId = (v: string): boolean => ID.test(v);

/** The search part of a hash ("#/evidence/E-1?from=X" gives from=X), or an empty one. */
export function searchOf(hash: string): URLSearchParams {
  const q = hash.indexOf('?');
  return new URLSearchParams(q === -1 ? '' : hash.slice(q + 1));
}

function decode(part: string): string | null {
  try {
    const v = decodeURIComponent(part);
    return isId(v) ? v : null;
  } catch {
    return null;
  }
}

/** Parses "#/project/RT/stock-sync" or "#/evidence/E-1?from=INV-DEMO-7". Anything unknown is notFound, never a guess. */
export function parseHash(hash: string): Route {
  const raw = hash.replace(/^#/, '');
  const q = raw.indexOf('?');
  const path = q === -1 ? raw : raw.slice(0, q);
  const query = searchOf(raw);
  const rawParts = path.split('/').filter(Boolean);
  const parts = rawParts.map(decode);
  const notFound: Route = { name: 'notFound', path: `/${rawParts.join('/')}` };
  if (parts.some((p) => p === null)) return notFound;
  const [a, b, c, d] = parts as string[];
  const n = parts.length;

  switch (a) {
    case undefined:
    case 'home':
      return n <= 1 ? { name: 'home' } : notFound;
    case 'portfolio':
      return n === 1 ? { name: 'portfolio' } : notFound;
    case 'city':
      if (n === 1) return { name: 'city' };
      return n === 2 && b ? { name: 'anatomy', productId: b } : notFound;
    case 'mission':
      return n === 1 ? { name: 'mission' } : notFound;
    case 'map':
      if (n === 1) return { name: 'map' };
      if (n === 2 && isMapScope(b)) return { name: 'map', scope: b };
      if (n === 3 && isMapScope(b) && c) return { name: 'map', scope: b, node: c };
      return notFound;
    case 'project':
      if (n === 2 && b) return { name: 'project', projectId: b };
      if (n === 3 && b && c) return { name: 'project', projectId: b, componentId: c };
      return notFound;
    case 'investigation':
      // BACK-89: `#/investigation/<id>` is the room; `#/investigation/<id>/replay[/<event>]` is the Replay view of the same case.
      if (n === 2 && b) return { name: 'investigation', id: b };
      if (n === 3 && b && c === 'replay') return { name: 'investigation', id: b, view: 'replay' };
      if (n === 4 && b && c === 'replay' && d) return { name: 'investigation', id: b, view: 'replay', evt: d };
      return notFound;
    case 'evidence': {
      if (n !== 2 || !b) return notFound;
      const from = decode(query.get('from') ?? '');
      return from ? { name: 'evidence', id: b, from } : { name: 'evidence', id: b };
    }
    case 'decisions':
      if (n === 1) return { name: 'decisions' };
      return n === 2 && b ? { name: 'decision', id: b } : notFound;
    case 'agents':
      // BACK-90: `#/agents` is the roster; `#/agents/deck[/<mission>]` is the Flight Deck view of the same screen.
      if (n === 1) return { name: 'agents' };
      if (n === 2 && b === 'deck') return { name: 'agents', view: 'deck' };
      if (n === 3 && b === 'deck' && c) return { name: 'agents', view: 'deck', msn: c };
      return notFound;
    case 'sources':
      // BACK-88: `#/sources` is the table view; `#/sources/observatory[/<provider>]` is the Observatory view of the same screen.
      if (n === 1) return { name: 'sources' };
      if (n === 2 && b === 'observatory') return { name: 'sources', view: 'observatory' };
      if (n === 3 && b === 'observatory' && isProvider(c)) return { name: 'sources', view: 'observatory', src: c };
      return notFound;
    case 'deployments':
      return n === 1 ? { name: 'deployments' } : notFound;
    case 'review':
      // BACK-121: `#/review` is the room; `#/review/<sourceId>/<number>` selects one pull request of one repository.
      if (n === 1) return { name: 'review' };
      if (n === 3 && b && c && /^[1-9][0-9]{0,8}$/.test(c)) return { name: 'review', sourceId: b, number: Number(c) };
      return notFound;
    case 'shadow':
      // COG-07: the read-only shadow view of the cognitive core (committed fixture, no request).
      return n === 1 ? { name: 'shadow' } : notFound;
    case 'access':
      // BACK-183: what Kawalys can read, and the evidence access log (owner only).
      return n === 1 ? { name: 'access' } : notFound;
    default:
      return notFound;
  }
}

const enc = encodeURIComponent;

/** The href for a route. Always a hash, so links keep ?persona=&lang= and never leave the page. */
export function hrefFor(r: Route): string {
  switch (r.name) {
    case 'home': return '#/';
    case 'portfolio': return '#/portfolio';
    case 'city': return '#/city';
    case 'anatomy': return `#/city/${enc(r.productId)}`;
    case 'mission': return '#/mission';
    case 'map': return r.scope ? (r.node ? `#/map/${enc(r.scope)}/${enc(r.node)}` : `#/map/${enc(r.scope)}`) : '#/map';
    case 'project': return r.componentId ? `#/project/${enc(r.projectId)}/${enc(r.componentId)}` : `#/project/${enc(r.projectId)}`;
    case 'investigation': return r.view ? (r.evt ? `#/investigation/${enc(r.id)}/replay/${enc(r.evt)}` : `#/investigation/${enc(r.id)}/replay`) : `#/investigation/${enc(r.id)}`;
    case 'evidence': return r.from ? `#/evidence/${enc(r.id)}?from=${enc(r.from)}` : `#/evidence/${enc(r.id)}`;
    case 'decisions': return '#/decisions';
    case 'decision': return `#/decisions/${enc(r.id)}`;
    case 'agents': return r.view ? (r.msn ? `#/agents/deck/${enc(r.msn)}` : '#/agents/deck') : '#/agents';
    case 'sources': return r.view ? (r.src ? `#/sources/observatory/${enc(r.src)}` : '#/sources/observatory') : '#/sources';
    case 'shadow': return '#/shadow';
    case 'access': return '#/access';
    case 'deployments': return '#/deployments';
    case 'review': return r.sourceId !== undefined && r.number !== undefined ? `#/review/${enc(r.sourceId)}/${r.number}` : '#/review';
    case 'notFound': return '#/';
  }
}

/** Which sidebar entry a route belongs to. */
export function sectionOf(r: Route): 'home' | 'portfolio' | 'city' | 'mission' | 'map' | 'project' | 'investigation' | 'review' | 'decisions' | 'agents' | 'sources' | 'access' | 'deployments' | null {
  switch (r.name) {
    case 'home': case 'portfolio': case 'mission': case 'map': case 'project': case 'investigation': case 'review': case 'agents': case 'sources': case 'access': case 'deployments': return r.name;
    case 'city': case 'anatomy': return 'city';
    case 'evidence': return 'investigation';
    case 'decisions': case 'decision': return 'decisions';
    case 'shadow': case 'notFound': return null;
  }
}
