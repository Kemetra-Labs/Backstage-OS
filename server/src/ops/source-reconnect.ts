// Operator command (BACK-228): restore the bound owner's revoked grant on ONE source, after a fresh owner sign-in.
//   1. The owner signs in on the pilot (/sign-in, magic link): that creates a new session.
//   2. Within 5 minutes:  node dist/ops/source-reconnect.js <source id>   (in the running bff: docker exec)
// The source id is the one `source-connect` printed and `source-disconnect` revoked. It goes through
// EvidenceRepository.reconnectSource, the only way back the BACK-131 lifecycle defines: the Reauthorization comes from
// the sign-in time of the owner's newest active session, read from the auth database by newestSessionReauthorization
// (the mint stays in source-approval.ts); reconnectSource re-checks freshness (at most 5 minutes) on its own clock, the
// approved set and the owner's earlier grant under the project lock, appends a new grant and audits `source.reconnected`.
// There is no flag that skips any of this. Sibling of source-connect and source-disconnect: actor and workspace from
// owner_binding, the app pool, no HTTP route. It prints the reconnected id only, never a session value.
import { basename } from 'node:path';
import type pg from 'pg';
import { WorkspaceResolver } from '../auth/workspace-resolver';
import { ConfigError, loadDatabaseConfig } from '../config/database-config';
import { openDatabase } from '../db/open-database';
import { ownerRefreshActor } from '../connectors/github/github.wiring';
import type { RefreshActor } from '../connectors/github/github.scheduler';
import { EvidenceRepository } from '../evidence/evidence.repository';
import { NotVisibleError } from '../evidence/evidence.types';
import { configuredApprovalPolicy, newestSessionReauthorization } from '../evidence/source-approval';

/** A refusal with a fixed, operator-readable message: it never echoes an argument, a session or an environment value. */
export class ReconnectRefusedError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'ReconnectRefusedError';
  }
}

export const NO_FRESH_SIGN_IN = 'no owner sign-in within the last 5 minutes: sign in on the pilot, then run this again';
export const NOT_RECONNECTABLE = 'the source cannot be reconnected: unknown, not approved for its project, or never held by the owner';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

/** Exactly one argument, a source id (UUID, any case). Anything else is refused before the database is opened. */
export function reconnectSourceIdArgument(args: readonly string[]): string {
  const id = args.length === 1 ? args[0]!.trim().toLowerCase() : '';
  if (!UUID.test(id)) throw new ReconnectRefusedError('usage: node dist/ops/source-reconnect.js <source id printed by source-connect>');
  return id;
}

export interface ReconnectDeps {
  readonly repo: EvidenceRepository;
  readonly authPool: pg.Pool;
  readonly target: RefreshActor;
  readonly sourceId: string;
}

/**
 * Reconnects the owner's revoked grant. The early freshness check only picks the operator message; reconnectSource
 * decides. An active grant is a no-op (the id is returned, nothing is written).
 */
export async function reconnectOwnedSource({ repo, authPool, target, sourceId }: ReconnectDeps): Promise<string> {
  const reauth = await newestSessionReauthorization(authPool, target.actor);
  if (reauth === null || !reauth.isFreshAt(Date.now())) throw new ReconnectRefusedError(NO_FRESH_SIGN_IN);
  try {
    return await repo.reconnectSource(target.workspaceId, target.actor, sourceId, reauth);
  } catch (err) {
    if (!(err instanceof NotVisibleError)) throw err;
    // The sign-in may have aged past 5 minutes while this ran; say so rather than blaming the source.
    throw new ReconnectRefusedError(reauth.isFreshAt(Date.now()) ? NOT_RECONNECTABLE : NO_FRESH_SIGN_IN);
  }
}

async function main(): Promise<void> {
  const sourceId = reconnectSourceIdArgument(process.argv.slice(2));
  const config = loadDatabaseConfig(process.env);
  if (config === null) throw new ConfigError('KAWALYS_DATABASE_URL_APP and KAWALYS_DATABASE_URL_AUTH are required');
  const database = await openDatabase(config);
  try {
    const target = await ownerRefreshActor(database.authPool, new WorkspaceResolver(database.appPool, database.authPool));
    if (target === null) throw new ReconnectRefusedError('no owner is bound yet: the owner must sign in once first');
    // Unlike disconnect, reconnect re-checks approval: a source withdrawn from KAWALYS_APPROVED_SOURCES stays refused.
    const repo = new EvidenceRepository(database.appPool, configuredApprovalPolicy(process.env));
    console.log(`${await reconnectOwnedSource({ repo, authPool: database.authPool, target, sourceId })} reconnected`);
  } finally {
    await database.close();
  }
}

// Run only as a command (node dist/ops/source-reconnect.js), never when a test imports this file.
if (basename(process.argv[1] ?? '') === 'source-reconnect.js') {
  main().catch((err: unknown) => {
    // Fixed messages from this tool and ConfigError (variable names only) are safe to print; nothing else is.
    const safe = err instanceof ReconnectRefusedError || err instanceof ConfigError;
    console.error(`source-reconnect: ${safe ? (err as Error).message : 'failed'}`);
    process.exitCode = 1;
  });
}
