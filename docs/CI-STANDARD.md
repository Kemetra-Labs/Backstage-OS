# Kemetra Labs CI/CD standard

One CI/CD architecture for Kawalys, Retail Tower OS, Khepri, Montaj and later products. **Kawalys is the reference
implementation**: every rule below is exercised here first. No other repository is changed by this document.

Design for scale, build lean: reusable pieces stay in this repository (`include: local`) until a second repository adopts them;
only then do they move, unchanged, to a shared GitLab CI/CD catalog project. No extra orchestration service.

## 1. Roles of the platforms

| Platform | Role |
|---|---|
| GitLab Ultimate | Central quality authority: the classifier, the mandatory gate, the merge decision (after the mirror flip), the registry |
| Smart CI (classifier) | Decides which suites a change needs; one source of truth per repository, fail-closed on drift |
| CircleCI | Executes the heavy browser suite when `.circleci/heavy-suite.json` says `executor: circleci` (default sizing `large`, 1 worker, from the A4 benchmark); GitLab verifies its result for the exact commit (section 2) |
| Depot | Accelerated container builds, official `depot build` with GitLab OIDC; today manual validation (see section 3) |
| Native GitLab runners | Always-available execution and fallback for every suite and for image builds |

GitHub Actions remains the required check for Kawalys until the mirror direction is flipped (separate ADR).

## 2. Routing policy (company-wide)

1. **GitLab decides.** A change merges only when GitLab's merge check passes: the `gate` job green and every reported status
   green. External platforms report into GitLab; they never decide alone.
2. **One mandatory executor per suite, chosen by a switch.** Owner decision 2026-12-03 (BACK-221): GitLab orchestrates and decides,
   CircleCI runs the heavy and frequent suites to preserve GitLab compute minutes, Depot builds images. The committed file
   `.circleci/heavy-suite.json` (`executor`: `native` by default, or `circleci`) picks the executor of the suites in `ROUTED`
   (`select-suites.sh`): with `circleci` the suite's verifier fragment replaces its native jobs, never both. Activation is a
   reviewed one-word change to that file. The CI/CD variable `KAWALYS_HEAVY_EXECUTOR=native` is the emergency fallback; it can only
   lower the executor, and any other value stops the pipeline. CircleCI reads the same file and runs the same Smart CI classifier
   in a setup job (`.circleci/select.mjs`), so it starts the suite only for the commits GitLab waits on: no duplicate of a native
   run, no run for a change that does not need the suite. The same file sets the CircleCI sizing (resource class, workers, nodes;
   validated, with the proven A4 values as defaults).
3. **GitLab verifies; it never trusts a status.** The verifier job (`app-e2e-circleci-verify`, `.gitlab/ci/circleci/verify.sh`)
   reads CircleCI's API and passes only when the newest push-triggered CircleCI pipeline for the exact checked-out commit and
   branch has workflow `kawalys-heavy` in success. Failed, cancelled, errored, missing, stale (other commit), unreachable or still
   running at the deadline all fail `gate`, and so does a setup workflow (`kawalys-select`) that finished without starting
   `kawalys-heavy` (CircleCI's switch or selection disagreed with GitLab's); this closes the V1a/V1b gap without commit statuses.
   Coverage is enforced on the CircleCI side by Playwright test id (`.circleci/completeness.mjs`): every node left its JSON report,
   every test of the commit's inventory ran exactly once and none outside it, none failed or was flaky, and every skipped test
   carries a skip/fixme reason approved for its spec file in `heavy-suite.json` `allowed_skips`. A skip without a reason (a crashed
   or interrupted node) or with an unapproved reason fails it.
4. **Official integrations first, least privilege.** CircleCI starts from its own GitLab push trigger; GitLab launches nothing in
   CircleCI and holds no CircleCI write credential. The one credential is `CIRCLECI_VERIFIER_TOKEN`: a read-only scoped CircleCI API
   token of the owner's account (solo-developer model; a Viewer-only bot replaces it when access widens), masked and hidden,
   environment scope `circleci-verify`. That environment is protected with owner-only "Allowed to deploy",
   and the verifier is a deployment job in it, so a pipeline started by anyone else cannot run it and never receives the token,
   on any branch. CircleCI write access (trigger, rerun) stays owner-only.
   **Accepted temporary risk (owner decision 2026-12-03, solo-developer trust model):** whether a job declaring the same
   environment with `action: access`, `prepare`, `verify` or `stop` also gets the token when run by a user outside "Allowed to
   deploy" is not verified (GitLab issues 300784 and 390025 suggest it may). Today the project has a single human owner, so no
   such user exists; the exposure is limited to a Viewer-only, org-scoped, revocable token. **Before any developer is onboarded or
   access is widened**, run the isolation test: a dummy `KAWALYS_CANARY` variable scoped to `circleci-verify`, branch
   `canary/protected-env-check` (web pipelines only; each job prints only PRESENT or ABSENT), a positive run by the owner, then a
   run and job retries by a Developer account. Any PRESENT for the Developer blocks the onboarding until it is fixed.
5. **Limits.** Merged-results pipelines and merge trains test a merge commit CircleCI never builds; the verifier refuses them (use
   `native`). Routing another suite means a `ROUTED` entry, its own CircleCI workflow and completeness check, and the same evidence:
   identical test count, and failed, missing and stale results each blocking the merge.
6. **No duplicate mandatory tests.** A selected suite has exactly one mandatory executor per pipeline. Promotion removes the native
   job for that suite; it never adds a second mandatory run. The manual fallback is the same switch turned off; the automatic
   fallback (section 2a) runs the native suite only after a verified infrastructure failure, never next to a CircleCI verdict.
7. **External failure cannot be hidden, native failure cannot be overridden.** A delegated failure blocks the merge; a native
   failure is never cleared by an external success.
8. **Depot manual execution is a validation mode, not the final build policy** (section 3).

### How routing works
The child pipeline holds one fragment per selected suite (`.gitlab/ci/jobs/<suite>.yml`, written by `select-suites.sh`). With
`executor: circleci` in `.circleci/heavy-suite.json`, a routed suite's fragment is swapped for its verifier fragment
(`.gitlab/ci/jobs/app-e2e-circleci.yml`). That job waits 1 minute in `delayed` state (no runner, no compute minutes), then polls
every 30 s on the small runner for the whole CircleCI run (owner, 2026-12-04: no long first wait, and a CircleCI stall must be
detected within 2 minutes; the cost is about 15 small-runner minutes per pipeline). On CircleCI, `.circleci/config.yml` is only a setup workflow (`kawalys-select`, one small job):
`.circleci/select.mjs` validates `heavy-suite.json`, stops when the executor is `native`, runs the Smart CI classifier with the
base GitLab uses (merge base with `main` on a branch, the previous revision on `main`, a full run when none is known) and stops
when `app_e2e=false`. Otherwise it continues the pipeline with `.circleci/heavy.yml` (`kawalys-heavy`), passing the sizing as
parameters: Chromium and WebKit node counts (S1 split), resource class and workers, then the completeness job per project. The
drift check (`check-ci-contract.sh`) validates `ROUTED`, so each suite keeps exactly one mandatory executor.

### 2a. Automatic executor fallback (BACK-221, owner approval 2026-12-04)
CircleCI stays the primary executor of the browser suite. When CircleCI's own infrastructure keeps it from delivering a result
(trigger: the 2026-12-04 CircleCI incident that left a merge request waiting on the verifier), GitLab runs the same native suite
for the same commit instead of failing the merge request on an outage. The verdict always comes from tests that ran.

| Verifier outcome (`verify.sh`) | Evidence | Exit | What happens |
|---|---|---|---|
| pass | newest push-triggered CircleCI pipeline for the exact commit: `kawalys-heavy` and `app-e2e-complete` in success | 0 | `app-e2e-executor` runs `fallback-none.yml`: one attribution job, no second run |
| test failure | a CircleCI job `failed` or `timedout`, `app-e2e-complete` failed, the pipeline `errored`, or the setup workflow failed or did not start the heavy workflow | 1 | the verifier fails, `gate` fails, no fallback |
| ambiguous | `canceled`, `unauthorized`, `not_run`, a workflow that failed with no failed and no infrastructure job | 1 | fail closed, no fallback; manual recovery |
| config | no token, an HTTP 4xx before any API read succeeded (token, project); a 4xx after a successful read is retried like a 5xx, a bad argument or `VERIFY_*` setting | 1 | fail closed, no fallback; fix the setup |
| infrastructure | jobs ended `infrastructure_fail`, none failed and none is still running; 4 consecutive failed API reads (5xx/429/no connection, or a 4xx after a read worked; about 2 min); no CircleCI pipeline for the commit, or no `kawalys-heavy` workflow in it while the setup has not ended (not started, queued, running, on hold), 2 min after the verifier starts; no final result at the 30-minute deadline | 75 | allowed failure of the verifier; `app-e2e-executor` runs `fallback-native.yml` and adopts its status |

Rules:
1. **A genuine failure is never bypassed.** A `failed` or `timedout` job wins over any `infrastructure_fail` in the same workflow;
   only exit 75 is an allowed failure, and it is allowed only because `app-e2e-executor` (always present, never allowed to fail,
   `strategy: depend`) then carries the suite's result. `test-select-suites.sh` enforces that pairing.
2. **Same coverage, same commit.** The native plan includes the unchanged native suite (`.gitlab/ci/jobs/app-e2e.yml`: Chromium 2
   shards, WebKit 8 duration-balanced shards, lockfile-pinned Playwright), the one `KAWALYS_HEAVY_EXECUTOR=native` runs.
   `executor-plan.sh` writes the plan only after checking that the decision names the checked-out 40-character commit, an executor
   and verdict that match the exit code, and a safe reason; any doubt exits 1. A stale result (another commit), a short-SHA match
   or an API-triggered pipeline is never accepted as a pass.
3. **Late CircleCI results.** Alongside the native suite (both are mandatory jobs of the fallback pipeline, so its wait overlaps the
   tests), `app-e2e-fallback-late-check` reads CircleCI again (`VERIFY_MODE=late`, waiting up to 20 minutes for a run that is
   still going and up to 10 minutes for CircleCI to create the pipeline and start `kawalys-heavy`, for a late webhook or a queued
   setup): a genuine CircleCI failure for the commit fails the
   pipeline (contradictory evidence), and so does a check that cannot run (config); no pipeline, infrastructure or still running
   keeps the native verdict. A CircleCI result that arrives after the pipeline ended changes nothing it already decided.
4. **Duplicate execution.** On a pass or a failure the suite runs once. A fallback after an infrastructure failure has nothing to
   duplicate; the deadline, no-pipeline, no-heavy-workflow and API-outage cases can overlap with a CircleCI run that recovers late,
   because GitLab holds no CircleCI write credential to cancel it (by design, section 2 rule 4). That costs one native run (about
   100 GitLab runner minutes) on top of the CircleCI credits. CircleCI's verdict still counts when it arrives within the late
   check's window (20 minutes after the fallback); a run still going after that leaves the native verdict alone. A setup job still
   queued 2 minutes after the verifier starts counts as a stall, so heavy CircleCI concurrency can cause such an overlap.
5. **Attribution and audit.** The verifier log, `decision.env` (30-day artifact) and the downstream plan's variables record the
   verdict, executor (`circleci` or `native-fallback`), reason, commit and CircleCI pipeline; the attribution job prints them.
6. **Switches.** `KAWALYS_AUTO_FALLBACK` (`on` by default, or `off`; any other value stops `classify`) turns the automatic fallback
   off: an infrastructure failure then fails closed as before. Manual recovery is unchanged: rerun with
   `KAWALYS_HEAVY_EXECUTOR=native`, or retry the verifier, which re-decides from CircleCI's current state.
7. **Known limits.** The deadline case also catches a CircleCI run that hangs below CircleCI's own job timeout; the native suite then
   runs the same tests, so only a failure specific to the CircleCI environment could go unseen. The native suite has no
   inventory-by-id check like `app-e2e-complete` (same as manual `native` mode). Project CI/CD variables named `KAWALYS_HEAVY_*`
   or `PARENT_*` would override the plan's values (the attribution job's commit check then fails closed). The verifier and the late
   check both deploy to `circleci-verify`; with "Prevent outdated deployment jobs" on, an older concurrent pipeline's job fails as
   outdated (closed).
8. **Cost.** A CircleCI pass adds one small attribution job (seconds). A fallback costs the native suite's GitLab minutes, only
   when CircleCI could not deliver.
9. **Engine reuse (later, not in this change).** The classification (`pass | test_failure | ambiguous | infra`), the decision
   record and the plan pattern are provider-neutral; when a second repository adopts an external executor they move unchanged to
   the shared catalog (section 1), with the provider-specific API reads kept in the provider's verifier.

## 3. Image builds

Component: `.gitlab/ci/components/image-build.gitlab-ci.yml` (inputs: `name`, `dockerfile`, `context`, `registry_path`,
`depot_project_id`, optional pins). Shared steps: `.gitlab/ci/components/image-publish.sh`.

| Job | Builder | Tag | Credential |
|---|---|---|---|
| `<name>-image-depot` | Depot | `depot-pipeline-<id>` | GitLab OIDC to Depot; job registry credential for the push |
| `<name>-image-native` | BuildKit on a GitLab runner (fallback) | `native-pipeline-<id>` | job registry credential only |

Both: SBOM and max provenance; refuse a redirected `CI_SERVER_URL`/`CI_REGISTRY`; redacted log; verify that the registry digest
equals the build digest and that SPDX and SLSA provenance attestations exist. Separate tags keep both results as evidence.

Modes:
- **Validation (today):** manual, web/API pipelines on a protected ref, after `suites`, `allow_failure: true`, `resource_group`
  for Depot spend.
- **Automated (later, separate approval):** runs on default-branch pipelines, Depot first with automatic native fallback, tag by
  commit SHA, registry cleanup policy, no `allow_failure`. Preconditions: one successful validation run of each builder on `main`,
  the mirror trigger decision, a registry retention policy, and confirmed Depot entitlement.

## 4. Reusable versus project-specific

| Reusable (standard) | Project-specific |
|---|---|
| Parent pipeline shape: `classify` then `gate` triggering a dynamic child pipeline with `strategy: depend` | The classifier's path map |
| `select-suites.sh` mechanics: event mapping, fail-closed output validation, child-pipeline writer | Its `PAIRS` table (flag to suite) |
| Drift-check pattern (`check-ci-contract.sh`) and its mutation tests | The tables it compares |
| Image-build component and `image-publish.sh` | Component inputs (Dockerfile, registry path, Depot project id) |
| `.gitattributes`: `*.sh` and `*.yml` with `eol=lf` | `.gitlab/ci/jobs/*.yml` (the suites themselves) |
| Routing policy and promotion criteria (section 2) | Which suites are heavy enough to delegate |

## 5. Adoption checklist for another repository

- [ ] GitLab project in the Ultimate namespace; default branch protected.
- [ ] Classifier with a documented output contract (`flag=true|false`, `mode`), fail-closed on unknown paths.
- [ ] Suite table, one fragment per suite, a docs-only placeholder, and the drift check passing.
- [ ] A single `gate` job; every mandatory suite runs natively.
- [ ] `.gitattributes` LF rules for CI scripts and YAML.
- [ ] Image builds through the component, with the project's own inputs.
- [ ] Security scanners through `.gitlab/ci/security/scanners.gitlab-ci.yml` (section 7), non-blocking first.
- [ ] Its own Depot project and its own trust relationship for its GitLab project ID, protected refs only (never widened to a
      namespace); no `DEPOT_TOKEN` variable. Each new trust needs owner approval.
- [ ] No static CI credential unless approved for a promoted suite.
- [ ] Expected monthly minutes and credits estimated against section 6.
- [ ] Second adopter only: move the reusable files into a shared catalog project and switch both repositories to it.

## 6. Capabilities, credits and spend

Plan the CI load against what each platform gives and what has been spent. Figures are the recorded facts; spend estimates come
from job durations (BACK-220 readiness report).

| Provider | Capability and credit | Spent so far | Watch |
|---|---|---|---|
| GitLab (Ultimate, GitLab for Nonprofits) | 20 seats, 50,000 compute minutes a month, Ultimate features; to 2027-11-29 | about 1.1% of one month (pilot) | full run about 185 min, frontend about 178, backend about 12, docs-only about 2 |
| CircleCI (Performance plan) | $10,000 credit from 2026-10-27, about six months | small (pilot workflows; Usage page not read) | the earliest credit to end (about April 2027) |
| Depot (Startup plan) | $5,000 credit, 5,000 build minutes a month | about 1 builder minute | credit expiry not recorded |
| BrowserStack | Automate Mobile, 5 parallel, to 2027-10-19 | none | not in CI |

Allocation rules across the portfolio:
1. **Heavy and frequent suites on CircleCI.** With the switch on, CircleCI carries the browser suite (section 2), which saves
   GitLab about 147 compute minutes of WebKit per full run, plus Chromium, for about 1,550 CircleCI credits of WebKit (A4
   benchmark, same speed and the same 1,435 tests). Depot builds images. GitLab minutes carry orchestration, quality gates,
   scanners and the light suites.
2. **No duplicated workload.** A suite runs on one executor per pipeline; the switch picks which. With `executor: native`,
   CircleCI runs only its small setup job and starts nothing else; with `circleci`, it starts the suite only when Smart CI selects
   it, so a docs-only or server-only change costs one setup job. The emergency override (`KAWALYS_HEAVY_EXECUTOR=native`) acts on
   GitLab only: CircleCI keeps following the committed file, so a long fallback also commits `native`.
3. **Provider independence.** Native GitLab execution stays able to carry every mandatory suite and image build alone, so the end
   of any external credit removes speed, never quality. Tests and Dockerfiles carry no provider-specific code; only the executor
   fragment and the image-build component know the provider.
4. **Before a repository is adopted,** estimate its monthly minutes and credits against this table.

## 7. Security layer (GitLab Ultimate scanners)

GitLab Ultimate's scanners are the security evidence on every change. They are quality, not speed, and they run natively on GitLab
runners (no other provider). Slice A6, BACK-188; owner approved 2026-12-03. Everything lives in one reusable file,
`.gitlab/ci/security/scanners.gitlab-ci.yml`, included once from `.gitlab-ci.yml` (plus the `test` stage).

| Scanner | Job | Source (pinned) | Covers |
|---|---|---|---|
| SAST | `gitlab-advanced-sast` | component `gitlab.com/components/sast/sast@3.5.0`, `run_advanced_sast: true` | JavaScript and TypeScript in `app/` and `server/`, cross-file |
| IaC scanning | `kics-iac-sast` | component `gitlab.com/components/sast/iac-sast@3.5.0` | Dockerfiles under `deploy/pilot`, any other IaC file KICS knows |
| Secret detection | `secret_detection` | component `gitlab.com/components/secret-detection/secret-detection@2.4.1` | the commits of the change (merge request) or the push |
| Dependency scanning | `dependency-scanning` | template `Jobs/Dependency-Scanning.v2.gitlab-ci.yml` | the npm lockfiles (SBOM-based analyzer) |
| Container scanning | not enabled | see below | the release images `images/bff`, `images/web` |

Rules of the layer:
1. **Non-blocking first.** Every job has `allow_failure: true`; none is part of `gate`, the classifier, the child pipeline or a
   suite. A finding or a scanner failure never blocks a merge. Blocking is a policy decision (below), never a job setting.
2. **Same pipelines as everything else.** The parent workflow rules decide: merge requests to the default branch, pushes to the
   default branch, web/api. One scanner job per pipeline, in the `test` stage, `needs: []` so it starts with the pipeline, in
   parallel with `gate` and never awaited by it or by release and deploy.
3. **Interruptible in merge requests only,** like the suites: a newer commit cancels the older merge request scan, a default-branch
   scan is never cancelled. The scanners' own MR/branch rules are replaced by one shared rule (`.security-scan-rules`) for this.
4. **Pinned, not copied.** Catalog components carry an exact tag; dependency scanning is the versioned `v2` template (a template
   follows the GitLab.com version; analyzer images use their major tag). Bump a pin in one place; never paste a template.
5. **Where findings show.** Merge request security widget (new findings against the target branch), pipeline Security tab, and,
   from the default-branch pipeline, the vulnerability report. The first default-branch scan is the baseline.
6. **Cost.** Four small jobs per pipeline, started at pipeline start; they add compute minutes, not wall time.

Dependency scanning: the "Dependency scanning using SBOM" analyzer is GitLab's recommended method; the Gemnasium-based template is
deprecated (17.9) and proposed for removal in 20.0, so the older `Jobs/Dependency-Scanning.gitlab-ci.yml` is not used. The `v2`
template is opt-in (a versioned template), not the default.

**Container scanning is deferred** until the release images can be scanned where they exist. They are built only in release jobs
on protected web pipelines on the default branch (`KAWALYS_RELEASE`), so a scan job cannot run, and cannot be proven, in a merge
request; adding it unproven to the release path is the risk. Planned shape: a `container_scanning` job per image (`bff`, `web`),
`needs` the matching `<name>-release-<builder>` job, `CS_IMAGE` = `$CI_REGISTRY_IMAGE/images/<name>:release-<builder>-pipeline-$CI_PIPELINE_ID`,
the release rules, `allow_failure: true`, `needs` not added to the deploy jobs. It is enabled at the first real release run, with
that run as its proof.

**Later step (owner decision, BACK-189):** enforcement through GitLab policies, not through this file: a merge request approval
policy (for example, require security approval for new critical or high findings from SAST, secret detection and dependency
scanning) and, if the scanners should no longer depend on this CI file, a scan execution policy or security configuration profile
for the project (or the group, for the other products). It needs: the policy project and its owner, the scanner list and severity
threshold chosen from the first baseline, a rollout in a non-enforcing mode first, a named exception route, and a decision on
existing findings (dismiss or accept with reason in the vulnerability report). Until then the layer is evidence only.

Adopting repository: include the same file (or copy it into the shared catalog project with the second adopter, section 4), keep
the `test` stage, and set the scanner stage and the supported-language inputs for that product.
