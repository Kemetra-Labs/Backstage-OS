# BACK-155 AC4: independent security review of K.Brain (2026-11-28)

**Verdict: PASS for single-owner use, by code review.** The review found no critical, high or major findings, so this record contains no code change. Items 1 and 6 rest on reading the code and the migrations. The database specs that exercise RLS, grants and triggers on this code passed in CI run 46193999728 (see "Cases run"). Two low findings and four limitations are recorded below as residuals. Following "Design for scale, build lean", none of them gets a ticket.

## Reviewed revision

- **Reviewed SHA:** `9a7c6cc1466d6c336aaccad69c2fd0007120cbe2` (`origin/main` after `git fetch` on 2026-11-28, "feat: BACK-182 first correlation scenario … (#206)").
- **Reviewer independence:** this session did not write any of the reviewed code. A second pass was made by a fresh `security-reviewer` subagent. It was given only the scope and the checklist, not this session's conclusions. Its results are reconciled in the Findings section below.
- **Context read:**
  - BACK-155: the description and comments 19212 and 19270 (timing accepted for single-owner use; re-run before team access).
  - BACK-154 comment 19268 (live search deferred, stays fail-closed).
  - `docs/planning/BACK-154/` and `docs/planning/BACK-155/2026-11-28-timing-experiment.md`.
  - PRs #187 and #204.
  - The repository `CLAUDE.md`.

## Files reviewed

| Area | Files |
| --- | --- |
| Memory | `server/src/memory/memory.{repository,sql,policy,projector,collapse,runs,canonical,types}.ts` |
| Cognition | `server/src/cognition/{cognition.controller,cognition.module,read-slots}.ts`, wired at `server/src/create-app.ts:86` |
| Reasoning | `server/src/reasoning/reasoning.{validator,evaluator,rules,types}.ts` |
| Search | `server/src/retrieval/retrieval.search.ts`, `retrieval.policy.ts`, `retrieval.normalize.ts` (the query path) |
| Database | `server/src/db/workspace-context.ts`, migrations `0001`, `0003` (RLS, grants and append-only triggers on `evidence`, `sources`, `source_grants`, `projects`) and `0004`–`0006` (checked: nothing in them weakens those tables) |
| Authorization | `server/src/auth/{auth.guard,workspace.guard,workspace-resolver,capabilities,sign-in-rate-limiter}.ts` |
| Visibility and errors | `server/src/evidence/visibility.ts`, `server/src/http/safe-error.filter.ts`, `server/src/errors/safe-error.ts` |

**Out of scope: `server/src/learning`** (lessons, migration `0006`), which is K.Brain's write path. It was **not reviewed** here. Memory, cognition and reasoning import nothing from it (`grep -rn learning` over the three folders returns nothing). Reasoning is not imported anywhere outside its own folder, so no route reaches it.

## Checklist results

| # | Check | Result | Evidence |
| --- | --- | --- | --- |
| 1 | Cross-project or cross-workspace leak (errors, counts, ordering, caches, 404 shape) | **PASS** | The workspace boundary is forced RLS on every table the S2 read touches (`0003_evidence.sql`), set through `runWithWorkspaceContext`: a transaction-local GUC, `RESET` after commit, and a destroyed connection on error. The project boundary is `s.project_id = $2` in `granted`, plus `e.project_id = $2` and the join to `granted` in `v`, so only sources the reader holds an active grant on are read. `readVisible` returns the same `null` (404) for a missing project, another workspace's project and a project with no grant. A malformed id also answers 404, provided the query is valid. The 400 checks on the query (`cognition.controller.ts:66`) run before the UUID check, so a bad query answers 400 whatever the id is, and that 400 does not depend on the project. Counts, hits and ordering come only from the visible projection. There is no server cache. Every authenticated response, including a successful search, is `cache-control: no-store` (`auth.guard.ts:45`). The second-project case (AC1) is covered by `second-project-db.spec.ts` (#204). |
| 2 | Authorization: deny by default, capabilities, owner only, persona header | **PASS** | The global `AuthGuard` needs a session cookie. `WorkspaceGuard` refuses a route with no declared capability and refuses a missing principal, both as 404. The capability `evidence.read` comes from the server-side role table, and only `owner` exists. The persona header is read nowhere in scope. The `req.workspace` the guard sets is re-checked in the controller: if it is absent, the answer is 404. |
| 3 | SQL injection and dynamic identifiers | **PASS** | All values are bound (`$1`–`$6` and `set_config(..., $1, true)`). The only SQL built from strings is `contentSignature()`. It is built from the static `CONTENT_FIELDS` table and refuses any identifier that does not match `/^[A-Za-z]+$/`. `PROJECT_VISIBLE` takes fragments fixed by the caller, never user input. |
| 4 | Unbounded work or DoS | **PASS** (two low residuals: R2 and R3) | **Search route:**<ul><li>30 reads per user per fixed 60 s window, counted before any work. A fixed window lets a burst of up to about 60 reads straddle a boundary; the slot cap and the budget still bound that burst.</li><li>At most 4 reads in flight. Past that a read is refused at once (the controller throws a 503, which `SafeErrorFilter` sends as the generic 500 `internal_error` body), and the slot is released in `finally`.</li><li>A 2 s `statement_timeout` per read, mapped to `MemoryReadBudgetExceeded` and rolled back.</li><li>Queries are capped at 500 characters and 32 tokens.</li></ul>**Reasoning:**<ul><li>Input is capped at 50 tasks, 20 requirements per task, ids of at most 100 characters and identity fields of at most 500, with dense arrays and unique ids.</li><li>The validator walks the expected result, never the candidate. It refuses Proxy objects, accessors, foreign prototypes and extra keys.</li><li>A serialized candidate is capped at 1 MiB before `JSON.parse`.</li><li>Kahn's algorithm over at most 50 tasks.</li></ul>Reasoning is not wired to any route (COG-04 is unwired). |
| 5 | Error and log leakage | **PASS** | The controller throws exceptions with empty bodies. `SafeErrorFilter` builds every body from fixed messages. A 5xx logs one line: the request id and the exception class name, with no message, stack, URL or query (pinned by `query-privacy.spec.ts`). A 503 at capacity and an over-budget read both answer the generic `internal_error` body. |
| 6 | Append-only and audit integrity | **Not applicable** to the reviewed code; the evidence table it reads passes | K.Brain memory, cognition and reasoning write nothing: there is no `INSERT`, `UPDATE` or `DELETE` in scope, so this check is vacuous for K.Brain. The properties below belong to the `evidence` table it reads, which is append-only:<ul><li>`kawalys_app` has `SELECT` plus a column-limited `INSERT`, and no `UPDATE` or `DELETE`.</li><li>`BEFORE UPDATE OR DELETE` row triggers and `BEFORE UPDATE OR DELETE OR TRUNCATE` statement triggers are set `ENABLE ALWAYS`.</li><li>`source_grants`: `kawalys_app` holds `UPDATE (revoked_at)` only. A trigger allows that update once, and another trigger refuses delete and truncate.</li></ul> |
| 7 | Fail-closed on a dependency or budget failure | **PASS** | The guards fail closed. A refusal from the limiter or the slot pool returns the generic body. An over-budget read is cancelled, rolled back and never returned as a partial or empty answer. A malformed row (unknown kind or provider, missing timestamp) throws and becomes a 500, never a guess. Live search is fail-closed in practice: at Kawalys volume, 0 of 20 reads finished within the budget at both 7 and 180 days (BACK-154). That is a security pass but an availability failure: live search is effectively unusable at that volume. Per comment 19268 it stays that way until after the alpha. One code comment is stale: `cognition.controller.ts:21-22` still says the read is "1.4 s at 7 days", but BACK-154 measured 3.3 s. Recorded only, not fixed. |

## Cases run

**Local (Windows 11, Node v24.22.2). No Docker on this machine, so no database specs ran locally (owner testing rule).**

```
cd server && npm ci && npm run typecheck
  -> tsc --noEmit: clean

npm test -- test/cognition/cognition.controller.spec.ts test/cognition/cognition.guard.spec.ts \
  test/cognition/query-privacy.spec.ts test/cognition/read-slots.spec.ts \
  test/reasoning/reasoning.spec.ts test/reasoning/reasoning.limits.spec.ts test/reasoning/reasoning.guard.spec.ts \
  test/reasoning/reasoning.findings test/memory/memory.projector.spec.ts test/memory/memory.guard.spec.ts \
  test/memory/memory.findings
  -> Test Suites: 22 passed, 22 total; Tests: 224 passed, 224 total
```

These specs need the `npm test` script, which passes `--experimental-vm-modules`. A plain `npx jest` fails to load `@nestjs/common` as an ES module. That failure belongs to the environment, not to a finding.

**Reproduction of F-1** (a throwaway spec built on the `cognition.controller.spec.ts` harness, run and then deleted, not committed). For each query, a fake `readVisible` returned `null` (hidden) or a projection (visible):

```
REPRO {"q":"zero-width","hidden":{"status":404,"reads":1},"visible":{"status":400,"reads":1}}
REPRO {"q":"soft hyphen","hidden":{"status":404,"reads":1},"visible":{"status":400,"reads":1}}
REPRO {"q":"33 tokens","hidden":{"status":404,"reads":1},"visible":{"status":400,"reads":1}}
REPRO {"q":"valid","hidden":{"status":404,"reads":1},"visible":{"status":200,"reads":1}}
```

**Database specs (real PostgreSQL):** `cognition-db`, `second-project-db`, `memory-db` and `reasoning-db` run in the PR's CI. The push run for `9a7c6cc` (run 46191799058) skipped the server job, because that change touched only `app/`. The evidence for these specs is therefore a manual `ci.yml` run on this PR's branch. A manual run selects every job, so they run at the PR head: run [46193999728](https://github.com/Kemetra-Labs/Backstage-OS/actions/runs/46193999728), dispatched at head `5d59247`. Compared with `9a7c6cc`, the PR changes only this document (`main` has moved since): `git diff --quiet 9a7c6cc HEAD -- server app && echo IDENTICAL` prints `IDENTICAL`, so the code under test is the reviewed code. **Result: PASS.** The job `Server typecheck and tests (Node 24)` (job 141131247735, head `5d59247`) completed with `success`. That job runs `npm run check` (typecheck plus every server spec on real PostgreSQL; database specs are never skipped).

## Findings

| ID | Severity | Finding | Evidence | Disposition |
| --- | --- | --- | --- | --- |
| F-1 | **Low** (confirmed) | A query the route will refuse anyway still costs one full memory read. The controller's early checks catch only a non-string, a blank and an over-500-character query. Two kinds of refusable query get past them and are refused only later, inside `search()`, after `readVisible` has run:<ul><li>a query made only of invisible format characters (for example U+200B or U+00AD), which `normalizeText` empties;</li><li>a query of 33 or more tokens under 500 characters.</li></ul>This contradicts the controller comment (`cognition.controller.ts:65`) that a refused query never costs a database round trip. | The repro above: `reads: 1` for every refused query. | **Residual R2.** The cost is bounded by 30 reads per minute per user, 4 in flight and the 2 s budget, the same cost as any valid query. Not fixed. |
| F-1a | Reported as Medium by the second pass; **rejected as a disclosure** | The second pass read the 400-versus-404 split above as an oracle for whether a project exists. | The repro's `valid` row shows a valid query already answers 200 for a visible project and 404 for a hidden one. The 400 reveals only that the caller can see the project, which the caller is entitled to know and already learns from any query. Hidden, missing, other-workspace and malformed ids still all answer 404, so the controller's stated invariant holds. | Merged into F-1. No disclosure. |
| F-2 | **Low** | Two parts of a read sit outside its 2 s budget. Waiting for a pooled connection is not budgeted: the pool has no connect timeout, which the code comment already states. The JavaScript projection and `search()` that run after the statement are not budgeted either. | `cognition.controller.ts:68-74`, `memory.repository.ts` (`statement_timeout` covers only the statement) | **Residual R3.** Bounded by 4 slots below the pool of 10 and by the per-user rate limit. Not fixed. |

**Reconciliation with the second pass.** Both passes agree on the PASS results for items 1, 2, 3, 4, 6 and 7. The second pass did not audit `SafeErrorFilter`, so item 5 rests on this review alone. The second pass had also marked migrations 0004–0006 as not verified. This review checked them: they add an `ENABLE ALWAYS` decision-audit trigger on `evidence` and widen the `sources` provider check, and grant nothing new on the tables the S2 read uses. The only disagreement is F-1a, resolved above by the repro.

## Accepted scope and residuals

| ID | Residual | Owner / gate |
| --- | --- | --- |
| R1 | **Timing side channel** (BACK-155 Q1/Q3, owner decision in comment 19270). The measured timing residual is accepted as a documented limitation **for single-owner use**. This review adds nothing that changes that verdict: no new path depends on data, and F-1's extra read happens for hidden and visible projects alike. **Before any team access (BACK-170/171), the timing experiment must be re-run end to end over a real network and the verdict revisited.** | Owner. This gates team access. |
| R2 | F-1: a refusable query costs one bounded read. A one-line fix, if it is ever wanted, is to export the query-validity check that `search()` already uses and call it alongside the controller's early checks. | Owner. Revisit with live search after the alpha (BACK-154 19268). |
| R3 | F-2: the pool-connect wait and the post-read JavaScript work are outside the 2 s budget. | Owner. Same gate as R2. |
| R4 | **Live search stays fail-closed** (BACK-154 19268): no prepared cache, asynchronous read or shorter horizon. A future redesign of the read path needs its own security review. | Owner, after the alpha. |
| R5 | **Reasoning has no transport.** The validator's boundary (`validateSerializedResult`) is ready, but no route takes an untrusted candidate. Wiring one (BACK-156) needs a review of that route. | BACK-156, blocked on R4. |
| R6 | **Single-owner model.** Memberships are owner-only, so isolation between several users in one workspace is untested beyond grants. Team access needs that case. | Same gate as R1. |

**Note on AC4's ticket rule:** AC4 says "new findings get a concrete owner/ticket". Under the coordinator's instruction and the "Design for scale, build lean" standing rule, the low findings above have the owner and gate shown in this table but get no new ticket. The owner can overrule this.

## NOT RUN

- The database specs on this laptop (no Docker). They run in PR CI; see "Cases run" above.
- A review of `server/src/learning`, K.Brain's lesson write path. It is out of this review's scope.
- The HTTP route over a network, and a live deployment. Nothing is deployed.
- Dynamic fuzzing of the query normalizer, which is outside this review's scope. It is covered by the existing `retrieval` and `memory.findings*` suites.
- `npm audit` and a dependency review. No dependency changed, and dependencies are outside K.Brain's scope.
