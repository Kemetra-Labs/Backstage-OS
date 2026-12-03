# LI-A01 (BACK-120, VIE-02): verified live evidence journey, D14 ledger

Release: Living Intelligence Alpha (Jira version 10033). Governing: KAWALYS-VNEXT-MASTER-PACK-R1, BACK-120 comment 19706, BACK-119 comment 19705.
Owner GO for LI-A01 (verify now + small MR, no deploy): 2026-12-03 19:44Z.

Judgments follow D14: PASS / BLOCK / REVIEW REQUIRED / NOT VERIFIED / NOT APPLICABLE. A required proof that has not been run is
NOT VERIFIED, never PASS. Evidence that comes from another SHA is not carried over.

## Baseline

| Item | Value |
|---|---|
| Engineering reference | GitLab `qanater-group2/Kawalys` `main` `29d0afbe` at preflight (CI/docs ahead of the runtime) |
| Runtime under test | pilot release `94a277b` (deploy run 47077313367, bff start 2026-12-03 09:37:24Z), REPORTED; re-confirm from the owner check output |
| Functional CI on `94a277b` | gate, live e2e, server, app e2e chromium 2/2 + webkit 3/3, pilot smoke: success (runs 47072987039, 47092640302) |
| Consented source | `kemetra-labs/backstage-os`, pinned repository id 1459201920 (`deploy/pilot/github-source.env`), BACK-52 grant |
| PR under inspection | Kemetra-Labs/Backstage-OS #284, the only open PR at preflight (not draft, updated 2026-12-03 08:13Z). Inspecting it is not a review or merge of it |
| Question | For the one consented repository: which PRs are open, which are drafts, how long each has gone without an update, and is the list complete as of its read (BACK-119 preflight §5) |
| Device / network / workload | owner's Windows 11 laptop, Chromium; real network to the pilot; 1 repository, 1 open PR (one page, PAGE_SIZE 20) |

## Acceptance (BACK-120 comment 19706)

| # | Criterion | Evidence | Judgment |
|---|---|---|---|
| 1 | Actual authorized PR, identity/source URL, observed revision/time | owner pilot check: room + inspector screenshots, `View on GitHub` URL, DB read times and `headSha` of #284 | NOT VERIFIED (pending owner check) |
| 2 | Completeness and freshness explicit; unknown review/CI/deploy stays unknown | owner check: whole list / lower bound, read age, Not read fields, verdict Unknown | NOT VERIFIED (pending owner check) |
| 3 | Scope before projection, uniform non-disclosure, revoked/foreign denial, derived state | CI live e2e `review-real-path.spec.ts`, `capped.spec.ts`, `session-lock.spec.ts` (synthetic upstream, real BFF + Postgres); BACK-228 pilot revoke proof. In-session revoke takes effect at the next read or reload (no automatic refresh by design) | REVIEW REQUIRED (bound is the next read); live revoke of the room on the pilot NOT VERIFIED (needs its own authorization) |
| 4 | No Live/Demo substitution | CI `demo-separation.spec.ts`; owner check: live mark, no demo badge | PASS on CI at `94a277b`; live NOT VERIFIED |
| 5 | List/DOM, keyboard/RTL, basic navigation | CI `review-room.spec.ts`, `review-webgl.spec.ts`, `nondisclosure.spec.ts`, BACK-223 live EN/AR; owner keyboard and Arabic check; manual accessibility acceptance is BACK-226 | NOT VERIFIED (live); BACK-226 open |
| 6 | No regression of existing functions | full CI green at `94a277b`; the LI-A01 MR has its own pipeline | PASS at `94a277b`; MR pending |
| 7 | D14 dispositions with exact SHA, config/workload, result, links | this file | in progress |

## Code change in this slice (GitLab MR, not deployed)

Portfolio → Code Review Room carried no project: the room opened the first visible project by key, and no test covered the hop.
The MR adds a per-project room link in live mode (outside the GitHub reads panel, which keeps its no-link rule), keeping the
language and other address parameters, plus tests:
- unit: `reviewSearchFor` builds only UUID project addresses and keeps the rest of the address;
- live e2e: Portfolio → room → inspector → source link, project and language kept, foreign project offered no link, revoked
  project offered no link after reload (both fail on the old code);
- fixture e2e: the default build keeps its single entry, outside the panel, and it reaches the room by keyboard in EN and AR.

Not in this slice: BACK-141 purge, BACK-225 / PR #284 polish, BACK-227 follow-ups, BACK-143 field additions, Living City.
Reaching the pilot needs a separately approved deploy, after the GitHub mirror (deploy path) has caught up with GitLab (BACK-220/221).

## Reservations kept

VIE eight workshops / 55 decisions MISSING (BACK-119). W02.5 supplemental criteria and W03 artifacts MISSING IN ARCHIVE.
The 28 Nov fixture-only authority is not extended by this ledger; the live-scope ruling for this check is the owner's GO above.
Android device and the real Egypt network remain NOT RUN (BACK-125).
