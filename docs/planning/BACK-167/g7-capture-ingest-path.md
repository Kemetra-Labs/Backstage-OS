# BACK-167 G7: ingest path for verifier-submitted Codex captures (draft for owner and security review)

**Status:** design proposal, 2026-11-28. Nothing is built.
- **Not authorized by this document:** any schema change, new capability, route, repository method, dependency or live run.
- **Inputs:** P0 contract (#191) §2, gaps G1, G7, G9, G10, G11; G6 retention and redaction (`g6-capture-retention.md`).
- **Kawalys baseline:** `a75e7f8`. An independent security review was resolved into this version (§8).

## 1. Existing controls this must not weaken (SOURCE, Kawalys at `a75e7f8`)

| Control | Where |
|---|---|
| `evidence.ingest` is "server-internal connector path only; no user role holds it" | `server/src/auth/capabilities.ts` |
| **Ingest has no HTTP route.** A syntax-tree guard test fails if a new production caller of `ingest` / `connectSource` appears. `evidence/evidence.repository.ts` is the write-path file. Sanctioned narrow callers today: `connectors/github/github.runner.ts` (`ingest`) and `ops/source-connect.ts` (`connectSource`). | `server/test/evidence/source-callers.guard.spec.ts` |
| `EvidenceRepository.ingest` behavior | `server/src/evidence/evidence.repository.ts` (`ingest`) |
| ↳ all-or-nothing batch, source-derived types only | |
| ↳ active grant required; the grant row is share-locked against a concurrent revoke | |
| ↳ forced workspace RLS | |
| ↳ **opens its own transaction and writes no audit row** | |
| Runner pattern | `server/src/connectors/github/github.runner.ts` |
| ↳ before any work: the source is visible, its identity is in the project's approved set, and the actor holds an active grant | |
| ↳ re-checks before each step; results `ingested` / `refused` / `revoked_mid_run` | |
| ↳ **writes no audit row** | |
| Operator commands connect as `kawalys_app` through the app pool, so RLS is forced. Workspace and actor come from `owner_binding`, not from command arguments. | `server/src/ops/source-connect.ts`, `server/src/connectors/github/github.wiring.ts` (`ownerRefreshActor`) |
| Audit row written inside the caller's transaction; metadata holds ids, codes and labels only | `server/src/audit/audit-row.writer.ts` |
| Idempotency record is the write's own audit row, looked up under an advisory lock inside the repository's transaction; no extra schema | `server/src/evidence/idempotency.ts`, the repository's idempotent writes |
| Evidence and audit tables are append-only (`ENABLE ALWAYS` triggers, no DELETE grant) | `server/migrations/0001`, `0003` |

## 2. Options

| Option | Description | Assessment |
|---|---|---|
| **A. Operator import command, plus one new repository method (recommended for P1)** | `ops/capture-import.ts`, run by the owner on the machine running the Kawalys server: `npm run capture:import -- [--dry-run] <capture> <manifest>`. It reads, validates, redacts (G6 §3) and derives rows (P0 §3) as pure functions. It then calls **one new repository method `ingestCapture`** (§3.2). | **Keeps the "no HTTP ingest route" invariant.** It follows the existing operator-command and runner patterns. Needs no new auth mechanism. For P1 the server runs locally on the owner's Windows machine (Docker stack), so the capture never travels. |
| B. Authenticated upload route | `POST /api/sources/:id/captures`, behind a new owner capability; the browser uploads in live mode | **Breaks the invariant.** It adds a multipart user write path and new attack surface. Raw captures would travel to a possibly hosted server, against G6 D-G6-2. **Defer** until a hosted, multi-machine pilot needs it, with its own security review. |
| C. Server reads a local path | The BFF reads a capture from a file path | **Reject:** path traversal and host coupling; fails when hosted |
| D. Kawalys launches Codex | App-server dispatch and observation | **Out of scope:** this is dispatch (BACK-169) |

**Recommendation:** Option A for P1 and the Personal Alpha. Option B is a DEFER with the trigger above.

## 3. Option A design

### 3.1 Prerequisite changes (each a separate, separately reviewed PR; none authorized here)

1. **G1 migration:** add the local Codex capture provider to `sources_provider_check`; optionally a column grant for `classification` (G6 §6).
2. **Source approval:** add the provider to `source-approval.ts` and its identity pattern. The capture-source label matches `^[a-z0-9-]{1,40}$` and forms `codex-capture:<label>`. Add an approved-sources configuration entry for it.
3. **Source creation:** extend `ops/source-connect.ts` (today GitHub-only, `githubEntriesToConnect`), or add a sibling, to connect the capture source through the existing `connectSource`. This makes one more narrow `connectSource` caller in the guard test.
4. **Repository method `ingestCapture`** in `evidence/evidence.repository.ts`, which is already the write-path file (§3.2).
5. **Guard test:** add exactly one narrow-caller entry: `ops/capture-import.ts` → `ingestCapture`. It gets no `ingest`.

### 3.2 `ingestCapture` (one transaction; this is why a new method is needed)

`ingest()` opens its own transaction and exposes no client. A caller therefore cannot hold a lock, ingest and write an audit row atomically. A crash between `ingest` and a separate audit insert would leave rows with no idempotency record, and a re-import would duplicate them. `ingestCapture` does everything in **one `inWorkspace` transaction**:

1. Take a transaction-scoped advisory lock keyed on `workspace:source:capture_sha256`.
2. Check that the actor's grant on the source is active, share-locked as in `ingest`.
3. Run the idempotency lookup. It searches `audit_events` for `action = 'capture.imported'`, `target_type = 'source'`, `target_id = <source id>` and `metadata.capture_sha256 = <sha>`, using the existing `audit_events_by_target` index. `kawalys_app` may read audit rows. If a row is found, return `already_imported` with its evidence ids. The grant check runs first, so a revoked source cannot learn whether a capture was already imported.
4. Insert the summary and row Observations, with the same validation as `ingest`.
5. Insert the `capture.imported` audit row (G6 §5 metadata).
6. Commit. Any failure rolls back everything.

### 3.3 The command (`ops/capture-import.ts`)

**Preconditions, in this order.** Any failure returns `refused <code>` and writes nothing. Codes are fixed enums, and the command never echoes file content, paths or parser text.

1. **Actor and workspace** come from `owner_binding` (as `ownerRefreshActor`), never from arguments.
2. **Source** exists, uses the capture provider and is in the approved set.
3. **File handling (TOCTOU-safe):**
   - resolve with `realpath`;
   - reject symlinks, junctions or other reparse points, UNC and `\\?\` paths, and non-regular files (pipes, devices);
   - walk up from the real path and refuse if any parent holds `.git`;
   - `open` once and `fstat` the descriptor;
   - read at most **5 MB** from that descriptor;
   - hash and parse **those same bytes**.
4. **Integrity:** the SHA-256 of the bytes read equals the manifest `capture.sha256`.
5. **Version gate** (P0 rule 11): `cliVersion` matches the pinned schema (`0.170.x`).
6. **Parsing:**
   - a custom line scanner, at most **20,000 lines**, each line at most 1 MB;
   - JSON nesting depth capped at 32;
   - duplicate keys mark the line `unknown` (G11);
   - `__proto__` and `constructor` keys are rejected;
   - `JSON.parse` alone is not used: it has no depth cap and keeps the last duplicate key.
7. **Payload size:** each derived payload is at most 64 KB after redaction (G10).
8. **`observed_at`:** the manifest `receivedAt`, but if it is in the future (more than 5 minutes ahead of server time) or older than 7 days, it is clamped to server time and the flag `observed_at_adjusted` is set.

**Dry run (`--dry-run`).** Required before the first real import and after any parser change (G6 §4). It runs every step except the transaction, and prints only the derived structure: counts, enums, lengths, flags. It writes nothing.

**Output:** `ingested {count, summaryEvidenceState}` | `already_imported` | `refused {code}`. Logs contain codes, counts and ids only. Control characters are stripped from anything printed.

### 3.4 Authority model (stated plainly)

- The evidence actor is the **bound owner** from `owner_binding`, not "whoever typed the command". Anyone who holds the server's database credentials and environment can run it. This is the same trust boundary as `ops/source-connect.ts` today.
- `evidence.ingest` stays held by no role. Authority comes from the sanctioned-caller list plus the source grant, exactly as for the GitHub runner.
- Evidence is `Observation`, with state from P0 §3. It is source-derived, never a human decision. Captures are **owner-attested**, not provider-signed (D-G7-5).

### 3.5 Revocation

Revoking the capture source grant (the existing one-way `revoked_at`) blocks later imports at step 2 of §3.2. Already-written rows remain, because the tables are append-only, but they are hidden from reads by the repository visibility rule that requires an active grant. Purge follows DEC-4 (G6 §2, §4).

## 4. Threats considered (Option A)

| Threat | Control |
|---|---|
| A forged or edited capture claims a run that never happened | Manifest SHA-256 binds the file to its manifest. **Residual:** the owner controls both, so this proves integrity, not authenticity. The evidence says "observed in an owner-submitted capture"; the outcome stays `not_verified` until the P1 oracle. |
| Secret leakage into the database or audit | G6 §3 allowlist with no free-text hashes; mandatory dry run; synthetic repo only until incident purge exists (G6 §4) |
| Unrecoverable redaction miss (append-only) | Dry run plus owner review; synthetic-only scope; incident purge tracked under the DEC-4 open work |
| DoS: huge file, many small lines, deep or huge JSON | 5 MB read cap on the descriptor, 20,000 lines, 1 MB per line, depth 32 |
| Prototype pollution or duplicate keys | Custom scanner rejects `__proto__`/`constructor` and flags duplicates |
| Replay or double import | `ingestCapture` advisory lock and audit lookup in one transaction |
| Concurrent runs of the command | Same advisory lock; the second run waits, then returns `already_imported` |
| Cross-workspace or cross-project write | Workspace from `owner_binding`; RLS; composite foreign keys; grant check (existing) |
| Revoke race | Grant share-lock inside the transaction (existing pattern) |
| New production caller elsewhere | Guard test gains exactly one entry for each new narrow caller (§3.1); any other caller fails CI |
| TOCTOU, symlinks, junctions, pipes, ADS/UNC paths | `realpath`, reject reparse points and non-regular files, open once, `fstat`, read once, hash the same bytes |
| Log injection | No echo of content or paths; control characters stripped; fixed codes |
| Backdated or future timestamps | `observed_at` clamp plus flag |
| Unknown shown as healthy | P0 summary rules; Flight Deck shows "outcome not verified" (G3) |

HTTP controls (origin and host checks, write rate limit) are **not relevant** to Option A, which has no route. They apply only if Option B is ever revisited.

## 5. Owner and security decisions

| # | Decision | Proposed |
|---|---|---|
| D-G7-1 | Ingest path for P1 | Option A; Option B deferred with re-entry trigger |
| D-G7-2 | Approve the §3.1 prerequisite changes (G1 migration, source approval, source creation, `ingestCapture`, guard entries) as separate reviewed PRs | Yes, one at a time |
| D-G7-3 | Limits | 5 MB, 20,000 lines, 1 MB per line, depth 32, 64 KB payload, `observed_at` window 7 days |
| D-G7-4 | Idempotency through the `ingestCapture` audit lookup (no new schema) | Yes |
| D-G7-5 | Accept the authenticity residual (owner-attested captures) | Yes, labelled in evidence and UI |
| D-G7-6 | Mandatory dry run and synthetic-only scope until an incident purge exists | Yes (same as G6 D-G6-5) |

## 6. Implementation outline (for later, separately approved slices; nothing here is built)

| File | Change |
|---|---|
| `server/migrations/0007_codex_capture_provider.sql` | G1 (separate PR) |
| `server/src/evidence/source-approval.ts` | Provider plus identity pattern |
| `server/src/ops/source-connect.ts` or a sibling | Connect the capture source |
| `server/src/evidence/evidence.repository.ts` | `ingestCapture` (§3.2) |
| `server/src/ops/capture-import.ts` | Command, preconditions, dry run |
| `server/src/connectors/codex-capture/{scan,derive,redact}.ts` | Pure functions |
| `server/test/connectors/codex-capture/*.spec.ts` | All eight P0 fixtures against `expected.json`; G6 §9 tests; refusal order; idempotency; concurrent runs; revoke race; TOCTOU (file grown after open is not read past the cap); symlink and junction refusal |
| `server/test/evidence/source-callers.guard.spec.ts` | Narrow-caller entries per §3.1 |

Tests are written red first. The P0 `expected.json` is the parser oracle.

## 7. Open items

- The **incident-purge mechanism** for append-only evidence and audit is part of the DEC-4 open purge work. Until it exists, scope stays synthetic-only.
- Option B's re-entry trigger: a hosted pilot where the owner cannot run commands on the server host.

## 8. Independent security review (fresh subagent, read-only, against the code at `a75e7f8`)

No critical findings. The review confirmed:
- Option A is not a weaker authority path: `kawalys_app`, forced RLS, actor from `owner_binding`;
- the no-route invariant, the narrow-caller guard, the share-locked grant and the append-only audit table are real;
- revoked-source rows are hidden from reads.

These findings were accepted:
- the single-transaction claim was impossible with `ingest()` → new `ingestCapture` method (§3.2), and the false implication that the runner writes audit rows is corrected (§1);
- "exactly one guard entry" was wrong, because source creation needs its own changes → §3.1;
- `classification` cannot be set → G6 §6;
- a redaction miss is unrecoverable → mandatory dry run, synthetic-only scope;
- low-entropy hashes leak content, and `source_ref` and metadata were outside the allowlist → G6 §3;
- missing items: Windows path forms, TOCTOU and reparse points, a JSON scanner, prototype keys, log injection, a timestamp clamp, explicit check ordering, DoS from many small lines, non-regular files and concurrent runs.

The review did not verify the HTTP origin, host and rate-limit claims; §4 now marks them as not relevant to Option A.

**TESTED: none** (design only).
