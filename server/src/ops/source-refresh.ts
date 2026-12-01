// Operator command (BACK-52 activation, checklist step 4.3): ONE manual GitHub refresh, now.
//   node dist/ops/source-refresh.js
// The scheduler's first tick comes one full interval (15 minutes or more) after the BFF starts; this lets the owner run a
// single pass instead of waiting. It is not the scheduler and changes nothing about it (decision S): no timer, no
// KAWALYS_GITHUB_REFRESH_MINUTES needed, one pass and exit. Each GitHub source of the bound owner's workspace goes
// through the same guarded runner (refreshSource): approval with a pinned id and an active grant are checked before any
// call and before every request, so a revoked or unapproved source is refused with zero GitHub calls.
// An overlap with a scheduled tick (two processes, each minting its own token) is not tested; the checklist says to run it
// clear of a tick or with the interval unset.
// Output: one line per source, `<source id> <status>[ <count>]` or `<source id> failed (<error class>)`; only `failed` sets
// exit 1. Never a message, a token or a key. No HTTP route does this.
import { basename } from 'node:path';
import { WorkspaceResolver } from '../auth/workspace-resolver';
import { ConfigError, loadDatabaseConfig } from '../config/database-config';
import { loadGithubAppConfig, type GithubAppConfig } from '../config/github-app';
import { openDatabase } from '../db/open-database';
import { refreshSource, type GitHubTarget, type RefreshResult } from '../connectors/github/github.runner';
import type { RefreshActor } from '../connectors/github/github.scheduler';
import type { GitHubReadTransport } from '../connectors/github/github.transport';
import { githubTransportFactory, globalFetch, ownerRefreshActor } from '../connectors/github/github.wiring';
import { EvidenceRepository } from '../evidence/evidence.repository';
import { configuredApprovalPolicy, type SourceApprovalPolicy } from '../evidence/source-approval';

/** A refusal with a fixed, operator-readable message (no value from the environment). */
export class RefreshRefusedError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'RefreshRefusedError';
  }
}

type Env = Readonly<Record<string, string | undefined>>;

/** The GitHub App settings, required here. None set: a fixed refusal. A partial or malformed set: ConfigError, as at startup. */
export function githubAppForRefresh(env: Env): GithubAppConfig {
  const config = loadGithubAppConfig(env);
  if (config === null) {
    throw new RefreshRefusedError('GitHub App configuration is missing (KAWALYS_GITHUB_APP_ID, KAWALYS_GITHUB_INSTALLATION_ID, KAWALYS_GITHUB_APP_PRIVATE_KEY)');
  }
  return config;
}

export type RefreshOutcome = RefreshResult | { readonly status: 'failed'; readonly error: string };

export interface RefreshLine {
  readonly sourceId: string;
  readonly outcome: RefreshOutcome;
}

export interface RefreshOnceDeps {
  readonly repo: EvidenceRepository;
  readonly policy: SourceApprovalPolicy;
  readonly target: RefreshActor;
  readonly makeTransport: (target: GitHubTarget) => GitHubReadTransport;
  readonly now: () => Date;
  /** BACK-204: deployment environments to observe; absent or empty reads none. */
  readonly deploymentEnvironments?: readonly string[];
}

/** The error class name when it is a plain identifier, else 'unknown': never the message, which could carry a secret. */
function errorName(err: unknown): string {
  return err instanceof Error && /^\w{1,64}$/.test(err.constructor.name) ? err.constructor.name : 'unknown';
}

/** One pass over the workspace's GitHub sources, oldest first, each through the guarded runner. A throw fails that source only. */
export async function refreshGithubSourcesOnce(deps: RefreshOnceDeps): Promise<RefreshLine[]> {
  const { repo, policy, target, makeTransport, now } = deps;
  const deploymentEnvironments = deps.deploymentEnvironments ?? [];
  const lines: RefreshLine[] = [];
  for (const { sourceId } of await repo.githubSourcesForRefresh(target.workspaceId)) {
    try {
      const outcome = await refreshSource({ repo, policy, workspaceId: target.workspaceId, actor: target.actor, sourceId, makeTransport, now, deploymentEnvironments });
      lines.push({ sourceId, outcome });
    } catch (err) {
      lines.push({ sourceId, outcome: { status: 'failed', error: errorName(err) } });
    }
  }
  return lines;
}

export function formatRefreshLine({ sourceId, outcome }: RefreshLine): string {
  if (outcome.status === 'ingested') return `${sourceId} ingested ${outcome.count}`;
  if (outcome.status === 'failed') return `${sourceId} failed (${outcome.error})`;
  return `${sourceId} ${outcome.status}`;
}

async function main(): Promise<void> {
  // Configuration first: a malformed approval list or App setting stops here, before the database is opened.
  const policy = configuredApprovalPolicy(process.env);
  const app = githubAppForRefresh(process.env);
  const config = loadDatabaseConfig(process.env);
  if (config === null) throw new ConfigError('KAWALYS_DATABASE_URL_APP and KAWALYS_DATABASE_URL_AUTH are required');
  const database = await openDatabase(config);
  try {
    const target = await ownerRefreshActor(database.authPool, new WorkspaceResolver(database.appPool, database.authPool));
    if (target === null) throw new RefreshRefusedError('no owner is bound yet: the owner must sign in once first');
    const repo = new EvidenceRepository(database.appPool, policy);
    const lines = await refreshGithubSourcesOnce({ repo, policy, target, makeTransport: githubTransportFactory(app, globalFetch), now: () => new Date(), deploymentEnvironments: app.deploymentEnvironments });
    if (lines.length === 0) console.log('no github source is connected');
    for (const line of lines) console.log(formatRefreshLine(line));
    if (lines.some((l) => l.outcome.status === 'failed')) process.exitCode = 1;
  } finally {
    await database.close();
  }
}

// Run only as a command (node dist/ops/source-refresh.js), never when a test imports this file.
if (basename(process.argv[1] ?? '') === 'source-refresh.js') {
  main().catch((err: unknown) => {
    // Fixed messages from this tool and ConfigError (variable names only) are safe to print; nothing else is.
    const safe = err instanceof RefreshRefusedError || err instanceof ConfigError;
    console.error(`source-refresh: ${safe ? (err as Error).message : 'failed'}`);
    process.exitCode = 1;
  });
}
