// Approved source identities and explicit reauthorization (BACK-131, Blueprint SEC-01). Kawalys-owned BUILD.
//
// KAWALYS_APPROVED_SOURCES (server configuration, public repository names only, no secret) is a comma-separated
// list of `<project-key>=<provider>:<owner>/<repo>`, for example
//   retail-tower=github:kemetra-labs/backstage-os
// A GitHub entry may pin the immutable numeric repository id: `retail-tower=github:kemetra-labs/backstage-os#123456`
// (BACK-52 Q; optional so a name-only entry keeps working, but the refresh runner needs it). The id is never part of
// identity matching: connect and reconnect compare provider and reference only.
// A project key may appear several times: the policy returns a SET of approved identities per project key.
// `connectSource` creates a source only for an identity in that set; with the variable unset or empty nothing is
// approved and every connect is refused (fail-closed). A malformed entry throws a ConfigError at startup and is
// never ignored; the error names the variable and never echoes the value. References are lower-cased.
import type pg from 'pg';
import { ConfigError } from '../config/database-config';
import { REPO_REF } from '../connectors/github/github.observer';
import { SOURCE_PROVIDERS, type SourceProvider } from './evidence.types';

const NAME = 'KAWALYS_APPROVED_SOURCES';
const PROJECT_KEY = /^[a-z0-9][a-z0-9-]{0,62}$/; // the CHECK on projects.key (migrations/0003)
/** A positive integer without leading zeros that fits a safe integer. */
const REPOSITORY_ID = /^[1-9]\d{0,15}$/;
const OTHER_REF = /^[a-z0-9][a-z0-9._/-]{0,298}$/;

/** One external source. `externalRef` is already trimmed and lower-case, as stored in sources.external_ref. */
export interface SourceIdentity {
  readonly provider: SourceProvider;
  readonly externalRef: string;
  /** Pinned GitHub repository id, when the entry carries one (`#<id>`). Absent otherwise. */
  readonly repositoryId?: number;
}

export interface SourceApprovalPolicy {
  /** The identities that may be bound to the project with this key (empty: none). */
  approvedIdentities(projectKey: string): readonly SourceIdentity[];
}

/** How recent the actor's sign-in must be for a reconnect: the owner signs in again, then reconnects. */
export const REAUTH_MAX_AGE_MS = 5 * 60 * 1000;

/** Instances made by `fromSessionIssuedAt`, and nothing else: a lookalike (plain object, prototype trick) is not in it. */
const genuine = new WeakSet<object>();

/**
 * Proof that the actor signed in recently, built from the sign-in time of their current session. It is a class
 * with a private constructor, frozen, and tracked in a module-private set, so neither a boolean nor a lookalike
 * object nor a mutated copy can stand in for it, and no caller can switch the freshness rule off. The repository
 * reads the clock itself: no call takes a time.
 */
export class Reauthorization {
  private constructor(readonly issuedAtMs: number) {
    Object.freeze(this);
  }

  static fromSessionIssuedAt(issuedAtMs: number): Reauthorization {
    if (!Number.isFinite(issuedAtMs)) throw new TypeError('reauthorization needs a finite session issue time');
    const made = new Reauthorization(issuedAtMs);
    genuine.add(made);
    return made;
  }

  /** True only for an instance created by `fromSessionIssuedAt` in this process. */
  static isGenuine(value: unknown): value is Reauthorization {
    return typeof value === 'object' && value !== null && genuine.has(value);
  }

  /** Within [0, REAUTH_MAX_AGE_MS] of `nowMs`; an issue time in the future is refused. */
  isFreshAt(nowMs: number): boolean {
    const age = nowMs - this.issuedAtMs;
    return age >= 0 && age <= REAUTH_MAX_AGE_MS;
  }
}

/**
 * BACK-228: the Reauthorization for an operator reconnect, from the sign-in time of `userId`'s NEWEST ACTIVE session
 * (not revoked, not past its absolute expiry), read here from the auth database. `sessions.created_at` is set by the
 * database default and no role may insert it (migrations/0002), so it is the real sign-in time. Null when the user
 * has no active session. Freshness is NOT decided here: reconnectSource checks it against its own clock, twice.
 * It lives next to the mint so a caller never handles a time it could choose.
 */
export async function newestSessionReauthorization(authPool: pg.Pool, userId: string): Promise<Reauthorization | null> {
  const { rows } = await authPool.query<{ created_at: Date }>(
    `SELECT created_at FROM sessions WHERE user_id = $1 AND revoked_at IS NULL AND absolute_expires_at > now()
     ORDER BY created_at DESC LIMIT 1`,
    [userId],
  );
  return rows[0] ? Reauthorization.fromSessionIssuedAt(rows[0].created_at.getTime()) : null;
}

function invalid(): ConfigError {
  return new ConfigError(`${NAME} must be a comma-separated list of <project-key>=<provider>:<owner>/<repo>[#<repository id>]`);
}

function parseEntry(entry: string): [string, SourceIdentity] {
  const eq = entry.indexOf('=');
  if (eq < 0) throw invalid();
  const key = entry.slice(0, eq).trim();
  const target = entry.slice(eq + 1).trim();
  const colon = target.indexOf(':');
  if (!PROJECT_KEY.test(key) || colon < 0) throw invalid();
  const provider = target.slice(0, colon).trim();
  let externalRef = target.slice(colon + 1).trim().toLowerCase();
  if (!(SOURCE_PROVIDERS as readonly string[]).includes(provider)) throw invalid();
  let repositoryId: number | undefined;
  if (externalRef.includes('#')) {
    // Only a GitHub entry carries an id, and only as one `#<positive integer>` suffix.
    const hash = externalRef.indexOf('#');
    const idText = externalRef.slice(hash + 1);
    if (provider !== 'github' || !REPOSITORY_ID.test(idText) || !Number.isSafeInteger(Number(idText))) throw invalid();
    repositoryId = Number(idText);
    externalRef = externalRef.slice(0, hash);
  }
  if (!(provider === 'github' ? REPO_REF : OTHER_REF).test(externalRef)) throw invalid();
  return [key, { provider: provider as SourceProvider, externalRef, ...(repositoryId === undefined ? {} : { repositoryId }) }];
}

/** One set of identities per project key. The same identity listed twice merges: two different ids contradict (ConfigError), an id fills a missing one. */
function mergeByKey(entries: readonly [string, SourceIdentity][]): Map<string, SourceIdentity[]> {
  const byKey = new Map<string, SourceIdentity[]>();
  for (const [key, id] of entries) {
    const set = byKey.get(key) ?? [];
    const at = set.findIndex((s) => s.provider === id.provider && s.externalRef === id.externalRef);
    if (at < 0) set.push(id);
    else {
      const known = set[at]!;
      // The same identity listed twice: two different ids contradict each other; an id fills in a missing one.
      if (known.repositoryId !== undefined && id.repositoryId !== undefined && known.repositoryId !== id.repositoryId) throw invalid();
      if (known.repositoryId === undefined && id.repositoryId !== undefined) set[at] = id;
    }
    byKey.set(key, set);
  }
  return byKey;
}

function fromEntries(entries: readonly [string, SourceIdentity][]): SourceApprovalPolicy {
  const byKey = mergeByKey(entries);
  return { approvedIdentities: (projectKey) => byKey.get(projectKey) ?? [] };
}

/** One configured entry: the project key it is approved for and the identity. */
export interface ApprovedEntry {
  readonly projectKey: string;
  readonly identity: SourceIdentity;
}

function parsedEntries(env: Readonly<Record<string, string | undefined>>): [string, SourceIdentity][] {
  const raw = (env[NAME] ?? '').trim();
  return raw === '' ? [] : raw.split(',').map((e) => parseEntry(e.trim()));
}

/** Every configured entry in order (the operator connect command walks them); malformed throws as in the policy. */
export function approvedSourceEntries(env: Readonly<Record<string, string | undefined>>): ApprovedEntry[] {
  // Merged exactly as the policy merges them, so a duplicate can never hide a pin or contradict one.
  return [...mergeByKey(parsedEntries(env))].flatMap(([projectKey, ids]) => ids.map((identity) => ({ projectKey, identity })));
}

/** Fail-closed: unset or blank approves nothing; any malformed entry throws. */
export function configuredApprovalPolicy(env: Readonly<Record<string, string | undefined>>): SourceApprovalPolicy {
  return fromEntries(parsedEntries(env));
}
