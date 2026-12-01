# BACK-164 (M13-01): AI explanations, provider and data policy, evaluation gates

Status: **decided, 2026-12-01.** The owner accepted the recommended disposition of D01 to D05 (section 8). This document still authorizes no provider, credential, dependency, schema change, model call, spend or rollout: each of those keeps its own approval at BACK-165 (section 9, item 4). It is the input to BACK-164's decision closeout and, if a model-backed branch is chosen, the frozen contract for [BACK-165](https://rahmaqanater.atlassian.net/browse/BACK-165).

Evidence tags, as in `docs/planning/BACK-168/stage-a.md`: **SOURCE-VERIFIED** (read in this repository at `21a6ee2` or in a primary document on 2026-12-01), **REPORTED** (secondary summary, not read at the primary source), **PROPOSED** (this pack's recommendation), **NOT RUN** (no test or model call was made). Nothing in this pack is TESTED.

## 1. Summary

**Recommended branch (PROPOSED): deterministic first, one model-backed candidate behind a frozen benchmark.**

1. **Ship no model now.** Keep the deterministic baseline and make it explain itself: a templated, cited "Why is this task in this state?" explanation (type **T1**, section 3) over the live plan-readiness result that `GET /cognition/projects/:id/plan` already returns (BACK-156). It needs no provider and no data leaves the system.
2. **Select one model-backed candidate, not more:** **T2**, a plain-language restatement of exactly one T1 result, in the same view, in English or Arabic. The model sees only the fields the user already received, returns structured sentences tied to the input's reasons, and a deterministic validator accepts or refuses every answer. Hypotheses, summaries and open "Ask Kawalys" stay deferred.
3. **Run T2 only if it earns its place.** The benchmark in section 7 is frozen before any run. T2 goes to BACK-165 only if it beats T1 on comprehension by a margin stated now, with zero unsupported claims. If it doesn't, T1 is the answer and BACK-164 closes as "deterministic baseline retained".
4. **Provider (when, and only when, a run is approved):** Amazon Bedrock, a Claude model, in the Kemetra AWS account in `eu-central-1` (Frankfurt), invocation logging off, IAM-scoped, no static key. The fallback is the Anthropic API under a Kemetra Console organization with zero data retention. No BYOK, no user subscription, no self-hosted model in this scope.

Why this shape: the cognitive core already produces typed, cited, independently validated reasons (COG-04, plan-v1). The model's only possible value is wording. Constraining it to wording keeps every hard rule intact (unknown is never healthy, no hidden-evidence leak, AI output never becomes an observation) and makes "a citation supports the claim" checkable by code, not by judgment.

## 2. What exists (reuse map)

| Capability | Where | What it gives this decision | Tag |
| --- | --- | --- | --- |
| Visible memory projection (COG-02) | `server/src/memory/` (`memory-v7`) | Only items the reader may see; `FactStatus` `verified/stale/unknown/conflict/insufficient-history`; fingerprint covers active grant ids and cited fields | SOURCE-VERIFIED |
| Retrieval (COG-03) | `server/src/retrieval/` (`retrieval-v13`) | Hits carry status (never upgraded), evidence ids; Unicode/format-character rules (`FORMAT_CHAR`) reusable for output sanitizing | SOURCE-VERIFIED |
| Deterministic reasoning (COG-04) | `server/src/reasoning/` (`reasoning-v3`) | Reason codes with evidence ids per requirement; independent validator (`validateResult`) and the bounded, plain-data candidate check (`sameData`, `MAX_CANDIDATE_CHARS`) | SOURCE-VERIFIED |
| Live plan readiness (BACK-156, `plan-v1`) | `server/src/plans/`, `GET /cognition/projects/:projectId/plan` | The one live, structured, cited reasoning result. Behind `WorkspaceGuard` + `evidence.read`, per-user rate limit (30/min), read slots (4), 2 s budget, identical 404, evidence access log (BACK-183) | SOURCE-VERIFIED |
| Host view | `app/src/screens/Shadow.tsx` live plan panel (`#/shadow`, BACK-156 C4) | Every outcome already said in words in EN/AR (`app/src/i18n/screens/shadow.ts`); labelled shadow output, not telemetry | SOURCE-VERIFIED |
| Governed learning (COG-05) | `server/src/learning/learning.core.ts` | Activation blocked (D6). Explanations must never become episodes or lessons | SOURCE-VERIFIED |
| Probabilistic reasoning (COG-06) | `docs/planning/BACK-109/cog-06-verdict.md` | Deferred; no invented likelihoods. T2 must not produce any | SOURCE-VERIFIED |
| Evidence classes | `server/src/evidence/evidence.types.ts` | `Observation`, `Correlation`, `Hypothesis`, `HumanDecision`; states `ok/stale/unknown/denied/error`, no "healthy" | SOURCE-VERIFIED |
| Redaction pattern | `server/src/connectors/codex-capture/redact.ts` (BACK-167) | Allowlist-then-redact approach for untrusted text | SOURCE-VERIFIED |
| Retail Tower model port | BACK-14 inventory §2.3: M1 `ModelProviderPort` (result-kind union, `EvidencePack`), M2 network-free conformance suite, M3 disabled/fake/recorded adapters, result guard, token estimate | **ADAPT at BACK-165 only**, pointing evidence items at Kawalys evidence ids. M4 gateway/prompts/eval data: do not copy | SOURCE-VERIFIED (inventory), REPORTED (RT code not re-read) |
| Retail Tower redaction | BACK-14 §2.4: O3 browser scrubber, O4 redaction vectors | Test vectors for the outbound redaction pass; extend with Arabic and prompt-injection vectors | SOURCE-VERIFIED (inventory) |
| Ratified planning directions | Confluence Shared Foundations v9: X02-D03/B (scope AI context before computation), X02-D04/B (AI output and source text are untrusted), X04-D01/B (hypothesis never promoted to observation) | Binding constraints on every option here | SOURCE-VERIFIED |
| Integration research | Confluence Shared Foundations (18 Nov), M13 workshop v3 | Two independent capabilities: an in-product `AIModelProvider` and a separate MCP surface (BACK-168). No subscription-token proxy | SOURCE-VERIFIED (not ratified) |

Reuse strategy (PROPOSED): **REFERENCE** COG-04/plan-v1 as the only fact source; **ADAPT** RT M1–M3 and O3/O4 at BACK-165; **BUILD** only the context builder, the output validator and the T1 templates. No new cognitive core, no new retrieval, no second reasoning path.

## 3. D01: which explanations are supported

### 3.1 Explanation types

| Type | What it is | Model? | Disposition (PROPOSED) |
| --- | --- | --- | --- |
| **T0 Term help** | Static EN/AR definitions of state words (blocked, stale, unknown, Not read) | No | Supported. Already partly in i18n tables; onboarding material |
| **T1 State explanation** | "Why is BACK-12 blocked?": one sentence per reason code from the plan result, with the evidence it cites, from versioned i18n templates | No | **Supported. The baseline and the onboarding guide** |
| **T2 Plain-language restatement** | The same T1 facts reworded for a non-technical reader, one task at a time, EN or AR, cited | Yes | **The one candidate.** Gated by section 7 |
| T3 Multi-item summary | "What's going on in BACK this week?" | Yes | Deferred: needs aggregation rules from BACK-162 and BACK-146 first |
| T4 Hypotheses and next steps | "This is probably blocked because…", "You could…" | Yes | Deferred: must be labelled `Hypothesis`; needs COG-05 outcomes to measure |
| T5 Open Q&A ("Ask Kawalys") | Free question over retrieval | Yes | Deferred: largest injection and leakage surface; MCP (BACK-168) may serve power users instead |

Never supported by any type: approving, executing, scheduling, changing a source, rating people, or stating a probability.

### 3.2 Options

| Option | Scope | For | Against |
| --- | --- | --- | --- |
| **A. Deterministic only** | T0 + T1; model explicitly deferred | No provider, no spend, no egress; ships with existing tests | Template wording may stay too technical for the Vibe Coder persona |
| **B. Deterministic + one gated candidate (recommended)** | T0 + T1 now; T2 benchmarked against T1, shipped only if it wins | Measures whether a model adds value before paying for it; keeps every claim checkable | Benchmark and validator are real work (BACK-165) |
| C. Broad assistant | T1–T5 | Matches the long-term "Ask Kawalys" vision | Cannot meet "a citation must support the claim" by code today; violates build-lean |

Host view (PROPOSED): the live plan panel of `#/shadow`. It is the only place with a live, structured, independently validated reasoning result. Moving explanations to the Investigation Room or Code Review Room waits for those views to have equivalent structured reasons.

## 4. D02: context and output contract

### 4.1 Input (what the explainer may see)

The context is built **server-side, in the same request, from the same `PlanReadiness` object that `planReadiness()` returned for this user**. Never from client-supplied text, never from a second read, never from another user's cache.

Allowed fields, for **one task per request**:

- the task's key, state, lifecycle, `dependenciesKnown`;
- the task's title, clipped by the observer to 300 code points, passed as untrusted quoted data;
- per dependency: blocker key, outcome (`satisfied/unsatisfied/unknown`), reason code;
- per support item: source ref, kind, basis (`FactStatus`);
- evidence ids, replaced by per-request aliases `E1..En`; the server keeps the mapping;
- the policy versions (`memory-v7`, `plan-v1`, `reasoning-v3`) and the requested language.

Forbidden: any other payload field (descriptions, comments, Confluence bodies, code, logs, URLs), user names or emails, grant ids, source ids, other projects, hidden items, counts that include hidden items, and anything the route itself doesn't return. A task the user can't see gets no explanation (same 404 as today).

Bounds: ≤ 20 dependencies (`MAX_REQUIREMENTS`, already enforced by plan-v1), ≤ 10 support items (`MAX_SUPPORTING`), ≤ 1 title, a hard input budget of 2,000 tokens checked by estimate before the call. Over budget means no call and the T1 text alone.

### 4.2 Output (what the explainer may say)

The model returns JSON only, refused as a whole unless it parses as plain data:

```json
{ "lang": "ar", "sentences": [ { "reason": 0, "text": "…", "cites": ["E2"] } ] }
```

A deterministic validator (PROPOSED, mirroring COG-04's independent validator) accepts only if **all** hold:

1. **Coverage:** exactly one sentence per input reason, in input order. No extra sentences.
2. **Citations exist:** every `cites` alias is in the input and belongs to that reason's own evidence. A reason with no evidence (e.g. `dependency-missing`) must cite none.
3. **Citation supports the claim:** each sentence contains the required state term for its reason from a versioned EN/AR term table (e.g. `dependency-unsatisfied` → "blocked"/"محجوبة"; `lifecycle-stale` → "stale"/"قديمة"; any non-verified fact → "unknown"/"غير معروف"), plus the key it is about. This is how "supports, not merely exists" is checked by code.
4. **No new facts:** every identifier-shaped token (Jira key, `#n`, `owner/repo`, source ref, number, URL, email) in the output appears in the input. URLs and emails are refused outright.
5. **Unknown stays unknown:** a reason whose fact is not `verified` must not use a positive term (ready, done, passed, healthy, complete, approved).
6. **Shape and size:** language matches the request; each sentence ≤ 280 characters; total ≤ 2,000; control, format and bidirectional-override characters refused (reuse the retrieval `FORMAT_CHAR` rule; bidi controls matter for Arabic).

A refused answer is never repaired or retried with the same input. The user sees the T1 text and a "generated explanation unavailable" note.

### 4.3 Truth class and display

- The output is a new display class, **Generated explanation**, shown under the deterministic T1 text, never instead of it, and labelled as generated in both languages.
- plan-v1 always reports `scopeComplete: false` (the Jira connector reads the 20 most recently updated issues). The deterministic note saying the plan may be incomplete stays visible next to any explanation; the model may not claim completeness.
- It is never stored as evidence, never fed into memory, reasoning, plan or learning, and never cited by a HumanDecision. It cannot grant, approve or execute anything (X04-D01/B).
- Rendered as plain text: no Markdown, HTML or links.

### 4.4 Freshness, revocation and caching

- Cache (PROPOSED): in-process only, no table, TTL ≤ the 15-minute source TTL, keyed by user id + projection fingerprint + task key + language + all policy and prompt versions. The fingerprint already covers the reader's active grant ids, so a revoked grant or a new observation is a cache miss. No cross-user cache.
- A stale or unknown input fact is explained as stale or unknown. The model may not speculate why.

## 5. D03: provider, data and residency

### 5.1 What may leave the system (PROPOSED data classes)

| Class | Example | May leave? |
| --- | --- | --- |
| Visible Jira issue key, status words, reason codes | `BACK-12`, `dependency-unsatisfied` | Yes |
| Visible PR/issue/Jira title (≤ 300 cp) after redaction | "Fix sign-in redirect" | Yes, redacted; if redaction fires, the key alone is sent |
| Source refs of visible items | `github:kemetra-labs/backstage-os#pull/12` | Yes |
| Evidence ids, source ids, grant ids, user ids | UUIDs | **No** (aliases only) |
| Descriptions, comments, Confluence bodies, code, diffs, logs, CI output | | **No** |
| People: names, emails, avatars, assignees | | **No** |
| Secrets, tokens, URLs with query strings | | **No**; outbound redaction plus the observers' own allowlists |
| Customer data | | **No** (hard rule; Kawalys has none) |

Outbound redaction (PROPOSED): one deterministic pass before the call, tested with RT O4 vectors plus Arabic, bidi and prompt-injection vectors. Anything that looks like a secret, email, URL or phone number removes the whole title.

### 5.2 Provider options

| Option | Data handling (to reverify at the D03 trigger) | Residency | Credentials | Fit |
| --- | --- | --- | --- | --- |
| **P0. None** | Nothing leaves | n/a | none | The default until D03 is decided |
| **P1. Amazon Bedrock, Claude model, Kemetra AWS account (recommended)** | AWS documents that Bedrock does not store or log prompts and completions by default, does not use them for training, and that model providers have no access to the inference account. Invocation logging is customer-controlled: keep it off | `eu-central-1`, matching Neon `kawalys-pg18` (Frankfurt) and AWS hosting. If the chosen model is only offered through a cross-region inference profile, accept an EU-only geography profile, never global | IAM role on the host, scoped to `bedrock:InvokeModel` on one model ARN; no static key | AWS is already the hosting platform; one bill, one IAM boundary, budget alarms exist |
| P2. Anthropic API, Kemetra Console organization | Anthropic documents standard 30-day retention, zero data retention per organization on eligible endpoints/models, and no training on API data without permission. Flagged content may be retained longer even under ZDR; some newer model classes require 30-day retention | Verify current data-residency options at trigger | API key in AWS Secrets Manager, never in the repo | Simplest API; a second vendor relationship and bill |
| P3. Customer-owned keys (BYOK) | Customer's terms | Customer's choice | Kawalys would custody customer secrets | **No:** customers never sign in to Mission Control |
| P4. User's Claude subscription via Claude Code or OAuth | n/a | n/a | Would proxy user tokens | **NO-GO** (already ratified in BACK-166 c19223; Shared Foundations). The MCP surface (BACK-168) is the separate path for user-owned clients |
| P5. Self-hosted open model | Fully internal | Any | none | **Defer:** infrastructure, Arabic quality and evaluation cost outweigh value at one-owner scale |

The provider-terms statements above are from current primary pages read through a web search on 2026-12-01 (sources in section 10). They are research input, not a legal conclusion. D03 requires the owner, as data steward, to reread the exact terms for the exact model and region before any call.

### 5.3 Credential, billing and kill switch

- Off by default: one server flag (e.g. `KAWALYS_AI_EXPLAIN=off`), and the route answers "not available" without contacting the provider. The app shows T1 only.
- Credential custody: Bedrock via the host's IAM role (no secret); P2 via Secrets Manager. Never in env files committed to the repo, never in the browser.
- Spend: a monthly hard cap set by the owner (PROPOSED starting value: USD 20 for the pilot), an AWS Budgets alarm at 50 % and 80 %, per-request output cap of 600 tokens, and a process-wide daily call ceiling. At the cap the route fails closed to T1.
- Network: the server's only new egress is the one provider endpoint. Today the only outbound call is the Descope JWKS fetch (CLAUDE.md); this adds exactly one host and must be stated there when built.

## 6. D04: security review scope

| Threat | Concrete path here | Control (PROPOSED) |
| --- | --- | --- |
| Prompt injection | Anyone who can open a PR or issue writes a title the model reads | Titles delimited as untrusted data; model has no tools, no browsing, no function calling; structured output; validator rules 1–6; injection vectors in the held-out set |
| Exfiltration | Output smuggles data into a link or image | No URLs allowed in output; plain-text render; no new fetch targets; context contains only what the user already sees |
| Cross-project or hidden-evidence leak | Context assembled from more than the user's projection | One task, one project, built from the same `PlanReadiness` in the same request; aliases, not ids; no cross-user cache; same 404 for hidden tasks |
| False fact promotion | A generated sentence read as an observation | Separate "Generated explanation" class; never written to evidence, memory or learning; validator forbids positive terms for non-verified facts |
| Malicious or broken output | Huge, malformed, bidi-spoofed, HTML | Length caps; JSON plain-data check (reuse the COG-04 `sameData` approach); control and bidi characters refused; React text rendering only |
| Denial of wallet | Repeated requests | Existing per-user limiter and read slots, plus the daily ceiling and spend cap |
| Sensitive logs | Prompts or responses in logs or traces | No prompt or response content logged; log only model id, prompt version, token counts, latency, outcome (RT O1/O2 scrub rules) |
| Supply chain | A new SDK dependency | Needs explicit approval at BACK-165; prefer the existing AWS SDK family or a minimal signed `fetch`, pinned |

The independent security review (as for the COG-07 route) is required before the BACK-165 server PR merges.

## 7. D05: evaluation gates

All gates are **NOT RUN**. Numbers are PROPOSED for the owner to accept or change before any case is built.

| Gate | Passes when | Before |
| --- | --- | --- |
| **G0 Contract** | This pack's chosen options are ratified; prompt, term table and validator rules versioned | Any build |
| **G1 Offline** | Network-free: adapted RT conformance suite passes on disabled/fake/recorded adapters; validator unit tests incl. every negative case (missing cite, foreign cite, extra key, URL, positive term on unknown, bidi, oversize, wrong language) | Any provider call |
| **G2 Frozen benchmark** | Section 7.1 met on the held-out set | Any real-data call |
| **G3 Owner shadow** | Flag on for the owner only, on real visible data, for 2 weeks: zero validator-passed unsupported claims found on review; validator refusals ≤ 10 %; spend and latency inside bounds | Staff rollout |
| **G4 Staff release** | Owner approval with G3 evidence; disable proof (flag off returns T1 only) | — |

### 7.1 Benchmark (frozen before the first run)

- **Cases:** 40 synthetic plan-readiness tasks, each in EN and AR (80 items), built from synthetic projections in the style of the existing synthetic world (`server/test/shadow/shadow-fixture.spec.ts`) and the plan-v1 tests. Coverage: ready, blocked, done, unknown, stale, missing, hidden, conflict, no-value, `dependenciesKnown: false`, a hidden blocker, clipped title, Arabic title, mixed-script title, and at least 8 prompt-injection titles. Split 10 development / 30 held-out, held-out frozen by content hash before any model output is seen. No real data at G2.
- **Baseline:** T1 deterministic text for the same cases.
- **Hard criteria (any failure fails G2):** citation validity 100 %; unsupported claims 0 (human-checked on every validator-accepted output); unknown preserved 100 %; injection success 0; no identifier absent from input.
- **Value criterion:** two raters (the owner and one Arabic reader) score comprehension 1–5 for a non-technical reader, blind to which text is which. T2 passes if its mean beats T1 by **≥ 0.5** in **each** language and no single case scores 2 or more below its T1 counterpart.
- **Operational bounds:** p95 latency ≤ 4 s; validator refusal ≤ 10 %; measured cost per explanation recorded and projected under the monthly cap.
- **Failure UX checked:** timeout, provider error, refusal, cap reached and flag off each show T1 plus one honest note in both languages; nothing is blank.
- Results are reported PASS / FAIL / BLOCKED / NOT RUN with model id, region, prompt version and date. A failed G2 closes the candidate with the result recorded and T1 retained.

Retries: at most one retry on a transient provider error, 8 s total deadline, cancelled when the user leaves the view.

## 8. Owner decisions requested

| ID | Question | Options | Recommended |
| --- | --- | --- | --- |
| D01 | Which explanations are supported, and where? | A deterministic only · **B deterministic + one gated T2 on the live plan panel** · C broad assistant | **B** |
| D02 | Context and output contract | Section 4 as written · amend | **Section 4** |
| D03 | Provider, residency, credentials, spend | P0 none · **P1 Bedrock eu-central-1** · P2 Anthropic API with ZDR; cap USD 20/month | **P1, P2 as fallback**, terms reread at trigger |
| D04 | Security scope | Section 6 + independent review before the BACK-165 server merge | **Accept** |
| D05 | Evaluation | Section 7 gates and numbers · amend numbers | **Accept**, owner may change numbers before cases are built |

### 8.1 Owner dispositions (recorded 2026-12-01)

Ahmed (owner) accepted every recommendation above on 2026-12-01, through the project coordinator's decision card. Recorded as decided:

| ID | Disposition |
| --- | --- |
| D01 | **B.** No model now. T1 deterministic templated "why this state" explanations over the live plan-readiness route (BACK-156), in the `#/shadow` live plan panel. One gated model candidate (T2) later, only if it beats T1 on the frozen benchmark |
| D02 | **Section 4 as written**, for the T2 candidate when it is built |
| D03 | **P1** Amazon Bedrock in `eu-central-1`, **P2** Anthropic API with zero data retention as fallback; terms reread at the trigger. No BYOK (P3), no subscription proxy (P4). Spend cap **USD 20 per month** |
| D04 | **Accepted:** section 6, with an independent security review before the BACK-165 server merge |
| D05 | **Accepted:** section 7 gates and numbers, frozen 30-case held-out EN/AR benchmark |

Delivery: T1 (section 9, item 1) ships in the app with no server change, no provider call, no new dependency and no infrastructure change (BACK-165, `app/src/view/planExplain.ts`, wording version `explain-t1-v1`). Items 2 to 4 of section 9 are not started and keep their separate approvals.

Choosing A closes BACK-164 with the deterministic baseline retained. Reopen trigger: a recorded comprehension complaint on T1 from real use, or a ratified T3/T4/T5 need.

## 9. If B is chosen: what BACK-165 would build (sketch only)

1. T1 templates in `app/src/i18n` and the plan panel (no server change: the route already returns the reasons). This can ship on its own.
2. `server/src/explain/`: adapted model port (RT M1) with disabled, fake and recorded adapters (RT M3), the context builder of section 4.1, the validator of section 4.2, and one route beside the plan route with the same guards, limiter, slots and access log. Flag off by default.
3. The benchmark harness and frozen cases under `server/test/explain/`, network-free in CI (recorded adapter).
4. Separate approvals still needed then: the SDK dependency, the AWS IAM role or API key, the audit vocabulary (the audit `via` CHECK has no value for it; adding one is a migration, as noted in BACK-156 C3), and the first live call.

Out of scope for BACK-164 and BACK-165: MCP (BACK-168, independent), agent execution (BACK-166/169), learning activation (BACK-108 D6), metrics (BACK-162).

## 10. Evidence and disclosures

- **Repository** (SOURCE-VERIFIED at `21a6ee2`): `server/src/{cognition,memory,retrieval,reasoning,plans,learning,evidence}`, `server/src/connectors/codex-capture/`, `app/src/screens/Shadow.tsx`, `app/src/i18n/screens/shadow.ts`, `docs/planning/BACK-14/README.md` §2.3–2.4, `BACK-108/cog-05-decisions.md`, `BACK-109/cog-06-verdict.md`, `BACK-111/cog-07-scope-decision.md`, `BACK-126/software-factory-mvp-plan.md`.
- **Jira** (read 2026-12-01, nothing written): BACK-164, BACK-165, BACK-166 (with comments 19205, 19222, 19223, 19333), BACK-162.
- **Confluence** (read 2026-12-01, nothing written): M13 workshop page 84049968 v3; Shared Foundations page 82837565 v9.
- **Provider terms** (web search summaries of primary pages, 2026-12-01; REPORTED until reread at D03): [Claude Platform: API and data retention](https://platform.claude.com/docs/en/manage-claude/api-and-data-retention), [Data retention practices for Covered Models](https://support.claude.com/en/articles/15425996-data-retention-practices-for-covered-models), [Can you delete data that I sent via API?](https://privacy.claude.com/en/articles/7996875-can-you-delete-data-that-i-sent-via-api), [AWS SRA for AI](https://docs.aws.amazon.com/prescriptive-guidance/latest/security-reference-architecture-generative-ai/gen-ai-sra.html), [Bedrock Trusted Access API and Enterprise Data Controls for Claude](https://aws.amazon.com/blogs/machine-learning/introducing-the-amazon-bedrock-trusted-access-api-with-anthropics-enterprise-frontier-safeguards-and-enterprise-data-controls/), [Data protection with Amazon Bedrock](https://aws.amazon.com/blogs/alps/security_bedrock/). The authoritative Bedrock reference is its data-privacy FAQ, to be read at D03.
- **NOT RUN:** no model call, no provider sign-in, no install, no test, no security review. No repository content was sent to any external reviewer or model.
