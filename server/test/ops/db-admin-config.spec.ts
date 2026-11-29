import { ConfigError } from '../../src/config/database-config';
import { loadOperatorConfig, selectDbAdminConfig } from '../../src/ops/db-admin-config';

const ADMIN = 'postgres://neondb_owner:adminpw@ep-square-dew-bgjbfuyv.eu-central-1.aws.neon.tech/kawalys?sslmode=verify-full';
const PW = {
  KAWALYS_ROLE_PASSWORD_MIGRATOR: 'migrator-pw-0123456789',
  KAWALYS_ROLE_PASSWORD_APP: 'app-pw-0123456789abcd',
  KAWALYS_ROLE_PASSWORD_AUTH: 'auth-pw-0123456789abc',
};

describe('loadOperatorConfig', () => {
  it('reads the admin URL, the database name and the three role passwords', () => {
    const cfg = loadOperatorConfig({ KAWALYS_ADMIN_DATABASE_URL: ADMIN, ...PW });
    expect(cfg.adminUrl).toBe(ADMIN);
    expect(cfg.database).toBe('kawalys');
    expect(cfg.passwords).toEqual({ migrator: PW.KAWALYS_ROLE_PASSWORD_MIGRATOR, app: PW.KAWALYS_ROLE_PASSWORD_APP, auth: PW.KAWALYS_ROLE_PASSWORD_AUTH });
  });

  it('refuses the pooled endpoint: provisioning and migrations take a session advisory lock', () => {
    const pooled = ADMIN.replace('ep-square-dew-bgjbfuyv', 'ep-square-dew-bgjbfuyv-pooler');
    expect(() => loadOperatorConfig({ KAWALYS_ADMIN_DATABASE_URL: pooled, ...PW })).toThrow(
      new ConfigError('KAWALYS_ADMIN_DATABASE_URL must use the direct endpoint, not a pooler (only the Neon -pooler host name is detected)'),
    );
  });

  it('refuses a host override that would send the connection to the pooler', () => {
    const sneaky = `${ADMIN}&host=ep-square-dew-bgjbfuyv-pooler.eu-central-1.aws.neon.tech`;
    expect(() => loadOperatorConfig({ KAWALYS_ADMIN_DATABASE_URL: sneaky, ...PW })).toThrow(ConfigError);
  });

  it('applies the TLS policy to the admin URL', () => {
    expect(() => loadOperatorConfig({ KAWALYS_ADMIN_DATABASE_URL: ADMIN.replace('?sslmode=verify-full', ''), ...PW })).toThrow(/sslmode=verify-full/);
  });

  it('names every missing variable and never echoes a value', () => {
    let message = '';
    try {
      loadOperatorConfig({ KAWALYS_ADMIN_DATABASE_URL: ADMIN, KAWALYS_ROLE_PASSWORD_APP: PW.KAWALYS_ROLE_PASSWORD_APP });
    } catch (e) {
      message = (e as Error).message;
    }
    expect(message).toContain('KAWALYS_ROLE_PASSWORD_MIGRATOR');
    expect(message).toContain('KAWALYS_ROLE_PASSWORD_AUTH');
    expect(message).not.toMatch(/adminpw|0123456789/);
  });

  it('requires three different passwords', () => {
    expect(() => loadOperatorConfig({ KAWALYS_ADMIN_DATABASE_URL: ADMIN, ...PW, KAWALYS_ROLE_PASSWORD_AUTH: PW.KAWALYS_ROLE_PASSWORD_APP })).toThrow(
      /must differ/,
    );
  });
});

// BACK-174 S1: migrate and status with ONLY the migrator login (no admin URL, no role passwords).
describe('selectDbAdminConfig', () => {
  const MIG_PW = 'migsecret-Zq9x7Wv';
  const MIGRATOR = `postgresql://kawalys_migrator:${MIG_PW}@ep-square-dew-bgjbfuyv.eu-central-1.aws.neon.tech/kawalys?sslmode=verify-full`;
  const SECRETS = [MIG_PW, 'adminpw', ...Object.values(PW)];

  const messageOf = (fn: () => unknown): string => {
    try {
      fn();
    } catch (e) {
      expect(e).toBeInstanceOf(ConfigError);
      return (e as Error).message;
    }
    throw new Error('expected a ConfigError');
  };
  const expectNoSecret = (message: string): void => {
    for (const s of SECRETS) expect(message).not.toContain(s);
    expect(message).not.toContain('postgres');
  };

  it.each(['migrate', 'status'] as const)('%s: the migrator URL alone is enough', (command) => {
    const cfg = selectDbAdminConfig(command, { KAWALYS_MIGRATOR_DATABASE_URL: MIGRATOR });
    expect(cfg).toEqual({ kind: 'migrator', migratorUrl: MIGRATOR, database: 'kawalys' });
  });

  it('migrate with the admin variables only keeps the existing admin path', () => {
    const cfg = selectDbAdminConfig('migrate', { KAWALYS_ADMIN_DATABASE_URL: ADMIN, ...PW });
    expect(cfg).toMatchObject({ kind: 'admin', adminUrl: ADMIN, database: 'kawalys' });
  });

  it('empty or blank admin variables (as compose passes them) count as unset', () => {
    const env = {
      KAWALYS_MIGRATOR_DATABASE_URL: MIGRATOR,
      KAWALYS_ADMIN_DATABASE_URL: '',
      KAWALYS_ROLE_PASSWORD_MIGRATOR: ' ',
      KAWALYS_ROLE_PASSWORD_APP: '',
      KAWALYS_ROLE_PASSWORD_AUTH: '',
    };
    expect(selectDbAdminConfig('migrate', env)).toMatchObject({ kind: 'migrator' });
  });

  it.each(['provision', 'migrate', 'status'] as const)('%s: refuses when both forms are set, naming variables only', (command) => {
    for (const extra of [{ KAWALYS_ADMIN_DATABASE_URL: ADMIN, ...PW }, { KAWALYS_ROLE_PASSWORD_APP: PW.KAWALYS_ROLE_PASSWORD_APP }]) {
      const message = messageOf(() => selectDbAdminConfig(command, { KAWALYS_MIGRATOR_DATABASE_URL: MIGRATOR, ...extra }));
      expect(message).toMatch(/KAWALYS_MIGRATOR_DATABASE_URL/);
      expect(message).toMatch(/not both/);
      expectNoSecret(message);
    }
  });

  it('refuses a login other than kawalys_migrator', () => {
    for (const user of ['neondb_owner', 'kawalys_app', 'KAWALYS_MIGRATOR', 'kawalys_migrator2']) {
      const message = messageOf(() =>
        selectDbAdminConfig('migrate', { KAWALYS_MIGRATOR_DATABASE_URL: MIGRATOR.replace('kawalys_migrator', user) }),
      );
      expect(message).toBe('KAWALYS_MIGRATOR_DATABASE_URL must log in as kawalys_migrator');
      expectNoSecret(message);
    }
  });

  it('refuses the pooled endpoint for the migrator URL', () => {
    const pooled = MIGRATOR.replace('ep-square-dew-bgjbfuyv', 'ep-square-dew-bgjbfuyv-pooler');
    const message = messageOf(() => selectDbAdminConfig('status', { KAWALYS_MIGRATOR_DATABASE_URL: pooled }));
    expect(message).toBe(
      'KAWALYS_MIGRATOR_DATABASE_URL must use the direct endpoint, not a pooler (only the Neon -pooler host name is detected)',
    );
    expectNoSecret(message);
  });

  it('applies the TLS policy to the migrator URL: sslmode=require is refused', () => {
    const message = messageOf(() =>
      selectDbAdminConfig('migrate', { KAWALYS_MIGRATOR_DATABASE_URL: MIGRATOR.replace('verify-full', 'require') }),
    );
    expect(message).toMatch(/^KAWALYS_MIGRATOR_DATABASE_URL must use sslmode=verify-full/);
    expectNoSecret(message);
  });

  it('refuses a host override in the migrator URL query', () => {
    const sneaky = `${MIGRATOR}&host=other.example.com`;
    expectNoSecret(messageOf(() => selectDbAdminConfig('migrate', { KAWALYS_MIGRATOR_DATABASE_URL: sneaky })));
  });

  it('refuses a migrator URL without a database', () => {
    const message = messageOf(() =>
      selectDbAdminConfig('migrate', { KAWALYS_MIGRATOR_DATABASE_URL: MIGRATOR.replace('/kawalys?', '/?') }),
    );
    expect(message).toBe('KAWALYS_MIGRATOR_DATABASE_URL must name a database');
  });

  it('a malformed percent escape in the user or database is a ConfigError naming the variable only', () => {
    for (const bad of [MIGRATOR.replace('kawalys_migrator', 'kawalys_migrator%ZZ'), MIGRATOR.replace('/kawalys?', '/kaw%E0alys?')]) {
      const message = messageOf(() => selectDbAdminConfig('migrate', { KAWALYS_MIGRATOR_DATABASE_URL: bad }));
      expect(message).toBe('KAWALYS_MIGRATOR_DATABASE_URL is not a valid URL');
    }
  });

  it('status needs the migrator URL: the admin variables alone are not accepted', () => {
    const message = messageOf(() => selectDbAdminConfig('status', { KAWALYS_ADMIN_DATABASE_URL: ADMIN, ...PW }));
    expect(message).toBe('missing required configuration: KAWALYS_MIGRATOR_DATABASE_URL');
  });

  it('migrate with nothing set keeps the existing missing-configuration error', () => {
    const message = messageOf(() => selectDbAdminConfig('migrate', {}));
    expect(message).toBe(
      'missing required configuration: KAWALYS_ADMIN_DATABASE_URL, KAWALYS_ROLE_PASSWORD_MIGRATOR, KAWALYS_ROLE_PASSWORD_APP, KAWALYS_ROLE_PASSWORD_AUTH',
    );
  });

  it('provision never uses the migrator URL: it still needs the admin variables', () => {
    const message = messageOf(() => selectDbAdminConfig('provision', { KAWALYS_MIGRATOR_DATABASE_URL: MIGRATOR }));
    expect(message).toMatch(/^missing required configuration: KAWALYS_ADMIN_DATABASE_URL/);
    expectNoSecret(message);
  });
});
