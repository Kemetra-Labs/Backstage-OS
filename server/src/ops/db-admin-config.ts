// Configuration for the operator command that provisions and migrates the Kawalys database (BACK-55).
// Fail fast, name variables, never values. Passwords come from the environment of the operator's shell,
// never from a file in the repository.
import { ConfigError, postgresUrl } from '../config/database-config';
import { ROLE_MIGRATOR } from '../db/provision';

const ADMIN = 'KAWALYS_ADMIN_DATABASE_URL';
const MIGRATOR_URL = 'KAWALYS_MIGRATOR_DATABASE_URL';
const PASSWORD_VARS = {
  migrator: 'KAWALYS_ROLE_PASSWORD_MIGRATOR',
  app: 'KAWALYS_ROLE_PASSWORD_APP',
  auth: 'KAWALYS_ROLE_PASSWORD_AUTH',
} as const;

export interface OperatorConfig {
  readonly adminUrl: string;
  readonly database: string;
  readonly passwords: { readonly migrator: string; readonly app: string; readonly auth: string };
}

export function loadOperatorConfig(env: Readonly<Record<string, string | undefined>>): OperatorConfig {
  const value = (name: string): string => (env[name] ?? '').trim();
  const missing = [ADMIN, ...Object.values(PASSWORD_VARS)].filter((n) => value(n) === '');
  if (missing.length > 0) throw new ConfigError(`missing required configuration: ${missing.join(', ')}`);

  const adminUrl = value(ADMIN);
  const url = postgresUrl(ADMIN, adminUrl);
  refusePooler(ADMIN, url);
  const database = databaseOf(ADMIN, url);

  const passwords = {
    migrator: value(PASSWORD_VARS.migrator),
    app: value(PASSWORD_VARS.app),
    auth: value(PASSWORD_VARS.auth),
  };
  if (new Set(Object.values(passwords)).size !== 3) {
    throw new ConfigError('the three role passwords must differ');
  }
  return { adminUrl, database, passwords };
}

export interface MigratorConfig {
  readonly migratorUrl: string;
  readonly database: string;
}

export type DbAdminCommand = 'provision' | 'migrate' | 'status';
export type DbAdminConfig = ({ readonly kind: 'admin' } & OperatorConfig) | ({ readonly kind: 'migrator' } & MigratorConfig);

/**
 * BACK-174 S1. `migrate` and `status` may run with ONLY the migrator login (no admin URL, no role passwords).
 * `provision` always needs the admin form. Both forms at once is refused: the operator chooses one.
 * Empty values count as unset (compose passes `${NAME:-}` as an empty string).
 */
export function selectDbAdminConfig(command: DbAdminCommand, env: Readonly<Record<string, string | undefined>>): DbAdminConfig {
  const isSet = (name: string): boolean => (env[name] ?? '').trim() !== '';
  const adminNames = [ADMIN, ...Object.values(PASSWORD_VARS)];
  if (isSet(MIGRATOR_URL) && adminNames.some(isSet)) {
    throw new ConfigError(`set either ${MIGRATOR_URL} or ${adminNames.join(', ')}, not both`);
  }
  if (command === 'status' || (command === 'migrate' && isSet(MIGRATOR_URL))) {
    return { kind: 'migrator', ...loadMigratorConfig(env) };
  }
  return { kind: 'admin', ...loadOperatorConfig(env) };
}

function loadMigratorConfig(env: Readonly<Record<string, string | undefined>>): MigratorConfig {
  const migratorUrl = (env[MIGRATOR_URL] ?? '').trim();
  if (migratorUrl === '') throw new ConfigError(`missing required configuration: ${MIGRATOR_URL}`);
  const url = postgresUrl(MIGRATOR_URL, migratorUrl);
  refusePooler(MIGRATOR_URL, url);
  if (decoded(MIGRATOR_URL, url.username) !== ROLE_MIGRATOR) {
    throw new ConfigError(`${MIGRATOR_URL} must log in as ${ROLE_MIGRATOR}`);
  }
  return { migratorUrl, database: databaseOf(MIGRATOR_URL, url) };
}

// The runner holds a session advisory lock, which a transaction-mode pooler does not keep.
function refusePooler(name: string, url: URL): void {
  if (url.hostname.split('.')[0]!.endsWith('-pooler')) {
    throw new ConfigError(`${name} must use the direct endpoint, not a pooler (only the Neon -pooler host name is detected)`);
  }
}

function databaseOf(name: string, url: URL): string {
  const database = decoded(name, url.pathname.replace(/^\//, ''));
  if (database === '') throw new ConfigError(`${name} must name a database`);
  return database;
}

/** A malformed `%` escape throws URIError; report the variable name only, never the value. */
function decoded(name: string, part: string): string {
  try {
    return decodeURIComponent(part);
  } catch {
    throw new ConfigError(`${name} is not a valid URL`);
  }
}

/** The admin URL with another login. The password is percent-encoded: the URL setter leaves `%` as it is. */
export function roleConnectionString(adminUrl: string, role: string, password: string): string {
  const url = new URL(adminUrl);
  url.username = encodeURIComponent(role);
  url.password = encodeURIComponent(password);
  return url.toString();
}
