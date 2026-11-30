# BACK-156 C5: owner-run demo checklist (live task reasoning on Kawalys)

Status: **prepared, not run.** The owner runs it. It needs C1 to C4 merged. Each question is recorded as PASS or FAIL against what is true in Jira, with the evidence. Design: [live-reasoning-design.md](live-reasoning-design.md).

## Before the run

- [ ] C1 to C4 are merged, and the build under test is named (commit SHA).
- [ ] **A live Jira runner exists** (design section 6, "Gap found while building C1b"). Without it there is no real Jira data to plan from.
- [ ] The source is configured with the plan label (owner decision 2026-11-30), and **every demo issue, including every blocker you want resolved, carries it**. At most 20 labelled issues per project: above that the connector's window can leave tasks out. The plan says `scopeComplete: false` in any case (design section 5, "Known limitation").
- [ ] **Link type.** In Jira (BACK, *Project settings → Issue linking* or the site's link types), the dependency type is still named exactly `Blocks`, with inward text "is blocked by". C1 reads only that name. A renamed type would be read as "no blockers".
- [ ] Choose one real slice of work: 4 to 8 open BACK issues. Add *Blocks* links in Jira so that the slice has at least:
  - one issue with no blocker;
  - one issue blocked by an open issue;
  - one issue blocked by a done issue;
  - one issue blocked by an issue outside the demo scope (another project, or one you will hide).
- [ ] Write down the expected answer to each question below **before** opening Kawalys.

## Connection

- [ ] Fresh connection: connect the BACK Jira project and the Backstage-OS repository (`npm run source:connect`, runbook in `docs/planning/BACK-64/`).
- [ ] Note the time. Without the Q3(a) cache, the live read fits its 2 s budget only for about 4 days of history (BACK-154). A demo older than that shows an explicit "unavailable", which is a correct result, not a FAIL of these questions.
- [ ] Wait for one full poll (15 minutes), then open the shadow view's live reasoning panel.

## Questions (PASS or FAIL each, with evidence ids)

| # | Question | Expected (fill in first) | Kawalys said | PASS/FAIL | Evidence ids |
| --- | --- | --- | --- | --- | --- |
| 1 | Which tasks are ready? | | | | |
| 2 | Which are blocked, and by what? | | | | |
| 3 | Which dependencies are declared explicitly? | | | | |
| 4 | Which tasks can run in parallel? | | | | |
| 5 | Which task is the next safe one? | | | | |

## Negative checks

- [ ] **Hidden blocker.** Revoke your grant on the source that holds the outside blocker (or use one you cannot see). The blocked task shows `unknown`, and nothing on screen names or counts the hidden issue. Re-grant: it resolves.
- [ ] **Unread blockers.** Before the first v7 poll, a task shows "dependencies not read" (unknown), never ready.
- [ ] **Stale.** Stop polling for more than 15 minutes. Tasks and blockers turn stale or unknown, never ready.
- [ ] **Too large.** Give one issue more than 20 *Blocks* links: the plan says "scope too large" in words, with no task list.
- [ ] **Cycle.** Link two issues to block each other: the plan is refused (cycle), in words.
- [ ] **Language.** The panel in Arabic (RTL) says the same things, including "unavailable" and "may be incomplete".
- [ ] **Rollback.** Turning live mode off hides the panel and loses no evidence.

## Record

Results go in `docs/planning/BACK-156/<date>-c5-demo.md`. Record: the build SHA, the scope, the table above, the negative checks, and a NOT RUN list. Remove the demo *Blocks* links afterwards if they are not real dependencies.
