# BACK-184 desk: draft pass/fail criteria for V1, C1, F1, X1

Status: **draft proposal. Every threshold and number below is a proposal for owner ratification (brief section 10, item 6); none is ratified.** Date: 2026-11-28. Consistent with `decision-brief.md` section 5 (pass lines quoted from there are marked "brief"; anything else is "proposed here"). Desk work: nothing here is run, scheduled or authorised. Each real action stays behind its own gate (brief section 8, stage 2).

## 0. Rules shared by all four (brief "fair-comparison rules")

1. **Pre-register before running:** fixture hash, tool versions, success oracle, metrics, sample, order. Freeze them in a dated record; changing them afterwards voids the run.
2. **Identical fixtures and tasks on every side.** v1's benchmark did not do this.
3. **Counterbalance** task order for any human timing.
4. **Record failures, UNKNOWN and NOT RUN** next to wins. Missing data is not a failure; a failed branch is deferred, not dropped.
5. **Separate** operator effort, elapsed time, quality and cost (actual or UNKNOWN).
6. **No new credentials, paid calls, user data, source writes, deployments, dependencies or agent execution** without the existing separate gate. Completing a test is never runtime authority.
7. A criterion that cannot be evaluated is marked **UNKNOWN**, not pass.
8. Thresholds proposed here are starting points. Where the sample is too small for a statistical claim, say so; do not present medians of tiny samples as significance.

## 1. V1: a visual prototype is faster than lists

Brief pass line: **at least 25% lower median time-to-correct-answer, no accuracy or accessibility regression; otherwise keep list-first.**

| Item | Proposal |
|---|---|
| Design | Within-subject, same authorized data and questions, **list/cards baseline vs one Code Review Room prototype**, order counterbalanced (half start with each) |
| Data | Authorized synthetic or owner-approved data only; no customer data; identical dataset hash on both sides |
| Questions | Proposed here: 8 pre-registered questions of fixed difficulty mix (for example 3 status, 3 relationship, 2 exception questions), each with one correct answer fixed before the run |
| Participants | Owner decision. Proposed here: at least 5 participants, including at least 1 Arabic/RTL user and 1 nontechnical user, plus the owner logged separately (the owner is not independent) |
| Device and workload | Owner ratifies (brief item 6): proposed here: one desktop and one mobile viewport; one fixed dataset size |
| Primary metric | Median time to a **correct** answer per question, per side; incorrect answers are excluded from time and counted in accuracy |
| **Pass (proposed)** | All of: (1) median time-to-correct-answer on the prototype is at least 25% below the baseline (brief); (2) accuracy not lower than baseline on average (no regression); (3) no new keyboard, screen-reader, contrast, reduced-motion or RTL failure that the baseline does not have (the existing Playwright suites and an a11y checklist are the oracle; manual AT results recorded as NOT RUN if not done); (4) result holds in at least the majority of participants, not only the owner |
| **Fail** | Any of (1) to (3) not met. Outcome: keep list-first, defer the visual branch |
| **Inconclusive** | Fewer than the proposed participants complete, or data hash mismatch. Record as NOT RUN, not as pass or fail |
| Out of scope | Full 3D, GPU infrastructure, asset purchases, a second app (brief section 6) |

## 2. C1: Kawalys evidence makes agents better (usefulness, not payment)

Brief pass line: **at least 8/10 correct with citations, at least 30% fewer tool calls or context tokens, zero unauthorized disclosure.** Brief test: 10 pinned context questions, same model and client, with vs without permitted Kawalys evidence (BACK-168 Stage A).

**Evidence rule (BACK-168 Stage A, section 1, reopen trigger b):** C1 runs **only on real, owner-consented read-only evidence**. A result on synthetic fixtures does **not** count toward the C1 verdict. Synthetic fixtures may be used for a dry run of the protocol, labelled "rehearsal, not a verdict". The consent must also cover **transmitting that evidence to the model provider** of the client used (BACK-168 requires scoped consent for external-client context transmission). C1 therefore cannot start until a real, consented read-only source is live (BACK-52, owner work, not authorised here). Until then C1 is **NOT RUN**, not failed.

| Item | Proposal |
|---|---|
| Design | Same model, same client, same 10 questions, two arms: (a) no Kawalys context; (b) the permitted Kawalys projections handed over by hand (paste or file; no MCP, per Stage A). Arm order counterbalanced per question |
| Questions | Proposed here: 10 questions pinned and frozen before the run, written from the real evidence, each with a hand-written reference answer and the evidence ids a correct answer must cite; include at least 2 where the right answer is "no data" or "stale", and at least 1 about a recorded human decision |
| Correct (oracle) | A blinded grader (not the person who ran the arms) marks correct against the reference; **citation** correct means the cited id or source reference exists and supports the claim. Proposed here: a claim without a valid citation counts as incorrect in arm (b) |
| Tool calls and tokens | Count tool calls and context tokens per question in both arms, from client logs; record the way each was counted. Proposed here: judge the 30% on the **sum** over the 10 questions, and report the per-question spread |
| Disclosure | Zero items outside the permitted scope (fields, projects, sources) appear in the client's context or answers. Check by diffing the handed-over projection against the allowlist and scanning the transcripts. Any hit is an immediate fail of C1 and a security finding |
| **Pass (proposed)** | All of: (1) arm (b) at least 8 of 10 correct with valid citations (brief); (2) at least 30% fewer tool calls **or** context tokens than arm (a) in aggregate (brief); (3) zero unauthorized disclosure (brief); (4) arm (b) is not less accurate than arm (a) on the "no data or stale" questions; "Unknown" is never reported as healthy |
| **Fail** | Any condition not met. A disclosure fails C1 regardless of the other results |
| **NOT RUN** | No real consented source, thresholds not ratified, or owner not assigned. Stage A asks that C1 have an owner and a date before the proposed 2027-01-15 checkpoint |
| Notes | Evidence `payload` is untrusted text for the client (Stage A section 4); do not pass fields beyond the allowlist. Results do not authorise MCP; reopening Stage B needs the other triggers in Stage A section 1 |

## 3. F1: a factory workflow beats the alternatives

Brief test: **one synthetic task in a disposable repo: approved plan, one provider implements, a second reviews, deterministic tests, human decision, verified evidence.** Compare (a) the manual two-CLI baseline, (b) Claude-native/Artifact where feasible, (c) Conductor or the closest available, and (d) Kawalys, on the same fixture, task and success oracle. Brief pass line: **fewer handoffs and less rework or time at equal quality; cost recorded as actual or UNKNOWN.**

**Preconditions (proposed here; F1 is NOT RUN until all hold):**
1. Owner ratifies F1 thresholds, the one runtime and the exact auth and budget (brief section 10, items 3 and 6).
2. E1 has a documented permitted provider path. Per [competitor-terms-matrix.md](competitor-terms-matrix.md) row 2, **no arm may route requests through, or store, a user's Claude subscription login**; arms use an API key or an unmodified client the user signs in to personally. Codex terms are UNKNOWN until read.
3. Disposable synthetic repo, no real source, no merge, no deploy, no production data, no new dependency or install without its own approval; each isolated action approved individually (brief section 6, F1 row).
4. Arm (d) Kawalys has an agent-run capability. Today it is **Unbuilt** (capability matrix), so (d) is NOT RUN, and F1 could start as manual-handoff observation first, as the brief notes.

| Item | Proposal |
|---|---|
| Fixture | One pre-registered task of small, fixed scope with a deterministic test suite as the success oracle; fixture hash recorded; a deliberately seeded defect for the reviewer to catch |
| Arms | As above; arms not available are recorded NOT RUN, never dropped. Same task, same plan text, same models where the arm allows |
| Metrics | **Handoffs** (counted human or tool-to-tool transitions, definition fixed beforehand), **rework** (number of failed test runs or review-requested changes before acceptance), **elapsed time** to accepted result, **operator effort** (minutes of active human attention), **quality** (all oracle tests pass, seeded defect caught, no out-of-scope edits), **cost** (paid API cost, allocated subscription cost, quota use; each actual or UNKNOWN) |
| **Pass (proposed)** | For Kawalys (arm d) versus the best available baseline among the arms actually run: (1) quality equal (all oracle tests pass and seeded defect caught); (2) fewer handoffs **and** at least one of: at least 25% less rework or at least 25% less elapsed time; (3) cost recorded (actual or UNKNOWN); an UNKNOWN cost does not by itself fail but is reported; (4) results repeated on at least 3 runs per arm, because one run proves nothing about agent variance. The 25% figure is borrowed from V1 for symmetry and is a proposal |
| **Fail** | Quality lower, or no advantage on handoffs, rework and time versus the manual baseline. Outcome: defer the factory branch (brief section 8, stage 3) |
| **Inconclusive** | Arm d not buildable, provider terms unresolved, fewer than 3 runs. Record NOT RUN |
| Safety stops | Any attempt to use a subscription login through Kawalys, a production secret, a real repo or a write to a real source stops the run |

## 4. X1: real correlation or team governance is needed (conditional)

Brief test: only on a selected workflow: **correlation versus native APM and a same-fixture rule (BACK-182); second-principal policy before team or audit (BACK-170/171/183).** Brief pass line: **higher precision on pre-labelled links; no causal claim without evidence.**

X1 runs only if the owner selects a workflow, and only after M1 or another demand signal shows a need (brief section 6, P2 conditional).

| Item | Proposal |
|---|---|
| X1a: correlation | Pre-label a fixed set of deploy to error to ticket links on a synthetic fixture (hash recorded), with known true links, known decoys (a deploy near an unrelated error) and known gaps (no link exists). Baselines: native Sentry suspect commits and Datadog deployment tracking **to the extent they can be run on the fixture without new accounts or spend** (competitor-terms-matrix rows 11 and 12; otherwise NOT RUN), and the same-fixture rule from BACK-182 |
| Metrics (X1a) | Precision and recall against the labels; number of unsupported causal claims (must be 0); false links labelled "Healthy" or stated as a confirmed link when the evidence is stale or missing (must be 0) |
| **Pass (proposed), X1a** | (1) Kawalys precision higher than the best baseline that ran, with recall not lower by more than 10 percentage points (proposal), and no decoy stated as a true or causal link or as Healthy (a decoy merely listed as a low-confidence candidate does not fail); (2) zero causal claims without cited evidence; (3) stale or missing evidence always shown as such (Unknown never Healthy); (4) the labelled set has at least 20 links including at least 5 decoys and 5 gaps (proposal) so precision is meaningful |
| X1b: team governance | Only if the team segment shows demand (interview segment C). A second-principal scenario list: member cannot see a hidden project (hidden equals not found), member cannot approve what only the owner may, every grant change audited, revocation takes effect on the next request. Oracle: scripted server tests and a short manual checklist |
| **Pass (proposed), X1b** | All scenarios pass; none of them is satisfied only by the UI hiding data; no duplicate RLS or permissions model is introduced (brief section 6) |
| **Fail** | A decoy stated as a true or causal link or as Healthy, any unsupported causal claim, or any cross-principal leak. Outcome: stop expansion, deferred (brief section 8) |
| **NOT RUN** | No selected workflow, no second principal exists, or baselines unavailable without spend |

## 5. Mapping to the checkpoint (brief section 8, stage 3)
The proposed 2027-01-15 checkpoint (not ratified) judges market evidence (M1, interview-guide) **and** at least one repeatable workflow advantage (V1, F1 or X1) **and** compliant economics and safety (E1). If only evidence/MCP value is supported, narrow to option C; if evidence is insufficient, defer the failed branch and revisit, or pause commercial expansion (option D) (brief section 8, stage 3, quoted in substance). The brief judges market evidence, a workflow advantage and economics together, so a single passing test is never enough on its own. A pass on any of these tests never authorises implementation, spend or contact by itself.

## 6. Owner decisions needed
1. Ratify or change each proposed number: V1 (25%, 5 participants, 8 questions), C1 (8 of 10, 30%, aggregate rule), F1 (25%, 3 runs per arm), X1 (20 labelled links, 10 pp recall allowance; the brief lists V1, C1 and F1 in section 10 item 6, so X1 ratification is an addition proposed here).
2. Name who runs and who grades each test; the grader must not be the builder.
3. Name the C1 owner and date (Stage A asks for this before the checkpoint).
4. Choose which F1 arms are in scope and the one runtime and auth (E1).
5. Choose the V1 device and dataset size, and confirm participants.
