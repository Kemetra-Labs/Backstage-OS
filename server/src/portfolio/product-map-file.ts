// LI-A05 (BACK-138 Q2/Q3, owner decision 2026-12-03): loads the curated identity records from the versioned file
// (curated-product-map.ts) and joins them to the portfolio's own read. No database write, no migration, no new authority.
//
// - Startup, fail closed: the file is parsed strictly (exact keys, typed values, UUID ids, origin 'curated') and each workspace's
//   records go through validateMap (LI-A02). Anything wrong throws a ConfigError before the server listens. The error names the
//   rule and the record id only.
// - Read: the curated records are added to the reader's own visible projects and granted GitHub sources (the portfolio read, so
//   its GitHub-only filter and PROJECT_LIMIT hold), then scopeMap cuts and validates again. A curated record never adds a project
//   or a source to what the reader can see, and records that do not hold together with the live rows give 'unavailable'.
import { ConfigError } from '../config/database-config';
import { UUID } from '../evidence/evidence.types';
import { CURATED_PRODUCT_MAP } from './curated-product-map';
import {
  mappingsFromSchema,
  readerScope,
  scopeMap,
  validateMap,
  type AssociationStatus,
  type CompanyContext,
  type ProductIdentity,
  type ProductMembership,
  type RepositoryMapping,
  type VisibleMap,
} from './product-map';

export const CURATED_MAP_VERSION = 1;
const NAME_MAX = 200;
const BASIS_MAX = 1000;
const STATUSES: readonly AssociationStatus[] = ['verified', 'unresolved', 'ambiguous'];
const DATE = /^\d{4}-\d{2}-\d{2}(T([01]\d|2[0-3]):[0-5]\d(:[0-5]\d(\.\d{1,3})?)?Z)?$/;

export interface CuratedWorkspace {
  readonly company: CompanyContext | null;
  readonly products: readonly ProductIdentity[];
  readonly memberships: readonly ProductMembership[];
  readonly mappings: readonly RepositoryMapping[];
}

export interface CuratedProductMap {
  /** The records of one workspace; a workspace the file does not name has none. */
  forWorkspace(workspaceId: string): CuratedWorkspace;
}

const NONE: CuratedWorkspace = { company: null, products: [], memberships: [], mappings: [] };
export const NO_CURATED_MAP: CuratedProductMap = { forWorkspace: () => NONE };

// ---- Strict parse ------------------------------------------------------------------------------------

const fail = (what: string): never => {
  throw new ConfigError(`curated product map: ${what}`);
};

type Obj = Record<string, unknown>;

/** A plain object with exactly these keys: a misspelt or extra key is an error, never ignored. */
function object(value: unknown, where: string, keys: readonly string[]): Obj {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return fail(`${where} must be an object`);
  const actual = Object.keys(value);
  if (actual.length !== keys.length || !keys.every((k) => Object.hasOwn(value, k))) return fail(`${where} must have exactly the keys ${keys.join(', ')}`);
  return value as Obj;
}

function array(value: unknown, where: string): readonly unknown[] {
  return Array.isArray(value) ? value : fail(`${where} must be an array`);
}

function text(value: unknown, where: string, max: number): string {
  return typeof value === 'string' && value.trim() !== '' && value.length <= max ? value : fail(`${where} must be a non-empty string of at most ${max} characters`);
}

/** A plain string, possibly empty: its rule (key, path) is validateMap's. */
function str(value: unknown, where: string): string {
  return typeof value === 'string' ? value : fail(`${where} must be a string`);
}

function bool(value: unknown, where: string): boolean {
  return typeof value === 'boolean' ? value : fail(`${where} must be true or false`);
}

function isoDate(value: unknown, where: string): string {
  // Date.parse rolls 2026-02-30 over to March 2: the calendar day must round-trip.
  const ok = typeof value === 'string' && DATE.test(value) && !Number.isNaN(Date.parse(value)) && new Date(value).toISOString().slice(0, 10) === value.slice(0, 10);
  return ok ? (value as string) : fail(`${where} must be an ISO date`);
}

/**
 * Curated ids are lower-case UUIDs only. The database returns lower-case uuid text and every lookup is exact, so an upper-case id
 * would pass here and silently match nothing. The `schema:` ids belong to the database adapter and can never be curated.
 */
function uuid(value: unknown, where: string): string {
  return typeof value === 'string' && UUID.test(value) && value === value.toLowerCase() ? value : fail(`${where} must be a lower-case UUID`);
}

const RECORD_KEYS = ['id', 'status', 'provenance', 'supersedes', 'retract'] as const;

function record(o: Obj, where: string, workspaceId: string) {
  const id = uuid(o.id, `${where}.id`);
  const at = `${where} ${id}`;
  const status = STATUSES.find((s) => s === o.status) ?? fail(`${at}: status must be one of ${STATUSES.join(', ')}`);
  const p = object(o.provenance, `${at}: provenance`, ['by', 'at', 'basis']);
  return {
    id,
    workspaceId,
    status,
    provenance: { origin: 'curated' as const, by: text(p.by, `${at}: provenance.by`, NAME_MAX), at: isoDate(p.at, `${at}: provenance.at`), basis: text(p.basis, `${at}: provenance.basis`, BASIS_MAX) },
    supersedes: o.supersedes === null ? null : uuid(o.supersedes, `${at}: supersedes`),
    retract: bool(o.retract, `${at}: retract`),
  };
}

function workspace(value: unknown, index: number): { id: string; records: CuratedWorkspace } {
  const where = `workspaces[${index}]`;
  const w = object(value, where, ['id', 'company', 'products', 'memberships', 'mappings']);
  const id = uuid(w.id, `${where}.id`);
  let company: CompanyContext | null = null;
  if (w.company !== null) {
    const c = object(w.company, `${where}.company`, ['id', 'name']);
    company = { id: uuid(c.id, `${where}.company.id`), name: text(c.name, `${where}.company.name`, NAME_MAX) };
  }
  const products = array(w.products, `${where}.products`).map((v, i) => {
    const p = object(v, `${where}.products[${i}]`, ['id', 'key', 'name']);
    return { id: uuid(p.id, `${where}.products[${i}].id`), workspaceId: id, key: str(p.key, `${where}.products[${i}].key`), name: text(p.name, `${where}.products[${i}].name`, NAME_MAX) };
  });
  const memberships = array(w.memberships, `${where}.memberships`).map((v, i) => {
    const m = object(v, `${where}.memberships[${i}]`, [...RECORD_KEYS, 'productId', 'projectId']);
    return { ...record(m, `${where}.memberships[${i}]`, id), productId: uuid(m.productId, `${where}.memberships[${i}].productId`), projectId: uuid(m.projectId, `${where}.memberships[${i}].projectId`) };
  });
  const mappings = array(w.mappings, `${where}.mappings`).map((v, i) => {
    const m = object(v, `${where}.mappings[${i}]`, [...RECORD_KEYS, 'projectId', 'sourceId', 'path']);
    return {
      ...record(m, `${where}.mappings[${i}]`, id),
      projectId: uuid(m.projectId, `${where}.mappings[${i}].projectId`),
      sourceId: uuid(m.sourceId, `${where}.mappings[${i}].sourceId`),
      path: str(m.path, `${where}.mappings[${i}].path`),
    };
  });
  return { id, records: { company, products, memberships, mappings } };
}

/**
 * The structural rules of LI-A02 over one workspace's records. Projects and sources live in the database, so each referenced id
 * stands in as a placeholder row here: every rule that does not need the live rows (ids, keys, paths, chains, duplicates, case
 * collisions, one product per project) is checked now; the rest is checked on every read by scopeMap, which fails closed.
 */
function structuralIssues(workspaceId: string, records: CuratedWorkspace) {
  const projectIds = [...new Set([...records.memberships, ...records.mappings].map((r) => r.projectId))];
  const sourceIds = [...new Set(records.mappings.map((m) => m.sourceId))];
  return validateMap({
    workspace: { id: workspaceId, company: records.company },
    products: records.products,
    projects: projectIds.map((id, i) => ({ id, workspaceId, key: `p${i}`, name: '' })),
    // A placeholder is a repository source, so a subpath is allowed here; a subpath on a Jira or Confluence source fails at read.
    sources: sourceIds.map((id, i) => ({ id, workspaceId, provider: 'github' as const, externalRef: `s${i}` })),
    memberships: records.memberships,
    mappings: records.mappings,
  });
}

/** Parses and checks the curated file. Throws a ConfigError on the first problem: the server must not start on a bad map. */
export function loadCuratedProductMap(raw: unknown = CURATED_PRODUCT_MAP): CuratedProductMap {
  const top = object(raw, 'the file', ['version', 'workspaces']);
  if (top.version !== CURATED_MAP_VERSION) fail(`version must be ${CURATED_MAP_VERSION}`);
  const byWorkspace = new Map<string, CuratedWorkspace>();
  // validateMap sees one workspace; an id is unique across the whole file, so a supersedes can never be ambiguous to a reviewer.
  const ids = new Set<string>();
  array(top.workspaces, 'workspaces').forEach((value, i) => {
    const { id, records } = workspace(value, i);
    if (byWorkspace.has(id)) fail(`workspace ${id} is listed twice`);
    const own = [...(records.company ? [records.company] : []), ...records.products, ...records.memberships, ...records.mappings].map((r) => r.id);
    const reused = own.find((r) => ids.has(r));
    if (reused) fail(`id ${reused} is used in more than one workspace`);
    for (const r of own) ids.add(r);
    const issues = structuralIssues(id, records);
    if (issues.length > 0) fail(`workspace ${id}: ${issues.slice(0, 5).map((x) => `${x.code} ${x.id}`).join('; ')}${issues.length > 5 ? ` (and ${issues.length - 5} more)` : ''}`);
    byWorkspace.set(id, records);
  });
  return { forWorkspace: (workspaceId) => byWorkspace.get(workspaceId) ?? NONE };
}

// ---- Read: the portfolio rows plus the curated records, scoped to the reader --------------------------

/** One row of the portfolio read (portfolio.repository.ts): a visible project and one of its granted GitHub home sources. */
export interface PortfolioSourceRow {
  readonly project_id: string;
  readonly project_key: string;
  readonly project_name: string;
  readonly source_id: string;
  /** Always 'github' (PORTFOLIO_PROVIDER): the read lists GitHub sources only. */
  readonly provider: string;
  readonly external_ref: string;
}

/**
 * The reader's identity view. `rows` are already the reader's visible projects and granted GitHub sources (at most
 * PROJECT_LIMIT projects), so they are both the live rows and the reader's scope. Curated records outside them drop out in scopeMap.
 */
export function identityView(workspaceId: string, rows: readonly PortfolioSourceRow[], curated: CuratedProductMap): VisibleMap {
  const records = curated.forWorkspace(workspaceId);
  const home = rows.map((r) => ({ sourceId: r.source_id, projectId: r.project_id, workspaceId }));
  const projects = new Map(rows.map((r) => [r.project_id, { id: r.project_id, workspaceId, key: r.project_key, name: r.project_name }]));
  const map = {
    workspace: { id: workspaceId, company: records.company },
    products: records.products,
    projects: [...projects.values()],
    sources: rows.map((r) => ({ id: r.source_id, workspaceId, provider: 'github' as const, externalRef: r.external_ref })),
    memberships: records.memberships,
    mappings: [...mappingsFromSchema(home), ...records.mappings],
  };
  return scopeMap(map, readerScope(workspaceId, home, new Set(home.map((h) => h.sourceId))));
}
