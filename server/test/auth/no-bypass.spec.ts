// BACK-61: the credential-less local walk uses a fake identity verifier. This spec pins the reasons it cannot exist in production:
// (1) every auth override is refused when NODE_ENV=production, (2) the production entry passes no override, (3) the test entry
// refuses production, and (4) neither the compiled build nor the pilot image contains test code. Static checks read text on purpose:
// they fail the moment someone widens the build or the image to include test/ or dist-e2e/.
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { buildAuth, type AuthOverrides } from '../../src/auth/build-auth';
import { AuthConfigError } from '../../src/auth/auth.config';
import { FakeIdentityVerifier, SwitchableDirectory, FakeClock } from './_helpers';
import { e2eEnv } from '../e2e/e2e-env';
import { InMemorySessionStore } from '../../src/auth/session/in-memory-session-store';

const SERVER = process.cwd();
const read = (rel: string): string => readFileSync(resolve(SERVER, rel), 'utf8');
const PRODUCTION = { NODE_ENV: 'production', KAWALYS_DESCOPE_PROJECT_ID: 'PkawalysTest0001', KAWALYS_OWNER_SUBJECT: 'UkawalysOwner0001' };

describe('no production auth bypass', () => {
  const overrides: [string, AuthOverrides][] = [
    ['verifier', { verifier: new FakeIdentityVerifier() }],
    ['directory', { directory: new SwitchableDirectory(null) }],
    ['store', { store: new InMemorySessionStore() }],
    ['clock', { clock: new FakeClock().now }],
  ];

  it.each(overrides)('buildAuth refuses the %s override in production', (_name, o) => {
    expect(() => buildAuth(PRODUCTION, o)).toThrow(/overrides are not allowed in production/);
  });

  it('buildAuth accepts the same overrides outside production (the test harness path)', () => {
    expect(() => buildAuth({ ...PRODUCTION, NODE_ENV: 'test' }, { verifier: new FakeIdentityVerifier() })).not.toThrow();
  });

  it('the test entry refuses NODE_ENV=production', () => {
    expect(() => e2eEnv({ NODE_ENV: 'production' })).toThrow(/production/);
  });

  it('the production entry passes no override to createApp', () => {
    expect(read('src/main.ts')).toMatch(/createApp\(\[\], \{\}, \{ database \}\)/);
  });

  it('the production build compiles src only, and "start" runs the production entry', () => {
    expect(JSON.parse(read('tsconfig.json')).include).toEqual(['src/**/*.ts']);
    const scripts = JSON.parse(read('package.json')).scripts as Record<string, string>;
    expect(scripts['start']).toBe('node dist/main.js');
    const mentionsE2e = Object.entries(scripts).filter(([, v]) => v.includes('dist-e2e') || v.includes('serve-e2e'));
    expect(mentionsE2e.map(([k]) => k)).toEqual(['e2e:serve']);
  });

  it('the pilot image copies no test code and runs as production', () => {
    const dockerfile = readFileSync(resolve(SERVER, '..', 'deploy/pilot/server.Dockerfile'), 'utf8');
    const sources = [...dockerfile.matchAll(/^COPY (?:--from=\S+ )?(\S+) /gm)].map((m) => m[1] ?? '');
    const allowed = ['server/package.json', 'server/tsconfig.json', 'server/src', '/build/dist', 'server/migrations'];
    expect(sources.filter((x) => !allowed.includes(x))).toEqual([]);
    expect(sources.length).toBeGreaterThan(0);
    expect(dockerfile).not.toMatch(/dist-e2e|serve-e2e/);
    expect(dockerfile).toMatch(/ENV NODE_ENV=production/);
    expect(dockerfile).toMatch(/CMD \["node", "dist\/main\.js"\]/);
  });
});
