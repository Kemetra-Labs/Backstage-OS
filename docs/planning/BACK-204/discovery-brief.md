# BACK-204: Infrastructure and Deployment Intelligence, discovery brief

Planning only. No code, schema, provider access, credentials, spend, deployment or action capability is authorized by this document. Evidence is exact main `edb55e30a1459dfd73cf162cff121e463cbda620` (2026-11-29). Claims were checked against the repository; nothing was read from a provider. Not read: the Confluence Central Decision Register, and BACK-143 and BACK-174, which have no `docs/planning` directory (BACK-174 content lives in `docs/DEPLOY-KAWALYS.md`, `server/migrations/README.md` and the BACK-64 runbook). Open decisions from earlier tickets may exist there; reconcile before approving anything below.

## 1. Recommendation

| Horizon | Disposition | Why |
|---|---|---|
| H0: registry contract and screen on synthetic fixtures (app only) | **GO** | Reuses the display contract, needs no server, schema or access, and settles the vocabulary cheaply. |
| H1: persisted read-only registry for **one** approved project (manual or imported metadata, later verified from GitHub) | **HOLD** for owner decisions Q1 to Q4 | Needs a schema decision (section 4) and a source-authorization decision. |
| H2: optional AWS / Neon / Cloudflare read-only sources, observability, risk assessment | **HOLD** | Each source is a separate access, data and budget decision. No evidence yet that H1 users need it. |
| H3: request / execute integration | **NO-GO** | Out of scope by the ticket. Recommendation, authorization, execution and evidence stay separate; no shell or general cloud control; BACK-203 provisioning is not registry capability. |

Value hypothesis, not market validation: the pilot already produces release identity (commit, digests, ledger, migration class, restore point) that lives only in run summaries, artifacts, host files and Jira comments. A registry would make that state queryable with its evidence. Whether anyone beyond the owner needs it is untested.

## 2. What already exists (reuse inventory)

**Evidence model** (server): `evidence` (type Observation | Correlation | Hypothesis | HumanDecision; state ok | stale | unknown | denied | error; `source_ref`, `observed_at`, `received_at`, jsonb payload up to 64 KB; append-only; forced RLS), `sources` with `classification` internal | restricted, per-user `source_grants` with one-way revoke, `audit_events` (append-only), grant-filtered reads (`server/src/evidence/visibility.ts`), a fail-closed source allowlist (`source-approval.ts`) and a logged, bounded read path. Migrations 0001, 0003 to 0007; policy in `server/migrations/README.md`.

**GitHub connector** (read-only GET port, per-request re-approval and grant check, scheduler off by default, minimum 15 minutes): maps repository, pull requests and issues only. Every failure becomes a `source_status` row that is never `ok`. Jira and Confluence mappers use the same shape.

**Display contract** (app): `TruthLabel`, `Connectivity`, `Freshness` (current | stale | unknown), `Health` (unknown never renders healthy), `Environment` (ci | lab | staging | production | unknown), `SourceAuthority`, `EvidenceReference` with `visibility` and `notReadReason`; components `HealthTriad`, `TruthChip`, `SourceChip`, `EvidenceDrawer`, `StateBlock`; screens Source Observatory, Portfolio, Mission Graph and Project with a Delivery panel. Fixtures already include a release item and `workflow_run` observations.

**Release identity** (deploy tooling): `images.yml` pushes digest-addressed GHCR images with SBOM and provenance; `deploy-kawalys.yml` writes a `kawalys-deploy-planned-ledger` (schema version 1: release SHA, PR, actor, run URL, image digests, required check, Images run, environment-gate read-back, release migrations) as an artifact plus a paste-ready Jira comment; `deploy/pilot/host/kawalys-deploy.sh` keeps `release.env` and `previous.release.env`, prints `KAWALYS_RESTORE_POINT time= lsn=` and ends in explicit states (`rolled_back`, `owner_decision`); `/process` is liveness and `/api/health` is readiness; migrations carry an additive | risky | destructive class checked in CI.

## 3. Overlap matrix (do not duplicate)

| Existing / planned work | Overlap with a registry | Rule |
|---|---|---|
| BACK-143 (source-backed PR, CI, release, deployment observations) | The registry's deployment and run facts. | The registry **consumes** BACK-143 observations; it adds no second GitHub mapper. If BACK-143 slips, H1 uses manual metadata only. |
| BACK-52 (GitHub source authorization) | Permissions for Actions, Deployments or Environments reads. | Any extra GitHub scope is a BACK-52 decision, not a registry decision. |
| BACK-174 (release operations) | Ledger, digests, migration class, restore point. | BACK-174 owns producing them; the registry only records and displays them. |
| BACK-203 (bootstrap automation) | Resource creation. | Provisioning is not a registry capability. Registry may later display what it created, read-only. |
| M05 evidence, M06 delivery, M07 signals, M14 governed actions | Evidence store, delivery trail, measurements, actions. | Reuse the evidence model and Delivery panel; actions stay M14 (H3, not approved). |

## 4. Minimal record contract (proposal)

One registry assertion = one evidence record (an Observation or an owner-attested declaration) with its source and timestamps. Fields, none of them secrets:

`project` · `service` · `environment` · `provider` + `resourceRef` (opaque id or name, never a connection string) · `release` (commit SHA, image digests) · `workflowRun` + `approvalRef` (ids or URLs only) · `migrationClass` + `migrationState` · `health` + `freshness` · `backupRef` (time and LSN or branch id) · `owner` (role, not a person's contact) · `observedAt` / `receivedAt`.

State vocabulary and where each already lives:

| Needed state | Today | Gap |
|---|---|---|
| observed | `TruthLabel.observed` | none |
| declared (owner-attested, not read from a provider) | no equivalent | **new label needed** (or reuse `proposed`, which is semantically wrong) |
| verified (declared fact matched to an observed one) | `correlated` needs a rule | needs a stated matching rule, e.g. ledger digest equals `release.env` digest |
| stale | computed client-side from `lastReadAt` and TTL | none; server stores none by design |
| unknown | `unknown` / `Freshness.unknown` | none |
| disconnected | revoked grant row; app `Connectivity.unavailable` | no stored state; display only |
| historical | none | new freshness value or a separate flag |
| restricted | `sources.classification` and `visibility` | not an evidence state; keep as a visibility rule |

Authority rules (non-negotiable): a merge or green CI never implies deployed; deployed requires a deployment or release-identity observation; missing proof is `unknown`, never healthy.

**Schema reality.** `sources.provider` allows only github, jira and confluence. Adding a provider (for example `registry`) is a destructive-class migration (the 0005 `DROP CONSTRAINT` pattern) and needs separate approval. There are no tables for environment, deployment, release or provider resource. H0 avoids all of this; H1 must choose between (a) a new provider value plus payload kinds, reusing `evidence`, or (b) new tables. Recommendation: (a), the smaller change, if Q2 is approved.

## 5. Data lifecycle and security boundary

- Metadata is project-scoped and visible only through an active grant, as today. A project's infrastructure metadata must not leak across grants: add the same non-interference tests the portfolio uses.
- No passwords, tokens, connection strings, secrets or unrestricted logs. Use an allowlisted payload schema, deny by default, like `connectors/codex-capture/redact.ts`.
- **Retention gap:** evidence is append-only with no erase path, so a redaction miss cannot be undone today (erasure is BACK-141, not delivered). This is the main reason H1 stays on HOLD until fields are allowlisted and the owner accepts the limit.
- Reads are logged in the same transaction as today; content is never logged.
- Every future source needs its own permission, revocation, retention, cost and failure-mode statement before access (H2).

## 6. Source options for H1

| Option | Supports | Cost / risk |
|---|---|---|
| A. Manual or imported JSON, owner-attested (`declared`) | Everything in section 4, honestly labeled | Staleness is the owner's burden; lowest risk and cost. |
| B. Existing GitHub evidence plus BACK-143 | Release and run identity for repos already authorized | Depends on BACK-143; may need extra GitHub scopes (BACK-52). |
| C. AWS / Neon / Cloudflare read-only | Resource ids, certificate expiry, restore points | New credentials and spend per source; defer to H2. |

Recommended path: A first (declared), then B to promote declarations to `verified` where a rule matches. Which records existing sources can support today: repository, PR and issue facts only. Everything else (digests, ledger, migration state, restore point, certificate expiry, Neon and Cloudflare ids, health history) is currently **unknown** to the app and needs A, B or an owner decision.

## 7. UX placement

Extend existing surfaces; no new top-level product: a registry lens on the Project screen's Delivery panel (environments and the release each runs), a row type in Source Observatory for each registry source, and the existing `HealthTriad` for every health claim. First slice shows synthetic examples only (H0), with `Environment` extended by `pilot` and `preview` if the owner wants them.

## 8. Pilot and success criteria

Pilot: **one explicitly approved project**. Candidate for approval: Kawalys itself (the `kawalys-pilot` environment), because its release identity already exists. The owner must approve; nothing is assumed.

Measurable criteria:
1. 100 percent of displayed registry assertions carry source, freshness and truth label (a regression test, like the HealthTriad guard).
2. A test proves merge or green CI alone never renders as deployed.
3. Missing or unreadable facts render `unknown`; `stale` and `down` never render healthy.
4. For the pilot environment, the displayed release digests equal the digests in `release.env` and the planned ledger, or the screen says they are unverified.
5. A cross-grant test shows no metadata of an ungranted project appears in lists, counts or errors.

## 9. Staged roadmap and owner gates

H0 (GO) → owner approves schema choice, label vocabulary and pilot project (Q1 to Q4) → H1 → owner reviews usage → H2 sources, each with its own gate → H3 only on a separate explicit approval, using external deterministic workflows. Implementation tickets are created only after the owner approves this scope.

## 10. Risks

- Scope creep into provisioning or action capability (BACK-203, M14): held out by the gates above.
- Duplicating BACK-143: mitigated by the consume-only rule.
- Redaction misses are irreversible today: HOLD until BACK-141 or an owner acceptance.
- A registry that looks authoritative while fed by stale manual entries: mitigated by `declared` plus `stale` and `unknown` states.
- The value hypothesis is untested beyond the owner.

## 11. Questions

| # | Question | Role | Decision trigger |
|---|---|---|---|
| Q1 | Approve the H0 spike and the pilot project (Kawalys itself?) | Owner | Before any H0 ticket |
| Q2 | Add a `registry` source provider (destructive-class migration) or new tables? | Owner + security reviewer | Before any H1 schema work |
| Q3 | Add a `declared` truth label and a `historical` freshness value to the display contract? | Product owner + frontend reviewer | Before H0 vocabulary is fixed |
| Q4 | Accept append-only metadata with no erase path until BACK-141, or wait for it? | Owner + security reviewer | Before H1 persistence |
| Q5 | Which extra GitHub scopes (Actions, Deployments, Environments), if any? | Owner (via BACK-52) | Before option B |
| Q6 | Is BACK-143 expected to deliver release and deployment observations in time for the pilot? | Engineering lead | Before choosing B over A |
