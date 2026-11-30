// openDatabase refuses unsafe logins before anything is served (BACK-55).
import { openDatabase, POOL_CONNECT_TIMEOUT_MS, POOL_IDLE_TIMEOUT_MS } from '../../src/db/open-database';
import { startKawalysDb, stopKawalysDb, type KawalysDb } from './kawalys-db';

let db: KawalysDb | undefined;

beforeAll(async () => {
  db = await startKawalysDb();
}, 180_000);

afterAll(async () => {
  await stopKawalysDb(db);
}, 60_000);

describe('openDatabase', () => {
  it('opens both pools when each login passes the runtime role check, with error listeners', async () => {
    const opened = await openDatabase({ appUrl: db!.appUrl, authUrl: db!.authUrl });
    try {
      // A dropped idle connection must not crash the process (unhandled 'error' event).
      expect(opened.appPool.listenerCount('error')).toBeGreaterThan(0);
      expect(opened.authPool.listenerCount('error')).toBeGreaterThan(0);
    } finally {
      await opened.close();
    }
  });

  it('closes idle connections so a serverless database can suspend', async () => {
    const opened = await openDatabase({ appUrl: db!.appUrl, authUrl: db!.authUrl });
    try {
      await opened.appPool.query('select 1');
      await opened.authPool.query('select 1');
      expect(opened.appPool.options.idleTimeoutMillis).toBe(POOL_IDLE_TIMEOUT_MS);
      expect(opened.authPool.options.idleTimeoutMillis).toBe(POOL_IDLE_TIMEOUT_MS);
      expect(POOL_IDLE_TIMEOUT_MS).toBe(10_000);
    } finally {
      await opened.close();
    }
  });

  it('BACK-155 R3: a full pool refuses a new checkout after the connect timeout instead of waiting for ever', async () => {
    const opened = await openDatabase({ appUrl: db!.appUrl, authUrl: db!.authUrl });
    const held = await Promise.all(Array.from({ length: opened.appPool.options.max ?? 0 }, () => opened.appPool.connect()));
    try {
      expect(held).toHaveLength(10);
      expect(opened.appPool.options.connectionTimeoutMillis).toBe(POOL_CONNECT_TIMEOUT_MS);
      expect(opened.authPool.options.connectionTimeoutMillis).toBe(POOL_CONNECT_TIMEOUT_MS);
      const started = Date.now();
      await expect(opened.appPool.query('select 1')).rejects.toThrow(/timeout/i);
      expect(Date.now() - started).toBeGreaterThanOrEqual(POOL_CONNECT_TIMEOUT_MS - 50);
    } finally {
      for (const c of held) c.release();
      await opened.close();
    }
    expect(POOL_CONNECT_TIMEOUT_MS).toBe(5_000);
  }, 30_000);

  it('refuses to start when the URLs are swapped', async () => {
    await expect(openDatabase({ appUrl: db!.authUrl, authUrl: db!.appUrl })).rejects.toThrow(/expected role kawalys_app/);
  });
});
