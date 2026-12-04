// BACK-124 (LI-B01, RP-02/A01): one typed view context that travels with the user from screen to screen.
// It lives in the search part of the hash (`#/project/RT?product=RT&at=2026-12-01T09:00:00Z`), next to the route, so a
// link, a reload, Back and Forward all carry it. The route says which screen; the context says what the user is looking
// at inside it. Pure functions only: no screen reads it yet (later slices adopt it one screen at a time).
import { hrefFor, isId, searchOf, type Route } from './routes';

/**
 * What the user is looking at. Every field is optional; an empty context means "the screen's default, now".
 * The route path wins where both name the same thing (`#/project/RT?product=KH` is project RT): an adopting screen
 * reports the disagreeing field as an `invalid` fallback and never lets it override the path.
 */
export interface ViewContext {
  readonly product?: string;
  /** A component of `product`; never kept without it. */
  readonly component?: string;
  /** An investigation (case) id. */
  readonly case?: string;
  readonly evidence?: string;
  /** A point in history: a revision id, or an ISO-8601 UTC instant. Absent means now. */
  readonly at?: ViewTime;
  /** A screen-defined filter token (for example a state); screens own its vocabulary. */
  readonly filter?: string;
}

export type ViewTime =
  | { readonly kind: 'revision'; readonly id: string }
  | { readonly kind: 'instant'; readonly iso: string };

export type ContextKey = keyof ViewContext;
type Mutable = { -readonly [K in ContextKey]?: ViewContext[K] };

/** The id-shaped fields; each URL key is the field name. `rev`/`at` carry the point in history. None collides with the
 * evidence route's `from` or the page's ?persona=&lang= (those sit before the hash). */
const ID_KEYS = ['product', 'component', 'case', 'evidence', 'filter'] as const;

/** Second-precision UTC only, so one instant has exactly one spelling and links compare equal. */
const INSTANT = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}Z$/;

/** A real calendar instant: 2026-02-30 or hour 24 fail instead of rolling over to another time. */
function isInstant(v: string): boolean {
  if (!INSTANT.test(v)) return false;
  const ms = Date.parse(v);
  return !Number.isNaN(ms) && new Date(ms).toISOString() === v.replace('Z', '.000Z');
}

/** The point in history a query asks for: undefined when none, null when malformed or when both `rev` and `at` are set. */
function readTime(q: URLSearchParams): ViewTime | null | undefined {
  const rev = single(q, 'rev');
  const at = single(q, 'at');
  if (rev === false || at === false || (rev !== null && at !== null)) return null; // two points in time: pick neither.
  if (rev !== null) return isId(rev) ? { kind: 'revision', id: rev } : null;
  if (at !== null) return isInstant(at) ? { kind: 'instant', iso: at } : null;
  return undefined;
}

/**
 * Why a requested part of the context is not in effect. `unavailable` deliberately covers both "does not exist" and
 * "not permitted for this viewer", so the fallback never tells a viewer that a hidden record exists.
 */
export type FallbackReason = 'invalid' | 'unavailable';

export interface ContextFallback {
  readonly key: ContextKey;
  readonly reason: FallbackReason;
}

export interface ContextRead {
  /** Only well-formed parts. */
  readonly context: ViewContext;
  /** Parts that were requested but are not in effect. A screen must say so; it never drops them silently. */
  readonly fallbacks: readonly ContextFallback[];
}

/** The one value of a key, null when absent, and `false` when it is given twice (two requests: pick neither). */
function single(q: URLSearchParams, key: string): string | null | false {
  const all = q.getAll(key);
  return all.length > 1 ? false : (all[0] ?? null);
}

/** Reads the context from a hash. Malformed, repeated or contradictory parts are reported as `invalid` fallbacks. */
export function readContext(hash: string): ContextRead {
  const query = searchOf(hash);
  const ctx: Mutable = {};
  const fallbacks: ContextFallback[] = [];

  for (const key of ID_KEYS) {
    const v = single(query, key);
    if (v === null) continue;
    // A component means nothing without its product, so it is refused with it.
    if (v !== false && isId(v) && (key !== 'component' || ctx.product !== undefined)) ctx[key] = v;
    else fallbacks.push({ key, reason: 'invalid' });
  }
  const at = readTime(query);
  if (at === null) fallbacks.push({ key: 'at', reason: 'invalid' });
  else if (at) ctx.at = at;
  return { context: ctx, fallbacks };
}

/**
 * The search part for a context (no leading `?`), in a fixed key order so equal contexts give equal links. Only values
 * readContext accepts are written, and they hold only URL-safe characters (ids, digits, `-`, `:`), so they are written
 * as they are: a generated link and a hand-typed one are the same string.
 */
export function formatContext(ctx: ViewContext): string {
  const pairs: string[] = [];
  for (const key of ID_KEYS) {
    const v = ctx[key];
    if (v !== undefined && isId(v) && (key !== 'component' || pairs[0]?.startsWith('product='))) pairs.push(`${key}=${v}`);
  }
  if (ctx.at?.kind === 'revision' && isId(ctx.at.id)) pairs.push(`rev=${ctx.at.id}`);
  if (ctx.at?.kind === 'instant' && isInstant(ctx.at.iso)) pairs.push(`at=${ctx.at.iso}`);
  return pairs.join('&');
}

/** The href for a route with a context. Without a context it is exactly hrefFor(route). */
export function hrefWithContext(route: Route, ctx: ViewContext = {}): string {
  const base = hrefFor(route);
  const extra = formatContext(ctx);
  if (!extra) return base;
  // The route's own parameter (evidence `from`) never shares a name with a context key, so the two only concatenate.
  return `${base}${base.includes('?') ? '&' : '?'}${extra}`;
}

/** Context fields the next route's path already names: the path wins, so they are not carried. */
function pathOwned(next: Route): readonly ContextKey[] {
  switch (next.name) {
    case 'project': return ['product', 'component'];
    case 'investigation': return ['case'];
    case 'evidence': return next.from ? ['evidence', 'case'] : ['evidence'];
    default: return [];
  }
}

/**
 * The href for the next screen, carrying the well-formed context of the current hash. Fields the next path names are
 * left to the path, and `filter` stays with the screen that owns its vocabulary.
 */
export function hrefCarrying(currentHash: string, next: Route): string {
  return carryContext(readContext(currentHash).context, next);
}

/**
 * The href for the next screen, carrying a context the caller has already judged (view/contextPolicy.ts carriedContextFor): the
 * same path-owned and filter rules as hrefCarrying, for a context that is not simply what the hash says.
 */
export function carryContext(ctx: ViewContext, next: Route): string {
  const carried: Mutable = { ...ctx };
  for (const key of [...pathOwned(next), 'filter' as const]) delete carried[key];
  return hrefWithContext(next, carried);
}

/**
 * What the viewer may see, asked per field. A check that is not given permits nothing for that field: a context the
 * caller cannot vouch for is not applied (fail closed). `component` is asked together with its product.
 */
export interface ContextPolicy {
  readonly product?: (id: string) => boolean;
  readonly component?: (product: string, id: string) => boolean;
  readonly case?: (id: string) => boolean;
  readonly evidence?: (id: string) => boolean;
  /** Whether this point in history can be shown. A time that cannot be shown is a fallback, never a silent "now". */
  readonly at?: (t: ViewTime) => boolean;
  readonly filter?: (token: string) => boolean;
}

/**
 * The context in effect for a viewer: every part the policy does not permit is removed and reported as `unavailable`.
 * A check that throws counts as "not permitted". A component falls back with its product. When `at` falls back, the
 * screen shows the present and must say that the requested point in history is not shown.
 */
export function resolveContext(read: ContextRead, policy: ContextPolicy): ContextRead {
  const { context: c } = read;
  const out: Mutable = {};
  const fallbacks = [...read.fallbacks];
  const keep = <K extends ContextKey>(key: K, check: () => boolean | undefined) => {
    if (c[key] === undefined) return;
    let ok: boolean | undefined;
    try { ok = check(); } catch { ok = false; }
    if (ok === true) out[key] = c[key];
    else fallbacks.push({ key, reason: 'unavailable' });
  };

  keep('product', () => c.product !== undefined && policy.product?.(c.product));
  keep('component', () => out.product !== undefined && c.component !== undefined && policy.component?.(out.product, c.component));
  keep('case', () => c.case !== undefined && policy.case?.(c.case));
  keep('evidence', () => c.evidence !== undefined && policy.evidence?.(c.evidence));
  keep('at', () => c.at !== undefined && policy.at?.(c.at));
  keep('filter', () => c.filter !== undefined && policy.filter?.(c.filter));
  return { context: out, fallbacks };
}
