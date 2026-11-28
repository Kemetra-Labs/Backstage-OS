// Pilot compose passthrough (BACK-52 activation, checklist G0.2). Both bff profiles list the container environment one
// variable at a time, and `--env-file` only fills `${...}`, so a setting missing from the list never reaches the BFF.
// The five GitHub activation settings must be passed with an EMPTY default (`${NAME:-}`): unset on the host means empty in
// the container, which keeps the transport off (proved in github-activation-db.spec.ts). Never `:?`, which would stop
// every deploy that does not activate GitHub. Text-level check, no YAML dependency.
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

const PILOT = resolve(process.cwd(), '..', 'deploy', 'pilot');
const PROFILES = ['compose.yml', 'compose.managed.yml'];
export const GITHUB_SETTINGS = [
  'KAWALYS_APPROVED_SOURCES',
  'KAWALYS_GITHUB_APP_ID',
  'KAWALYS_GITHUB_INSTALLATION_ID',
  'KAWALYS_GITHUB_APP_PRIVATE_KEY',
  'KAWALYS_GITHUB_REFRESH_MINUTES',
];

/** The text of one top-level service (two-space indent) of a compose file, up to the next service or section. */
export function serviceBlock(compose: string, service: string): string {
  const lines = compose.split(/\r?\n/);
  const start = lines.indexOf(`  ${service}:`);
  if (start < 0) return '';
  const rest = lines.slice(start + 1);
  const end = rest.findIndex((l) => /^ {2}\S/.test(l) || /^\S/.test(l));
  return rest.slice(0, end < 0 ? undefined : end).join('\n');
}

/** The settings the block passes as `NAME: ${NAME:-}` (empty default), in the order asked. */
export function passedWithEmptyDefault(block: string, names: readonly string[]): string[] {
  return names.filter((n) => new RegExp(`^ {6}${n}: \\$\\{${n}:-\\}\\s*$`, 'm').test(block));
}

describe('pilot compose passes the GitHub activation settings to bff', () => {
  it.each(PROFILES)('%s: bff lists all five, each with an empty default', (file) => {
    const block = serviceBlock(readFileSync(resolve(PILOT, file), 'utf8'), 'bff');
    expect(block).toContain('KAWALYS_DATABASE_URL_APP');
    expect(passedWithEmptyDefault(block, GITHUB_SETTINGS)).toEqual(GITHUB_SETTINGS);
  });

  it.each(PROFILES)('%s: the db-admin ops service does not receive them (it never talks to GitHub)', (file) => {
    const block = serviceBlock(readFileSync(resolve(PILOT, file), 'utf8'), 'ops');
    expect(block).toContain('db-admin');
    for (const name of GITHUB_SETTINGS) expect(block).not.toContain(name);
  });

  it.each(['env.example', 'env.managed.example'])('%s: every line is blank, a comment or NAME=, and it lists the five settings empty', (file) => {
    // The operator copies this file to .env.pilot (BACK-64 runbook): a stray line breaks every compose command on it.
    const lines = readFileSync(resolve(PILOT, file), 'utf8').split(/\r?\n/);
    expect(lines.filter((l) => !(l.trim() === '' || l.startsWith('#') || /^[A-Z][A-Z0-9_]*=/.test(l)))).toEqual([]);
    for (const name of GITHUB_SETTINGS) expect(lines).toContain(`${name}=`);
  });

  it('flags a missing, required (:?) or defaulted value (self-test)', () => {
    const block = [
      '    environment:',
      '      KAWALYS_APPROVED_SOURCES: ${KAWALYS_APPROVED_SOURCES:-}',
      '      KAWALYS_GITHUB_APP_ID: ${KAWALYS_GITHUB_APP_ID:?set it}',
      '      KAWALYS_GITHUB_INSTALLATION_ID: ${KAWALYS_GITHUB_INSTALLATION_ID:-1}',
      '      # KAWALYS_GITHUB_APP_PRIVATE_KEY: ${KAWALYS_GITHUB_APP_PRIVATE_KEY:-}',
    ].join('\n');
    expect(passedWithEmptyDefault(block, GITHUB_SETTINGS)).toEqual(['KAWALYS_APPROVED_SOURCES']);
    expect(serviceBlock('services:\n  bff:\n    a: 1\n  web:\n    b: 2\n', 'bff')).toBe('    a: 1');
  });
});
