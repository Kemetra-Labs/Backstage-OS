# BACK-187 (GL-A02): GitLab security findings inventory and triage

Date: 2026-11-29. Parent: BACK-185. Read-only work: nothing was dismissed, resolved or changed in GitLab, GitHub, SonarCloud or Jira. Every disposition below is a **recommendation** for the owner to accept.

**Redaction.** This file holds no secret values. Secret rows give only the rule, file:line, commit SHA and a local fingerprint: the first 12 hex characters of SHA-256 over GitLab's finding id and location. The value is not hashed on its own. GitLab's own `cve` and fingerprint fields for secret findings are left out on purpose, because they can embed a hash of the value.

**Stop condition (BACK-128 escalation): evaluated, NOT triggered.** BACK-128's exposed database credential appeared in chat, not in git, so these scans could not have caught it. None of the 33 historic and 23 current secret hits looks credible or active:
- Every password-in-URL points at an example, invalid, internal or localhost host, or (in two cases) at the real Neon hostname with a short placeholder password.
- No password has the Neon `npg_` prefix. The values are 5 to 14 characters and built from role names plus `pw`, `pass` or `secret`.
- The GitHub PAT fixture is `ghp_` followed by one repeated character.
- The PKCS8 "key" is literal `SECRETBYTES` between PEM markers.

A local full-history `gitleaks` cross-check (default rules, `--redact`, 502 commits on all refs) found 5 more hits, all false positives:
- localhost curl lines in two docs;
- role-password fixtures named after their role, in `server/test/ops/db-admin-config.spec.ts`.

## 1. Report inventory (six required reports)

The current state is pipeline **3128959638** on `main` @ `12bcc70` (push-triggered, 2026-11-29 14:34 UTC). Its findings for KICS, Dependency Scanning and Advanced SAST are identical to pipeline 3128798091 @ `d4f2af7`, so 3128959638 shows that the mirror's automatic trigger fires on a new upstream commit. All artifacts expire **2026-12-29**: export or re-run before that date if the evidence must survive. Job logs do not expire.

| # | Report | Pipeline / job | Source SHA | Status | Findings | Disposition |
|---|---|---|---|---|---|---|
| R1 | KICS IaC SAST v2.1.20 | 3128959638 / 18465243402 | 12bcc70 | success | 42 (28 Medium, 14 Info) | Available, triaged (section 4) |
| R2 | Secret Detection (tree), Gitleaks 8.30.1 | 3128798091 / 18464352554 | d4f2af7 | success | 23 Critical (rule severity) | Available, triaged (section 2). The push pipelines' secret jobs use FetchRange and scan only the pushed commit. 18464935153 (#232, `e2d54a5`) and 18465243401 (#233, `12bcc70`) each scanned 1 commit and found 0 leaks. Together, d4f2af7 plus both push ranges cover the 12bcc70 tree with GitLab's rules. |
| R3 | Dependency Scanning (SBoM scanner 19.7.0) + CycloneDX SBOM | 3128959638 / 18465243400 | 12bcc70 | success | 30 (5 Critical, 3 High, 21 Medium, 1 Low) | Available, triaged (section 3) |
| R4 | Semgrep SAST 1.187.0 | 3128959638 / 18465243399 | 12bcc70 | success | 0 | Available, but **not a clean code result**. It ran 2 YAML rules on 13 files and excluded 590 files. JS, TS and Python coverage is delegated to Advanced SAST (R5). Coverage note only. |
| R5 | GitLab Advanced SAST v1.92.180 | 3128959638 / 18465243398 | 12bcc70 | success | 10 (9 Medium, 1 Low) | Available, triaged (section 5) |
| R6 | Historic Secret Detection (FetchAll, 492 commits, all refs) | 3128775858 / 18464228555 | b0a2877 (`gitlab-security-baseline`) | success | 33 Critical (rule severity) | Available, triaged (section 2). Full history covered: the earliest repo commit is 2026-11-15 and the earliest hit is 2026-11-23. |

Baseline pipeline 3128775858 also ran R1, R3, R4 and R5 on `b0a2877`, with the same results as `main`.

## 2. Secret detection (R2 current, R6 historic)

All hits are deliberate test fixtures or placeholders. Severity normalized from Critical (rule default) to **Info**. Reachability: none. They sit in test specs, a smoke script and a test harness, none of them runtime config, and every value is synthetic. Owner: repo owner. Tracking: BACK-189 (secret-detection ruleset or allowlist).

| Fingerprint (current) | Rule | File:line on main | Introduced in (historic SHA) | Assessment |
|---|---|---|---|---|
| dbb8a2364c26 | Password in URL | .github/scripts/test-kawalys-ssm-run.sh:46 | fb45b068d7, b1f985fe9f | Placeholder, host `db.example`. FP. |
| 5e1349495746, 73c98a543271, d725c31e9cf2 | Password in URL | deploy/pilot/smoke.sh:87-89 | f30f7a284e, 49633fed54 (then lines 83-85) | Placeholder, host `db.example.invalid`. FP. |
| 677f8ff79afe, 5a7af4cf9f42, bb564a064a4f, 3237b392abe3, 163f7b3d36de, 2d26d6b0a24f, b4e64390b5f4, ea407fcf0f78, b614d7520e2f, 0d424dd35384, 64c11e494939, 41247a36c933, 995e7531c147 | Password in URL | server/test/config/database-config.spec.ts:3,4,23,44-47,61-66 | ac76eb198f, f7c845a838 | One shared fixture constant, hosts `db.internal`, `localhost` and `h`. FP. |
| 203814d8a7b6 | Password in URL | server/test/config/database-config.spec.ts:81 | f7c845a838 | Placeholder password, with a **Neon pooler hostname that looks real** (`ep-…-pooler`, eu-central-1). Secret FP. See I-1. |
| 7e2c1b383a79 | Password in URL | server/test/ops/db-admin-config.spec.ts:4 | f7c845a838 | Placeholder password, **Neon endpoint hostname that looks real**. Secret FP. See I-1. |
| 87eb0fa02c8c | Password in URL | server/test/ops/db-admin.spec.ts:16 | 0eb9316e8b, d94e4343ab | Placeholder, host `db.example.com`. FP. |
| 3059d04402a4 | Password in URL | server/test/connectors/github/github-scheduler.spec.ts:18 | 817ef9c40d, b96ff49792 | Placeholder inside an error-message string. FP. |
| dcded0c6be46 | PKCS8 private key | server/test/config/github-app.spec.ts:72 | 817ef9c40d, b96ff49792 | Negative test: PEM markers around literal non-key bytes. FP. |
| d9f236f26197 | GitHub PAT (classic) | server/test/connectors/codex-capture/redact.spec.ts:5 | 9b5ed1e5c0, 0ab938e9ce | Redaction test token, one repeated character. FP. |

Historic rows (R6, 33 in total) are the same files at earlier SHAs. Comparing values by hash in memory, the history holds 8 distinct values, and all 8 are still in the current tree. Nothing was ever removed from history, so there is no unrotated secret left only in history.

**I-1 (Info, new candidate).** Public test fixtures name a Neon endpoint hostname in four places: `ep-…-pooler` in database-config.spec.ts:81, and `ep-…` in db-admin-config.spec.ts:4, 27 and 57. Line 57 interpolates a placeholder password variable, so it was not flagged. It is in eu-central-1, which matches `kawalys-pg18` in Frankfurt, but this was not checked against the Neon console. The passwords are placeholders, so nothing can be authenticated with them. The repo is public, so the hostname is public, and that slightly helps reconnaissance. Recommendation: replace all four with an example host. Owner: repo owner. Optional; low priority.

## 3. Dependency scanning (R3)

All 30 findings are in **devDependency** trees: every flagged package is marked `dev: true` in its lockfile. Neither deployed image carries them:
- The server image's final stage runs `npm ci --omit=dev` and copies only `dist` and `migrations` from the build stage (`deploy/pilot/server.Dockerfile:10-17`).
- The web image's final stage is `caddy:2.11.9-alpine`, with only `/build/dist` and the Caddyfile (`deploy/pilot/web.Dockerfile:15-17`).

Reachability: **developer workstations and CI only, not the deployed runtime.** Normalized severity is set per row, by whether a network listener or opt-in tool is needed, as shown in the table. Owner: repo owner. Tracking: BACK-174 (dependency upkeep).

| Package @ version | Lockfile | Pulled in by | CVE / GHSA (scanner severity) | Normalized | Remediation |
|---|---|---|---|---|---|
| vitest 2.1.9 | app | direct devDep | CVE-2026-47429 / GHSA-5xrq-8626-4rwp (Critical): file read and exec while the UI server listens; CVE-2026-84373 / GHSA-82fw-gwwq-j7x9 (Medium) | High (only exploitable while `vitest --ui` is running) | Upgrade to 3.2.6+ or 4.1.x (the 4.1.11+ fix for the mocker issue) |
| @vitest/mocker 2.1.9 | app | vitest | CVE-2026-112949 / GHSA-qxg6-89mg-rqv8; CVE-2026-84373 / GHSA-82fw-gwwq-j7x9 (Medium) | Low | Fixed by the vitest upgrade |
| tinypool 1.1.1 | app | vitest | CVE-2026-104848 / GHSA-5gmw-xhrv-c9v3; CVE-2026-104849 / GHSA-85c8-ppgw-ccpr (Critical): prototype-pollution gadget to RCE | Medium (needs a prototype-pollution primitive in test code) | Fixed by the vitest upgrade (tinypool 2.1.2+) |
| vite 5.4.21 | app | direct devDep (pinned) | 8 advisories: CVE-2026-112942 (High), CVE-2026-112943, -53571, -39365, -112944, -112946, -53632 (Medium), CVE-2026-112945 (Low). Dev-server, launch-editor and Windows path issues. | Medium (dev server only; several are Windows-only, and this team uses Windows workstations) | Upgrade to 6.4.4+ (or 7.3.7+) |
| esbuild 0.21.5 | app | vite | GHSA-67mh-4wv8-2f99 (Medium): any site can query the dev server | Low | Fixed by the vite upgrade (0.25+) |
| simple-git 4.0.2, @simple-git/argv-parser 2.0.1 | root | browserstack-node-sdk | CVE-2026-134815 (Critical): argument injection | Medium (BrowserStack SDK is opt-in, never in CI) | Upgrade browserstack-node-sdk, or override simple-git to 4.1.0+ |
| basic-ftp 5.3.1 | root | browserstack-node-sdk → @percy → pac-proxy-agent | CVE-2026-102990 (High), CVE-2026-126345, CVE-2026-126346 (Medium) | Low (crash or DoS only, opt-in SDK, needs a hostile FTP server) | SDK upgrade or override to 6.2.4+ |
| parse5 7.3.0 | root | browserstack-node-sdk → cheerio | CVE-2026-133245 (High): uncaught exception | Low (crash only, opt-in SDK) | SDK upgrade or override to 8.1.1+ |
| glob 10.5.0 / 13.0.7 | root, app, server | test tooling (test-exclude, archiver) | CVE-2026-118773 / GHSA-3g3m-2fjr-6pw4 (Medium), 4 rows | Low | Upgrade with the parent tools (glob 14.0.2+) |
| minimatch 9.0.9 / 10.2.6 | root, app, server | glob and others | CVE-2026-118764 / GHSA-g3hv-75wg-m249 (Medium), 5 rows | Low | Upgrade with the parent tools (11.0.1+) |

Recommended single remediation (candidate C-1): one dev-toolchain upgrade PR covering vite 6.4.4+ and vitest 3.2.6+ in `app/` (this also clears tinypool, @vitest/mocker and esbuild), plus a BrowserStack SDK bump or npm overrides at the root. Because vite is a major-version bump, the app's unit, e2e and live e2e suites gate the PR.

**Resolution (BACK-205, 2026-11-29).** `app/`: vite 6.4.6, vitest and coverage-v8 4.1.12 (vitest 3.x still pulled the vulnerable tinypool and @vitest/mocker, so 4.1.12 was needed). Root: npm overrides for simple-git 4.1.0, basic-ftp 6.2.4, parse5 8.1.1, glob 14.0.6 and minimatch 11.0.1. `npm audit` before and after: `app/` 10 to 0, root 16 to 0. **Risk acceptance, `server/`:** glob and minimatch (23 moderate, `npm audit`, in jest and archiver-utils) stay as they are. With glob 14.0.6 and minimatch 11.0.1 overrides in `server/`, `test/db/managed-admin.spec.ts` and `test/governance/governance-parity.spec.ts` failed intermittently with an unhandled "terminating connection due to administrator command" Postgres error (2 of 2 suites in one full run, 1 of 3 isolated runs), while the same suites passed 5 of 5 runs on the unmodified base and 4 of 4 without the overrides. They are dev-only, moderate, and not in either deployed image. Revisit when jest upgrades its own glob.

## 4. KICS IaC (R1)

| Finding | Locations (on main) | Assessment | Normalized | Disposition |
|---|---|---|---|---|
| Container Capabilities Unrestricted; Security Opt Not Set (`no-new-privileges`) | compose.yml services `pki` (l.11), `postgres` (l.39), `ops` (l.125); compose.managed.yml `ops` (l.67) | **True positive.** `bff` and `web` already have `cap_drop: [ALL]` and `no-new-privileges`; these four services do not. | Low (pilot host, internal services) | Candidate C-2: add the same hardening, or a documented exception for postgres if it needs capabilities. Owner: repo owner. Tracking: BACK-190 or BACK-172. |
| Same two rules | compose.deploy.yml l.9, 13, 17 | FP as standalone findings. This override fragment is always layered on compose.managed.yml (`deploy/pilot/host/kawalys-deploy.sh:40`). The base already hardens `bff` and `web`, and the `ops` gap is counted once, under compose.managed.yml l.67. KICS scans the fragment on its own. | n/a | Accept as FP. Exclude the path in the KICS config later (BACK-189). |
| Same two rules | server/docker-compose.local.yml l.8 | Local developer Postgres, never deployed | n/a | Accept risk (dev only) |
| Healthcheck Not Set | compose.yml `pki` l.11 and `ops` l.125; compose.managed.yml `ops` l.67 | FP: `pki` is one-shot (`restart: "no"`), and `ops` is an operator-only command under the `ops` profile, never started by `up` | n/a | Accept as FP |
| Healthcheck Not Set | compose.deploy.yml l.9, 13, 17 | FP: override fragment (as above) | n/a | Accept as FP |
| Healthcheck Not Set | compose.yml `web` l.142; compose.managed.yml `web` l.78 | **True positive (minor):** the Caddy front proxy has no container healthcheck | Low | Part of C-2 |
| Privileged Ports Mapped In Container; Container Traffic Not Bound To Host Interface | compose.yml l.166; compose.managed.yml l.101 (Caddy 80/443) | By design: a public reverse proxy, non-root user, with no NET_BIND_SERVICE needed (comment at compose.yml l.149) | n/a | Accept risk, by design |
| Shared Volumes Between Containers (Info, 14) | compose.yml, compose.managed.yml, docker-compose.local.yml | By design: the PKI and TLS volumes are shared deliberately, with the CA key volume mounted only by `pki` | Info | Accept risk |

## 5. GitLab Advanced SAST (R5)

| Fingerprint | Rule (CWE) | File:line @ 12bcc70 | Assessment | Disposition |
|---|---|---|---|---|
| efc549dabf09, 8ad05f06fd89 | Observable timing discrepancy (CWE-208) | server/src/auth/auth.controller.ts:105, 121 | FP. The flagged code is a null check on the token (`=== null` at line 105, `!== null` at line 121). Token lookup hashes with SHA-256 (`hashOf`), queries by hash and compares with `tokenHashesEqual` (`server/src/auth/session/session.service.ts:50-75`). | Accept as FP |
| 66f614757252 | CWE-208 | server/src/auth/auth.guard.ts:48 | FP: the same null check | Accept as FP |
| 152b24c3df01 | CWE-208 | js/shell.js:76 | FP: a URL-hash route comparison in the demo prototype, with no secret | Accept as FP |
| 9e84106ca26c, 9cb77793af39 | CWE-208 | app/e2e/leaks.ts:226-227 | FP: e2e test helper comparing fixture tokens | Accept as FP |
| ec09ac987639, 9538140fcec0 | Inefficient regex (CWE-1333) | app/src/live/reads.ts:52, 182 | FP: an anchored, fixed-length UUID regex with no nested quantifiers | Accept as FP |
| ed6fadf8c320 | CWE-1333 | app/src/nav/routes.ts:35 | FP: `^[A-Za-z0-9._-]{1,64}$`, linear | Accept as FP |
| 204e9c8b56ea | Allocation without limits (CWE-770), Low | docs/planning/G1/fixture/src/svc/gateway.py:18 | Synthetic evaluation fixture, already excluded from Sonar (`.sonarcloud.properties`) | Accept as FP. Exclude the path (BACK-189). |

## 6. Deduplication

- **Jira.** A JQL text search across BACK for the package names, CVE, gitleaks, KICS, cap_drop, no-new-privileges, timing, ReDoS, Sonar and CodeQL found **no issue for any specific finding**. The umbrella owners are BACK-174 (dependency upkeep), BACK-172 (SEC-01 hardening), BACK-190 (container security), BACK-189 (security profiles) and BACK-128 (secret custody, Done).
- **SonarCloud** (`Kemetra-Labs_Backstage-OS`, analysed 2026-11-29 14:12 UTC): 0 open vulnerabilities, 0 hotspots (TO_REVIEW or REVIEWED), and 34 open non-security issues. **No overlap.** Sonar does not flag the regex or timing lines.
- **GitHub** (public repo): Dependabot alerts are enabled (`vulnerability-alerts` returns 204), yet the repo has 0 open, dismissed or fixed alerts, so Dependabot has no record of any R3 advisory, GHSA-identified ones included. The cause is not determined; Dependabot security updates are disabled. Code scanning has 0 open. Secret scanning is **disabled** on the repository. So GitLab R3 and R2/R6 are currently the **only** source for these findings; there are no duplicates to merge.

## 7. Summary and proposed actions (need owner approval)

| Class | Count (current) | True positive | False positive / accepted |
|---|---|---|---|
| Secrets | 23 (historic 33) | 0 | 23 (33) |
| Dependencies | 30 | 30 (all dev-only) | 0 |
| IaC | 42 | 10 (C-2: capabilities ×4, security_opt ×4, web healthcheck ×2) | 32 |
| SAST (Advanced) | 10 | 0 | 10 |
| Semgrep | 0 | n/a | coverage note |

Jira findings (owner-approved 2026-11-29):
- **C-1 → [BACK-205](https://rahmaqanater.atlassian.net/browse/BACK-205)** Dev-toolchain upgrade: vite 6.4.4+ and vitest 3.2.6+ in `app/`, plus BrowserStack SDK transitive deps at the root. Related to BACK-174.
- **C-2 → [BACK-206](https://rahmaqanater.atlassian.net/browse/BACK-206)** Compose hardening for `pki`, `postgres` and `ops` (`cap_drop` and `no-new-privileges`), plus a Caddy healthcheck. Related to BACK-190 and BACK-172.

Not created (proposals):
- **C-3** GitLab secret-detection ruleset and path exclusions for test fixtures, plus KICS and SAST path exclusions for the override fragment and the G1 fixture. Under BACK-189; a GitLab config change, out of scope here.
- **I-1** (optional) Replace the real Neon hostname in two test fixtures with an example host.
- **Owner decision:** enable GitHub secret scanning and push protection on the public repo. It is a free control on public repos, and the GitHub side is canonical. Also find out why Dependabot alerts record none of the R3 advisories.
