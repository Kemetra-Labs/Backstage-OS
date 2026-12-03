// Operator command (BACK-52 activation, checklist G0.4 / proof A3 b): revoke the bound owner's grant on ONE source.
//   node dist/ops/source-disconnect.js <source id>
// The source id is the one `source-connect` printed. It goes through EvidenceRepository.disconnectSource, the same
// revoke the BACK-131 lifecycle defines: an audited `source.disconnected` row, effective on the next read, and the
// refresh runner then refuses that source before it builds a transport (zero GitHub calls). Sibling of source-connect:
// actor and workspace from owner_binding, the app pool, no HTTP route. It prints the revoked id only.
// source-connect cannot restore a revoked grant. The way back is source-reconnect (BACK-228), after an owner sign-in
// within the last 5 minutes (BACK-131 Reauthorization). Runbook: docs/planning/BACK-228/revoke-reconnect-runbook.md.
import { basename } from 'node:path';
import { WorkspaceResolver } from '../auth/workspace-resolver';
import { ConfigError, loadDatabaseConfig } from '../config/database-config';
import { openDatabase } from '../db/open-database';
import { ownerRefreshActor } from '../connectors/github/github.wiring';
import type { RefreshActor } from '../connectors/github/github.scheduler';
import { EvidenceRepository } from '../evidence/evidence.repository';
import { NotVisibleError } from '../evidence/evidence.types';
import { configuredApprovalPolicy } from '../evidence/source-approval';

/** A refusal with a fixed, operator-readable message: it never echoes an argument or a value from the environment. */
export class DisconnectRefusedError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'DisconnectRefusedError';
  }
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

/** Exactly one argument, a source id (UUID, any case). Anything else is refused before the database is opened. */
export function sourceIdArgument(args: readonly string[]): string {
  const id = args.length === 1 ? args[0]!.trim().toLowerCase() : '';
  if (!UUID.test(id)) throw new DisconnectRefusedError('usage: node dist/ops/source-disconnect.js <source id printed by source-connect>');
  return id;
}

export interface DisconnectDeps {
  readonly repo: EvidenceRepository;
  readonly target: RefreshActor;
  readonly sourceId: string;
}

/** Revokes the owner's active grant on the source. Unknown, not visible or already revoked: a fixed refusal. */
export async function disconnectOwnedSource({ repo, target, sourceId }: DisconnectDeps): Promise<void> {
  try {
    await repo.disconnectSource(target.workspaceId, target.actor, sourceId);
  } catch (err) {
    if (err instanceof NotVisibleError) throw new DisconnectRefusedError('no active grant of the owner on that source (unknown, or already revoked)');
    throw err;
  }
}

async function main(): Promise<void> {
  const sourceId = sourceIdArgument(process.argv.slice(2));
  const config = loadDatabaseConfig(process.env);
  if (config === null) throw new ConfigError('KAWALYS_DATABASE_URL_APP and KAWALYS_DATABASE_URL_AUTH are required');
  const database = await openDatabase(config);
  try {
    const target = await ownerRefreshActor(database.authPool, new WorkspaceResolver(database.appPool, database.authPool));
    if (target === null) throw new DisconnectRefusedError('no owner is bound yet: the owner must sign in once first');
    // The policy is only consulted on connect paths, so an empty one is passed: a typo in KAWALYS_APPROVED_SOURCES must
    // never block an emergency revoke. Disconnect revokes whatever the owner holds.
    const repo = new EvidenceRepository(database.appPool, configuredApprovalPolicy({}));
    await disconnectOwnedSource({ repo, target, sourceId });
    console.log(`${sourceId} revoked`);
  } finally {
    await database.close();
  }
}

// Run only as a command (node dist/ops/source-disconnect.js), never when a test imports this file.
if (basename(process.argv[1] ?? '') === 'source-disconnect.js') {
  main().catch((err: unknown) => {
    // Fixed messages from this tool and ConfigError (variable names only) are safe to print; nothing else is.
    const safe = err instanceof DisconnectRefusedError || err instanceof ConfigError;
    console.error(`source-disconnect: ${safe ? (err as Error).message : 'failed'}`);
    process.exitCode = 1;
  });
}
