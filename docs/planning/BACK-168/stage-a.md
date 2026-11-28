# BACK-168 Stage A: read-only Kawalys context channel for external coding clients

Date: 2026-11-28. Base: `origin/main` b12d27c (BACK-128/52 runbook, #194). Status: **proposal for owner review. Not approved.**
Scope: decision and interface contract only. No code, endpoint, dependency, schema, auth or evidence-contract change, no live MCP server, no connection, no spend. Stage B (an actual surface) needs separate owner approval of Q1 to Q4 (section 6).

Jira-sourced statements (BACK-168, BACK-164, BACK-180, BACK-103, BACK-184 and the BACK-184 comments) are REPORTED: read via the Atlassian connector on 2026-11-28, not independently confirmed. Evidence tags used throughout: **SOURCE-VERIFIED** (read in this worktree or in a primary document on the access date), **REPORTED** (a secondary snippet or another session's statement, not read at the primary source), **TESTED** (a command run in this session), **NOT RUN**, **UNKNOWN**. Nothing in this document is TESTED beyond `git`, `sed` and `grep` checks of the cited lines (section 9).

## 1. Recommendation (read first)

**DEFER Stage B. Stage A closes with this documented defer.** It blocks nothing: in-product AI, the visual work and the owner-only Operational Personal Alpha do not depend on it (BACK-168 acceptance, first bullet; SOURCE-VERIFIED in Jira, read 2026-11-28).

Why, in four lines:

1. **Value can be measured without MCP.** The BACK-184 B+ brief's cognitive-value test C1 (10 pinned questions, same client and model, with and without permitted Kawalys evidence; proposed at least 8/10 correct with citations, at least 30% fewer tool calls or context tokens, zero unauthorized disclosure; `docs/planning/BACK-184/decision-brief.md:90`, work-package row `:110`; Jira BACK-184 comment 19203). The thresholds are proposals, not ratified measures whether Kawalys context helps. The same projections can be handed to the client by hand (paste or file); a copy/export view does not exist today (UNKNOWN), so this path needs a small owner-side step, not code in Stage A. MCP adds only distribution and convenience.
2. **Every client-facing path needs a credential path the server does not have.** The BFF authenticates only from an `HttpOnly; SameSite=Strict` session cookie and never reads a header token (`server/src/auth/auth.guard.ts:47`, `server/src/auth/session/session-cookie.ts:8`). An MCP client, a CLI or a script cannot present that. Closing this gap is an auth change, which Stage A may not design and the ticket gates behind Q2.
3. **The only role is owner and there is one principal** (`server/src/auth/capabilities.ts:17`, `Role = 'owner'`). No second user, no audience separation to test. A hosted multi-client surface has nothing to protect against yet.
4. **Prerequisites are not met**: no active real source (BACK-52 GitHub transport is implemented but inactive, `docs/planning/BACK-184/decision-brief.md:58`; activation is owner work), and the live search read is measured at 1.4 s at 7 days, against DEC-1's 500 ms interactive bar; the 2 s figure is only the cancel budget, and 500 ms needs the prepared cache (`server/src/cognition/cognition.controller.ts:19-24`; `docs/planning/BACK-184/capability-matrix.md:70` says real-volume performance must be solved first, PR #187).

**Reopen trigger (all must hold, in this order):** (a) at least one real, owner-consented read-only source is live (BACK-52), so there is something worth serving; (b) the C1 manual-handoff value test has been run on that real, consented evidence (a result on synthetic fixtures does not count) and passes its thresholds, once the owner has ratified them (decision-brief section 10, item 6); (c) the BACK-154/155 safety gates for live search are accepted, or search is excluded from the surface; (d) the owner has answered Q1 to Q4, Q2 first; (e) the proposed 2027-01-15 checkpoint, once ratified, outcome favours "evidence/MCP" (B+ brief section 7 option C, `decision-brief.md:123`, and the section 8 checkpoint, `:126`). The B+ brief has not been independently reviewed (it is a delegated planning decision, Jira BACK-184 comments 19203/19204, read 2026-11-28). If the checkpoint slips or lands elsewhere, the trigger stays closed until the owner re-dates it. C1 needs an owner and a date: proposed, the owner runs it by hand or names who does, so that the result is in hand before the checkpoint is held. Re-read the protocol and provider terms at that time (section 5 dates every claim).

## 2. One concrete journey

**Actor:** the owner, in a coding client they own and run themselves (Claude Code or Codex CLI), working in a repo that Kawalys already observes read-only.

**Question the client asks** (one question, read-only):

> "Before I touch the deploy workflow in project KEY: what is the current state of that project, are any of its sources stale or unavailable, which investigations are open, and what human decisions were already recorded on them? Cite the evidence."

**Why this one.** It is the narrow journey recorded in BACK-168 (project context plus evidence-backed search) and needs only reads. It needs no shell, filesystem, merge, deploy, issue-write, agent-dispatch or approval capability, so the stop rule (write/shell/dispatch tools) is **not** triggered. The client's own shell belongs to the user's client, not to a Kawalys tool.

**What a good answer must show:** source state per source (`ok|stale|down`, "Unknown is never Healthy"), the evidence ids behind each claim, and an explicit "no data" instead of a guess. Pass criteria for value are the B+ C1 thresholds above; they are proposals, not ratified.

## 3. Direct handoff vs MCP for that journey

| | A. Link / paste handoff (owner copies Kawalys output into the client) | B. Direct API from the client (HTTP with credentials) | C. MCP over stdio (local proxy) | D. MCP over Streamable HTTP (hosted) |
|---|---|---|---|---|
| Value for the journey | Same facts and citations; manual step each time. Enough to run the C1 value test. | Same facts, scripted. | Same facts, tool-discoverable by the client. | Same, plus reach for hosted clients such as claude.ai connectors and artifacts (capability-matrix.md:61). |
| Effort | Lowest. Needs a copy/export view; none exists today (UNKNOWN whether the UI can export). | Medium. Needs a non-cookie credential. | Medium to high. New process plus credential. | Highest. New public host, OAuth surface, deploy (nothing deployed: CLAUDE.md "nothing deployed"). |
| Security surface | None new. Human is the gate. Pasted text is still untrusted input for the client. | New credential path on existing routes. | Spec says stdio should take credentials from the environment, not run the OAuth flow, so a long-lived secret on the user's machine. | Public endpoint: audience-bound tokens, 401 with `resource_metadata`, discovery, rate limits, token lifecycle. Largest. |
| Maintenance | Almost none. | Low to medium (versioned JSON contract). | Medium: protocol revisions and client config drift. | Highest: protocol revisions, two clients with different auth behaviour, host operations. |
| Fits hard rules today | Yes. | No (auth change). | No (auth change plus new surface). | No (auth change plus new surface; CLAUDE.md: no MCP connection in the prototype; README "source-system adapters (MCP/REST/webhooks)" out of scope). |

Reading of the table:

- **The auth constraint is common to B, C and D**, not specific to MCP (SOURCE-VERIFIED: `auth.guard.ts:47` reads only the cookie; its header comment says it never accepts a provider JWT, `auth.guard.ts:25-26`). Only A avoids it.
- "No new endpoints" in this ticket applies to the **read operations**, which map onto existing handlers (section 4). A Stage B MCP endpoint (`/mcp`) is itself new surface and a separate approval.
- MCP's real advantage is distribution: one contract that several clients can discover. That advantage is worth paying for only after the value is shown (reopen trigger a).

## 4. If MCP is chosen: exact read operations mapped to existing handlers

Illustrative, not an approved tool inventory. Every row is an existing GET in `server/src`. The rate limit, in-flight cap and query checks live in the controller body (`cognition.controller.ts:64-71`) and the guards read the cookie (`auth.guard.ts:47`); only the work budget travels with the repository. The bounds below therefore hold only for a surface that goes through these controllers; how an adapter would do that is a Stage B design question, not decided here. Names follow the candidates recorded in BACK-168 (`understand_project`, `search_knowledge`).

| Candidate tool | Existing handler (file:line) | Capability and visibility (SOURCE-VERIFIED) | Bounds already in code |
|---|---|---|---|
| `understand_project` (part 1: project, sources, source state, open-item counts) | `server/src/portfolio/portfolio.controller.ts:31` (`GET /portfolio/:projectId`); list form `:22` | `evidence.read`; hidden project = 404 same as missing; persona header never read (`portfolio.controller.ts:1-3`) | List capped at `PROJECT_LIMIT = 100`, reports `capped` (`portfolio.repository.ts:13`) |
| `understand_project` (part 2: open investigations and their evidence) | `server/src/investigations/investigation.controller.ts:62` (`GET /investigations?projectId=`) and `:71` (`GET /investigations/:id`, returns visible evidence) | `evidence.read`; absent, malformed and invisible ids all 404 (`investigation.controller.ts:1-3`) | List capped at 100, detail evidence capped at 500, both silent (see gaps below) |
| `get_evidence` (one record with citations) | `server/src/evidence/evidence.controller.ts:91` (`GET /evidence/:id`); filtered list `:75` (`projectId`, `type`, `sourceId`, `investigationId`) | `evidence.read` plus active source grants; invisible = 404 or empty (`evidence.controller.ts:1-4`) | Record carries `sourceRef`, `observedAt`, `state`, `citations`, free-form `payload` (`evidence.types.ts:27-41`); list capped at 500 newest, no `capped` flag (`evidence.repository.ts:57`); by-id lookup needs the evidence UUID |
| `get_decision_history` | `server/src/evidence/evidence.controller.ts:107` (`GET /decisions`) | `evidence.read`; same visibility as `/evidence` on every page; cursor bound to its query | `limit` default 20, max 100 (`evidence.types.ts:64-65`; parser `evidence.controller.ts:52-58`) |
| `search_knowledge` | `server/src/cognition/cognition.controller.ts:57` (`GET /cognition/projects/:projectId/search?q=`) | `evidence.read` (`:58`); hidden = missing = malformed = 404 (`cognition.controller.ts:62-67,78`); header comment says database mode only (`cognition.controller.ts:2`) | Query at most 500 chars (`server/src/retrieval/retrieval.policy.ts:35`); 30 reads per minute per user (`cognition.controller.ts:18`); at most 4 reads in flight (`server/src/cognition/read-slots.ts:6`); 2 s work budget then generic error (`cognition.controller.ts:24`); at most 10 hits per call, fixed at the route (`search(projection, q)` passes no options, `cognition.controller.ts:79`; default 10 at `server/src/retrieval/retrieval.policy.ts:37`, max 50 reachable only internally, `server/src/retrieval/retrieval.policy.ts:38`, `server/src/retrieval/retrieval.search.ts:48-49`); hits carry title, kind, `sourceRef`, status, tier and **no excerpts** (`cognition.controller.ts:28-35`) |

Explicitly excluded (existing write handlers, never exposed): `evidence.controller.ts:127` (`POST /investigations/:id/decisions`), `:144` (`POST /investigations/:id/notes`), `investigation.controller.ts:47` (`POST /investigations`), `auth.controller.ts` session routes. Also excluded: `get_blockers`, `get_next_safe_task`, `analyze_impact`, `validate_proposal`, `retrieve_lessons` (no live reasoning, inferred dependency, verified impact or active learning exists; the COG-04 task engine is deliberately unwired, `cognition.controller.ts:5`).

Gaps found (to put to Stage B, not to fix here):

- `GET /decisions` filters by `investigationId` only, not by project (`evidence.controller.ts:107-125`). "Decisions for a project" would need either a loop over its investigations or a new filter. A new filter is a handler change, so out of scope.
- **Search hits carry no evidence id, so the journey's "cite the evidence" step has no clean path today** (SOURCE-VERIFIED). The route maps only title, kind, `sourceRef`, status and tier (`cognition.controller.ts:86`); the internal hit does hold evidence ids (`server/src/retrieval/retrieval.search.ts:39`) but the route drops them. `GET /evidence/:id` accepts only an evidence UUID (`evidence.repository.ts:451`) and `GET /evidence` has no `sourceRef` filter (`evidence.controller.ts:78-84`). The only path with current handlers is `GET /evidence?projectId=` and a client-side match on `sourceRef`, which is capped at 500 newest rows with no `capped` flag (`evidence.repository.ts:57,443`), so a match can silently miss. Exposing the ids is a handler change, out of scope here and a Q1 item. Whether the `sourceRef` of a memory hit and of an evidence row always agree is UNKNOWN.
- **Silent list caps (SOURCE-VERIFIED).** `GET /investigations` returns at most 100 rows, newest first, with no status filter and no `capped` flag (`investigation.repository.ts:12,49`), so older open investigations can drop out of "which are open". Evidence lists, including the evidence embedded in `GET /investigations/:id` (`investigation.controller.ts:78`), are capped at 500, also silently. "Partial results are never returned" holds only for the cognition read (2 s budget), not for these lists.
- **Portfolio shows GitHub sources only** (`portfolio.repository.ts:26,94`, `PORTFOLIO_PROVIDER = 'github'`). Jira and Confluence sources never appear in `understand_project` part 1, so "source state per source" would omit them silently, which conflicts with "Unknown is never Healthy". A Stage B gap to resolve before any surface claims per-source state.
- Evidence `payload` is free-form connector data. It must be treated as **untrusted text** by the client (prompt-injection risk), and Q3 decides which fields leave the server.

## 5. Current protocol and provider facts (access date 2026-11-28 for every URL)

**MCP specification.**

- The `latest` path resolved to revision **2026-07-28**. Standard transports are stdio and Streamable HTTP (each message is an HTTP POST to one endpoint; replies are JSON or a request-scoped SSE stream). Earlier revisions used a connection-scoped session with an `initialize` handshake, with a documented fallback. SOURCE-VERIFIED: <https://modelcontextprotocol.io/specification/latest/basic/transports> (resolved to the 2026-07-28 pages).
- Authorization is OPTIONAL. HTTP transports SHOULD conform to the authorization spec; stdio SHOULD NOT and instead takes credentials from the environment. Servers MUST validate that tokens were issued for them as audience (RFC 8707), MUST reject other tokens, answer invalid or expired tokens with 401, and answer insufficient scope with 403 plus `WWW-Authenticate` (`error="insufficient_scope"`). The spec builds on an OAuth 2.1 draft, RFC 9728 protected-resource metadata, RFC 8707, RFC 7591 dynamic registration and client ID metadata documents. SOURCE-VERIFIED: <https://modelcontextprotocol.io/specification/latest/basic/authorization>.

**Claude (Anthropic).**

- Remote connector authentication types: OAuth 2.0 (DCR or client ID metadata document), Anthropic-held client credentials, a static header credential (beta, limited organizations), or none. A `401` is required to start sign-in; a `WWW-Authenticate` on a `200` is ignored; only the first `authorization_servers` entry is used; discovery and token endpoints get 10 s (refresh 30 s); `client_credentials` machine grants are not supported. Hosted surfaces call back to `https://claude.ai/api/mcp/auth_callback`; **outbound traffic to the server comes from `160.79.104.0/21`**, so a hosted connector needs a publicly reachable host. Claude Code uses a loopback redirect on an ephemeral port. SOURCE-VERIFIED: <https://claude.com/docs/connectors/building/authentication.md>.
- Claude Code CLI can add a remote server and authenticate with `/mcp`; tool output cap 25,000 tokens (`MAX_MCP_OUTPUT_TOKENS`) and a timeout (`MCP_TOOL_TIMEOUT`). REPORTED (search snippets of <https://code.claude.com/docs/en/mcp> and <https://claude.com/docs/connectors/building.md>; not read at the source).
- Directory submission requires tool titles and read-only or destructive hints and OAuth 2.0 for authenticated services; the policy is now the "Anthropic Software Directory Policy" dated 2026-04-15. REPORTED (search snippet): <https://support.claude.com/en/articles/13145358-anthropic-software-directory-policy>. Directory listing is not needed for a private custom connector (UNKNOWN: not checked).
- Plan entitlement boundary: the help centre states the Agent SDK, `claude -p` and third-party app use signed in with a Claude plan still draw from subscription limits. REPORTED (a model-extracted answer from the page, not read in full): <https://support.claude.com/en/articles/15036540-use-the-claude-agent-sdk-with-your-claude-plan>. This says nothing about a third party hosting a context server; it only shows entitlement rules are active and change.

**Codex (OpenAI).**

- Codex CLI, the desktop app and the IDE extension share `~/.codex/config.toml` (or a trusted project's `.codex/config.toml`). It supports stdio servers and Streamable HTTP servers with a bearer token read from an environment variable (`bearer_token_env_var`), OAuth with CIMD or DCR, per-server `enabled_tools` / `disabled_tools`, `default_tools_approval_mode` (the `writes` mode prompts for tools not marked read-only), a default 60 s tool timeout and a 10 s startup timeout. SOURCE-VERIFIED: <https://developers.openai.com/codex/mcp.md> (served from learn.chatgpt.com).
- Consequence for Q2: Codex can send a static bearer from an environment variable. Hosted Claude connectors cannot do that for individuals (organization-owner beta only). The review subagent reports that Claude Code CLI also accepts static `--header "Authorization: Bearer ..."` with environment expansion (REPORTED: fetch of <https://code.claude.com/docs/en/mcp> by that subagent, not re-read here). So credential shape differs between hosted connectors and CLI clients, not between the two CLIs. A finding, not a design.

**Version skew (UNKNOWN).** Anthropic's connector page links the 2025-11-25 authorization spec while the current revision is 2026-07-28. No evidence was found of which revision each shipping client implements. Do not claim either client supports 2026-07-28. The review subagent also reports that the 2026-07-28 spec marks dynamic client registration as deprecated in favour of client ID metadata documents (REPORTED, not confirmed by me); the Claude and Codex docs above still support both.

**Provider terms (NOT RUN).** Only product documentation was read. The Anthropic consumer and commercial terms, the OpenAI terms and any rules on transmitting project context to a third-party-hosted tool were **not** reviewed; this is Q4 and needs the operator or legal reviewer. Do not collect or proxy a user's subscription login (BACK-168 Q4).

## 6. Stage B questions (owner decisions; none answered here)

**Q1, product owner, before Stage B: which workflow and which client, and which bounded operations?**
Options: (a) the journey in section 2 on Claude Code only; (b) the same on Codex only; (c) both; (d) hosted-client reach (claude.ai connector, artifacts such as the "Mission Room" experiment in BACK-180) first. Also decide whether `get_decision_history` without a project filter is acceptable (section 4 gap) and whether hits without evidence ids and excerpts are enough (section 4 gap: a client cannot cite from a hit today). Recommendation: stay deferred; if the owner wants evidence sooner, run the C1 value test by hand-pasting projections.

**Q2, security owner, before auth design: identity binding, audience, consent and scopes, token lifecycle and revocation, cross-client and cross-workspace protection.**
Facts for the decision: the server today accepts only the session cookie (`auth.guard.ts:47`); one role (owner); capabilities are `evidence.read`-style, not per client (`capabilities.ts`); hidden equals nonexistent is already the contract on every read in section 4. Questions to settle: is the MCP credential a different principal or the owner's own; one audience per client; a read-only scope that maps to `evidence.read` only; who revokes and how fast; how a client credential is kept from reaching write routes (the write handlers sit in the same controllers); whether stdio with a local secret is acceptable at all. **No token format, endpoint or guard change is proposed here.**

**Q3, data owner, before exposure: which fields and excerpts may leave the server, and what is logged and retained?**
Facts: `sourceRef`, state and timestamps are small; evidence `payload` is free-form and may hold titles, bodies or URLs; cognition hits carry none. External-client context transmission needs scoped consent (BACK-168). Decide the field allowlist, whether tool output is logged, retention, and how stale/unknown states are labelled so a client cannot read "no data" as "healthy". BACK-167 G6 retention/redaction (`docs/planning/BACK-167/g6-capture-retention.md`) is the nearest existing design; whether it applies to outbound reads is UNKNOWN.

**Q4, operator or legal reviewer, before any hosted runtime or billing claim: current terms, entitlements and cost.**
Facts: a hosted connector needs a public host and Anthropic egress access; nothing is deployed; the Neon database is not wired to a running service (CLAUDE.md). Open: provider terms (NOT RUN), who pays for hosting and for the client's model usage, support policy, and the rule not to proxy subscription credentials.

Limits and versioning (input to Q1/Q2, not decided): reuse the caps in section 4 as the starting contract (limit and cursor on decisions, 500-char query, rate limit per user, in-flight cap, 2 s budget, partial results never returned). Version the response by `retrievalPolicyVersion` (currently `retrieval-v13`, `server/src/retrieval/retrieval.policy.ts:33`) and a separate tool-schema version; pin the MCP revision at decision time and re-verify it (section 5 skew).

## 7. Trust rules any future surface must keep (from BACK-168, restated)

Tool descriptions and returned resource data are untrusted input. No model, client or tool text may widen permission or create a write tool. No shell, filesystem, merge, deploy, issue-write, agent-dispatch or approval capability. Grants are re-validated on every call, as the existing handlers already do per request. Disable and rollback must be a config switch, recorded with the real-client evidence and NOT RUN gaps.

## 8. Owner decisions requested

1. Accept **defer** for Stage B, with the reopen trigger in section 1.
2. Decide whether to run the C1 value test by manual handoff (no MCP), on real consented evidence, before the proposed 2027-01-15 checkpoint (itself unratified), and who runs it.
3. Name an owner for Q2 (security) and Q4 (legal) so they are answerable when the trigger fires.
4. Confirm that a future surface is read-only and out of the Alpha critical path.

## 9. Verification record

- TESTED: branch rebased on `origin/main` b12d27c; the cited lines were re-checked at the PR head.
- SOURCE-VERIFIED: every `file:line` in sections 1, 3, 4 and 6 was read in this worktree at b12d27c (PR head). A `sed -n` pass over every cited line was run (TESTED) and each matched its claim; a line number that stops matching after later commits is a defect in this document.
- SOURCE-VERIFIED: Jira BACK-168, BACK-164, BACK-180, BACK-103, BACK-184 read 2026-11-28 (read only; nothing written).
- REPORTED: B+ decision and PR #189 content as quoted in Jira comments and merged `docs/planning/BACK-184/`; Claude Code MCP page and directory policy (search snippets only).
- NOT RUN: any MCP server, client connection, auth flow, performance measurement, security review, legal review of provider terms, the C1 value test.
- UNKNOWN: client support for spec revision 2026-07-28; whether memory-hit and evidence `sourceRef` always agree; whether a UI export exists.
