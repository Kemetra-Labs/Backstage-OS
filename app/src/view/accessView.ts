// BACK-183 (DIFF-03): the "What Kawalys can read" view model. It reads the two owner-only governance bodies,
// GET /governance/read-scope and GET /governance/access-log: committed fixtures in the default build (kept equal to real
// server output by server/test/governance/governance-parity.spec.ts), or what src/live fetched in live mode. No request here.
//
// Rules: a body that does not match the contract is refused whole (never guessed); a revoked grant is said plainly and
// carries no read data and no verdict; a source's read is shown through the BACK-181 triad with health never claimed
// (this page says what Kawalys can read, not whether anything is healthy), so unknown can never render as healthy.
// Only the owner persona is shown anything: the server routes need `audit.read`, and personas never grant. Every other
// persona gets the same restricted answer with no number in it, so no count of hidden entries can leak.
import { freshnessOf } from '../contract/rules';
import type { Persona, Provider, SourceAuthority } from '../contract/types';
import { rowTrust } from './liveSourceStrip';
import type { Triad } from './world';

export const READ_VIAS = ['list', 'get', 'decisions', 'investigation', 'portfolio', 'search'] as const;
export type ReadVia = (typeof READ_VIAS)[number];
/** The server's evidence states (server/src/evidence/evidence.types.ts). There is no "healthy". */
export const READ_STATES = ['ok', 'stale', 'unknown', 'denied', 'error'] as const;
export type ReadState = (typeof READ_STATES)[number];
const EVIDENCE_TYPES = ['Observation', 'Correlation', 'Hypothesis', 'HumanDecision'] as const;
type EvidenceType = (typeof EVIDENCE_TYPES)[number];
/** Stored providers (server SOURCE_PROVIDERS); each is a display Provider too. */
const SCOPE_PROVIDERS = ['github', 'jira', 'confluence'] as const satisfies readonly Provider[];
/** The capability matrix the server can report (server/src/auth/capabilities.ts). */
export const CAPABILITIES = [
  'evidence.read', 'evidence.ingest', 'decision.create', 'note.create', 'source.connect', 'source.disconnect', 'audit.read', 'investigation.create',
] as const;
export type CapabilityCode = (typeof CAPABILITIES)[number];

/** A read stays current this long, the portfolio's GitHub TTL (src/api/portfolio.ts GITHUB_TTL_SECONDS). */
export const READ_TTL_SECONDS = 1800;

export interface LogEntry {
  readonly id: string;
  readonly evidenceType: EvidenceType;
  readonly sourceRef: string;
  readonly via: ReadVia;
  readonly byYou: boolean;
  readonly requestId: string | null;
  readonly occurredAt: string;
}

export type AccessLogView =
  | { readonly kind: 'ok'; readonly entries: readonly LogEntry[]; readonly capped: boolean }
  | { readonly kind: 'invalid' };

export interface ScopeRow {
  readonly sourceId: string;
  /** null on a revoked row whose project the caller can no longer see (the server withholds it). */
  readonly projectKey: string | null;
  readonly projectName: string | null;
  readonly provider: (typeof SCOPE_PROVIDERS)[number];
  readonly externalRef: string;
  readonly classification: 'internal' | 'restricted' | null;
  readonly grant: 'active' | 'revoked';
  readonly grantedAt: string;
  readonly revokedAt: string | null;
  readonly approved: boolean;
  /** The worst state of the latest read; null for a revoked grant. */
  readonly state: ReadState | null;
  /** When the latest read was stored; null when never read and for a revoked grant. */
  readonly lastReadAt: string | null;
  /** The BACK-181 evidence presentation of the read; null for a revoked grant (no read is the caller's to see). */
  readonly triad: Triad | null;
}

export type ReadScopeView =
  | { readonly kind: 'ok'; readonly capabilities: readonly CapabilityCode[]; readonly sources: readonly ScopeRow[]; readonly capped: boolean }
  | { readonly kind: 'invalid' };

export type AccessView =
  | { readonly kind: 'owner'; readonly scope: ReadScopeView; readonly log: AccessLogView | null }
  | { readonly kind: 'restricted' };

type Rec = Record<string, unknown>;
class Invalid extends Error {}
const isRec = (v: unknown): v is Rec => typeof v === 'object' && v !== null && !Array.isArray(v);
const need = (ok: boolean): void => {
  if (!ok) throw new Invalid();
};
const rec = (v: unknown): Rec => {
  need(isRec(v));
  return v as Rec;
};
const str = (v: unknown): string => {
  need(typeof v === 'string' && v.length > 0);
  return v as string;
};
const bool = (v: unknown): boolean => {
  need(typeof v === 'boolean');
  return v as boolean;
};
const time = (v: unknown): string => {
  const s = str(v);
  need(!Number.isNaN(Date.parse(s)));
  return s;
};
const orNull = <T>(v: unknown, read: (x: unknown) => T): T | null => (v === null ? null : read(v));
const oneOf = <T extends string>(list: readonly T[]) => (v: unknown): T => {
  need(typeof v === 'string' && (list as readonly string[]).includes(v));
  return v as T;
};
const list = (v: unknown): unknown[] => {
  need(Array.isArray(v));
  return v as unknown[];
};
/** The exact key set: an entry with anything more (a payload, a title) is refused, so no content can reach the page. */
const keys = (r: Rec, allowed: readonly string[]): void => need(Object.keys(r).every((k) => allowed.includes(k)));

const LOG_KEYS = ['id', 'evidenceId', 'evidenceType', 'sourceRef', 'projectId', 'sourceId', 'via', 'byYou', 'actorUserId', 'requestId', 'occurredAt'];

function entry(v: unknown): LogEntry {
  const r = rec(v);
  keys(r, LOG_KEYS);
  str(r['evidenceId']);
  return {
    id: str(r['id']),
    evidenceType: oneOf(EVIDENCE_TYPES)(r['evidenceType']),
    sourceRef: str(r['sourceRef']),
    via: oneOf(READ_VIAS)(r['via']),
    byYou: bool(r['byYou']),
    requestId: orNull(r['requestId'], str),
    occurredAt: time(r['occurredAt']),
  };
}

export function parseAccessLog(body: unknown): AccessLogView {
  try {
    const r = rec(body);
    return { kind: 'ok', entries: list(r['entries']).map(entry), capped: bool(r['capped']) };
  } catch (e) {
    if (e instanceof Invalid) return { kind: 'invalid' };
    throw e;
  }
}

/** The read as the BACK-181 triad: the portfolio's authority rule (src/api/portfolio.ts authorityOf), health never claimed. */
function triadOf(provider: Provider, state: ReadState, lastReadAt: string | null, now: Date): Triad {
  const base = { provider, ttlSeconds: READ_TTL_SECONDS, synthetic: false };
  let auth: SourceAuthority;
  if (state !== 'ok') {
    // Never read: nothing known yet. Any failed read: unavailable, last good read unknown.
    const neverRead = state === 'unknown' && lastReadAt === null;
    auth = { ...base, connectivity: neverRead ? 'reachable' : 'unavailable', lastSuccessAt: null, ageMinutes: null };
  } else {
    const at = lastReadAt === null ? Number.NaN : Date.parse(lastReadAt);
    const ageMs = now.getTime() - at;
    // No read time, or one in the future, gives no age: freshness unknown, never current.
    auth = Number.isNaN(at) || ageMs < 0
      ? { ...base, connectivity: 'reachable', lastSuccessAt: null, ageMinutes: null }
      : { ...base, connectivity: 'reachable', lastSuccessAt: lastReadAt, ageMinutes: Math.floor(ageMs / 60_000) };
  }
  return {
    connectivity: auth.connectivity,
    freshness: freshnessOf(auth),
    health: 'unknown',
    ageMinutes: auth.ageMinutes,
    sources: lastReadAt === null ? [] : [provider],
    basis: 'unknown',
  };
}

function scopeRow(v: unknown, now: Date): ScopeRow {
  const r = rec(v);
  const grant = oneOf(['active', 'revoked'] as const)(r['grant']);
  const provider = oneOf(SCOPE_PROVIDERS)(r['provider']);
  const revokedAt = orNull(r['revokedAt'], time);
  const lastReadAt = orNull(r['lastReadAt'], time);
  const state = orNull(r['state'], oneOf(READ_STATES));
  // Only a revoked row may withhold its project, and then all of it (id, key, name and classification) at once.
  const hidden = r['projectId'] === null;
  need(!hidden || (grant === 'revoked' && r['projectKey'] === null && r['projectName'] === null && r['classification'] === null));
  if (grant === 'revoked') need(revokedAt !== null && lastReadAt === null && state === null);
  else need(revokedAt === null && state !== null);
  if (!hidden) str(r['projectId']);
  return {
    sourceId: str(r['sourceId']),
    projectKey: hidden ? null : str(r['projectKey']),
    projectName: hidden ? null : str(r['projectName']),
    provider,
    externalRef: str(r['externalRef']),
    classification: hidden ? null : oneOf(['internal', 'restricted'] as const)(r['classification']),
    grant,
    grantedAt: time(r['grantedAt']),
    revokedAt,
    approved: bool(r['approved']),
    state,
    lastReadAt,
    triad: grant === 'active' && state !== null ? triadOf(provider, state, lastReadAt, now) : null,
  };
}

export function parseReadScope(body: unknown, now: Date): ReadScopeView {
  try {
    const r = rec(body);
    return {
      kind: 'ok',
      capabilities: list(r['capabilities']).map(oneOf(CAPABILITIES)),
      sources: list(r['sources']).map((s) => scopeRow(s, now)),
      capped: bool(r['capped']),
    };
  } catch (e) {
    if (e instanceof Invalid) return { kind: 'invalid' };
    throw e;
  }
}

/**
 * The page for one persona. Only the owner is shown the scope and the log; every other persona gets `restricted`, the same
 * value whatever the bodies hold. `log` null: the log could not be read (live), shown as such, never as empty.
 */
export function accessViewFor(persona: Persona, log: unknown, scope: unknown, now: Date): AccessView {
  if (persona !== 'owner') return { kind: 'restricted' };
  return { kind: 'owner', scope: parseReadScope(scope, now), log: log === null ? null : parseAccessLog(log) };
}

/**
 * LI-A06 (BACK-132): a GitHub grant's latest read in the LI-A04 trust words, through the live strip's own rule (rowTrust) applied
 * to the row's triad, which follows the Portfolio's authority rule: so Access never names one read differently from the strip and
 * the Portfolio. A failed read (any state but ok, other than never read) is unavailable; the route carries no failure reason, so a
 * refused read (denied) is "Read failed" and any other failure says no more than Unknown, never a guessed word.
 * null for a revoked grant (no read to name) and for any other provider, which the strip does not read (it says "Not connected").
 */
export function scopeTrust(r: Pick<ScopeRow, 'provider' | 'state' | 'triad'>): ReturnType<typeof rowTrust> | null {
  if (r.provider !== 'github' || r.state === null || r.triad === null) return null;
  if (r.triad.connectivity === 'unavailable') return rowTrust({ status: 'unavailable', failure: r.state === 'denied' ? 'denied' : null });
  return rowTrust({ status: r.triad.freshness, failure: null });
}
