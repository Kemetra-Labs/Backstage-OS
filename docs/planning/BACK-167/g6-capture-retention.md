# BACK-167 G6: retention and redaction rule for Codex run captures (draft for owner approval)

**Status:** proposal, 2026-11-28. Nothing is built or enforced by this document. It is a prerequisite for storing any evidence derived from a `codex exec --json` capture.
- **Inputs:** P0 contract (`p0-codex-exec-mapping/contract.md`, merged in #191) §2.1 and gap G6. Ingest design in `g7-capture-ingest-path.md`.
- **Builds on (reuse):**
  - retention decision DEC-4 (`docs/planning/BACK-105/cog-02-decisions.md`), from the BACK-47 Personal Alpha pack §7;
  - the audit-row rule "ids, codes and labels only in `metadata`: never raw source content or secrets" (`server/src/audit/audit-row.writer.ts`);
  - BACK-16 §5.2 "references, not copies".
- **Kawalys baseline:** `a75e7f8`. An independent security review was resolved into this version (§8).

## 1. What is being retained

| Artifact | Where it lives | Content risk |
|---|---|---|
| Raw capture `run.jsonl` | Owner's machine, written by the user's own `codex exec` | **High:** full commands, command output, agent and reasoning text, file paths, possibly secrets |
| `-o` last-message file | Owner's machine | Medium: the agent's final answer |
| Verifier manifest | Owner's machine | Low: file hashes, versions, repo SHAs, times, exit code, local HMACs (§3) |
| Derived evidence rows | Kawalys PostgreSQL `evidence` | Low **if** §3 holds. **Rows are append-only with no DELETE grant** (`0003_evidence.sql` triggers), so a redaction miss cannot be undone today (§4). |
| Import audit row | `audit_events`, also append-only | Low: §5 fields only |

## 2. Retention rules (proposed)

| Artifact | Proposed rule | Basis |
|---|---|---|
| Raw capture and `-o` file | **Never leaves the owner's machine.** Not committed to any repo, not uploaded to the Kawalys server, not sent to any external service, review tool or model. This includes independent-review agents: the BACK-166 Codex review sent folder contents to OpenAI, and this rule prevents a repeat. Stored in one dedicated folder outside all repositories, for example `%LOCALAPPDATA%\Kawalys\captures\<capture-sha256>\`. **Deleted after the oracle verdict is recorded, and at most 7 days after capture**, or at once on owner request. | Minimizes the highest-risk copy |
| Manifest | Same folder and lifetime as its capture. Its file hashes are copied into the import audit row (§5), so deleting the file loses no proof. | Audit keeps the proof |
| Derived evidence rows | **DEC-4 as written:** Observations 180 days rolling. Rows cited by a retained decision are kept as long as that decision. A purge records its horizon per source (`evidence.purged` audit row). | Existing owner decision |
| Import audit row | **DEC-4:** kept until the workspace is deleted | Existing owner decision |

**Honest limits (must be shown wherever retention is claimed):**
- DEC-4's purge mechanism is still open. Until it is built, evidence rows are **not** deleted at 180 days. "180 days" is a policy, not an enforced behavior.
- Local deletion of raw captures is a manual or verifier-script step. Kawalys cannot prove it happened, and the UI must not claim it did.
- Revoking a source's grant hides its rows from reads (repository visibility rule) but does not delete them.

## 3. Redaction rule (allowlist, deny by default)

Only these values may reach a derived row's `payload` or `source_ref`, or the import audit `metadata`. Everything else is dropped before any database write. The validation runs **after** normalization; a value that fails becomes the literal `"unknown"` or is omitted, and the row state becomes `unknown`.

| Allowed value | Constraint |
|---|---|
| `line`, `item_N` | Integers; `item_N` matches `^item_[0-9]{1,6}$` |
| Event `type`, item `type`, item `status` | One of the P0 contract enums; else `"unknown"` |
| `exit_code` | Integer or null |
| `usage` counters, `usageState` | Integers; all-zero means `usageState: "unknown"` |
| Free-text **lengths** | Byte length only, for `command`, `aggregated_output`, `agent_message.text`, `reasoning.text`, `error.message`, MCP arguments/results, web search query/results, collab prompts. **No hash in the database:** an unsalted hash of short text can be confirmed by guessing. To match the local copy, the verifier keeps an HMAC-SHA-256 under a local key in the manifest. The key is never in the database or the repo. |
| `file_change` `kind` | Enum `add/delete/update` |
| `file_change` path | First convert `\` to `/`, then require `^[A-Za-z0-9._-]+(/[A-Za-z0-9._-]+)*$`, at most 300 characters and 200 paths per row (P0 G10). Rejected:<br>• `..` segments<br>• drive-relative (`C:foo`), UNC (`\\server\share`) and `\\?\` prefixes<br>• `:` anywhere (alternate data streams)<br>• Windows reserved names (`CON`, `PRN`, `AUX`, `NUL`, `COM1-9`, `LPT1-9`), with or without extension<br>A rejected path is stored as `{"pathRejected": true}` with no hash. Owner option D-G6-7: store depth and extension only. |
| Model reroute `from` / `to` | Only values in an **enumerated allowlist of known model ids**, kept in config; anything else becomes `"other"`. A character-class regex is not enough, because a pasted key would match it. |
| `thread_id` | UUID pattern only |
| `source_ref` | `^codex-exec:[0-9a-f]{64}:[0-9a-f-]{36}(#L[0-9]{1,6})?$`, built from the capture SHA-256 and a validated `thread_id` |
| Audit metadata strings | `cliVersion` matches `^codex-cli [0-9]+\.[0-9]+\.[0-9]+$`; schema pin id is a fixed enum; capture-source label matches `^[a-z0-9-]{1,40}$` |
| Capture and manifest SHA-256 | 64 hex characters. These are hashes of whole files with high entropy; they are not confirmable by guessing. |

**Never stored in any form in the database:** raw commands, command output, agent or reasoning text, error message text, MCP payloads, web search queries, collab prompts, or any hash of them.

The P1 oracle reads the final answer **locally**. Only its verdict (`pass` / `fail` / `blocked`, plus fixture id and fixture SHA-256) becomes evidence.

**Secret check as a second line, not the control:** before import, the verifier runs a deny-pattern scan over the few allowlisted strings: paths, labels and versions. Patterns cover key and token shapes and `.env`-style names. Any hit drops the value and adds the flag `redacted_by_pattern`.

## 4. Redaction-miss recovery (precondition for real imports)

Evidence and audit tables are append-only, with `ENABLE ALWAYS` triggers and no DELETE grant. A secret that slips into a payload therefore cannot be removed with today's code. Until a reviewed incident-purge mechanism exists (it is part of the open DEC-4 purge work):
- every import must first run in **dry-run mode** (G7 §3.3). Dry run prints the derived rows' structure without writing anything;
- the owner reviews dry-run output before the first real import and after any parser change;
- real captures are limited to the **disposable synthetic repo** of P1. No real project repo is allowed until the incident-purge mechanism exists.

## 5. What the import audit row may hold (`audit_events.metadata`)

| Field | Content |
|---|---|
| Capture | SHA-256 and byte length |
| Manifest | SHA-256 |
| Runtime | `cliVersion` and schema pin id |
| Derived summary | run state, summary evidence state, usage state |
| Counts | rows written, anomalies by kind, flags by kind |
| Rows | evidence ids written |

Each value is validated per §3. No paths, text, hashes of text or command content.

## 6. Classification

Proposal: the capture source should be `classification = 'restricted'`. **This is not possible today:**
- the app role may insert only `(workspace_id, project_id, provider, external_ref)` into `sources` (`0003_evidence.sql`), so the value would stay the default `internal`;
- no read path uses `classification`, so even a set value would enforce nothing.

Setting it needs the G1 migration plus a column grant. It stays a label until a read path enforces it.

## 7. Owner decisions (to record before any import)

| # | Decision | Proposed default |
|---|---|---|
| D-G6-1 | Raw capture lifetime | Delete after verdict, at most 7 days |
| D-G6-2 | Raw capture never leaves the owner's machine, including review tools | Yes |
| D-G6-3 | Derived evidence follows DEC-4 unchanged | Yes |
| D-G6-4 | §3 allowlist, deny by default; free text stored as length only; local HMAC kept in the manifest only | Yes |
| D-G6-5 | Mandatory dry run, and synthetic repo only, until an incident-purge mechanism exists (§4) | Yes |
| D-G6-6 | Accept that the 180-day purge is unenforced until the DEC-4 mechanism exists | Yes, stated in UI and docs |
| D-G6-7 | File paths: validated full relative path, or depth plus extension only | Full validated path for the synthetic repo; revisit before real repos |
| D-G6-8 | `restricted` classification, via the G1 migration and a column grant (a label only, until enforced) | Include in the G1 change |

## 8. Independent security review (fresh subagent, read-only, against the code at `a75e7f8`)

These findings were accepted into this document:
- unsalted hashes of short free text are confirmable by guessing, which contradicted "never stored even hashed" → length only, plus a local HMAC;
- `source_ref` and audit metadata were outside the allowlist → regexes added;
- the model-name regex would accept a pasted key → enumerated list;
- Windows path forms were missing → normalization and rejection rules;
- `classification` cannot be set by the app role and is not read → §6;
- there was no recovery from a redaction miss on append-only tables → §4 dry run and synthetic-only.

## 9. Tests a future implementation must carry (red first)

- Secret-shaped text in a command, its output, the agent message and the error message produces rows and audit metadata containing **neither the text nor any hash of it**. Only lengths appear.
- Paths with `..`, an absolute form, a drive-relative form, a UNC form, `\\?\`, an alternate data stream, `CON.txt` or 400 characters are all stored as `pathRejected`.
- A model id outside the allowlist becomes `"other"`.
- An unknown item type yields the literal `"unknown"`.
- Audit metadata keys and values match §5 (key allowlist plus regex assertions).
- `source_ref` always matches the §3 pattern.
- Dry run writes zero rows (asserted by row counts before and after).

**TESTED: none** (design only).
