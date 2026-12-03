// Portfolio reads (BACK-49 slice 2). A thin fetch; the states are derived in portfolio.model.ts.
// Runs in the workspace context (forced RLS). A project is visible only through a source the
// reader holds an active grant on, and only granted sources are listed or counted, so the
// portfolio never reveals that a project or source exists to a reader without a grant.
// Kawalys-owned BUILD on the BACK-55 evidence store; no schema change. GitHub sources only (BACK-99).
import type pg from 'pg';
import { insertEvidenceReads, type ReadLog } from '../audit/evidence-read-log';
import { runWithWorkspaceContext } from '../db/workspace-context';
import { UUID } from '../evidence/evidence.types';
import { PROJECT_VISIBLE } from '../evidence/visibility';
import { summarizeProject, summarizeSource, type BatchRow, type ProjectSummary } from './portfolio.model';
import { identityView, NO_CURATED_MAP, type CuratedProductMap, type PortfolioSourceRow } from './product-map-file';
import type { VisibleMap } from './product-map';

/** At most this many projects, ordered by key; the list says when it was cut (`capped`). Documented in server/README.md. */
export const PROJECT_LIMIT = 100;

/** $1 holds an active grant on source `alias`. */
const GRANTED = (alias: string) =>
  `EXISTS (SELECT 1 FROM source_grants g WHERE g.source_id = ${alias}.id AND g.user_id = $1 AND g.revoked_at IS NULL)`;

/**
 * The portfolio read model is GitHub-repository-shaped (one repository read, pull requests, issues).
 * Jira and Confluence sources (BACK-99) have no repository read, so the portfolio would show them as
 * never read and drag their project to `unknown`. It lists and counts only GitHub sources, and a project
 * appears only through a granted GitHub source, so it never takes a slot of PROJECT_LIMIT with nothing to
 * show. Investigations and evidence keep the provider-neutral PROJECT_VISIBLE rule.
 */
export const PORTFOLIO_PROVIDER = 'github';

/** The row shape is defined once, beside the identity join that also reads it. */
type SourceRow = PortfolioSourceRow;

interface EvidenceRow {
  id: string;
  source_id: string;
  state: BatchRow['state'];
  source_ref: string;
  observed_at: Date;
  payload: Record<string, unknown>;
}

// The latest read of a source is the newest ingest batch (one transaction, one database-set
// received_at) that holds a repository-level record. Newer rows of another kind for the same
// source (a later Correlation, for example) never hide the read.
export const LATEST_READ = `
  WITH latest AS (
    SELECT e.source_id, max(e.received_at) AS at
      FROM evidence e
     WHERE e.source_id = ANY($2::uuid[]) AND e.type = 'Observation'
       AND (e.payload->>'kind' = 'repository'
            OR (e.payload->>'kind' = 'source_status' AND e.payload->>'endpoint' = 'repository'))
     GROUP BY e.source_id)
  SELECT e.id, e.source_id, e.state, e.source_ref, e.observed_at, e.payload
    FROM evidence e
    JOIN latest l ON l.source_id = e.source_id AND e.received_at = l.at
    JOIN sources s ON s.id = e.source_id
   WHERE e.type = 'Observation' AND ${GRANTED('s')}
   ORDER BY e.source_id, e.source_ref, e.id`;

export class PortfolioRepository {
  /** `curated`: the startup-checked curated identity records (LI-A05, BACK-138); none by default. */
  constructor(
    private readonly pool: pg.Pool,
    private readonly curated: CuratedProductMap = NO_CURATED_MAP,
  ) {}

  /** Every visible project (at most PROJECT_LIMIT) with its granted sources; `withItems` adds the latest read's items. */
  async list(workspaceId: string, user: string, options: { projectId?: string; withItems: boolean }, log?: ReadLog): Promise<ProjectSummary[]> {
    return (await this.read(workspaceId, user, options, log)).projects;
  }

  /**
   * The portfolio list: at most PROJECT_LIMIT visible projects ordered by key, and `capped`, true exactly when more
   * visible projects exist. Both are computed over projects the reader holds a granted GitHub source on, never over
   * hidden ones, so `capped` reveals nothing about projects the reader cannot see. No total is ever returned.
   */
  listPortfolio(workspaceId: string, user: string): Promise<{ projects: ProjectSummary[]; capped: boolean }> {
    return this.read(workspaceId, user, { withItems: false });
  }

  /**
   * LI-A05: the reader's product identity view over the same rows as the portfolio list (granted GitHub sources only, at most
   * PROJECT_LIMIT projects) plus the curated records. `capped`, as on the list: more visible projects exist than the view holds,
   * so a reader is never shown a cut map as the whole one. Not exposed on a route yet. No evidence is read, so nothing is logged.
   */
  identity(workspaceId: string, user: string): Promise<{ view: VisibleMap; capped: boolean }> {
    return runWithWorkspaceContext(this.pool, workspaceId, async (c) => {
      const { sources, capped } = await visibleSources(c, user, null);
      return { view: identityView(workspaceId, sources, this.curated), capped };
    });
  }

  private async read(
    workspaceId: string,
    user: string,
    options: { projectId?: string; withItems: boolean },
    log?: ReadLog,
  ): Promise<{ projects: ProjectSummary[]; capped: boolean }> {
    if (options.projectId !== undefined && !UUID.test(options.projectId)) return { projects: [], capped: false };
    return runWithWorkspaceContext(this.pool, workspaceId, async (c) => {
      const { sources, capped } = await visibleSources(c, user, options.projectId ?? null);
      if (sources.length === 0) return { projects: [], capped: false };
      const { rows: evidence } = await c.query<EvidenceRow>(LATEST_READ, [user, sources.map((s) => s.source_id)]);
      const projects = assemble(sources, evidence, options.withItems);
      // BACK-183: the items returned are evidence a person is shown; logged in this transaction (fail closed).
      if (log) await insertEvidenceReads(c, workspaceId, user, projects.flatMap((p) => p.sources.flatMap((s) => s.items.flatMap((i) => [i.evidenceId, ...(i.checks ? [i.checks.evidenceId] : []), ...(i.reviews ? [i.reviews.evidenceId] : [])]))), log);
      return { projects, capped };
    });
  }
}

/** The visible projects (at most PROJECT_LIMIT, by key) and their granted GitHub sources; `capped` when more visible projects exist. */
async function visibleSources(c: pg.PoolClient, user: string, projectId: string | null): Promise<{ sources: SourceRow[]; capped: boolean }> {
  // One more than the limit is read, to learn whether the list was cut; the extra project is dropped below.
  const { rows: read } = await c.query<SourceRow>(
    `WITH visible AS (
       SELECT p.id, p.key, p.name FROM projects p
        WHERE ($2::uuid IS NULL OR p.id = $2)
          AND ${PROJECT_VISIBLE('p.id')}
          AND EXISTS (SELECT 1 FROM sources ps WHERE ps.project_id = p.id AND ps.provider = '${PORTFOLIO_PROVIDER}' AND ${GRANTED('ps')})
        ORDER BY p.key LIMIT ${PROJECT_LIMIT + 1})
     SELECT v.id AS project_id, v.key AS project_key, v.name AS project_name,
            s.id AS source_id, s.provider, s.external_ref
       FROM visible v JOIN sources s ON s.project_id = v.id
      WHERE s.provider = '${PORTFOLIO_PROVIDER}' AND ${GRANTED('s')}
      ORDER BY v.key, s.external_ref, s.id`,
    [user, projectId],
  );
  const projectIds = [...new Set(read.map((r) => r.project_id))];
  const capped = projectIds.length > PROJECT_LIMIT;
  const kept = new Set(projectIds.slice(0, PROJECT_LIMIT));
  const sources = capped ? read.filter((r) => kept.has(r.project_id)) : read;
  return { sources, capped };
}

function assemble(sources: readonly SourceRow[], evidence: readonly EvidenceRow[], withItems: boolean): ProjectSummary[] {
  const batches = new Map<string, BatchRow[]>();
  for (const e of evidence) {
    const batch = batches.get(e.source_id) ?? [];
    batch.push({ id: e.id, state: e.state, sourceRef: e.source_ref, observedAt: e.observed_at.toISOString(), payload: e.payload });
    batches.set(e.source_id, batch);
  }
  const projects = new Map<string, { ref: { id: string; key: string; name: string }; sources: ReturnType<typeof summarizeSource>[] }>();
  for (const s of sources) {
    const entry = projects.get(s.project_id) ?? { ref: { id: s.project_id, key: s.project_key, name: s.project_name }, sources: [] };
    const summary = summarizeSource({ id: s.source_id, provider: s.provider, externalRef: s.external_ref }, batches.get(s.source_id) ?? []);
    entry.sources.push(withItems ? summary : { ...summary, items: [] });
    projects.set(s.project_id, entry);
  }
  return [...projects.values()].map((p) => summarizeProject(p.ref, p.sources));
}
