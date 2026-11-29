// Every pool the test harness opens carries an idle-error listener, like the runtime pools (open-database.spec.ts).
// Without one, a container stopping while a pool still holds an idle connection makes Postgres send 57P01, node-postgres
// emits 'error' with nobody listening, and Jest marks the whole suite failed though every test passed.
import { startKawalysDb, stopKawalysDb, type KawalysDb } from './kawalys-db';
import { testPool } from './pg-container';

describe('test harness pools', () => {
  let db: KawalysDb | undefined;
  beforeAll(async () => {
    db = await startKawalysDb();
  }, 180_000);
  afterAll(async () => {
    await stopKawalysDb(db);
  });

  it('admin, migrator, app and auth pools each listen for idle-connection errors', () => {
    for (const p of [db!.admin, db!.migrator, db!.app, db!.auth]) expect(p.listenerCount('error')).toBeGreaterThan(0);
  });

  it('an idle-connection error on a test pool does not throw', () => {
    const p = testPool({ connectionString: db!.appUrl, max: 1 });
    expect(() => p.emit('error', Object.assign(new Error('terminating connection due to administrator command'), { code: '57P01' }))).not.toThrow();
    return p.end();
  });
});
