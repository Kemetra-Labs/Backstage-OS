// BACK-204 H0: the Deployment Registry view model. Reads a committed synthetic fixture shaped like the release ledgers the deploy
// workflow writes (.github/workflows/deploy-kawalys.yml: planned ledger, plan ledger, live ledger), plus an optional "host read" of
// the digests the host reports it runs. No request is made. A body that does not match the contract is refused whole, never guessed.
//
// Authority rules (discovery brief, section 4): a merge, green CI, a planned ledger or a dry run never means deployed. A release is
// "deployed" only when its live ledger says so. Whether the host runs a release is a separate fact: not read unless a host read
// exists, stale when that read is older than the TTL, and never healthy (this screen claims no health at all).
import { READ_TTL_SECONDS } from './accessView';

export const DEPLOY_OUTCOMES = ['deployed', 'failed', 'in_doubt', 'rolled_back', 'owner_decision', 'refused'] as const;
export type DeployOutcome = (typeof DEPLOY_OUTCOMES)[number];
/** The registry state of one release: a live outcome, or `none` when no live ledger exists (merge, CI, planned and dry run all land here). */
export type ReleaseState = DeployOutcome | 'none';
/** What the host says it runs, against this release's ledger digests. */
export type HostCheck = 'not_read' | 'stale' | 'matches' | 'differs';
export const MIGRATION_CLASSES = ['additive', 'risky'] as const;
export type MigrationClass = (typeof MIGRATION_CLASSES)[number];

export interface Digests { readonly bff: string; readonly web: string }
export interface DeploymentRow {
  readonly releaseSha: string;
  readonly pr: string;
  readonly state: ReleaseState;
  /** Planned ledger: how the preflight ran. null when no planned ledger exists. */
  readonly plan: { readonly mode: 'deploy' | 'dry-run'; readonly environmentGate: 'reviewed' | 'unverified'; readonly at: string } | null;
  /** The digests the ledger recorded (live ledger first, else planned); null when none were recorded. */
  readonly images: Digests | null;
  readonly liveAt: string | null;
  readonly restorePoint: { readonly time: string; readonly lsn: string } | null;
  readonly migratedCount: number | null;
  /** The higher class of the pending migrations, `none` when the plan lists none, null when no plan ledger exists (unknown). */
  readonly migrationClass: MigrationClass | 'none' | null;
  readonly host: HostCheck;
  readonly hostReadAt: string | null;
}
export type DeploymentsView =
  | { readonly kind: 'ok'; readonly environment: string; readonly rows: readonly DeploymentRow[]; readonly lastDeployed: DeploymentRow | null }
  | { readonly kind: 'invalid' };

type Rec = Record<string, unknown>;
class Invalid extends Error {}
const isRec = (v: unknown): v is Rec => typeof v === 'object' && v !== null && !Array.isArray(v);
const need = (ok: boolean): void => {
  if (!ok) throw new Invalid();
};
const rec = (v: unknown): Rec => { need(isRec(v)); return v as Rec; };
const str = (v: unknown): string => { need(typeof v === 'string' && v.length > 0 && v.length <= 200); return v as string; };
const arr = (v: unknown): unknown[] => { need(Array.isArray(v)); return v as unknown[]; };
const oneOf = <T extends string>(list: readonly T[], v: unknown): T => { need(typeof v === 'string' && (list as readonly string[]).includes(v)); return v as T; };
const time = (v: unknown): string => { const s = str(v); need(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}Z$/.test(s) && !Number.isNaN(Date.parse(s))); return s; };
const sha = (v: unknown): string => { const s = str(v); need(/^[0-9a-f]{40}$/.test(s)); return s; };
const digest = (v: unknown): string => { const s = str(v); need(/^sha256:[0-9a-f]{64}$/.test(s)); return s; };
const digests = (v: unknown): Digests => { const r = rec(v); return { bff: digest(r.bff), web: digest(r.web) }; };
const orNull = <T>(v: unknown, f: (x: unknown) => T): T | null => (v === null || v === undefined ? null : f(v));

/** Compared with the live ledger's digests only: a planned ledger records what was intended, so with no live ledger the host is not read. */
function hostCheck(host: { readonly readAt: string; readonly images: Digests } | null, images: Digests | null, now: Date): { check: HostCheck; at: string | null } {
  if (host === null || images === null) return { check: 'not_read', at: null };
  // A read older than the TTL, or from the future, says nothing current: stale, never a match.
  const ageSeconds = (now.getTime() - Date.parse(host.readAt)) / 1000;
  if (ageSeconds < 0 || ageSeconds > READ_TTL_SECONDS) return { check: 'stale', at: host.readAt };
  return { check: host.images.bff === images.bff && host.images.web === images.web ? 'matches' : 'differs', at: host.readAt };
}

function row(v: unknown, now: Date): DeploymentRow {
  const r = rec(v);
  const planned = orNull(r.planned, (p) => {
    const x = rec(p);
    return {
      mode: oneOf(['deploy', 'dry-run'] as const, x.mode), at: time(x.generatedAt), environmentGate: oneOf(['reviewed', 'unverified'] as const, x.environmentGate),
      images: digests(x.images),
    };
  });
  const plan = orNull(r.plan, (p) => arr(rec(p).pendingMigrations).map((m) => oneOf(MIGRATION_CLASSES, rec(m).class)));
  const live = orNull(r.live, (l) => {
    const x = rec(l);
    const rp = orNull(x.restorePoint, (q) => ({ time: time(rec(q).time), lsn: str(rec(q).lsn) }));
    const count = orNull(x.migratedCount, (n) => { need(Number.isInteger(n) && (n as number) >= 0); return n as number; });
    return { at: time(x.generatedAt), outcome: oneOf(DEPLOY_OUTCOMES, x.outcome), images: digests(x.images), restorePoint: rp, migratedCount: count };
  });
  const host = orNull(r.host, (h) => ({ readAt: time(rec(h).readAt), images: digests(rec(h).images) }));
  const images = live?.images ?? planned?.images ?? null;
  const h = hostCheck(host, live?.images ?? null, now);
  return {
    releaseSha: sha(r.releaseSha),
    pr: str(r.pr),
    state: live?.outcome ?? 'none',
    plan: planned ? { mode: planned.mode, environmentGate: planned.environmentGate, at: planned.at } : null,
    images,
    liveAt: live?.at ?? null,
    restorePoint: live?.restorePoint ?? null,
    migratedCount: live?.migratedCount ?? null,
    migrationClass: plan === null ? null : plan.includes('risky') ? 'risky' : plan.length > 0 ? 'additive' : 'none',
    host: h.check,
    hostReadAt: h.at,
  };
}

/** Parses the registry body. Newest release first (by live ledger time, then planned time; releases with neither keep file order after). */
export function readDeployments(body: unknown, now: Date): DeploymentsView {
  try {
    const b = rec(body);
    need(b.schemaVersion === 1);
    const rows = arr(b.releases).map((r) => row(r, now));
    need(new Set(rows.map((r) => r.releaseSha)).size === rows.length);
    const stamp = (r: DeploymentRow): number => Date.parse(r.liveAt ?? r.plan?.at ?? '') || 0;
    const sorted = [...rows].sort((a, c) => stamp(c) - stamp(a));
    // The last recorded deploy is a ledger fact. It is not a claim about what the host runs now: that is the host check.
    const lastDeployed = sorted.find((r) => r.state === 'deployed') ?? null;
    return { kind: 'ok', environment: str(b.environment), rows: sorted, lastDeployed };
  } catch (e) {
    if (e instanceof Invalid) return { kind: 'invalid' };
    throw e;
  }
}
