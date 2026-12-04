import "reflect-metadata";
import { Module, type DynamicModule, type INestApplication, type Type } from "@nestjs/common";
import { NestFactory } from "@nestjs/core";
import type { NestExpressApplication } from "@nestjs/platform-express";
import type pg from "pg";
import { AppModule } from "./app.module";
import { AuthModule } from "./auth/auth.module";
import { buildAuth, type AuthOverrides, type AuthPersistence } from "./auth/build-auth";
import { DatabaseOwnerDirectory } from "./auth/identity/database-owner-directory";
import { PostgresSessionStore } from "./auth/session/postgres-session-store";
import { WorkspaceResolver } from "./auth/workspace-resolver";
import { EvidenceModule } from "./evidence/evidence.module";
import { EvidenceRepository } from "./evidence/evidence.repository";
import { evidenceReadLimiter } from "./audit/evidence-read-limit";
import { evidenceReadLogger } from "./audit/evidence-read-log";
import { GovernanceModule } from "./governance/governance.module";
import { GovernanceRepository } from "./governance/governance.repository";
import { configuredApprovalPolicy } from "./evidence/source-approval";
import { DemoModule } from "./demo/demo.module";
import { allowedHosts } from "./config/allowed-hosts";
import { allowedOrigins } from "./config/allowed-origins";
import { loadGithubAppConfig, loadRefreshMinutes } from "./config/github-app";
import type { FetchFn } from "./connectors/github/github.fetch-transport";
import { GithubRefreshScheduler, GithubSchedulerModule } from "./connectors/github/github.scheduler";
import { githubTransportFactory, globalFetch, ownerRefreshActor } from "./connectors/github/github.wiring";
import { hostCheck } from "./http/host-check";
import { trustProxy } from "./config/trust-proxy";
import { ReadinessModule } from "./health/readiness.module";
import { InvestigationModule } from "./investigations/investigation.module";
import { InvestigationRepository } from "./investigations/investigation.repository";
import { CognitionModule } from "./cognition/cognition.module";
import { COGNITION_READ_BUDGET_MS } from "./cognition/cognition.controller";
import { MemoryRepository } from "./memory/memory.repository";
import { PortfolioModule } from "./portfolio/portfolio.module";
import { PortfolioRepository } from "./portfolio/portfolio.repository";
import { loadCuratedProductMap, type CuratedProductMap } from "./portfolio/product-map-file";
import { SafeErrorFilter } from "./http/safe-error.filter";
import { originCheck } from "./http/origin-check";
import { requestIdMiddleware } from "./http/request-id";

/** The two checked database logins (BACK-55). Without them: in-memory sessions and no evidence routes. */
export interface KawalysDatabase {
  readonly appPool: pg.Pool;
  readonly authPool: pg.Pool;
}

export interface CreateAppOptions {
  readonly database?: KawalysDatabase;
  /**
   * Clock of the write limiters (BACK-172 G2; POST /investigations, BACK-148 M) and of the shared evidence read budget (BACK-183 M2).
   * Tests inject one; the default is Date.now.
   */
  readonly writeClock?: () => number;
  /** Test seam: the curated product identity records. Production passes nothing: the committed file is loaded and checked. */
  readonly curatedMap?: CuratedProductMap;
  /**
   * Test seams for the GitHub refresh scheduler (BACK-52). Production passes nothing: the global fetch and the
   * KAWALYS_GITHUB_REFRESH_MINUTES interval are used. A test injects a fake fetch (nothing ever reaches GitHub)
   * and a short interval.
   */
  readonly github?: { readonly fetch?: FetchFn; readonly intervalMs?: number; readonly now?: () => Date; readonly onScheduler?: (scheduler: GithubRefreshScheduler) => void };
}

export async function createApp(
  extraControllers: Type<unknown>[] = [],
  authOverrides: AuthOverrides = {},
  options: CreateAppOptions = {},
): Promise<INestApplication> {
  // Fail-closed and checked first, with or without a database: a malformed KAWALYS_APPROVED_SOURCES stops startup (BACK-131).
  const approval = configuredApprovalPolicy(process.env);
  // Same rule for the GitHub App settings and the refresh interval (BACK-52): malformed stops startup, absent means off.
  const githubApp = loadGithubAppConfig(process.env);
  const refreshMinutes = loadRefreshMinutes(process.env);
  // Same rule for the curated product identity file (LI-A05, BACK-138): a malformed map stops startup.
  const curatedMap = options.curatedMap ?? loadCuratedProductMap();
  const db = options.database;
  // An interval without a database or complete App settings does nothing: say so once, with no values.
  if (refreshMinutes !== null && (!db || githubApp === null)) {
    console.error("kawalys-bff: KAWALYS_GITHUB_REFRESH_MINUTES is set but the GitHub scheduler is off (database or GitHub App configuration is missing)");
  }
  const workspaces = db ? new WorkspaceResolver(db.appPool, db.authPool) : undefined;
  const persistence: AuthPersistence | undefined =
    db && workspaces
      ? { store: new PostgresSessionStore(db.authPool), directoryFor: (owner) => new DatabaseOwnerDirectory(owner, db.authPool, workspaces) }
      : undefined;
  // Throws (AuthConfigError) before anything listens if the auth configuration is malformed, or incomplete in production.
  const auth = buildAuth(process.env, authOverrides, persistence);

  let githubScheduler: GithubRefreshScheduler | undefined;
  const imports: (Type<unknown> | DynamicModule)[] = [AppModule, AuthModule.register(auth), ReadinessModule.register(db)];
  // Evidence routes exist only with the database; the global AuthGuard protects them like every route.
  if (db && workspaces) {
    const evidence = new EvidenceRepository(db.appPool, approval);
    // BACK-183 M2: ONE read budget for every route that writes the evidence access log (evidence, decisions, investigation,
    // portfolio project, cognition search), per user and workspace, taken before the read.
    const reads = evidenceReadLimiter(options.writeClock ?? Date.now);
    imports.push(EvidenceModule.register(evidence, workspaces, reads, options.writeClock));
    imports.push(InvestigationModule.register(new InvestigationRepository(db.appPool), evidence, workspaces, reads, options.writeClock));
    imports.push(PortfolioModule.register(new PortfolioRepository(db.appPool, curatedMap), workspaces, reads));
    // BACK-183: the owner's evidence access log and read scope (existing audit.read capability, read-only).
    imports.push(GovernanceModule.register(new GovernanceRepository(db.appPool, approval), workspaces));
    // COG-07 live search (owner decision 2026-11-27): read-only, rate limited per user, time-bounded per read.
    imports.push(CognitionModule.register(new MemoryRepository(db.appPool, { budgetMs: COGNITION_READ_BUDGET_MS }), workspaces, evidenceReadLogger(db.appPool, { budgetMs: COGNITION_READ_BUDGET_MS }), reads));
    // The refresh scheduler exists only with the database, the App settings AND an interval (BACK-52 S); no route.
    if (githubApp !== null && refreshMinutes !== null) {
      githubScheduler = new GithubRefreshScheduler({
        repo: evidence,
        policy: approval,
        owner: () => ownerRefreshActor(db.authPool, workspaces),
        makeTransport: githubTransportFactory(githubApp, options.github?.fetch ?? globalFetch, options.github?.now),
        intervalMs: options.github?.intervalMs ?? refreshMinutes * 60_000,
        deploymentEnvironments: githubApp.deploymentEnvironments,
        ...(options.github?.now ? { now: options.github.now } : {}),
      });
      imports.push(GithubSchedulerModule.register(githubScheduler));
      options.github?.onScheduler?.(githubScheduler);
    }
  } else {
    // The fixture demo route (it reads the display persona header) exists only without a database (audit L3).
    imports.push(DemoModule);
  }

  @Module({ imports, controllers: extraControllers })
  class RootModule {}

  // Error-only logger: the filter never logs exception messages. JSON bodies only: Nest's default also
  // parses urlencoded forms, and a plain HTML form on another localhost port (same site, so the SameSite
  // cookie is sent) could then post to a state-changing route. A form body now never parses (400).
  // Validate before the app exists: a malformed KAWALYS_TRUST_PROXY must never leave a created app behind (BACK-64).
  const trusted = trustProxy(process.env);
  // Same rule for KAWALYS_ALLOWED_ORIGINS (audit M1): a malformed value stops startup before the app exists.
  const origins = allowedOrigins(process.env);
  // Host allowlist (BACK-172 G5): required in production (after the auth check above), off when unset elsewhere.
  const hosts = allowedHosts(process.env);
  const app = await NestFactory.create<NestExpressApplication>(RootModule, { logger: ["error"], bodyParser: false });
  app.getHttpAdapter().getInstance().disable("x-powered-by");
  // Behind the pilot proxy: trust X-Forwarded-For only from the listed proxy addresses (BACK-64). Unset: ignored.
  if (trusted !== null) app.getHttpAdapter().getInstance().set("trust proxy", [...trusted]);
  app.use(requestIdMiddleware);
  // An unlisted Host gets the uniform 404 before the Origin check or any parsing (BACK-172 G5).
  if (hosts !== null) app.use(hostCheck(hosts));
  // State-changing requests must be same-origin or from an allowlisted Origin (audit M1); registered before any route.
  app.use(originCheck({ allowed: origins, production: process.env.NODE_ENV === "production" }));
  // After the origin check, so a refused request is never parsed.
  // Explicit 32 kB cap (BACK-172 G2; the largest valid decision is about 12 kB). An oversize body is refused here,
  // before any route handler, as the uniform 400 validation_error with no-store (SafeErrorFilter).
  app.useBodyParser("json", { limit: "32kb" });
  app.useGlobalFilters(new SafeErrorFilter());
  await app.init();
  // Started last, after the app is fully initialised; stopped by its lifecycle hooks on app.close().
  githubScheduler?.start();
  return app;
}
