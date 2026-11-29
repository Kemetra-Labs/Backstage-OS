# BACK-155 AC4 re-run: independent security review of K.Brain at `60dec6b` (2026-11-29)

**Verdict: PASS for single-owner use.** There are no critical, high or major findings, and this record changes no code. The one new surface since the first review is the search access log from PR #212 (BACK-183). It writes no content and no query text. It logs only evidence ids the caller was just shown, in the caller's own workspace under forced RLS, and it fails closed. Its 500 path is reachable only for a project the caller can already see, so it is no new existence oracle. There is one new low finding: the log write runs outside the read-slot cap and outside the 2 s work budget. It extends residual R3. Three info notes follow it. Residuals R1 to R6 from the first review are all still open.

**The "re-run before team access" condition is only partly met.** This code re-run is done: no regression since `9a7c6cc`, and the new write is sound. Two residuals still gate team access (BACK-170/171) and are untouched by this re-run:
- **R1:** the timing experiment must be re-run end to end over a real network.
- **R6:** isolation between several users in one workspace is still untested.

## Reviewed revision

- **Reviewed SHA:** `60dec6b4e9b5cffa0f80eeb60b1538cc1f606334` (`origin/main` after `git fetch` on 2026-11-29, "ci: run the pilot smoke before publishing images (#216)").
- **Previous review:** `9a7c6cc`, recorded in `docs/planning/BACK-155/ac4-security-review.md` (PR #210).
- **Reviewer independence:** this session wrote none of the reviewed code, and changed no source or test.
- **`server/` at the reviewed SHA is byte-identical to the BACK-183 merge `36d2550`.** `git diff --quiet 36d2550 60dec6b -- server` succeeds. The commits after it (#213 to #217) touch only `.github/`, `app/` and `docs/`.

## Commits since `9a7c6cc` in scope

`git log 9a7c6cc..origin/main -- server/src/{memory,cognition,reasoning,audit,evidence} server/test server/migrations`:

| Commit | Subject | Relevance to K.Brain |
| --- | --- | --- |
| `36d2550` | feat: BACK-183 evidence access log and "What Kawalys can read" page (#212) | **Reviewed in full.** It adds `audit/evidence-read-log.ts` and injects the logger into `CognitionController` (`COGNITION_READ_LOG`) through `CognitionModule.register` and `create-app.ts:91`. It adds migration `0007` and extends the cognition guard allowlist. The evidence repository's own routes log in the read transaction; those routes are outside K.Brain, but their diff was read. |
| `1c9d4c8` | test: BACK-174 local restore rehearsal (#211) | Touches only `server/test/ops/restore-rehearsal*` and `package.json`. No runtime code, nothing in K.Brain. |

`git diff --stat 9a7c6cc origin/main -- server/src/{memory,reasoning,retrieval,learning,db,auth,http,errors}` is **empty**. The memory projection, the S2 SQL, the retrieval search, reasoning, the workspace context, the guards and the error filter are unchanged since the first review.

## Checklist re-run against current code

| # | Check | Result | Evidence |
| --- | --- | --- | --- |
| 1 | Authorization before any read | **PASS**, unchanged | The order in `cognition.controller.ts:65-81` is unchanged: principal check, limiter, cheap query checks, UUID check, slot, `readVisible`. The log write (`:86`) runs only after a visible projection and a valid search. |
| 2 | Workspace and RLS isolation | **PASS** | The read path is unchanged. The log write uses `runWithWorkspaceContext` with the guard's `p.workspaceId` (`evidence-read-log.ts:63`). `audit_events` has forced RLS with `WITH CHECK (workspace_id = current_workspace_id())` (`0001:86-89`), so a row for another workspace is refused with 42501 (`access-log-db.spec.ts:168-175`). |
| 3 | Persona and visibility rules | **PASS**, unchanged | No persona header is read. The logged ids come only from the visible projection (see N-1 below). |
| 4 | Rate limit and in-flight read slots | **PASS**, with low finding F-3 | 30 reads per user per minute and 4 in flight, both unchanged. The new write sits outside the slot (F-3). |
| 5 | Work budget and fail-closed | **PASS**, with low finding F-3 | The 2 s `statement_timeout` still covers the read (`memory.repository.ts:147`) but not the log transaction. A failed log write rejects the request, which then answers the generic 500 (`cognition.controller.spec.ts:76-85`). |
| 6 | No content in logs | **PASS** | The audit row holds who, an evidence uuid, the server request id and `{via:"search"}`. The 0007 CHECK pins this (see the 0007 section below). The server log line for a 5xx is still the request id plus the class name. A failed INSERT logs only `type=DatabaseError`. |
| 7 | Validator limits | **PASS**, unchanged | Reasoning is untouched and still has no route. |
| 8 | URL and query privacy | **PASS** | The query text is not written to the audit row, which holds no free-text column the code fills. `request_id` is always a server `randomUUID()` (`http/request-id.ts:20-21`), filtered again by `readLog` (`evidence-read-log.ts:26`), so a client cannot smuggle text into it. |
| 9 | Timing residuals | **No change to R1** | The write happens only on the visible path with at least one hit. The four hidden cases R1 is about (missing, other workspace, revoked, no grant) still all answer 404 before any log work. The visible path is now slower when it has hits, but it already answers 200 rather than 404, so the extra time reveals nothing the status code does not. |

## New surface from #212: answers to the scoped questions

1. **Does the search log leak content, query text or hits the caller can't see?** No.
   - What is logged is `r.hits.flatMap(h => h.evidence)` (`cognition.controller.ts:86`): the returned hits only, at most `DEFAULT_LIMIT = 10` (`retrieval.policy.ts:37`). Matches past the limit (`totalMatches`, `truncated`) are not logged.
   - Each hit carries at most two ids, the first and last evidence of its text run (`retrieval.documents.ts:76`). Both come from the S2 rows `numbered`/`v`, which are filtered by the reader's active grants (`memory.sql.ts:32-44`, `:73-80`).
   - The logged first id is a little more than the response displays: the title comes from the latest run. That is conservative over-logging, not a leak.
2. **Is it written only for evidence the caller may see? Can it log ids from another workspace or project?** Only for visible evidence. The ids come from `readVisible` for the caller's own `(workspace, user, project)`, and nothing from the request reaches the id list. Even a coding error that passed a foreign uuid would only write that uuid as a `target_id` in the caller's own workspace (RLS `WITH CHECK`). No foreign row is read.
3. **Does the 500 path leak timing or existence differently from 404?** No new oracle. A log-write 500 needs a visible projection with at least one hit, so the caller already knows the project is visible. Hidden, missing, other-workspace and malformed ids still answer 404 before any write.
4. **Is the write in the right transaction and RLS context?** Yes for workspace scope, but it is a **second** transaction, after the read has committed (`evidence-read-log.ts:56-65`). It is not in the read's own transaction, as the evidence routes' writes are. That is by design: search ranks in memory after the read. See N-2 for the race.
5. **Does the second transaction create a race?** Yes, and it is harmless (N-2). If the grant is revoked between the read's commit and the log write, the row is still written. That row is accurate: the caller is about to be shown that hit, which came from a snapshot taken while the grant was active. RLS on `audit_events` checks the workspace only, so the insert succeeds. No content is involved. By design, the governance view then hides entries for a revoked source (`access-log-db.spec.ts:290`).
6. **Does logging change the rate-limit and work-budget bounds?** It adds one transaction per successful search with hits: BEGIN, `set_config`, one INSERT, COMMIT and RESET, so five round trips. The write is bounded: one statement whatever the count (`evidence-read-log.ts:42-50`), at most 20 rows (10 hits × 2 ids, deduplicated), under the same 30-per-minute limit. It is **not** bounded by the 4-slot cap or the 2 s budget: see F-3.
7. **Does the guard allowlist change weaken the "read-only consumer" property?** Only by the one audited write. `cognition.guard.spec.ts:19-44` still pins the imports to a closed set, now including `../audit/evidence-read-log`, with GET routes only, no SQL keywords in `src/cognition`, and no `reasoning` or `learning`. The module exports only `READ_VIAS`, `readLog`, `insertEvidenceReads` and `evidenceReadLogger`. The only SQL it can run is the fixed `INSERT … audit_events … 'evidence.read'`, so cognition gains no other write. Memory stays pure: the composition root still imports only the repository from memory (`cognition.guard.spec.ts:46-49`). `read-log-routes.guard.spec.ts:58-63` additionally requires `cognition.controller.ts#search` to call `readLog`, so the log cannot be silently dropped.

## Migration 0007

- **The CHECK holds.** It requires `target_type = 'evidence'`, a non-null `actor_user_id`, `metadata ? 'via'`, `(metadata - 'via') = '{}'` and `metadata->>'via'` in the six allowed labels.
  - A non-string `via` (a number, array or object) yields a `->>` text that matches no label, so it is refused.
  - The other columns cannot carry content: `target_id` is a uuid, `request_id` is checked against `^[A-Za-z0-9-]{8,64}$` (`0001:81`), and `id` and `occurred_at` are set by the database (column-level INSERT grant, `0001:92-93`).
  - So no call path through `kawalys_app` can store evidence content in an `evidence.read` row.
  - Covered by `access-log-db.spec.ts:177-198`: an extra key, a payload copy, no `via`, an unknown `via`, another target type and a null actor are all refused with 23514. Other actions are untouched (`:200`), and the append-only triggers hold even for a superuser (`:210-225`).
- **The partial index** `audit_events_evidence_reads` grants nothing and changes no policy.
- **Limit (N-3):** the CHECK does not bind `target_id` to an existing evidence row of the workspace, since there is no FK on the audit table. Integrity therefore rests on the server code, not the database. This is a confidentiality non-issue.

## Findings

| ID | Severity | Description | Evidence | Recommendation |
| --- | --- | --- | --- | --- |
| F-3 | **Low** | The search access-log write runs after the read slot is released and has no work budget. `slots.release()` runs in the `finally` at `cognition.controller.ts:79-81`, before the write at `:86`. `evidenceReadLogger` opens its own transaction with no `statement_timeout` and an unbounded pool-connect wait. Cognition can therefore hold more than 4 of the 10 app-pool connections for a moment, and this work is outside the 2 s budget. It extends R3. | Code reading. `cognition.controller.spec.ts` checks slot release but not where the write sits. | Fold into **R3**. When it is next touched: hold the slot across the write, or set a local `statement_timeout` in the log transaction. Bounded today by 30 per minute per user, one ≤20-row INSERT and a single owner. No ticket ("build lean"). |
| N-1 | Info | Logged ids are always visible ids: the first and last run evidence of returned hits, from the grant-filtered S2 snapshot. Every projected item has at least one run (`memory.projector.ts:192-197`), so every shown hit logs at least one row. | `retrieval.documents.ts:76`, `memory.sql.ts:32-80`; HTTP spec `governance-http.spec.ts:75-89` (hits are logged with `via=search`, a no-match logs nothing). | No DB or HTTP test asserts that the logged ids equal exactly the hits' evidence, or covers a second project or an ungranted source for the search log. Correctness rests on `readVisible`, which `cognition-db` and `second-project-db` cover. Worth adding when the route changes; not blocking. |
| N-2 | Info | Read and log are separate transactions. A revocation in between still logs the shown hit, which is an accurate record. A client that disconnects after the read is still logged, which over-logs. A failed write gives a 500 and shows nothing. | `evidence-read-log.ts:56-65` | None. The race affects only which audit rows exist, never what is disclosed. |
| N-3 | Info | The 0007 CHECK does not reference `evidence` (no FK), so `target_id` validity is enforced by the code only. | `0007_evidence_access_log.sql:13-21` | None for confidentiality. Keep the guard spec that pins every writer to `readLog`. |

## Carried-over residuals

| ID | Residual | Status at `60dec6b` |
| --- | --- | --- |
| R1 | Timing side channel, accepted for single-owner use. A network re-run is required before team access. | **Still open.** #212 adds no work to any 404 path. The network re-run has not been done, so team access stays gated. |
| R2 | F-1: a refusable query (format-only, or 33+ tokens under 500 characters) costs one bounded read. | **Still open.** The early checks at `cognition.controller.ts:70` are unchanged. Such queries are refused at `:84`, before the log write, so they log nothing. |
| R3 | F-2: the pool-connect wait and the post-read JavaScript work are outside the 2 s budget. | **Still open, widened by F-3**: the log transaction is also outside the budget and the slot cap. |
| R4 | Live search stays fail-closed (BACK-154 19268). | **Still open**, unchanged. The stale "1.4 s at 7 days" comment at `cognition.controller.ts:25` is still there (BACK-154 measured 3.3 s). |
| R5 | Reasoning has no transport (BACK-156). | **Still open**, unchanged. |
| R6 | Single-owner model; multi-user isolation in one workspace is untested. | **Still open.** #212 added a member-with-one-grant case for the governance log (`access-log-db.spec.ts:272`), but nothing for the cognition search. Team access stays gated. |

## Test evidence

| Run | Result | Detail |
| --- | --- | --- |
| `npm ci && npx tsc --noEmit` in `server/` (cloud container, Node 24) | **PASS** | tsc exit 0. Run on `7cb9c66`, whose `server/` is identical to `60dec6b`. |
| Unit and guard specs: `cognition.controller`, `cognition.guard`, `query-privacy`, `read-slots`, `test/reasoning`, `memory.projector`, `memory.guard`, `memory.findings*`, `read-log-routes.guard` | **PASS** | 24 suites, 241 tests. |
| DB specs on disposable Docker Postgres: `cognition-db`, `second-project-db`, `test/memory`, `test/reasoning`, `test/governance` (`access-log-db`, `governance-http`, `governance-parity`, `read-log-routes.guard`), plus `confluence-ingest-db` | **PASS** | 27 suites, 295 tests. |
| Full `npm run check` in `server/` (Docker) | **PASS, 1 unrelated teardown flake** | First run: 1,968 of 1,968 tests passed. One suite, `connectors/confluence/confluence-ingest-db.spec.ts`, reported "failed to run" from an unhandled `57P01 terminating connection due to administrator command` at container teardown, with no test failing. Re-run alone it passed. It is outside K.Brain. |
| Main CI for `36d2550` (BACK-183 merge) | **PASS** | Run [46202903686](https://github.com/Kemetra-Labs/Backstage-OS/actions/runs/46202903686). Job `Server typecheck and tests (Node 24)` (141158979676): success. `Live e2e` (141158979248): success. Gate: success. |
| Later main CI | **PASS** | Run 46207074785 for `7cb9c66`: success. Run 46208013336 for `60dec6b` was in progress when checked; that change is CI and docs only, and `server/` is unchanged. |
| Timing experiment over a real network (R1) | **NOT RUN** | Out of scope for this code re-run. It still gates team access. |
| `npm audit` and dependency review | **NOT RUN** | No dependency changed in `server/` since `9a7c6cc`. |

## Is "re-run before team access" satisfied?

**The AC4 code re-run is satisfied at `60dec6b`.** There is no regression in memory, cognition or reasoning, and the BACK-183 search log is sound, with one low finding folded into R3.

**Team access is not yet unblocked.** R1 (the network timing re-run) and R6 (a multi-user isolation case for the cognition search) remain preconditions, as the first review recorded. Both belong to the owner and gate BACK-170/171.
