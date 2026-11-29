# CI on Depot runners (current state: none; `main` back on GitHub-hosted)

Status: since PR-A (rollout step 2 below), no `ci.yml` job runs on Depot; `check-workflow-runners.sh` enforces it. The routing this page describes was live on `main` from PR #121 (merged 2026-11-26) until then, and is kept as history; every push run in that period put `app-e2e` and `server` on `depot-ubuntu-24.04-4` (measured below). The runner-group pin in "Open verification" is still not confirmed from a Claude session (org admin scope missing). Tracker: BACK-112. A rollout proposal for the real heavy suites of trusted PRs on Depot, feeding the required gate, with `main` back on GitHub-hosted runners, is in "Heavy CI on Depot for trusted PRs" (not implemented). The sections "What changed" to "Rollback" document that past `runs-on` routing for `app-e2e` and `server`; their kill switch and rollback steps no longer apply.
Scope of that routing (PR #121): infrastructure only. No test, shard, classifier, gate or job-name change. The repository stays public. Depot CI (`.depot/workflows`) is not used.

## What changed (history, PR #121 until PR-A)

| Job | Pull requests, forks, other refs | Push to `main`, manual run on `main` |
|---|---|---|
| `classify`, `root`, `app-check`, `g1`, `gate` | `ubuntu-latest` | `ubuntu-latest` (unchanged) |
| `app-e2e` (4 jobs), `server` | `ubuntu-latest` | `depot-ubuntu-24.04-4` (4 vCPU, 16 GB) |

The expression, identical in both jobs:

```
github.repository == 'Kemetra-Labs/Backstage-OS' && github.ref == 'refs/heads/main'
  && (github.event_name == 'push' || github.event_name == 'workflow_dispatch')
  && vars.DEPOT_RUNNERS != 'off' && 'depot-ubuntu-24.04-4' || 'ubuntu-latest'
```

Also changed in those two jobs: `actions/checkout` now has `persist-credentials: false` (no step pushes, so the token is not left in `.git/config` on a shared runner image).

`gate` and `classify` stay on GitHub-hosted runners so the required check `Playwright (chromium + webkit)` keeps being reported by the GitHub Actions app (check source app id 15368, as in branch protection) and a Depot outage can never remove it.

## Security model (history, PR #121 until PR-A)

1. **The routing expression is defence in depth, not the barrier.** Pull requests (same repo or fork) and `workflow_dispatch` from other branches resolve to `ubuntu-latest` through the ternary. But a pull request run reads `ci.yml` from its own merge ref, so a same-repo PR author, or a fork contributor after a maintainer's approval click, can write `runs-on: depot-ubuntu-24.04-4` unconditionally, and the ternary does nothing against that. **The only barrier for that case is item 2. It is an organization setting this session could not verify: do not merge until it is confirmed.**
2. **Runner group allowlist (owner setting, NOT verified from this session).** The Depot runner group must restrict workflows to `Kemetra-Labs/Backstage-OS/.github/workflows/ci.yml@refs/heads/main`. With that pin, a run on `refs/pull/N/merge` or on a feature branch cannot use the group even if it asks for the label: the job waits unassigned and never runs (**UNVERIFIED** on this org; the proposal below relies on it only through the 10-minute `unavailable` rule, which then falls back). A stronger confirmation (needs a pushed branch, so it needs the owner's approval): open a throwaway same-repo PR whose workflow requests the Depot label unconditionally and check that its job stays queued, then close the PR.
   **Trust model:** "trusted main" means anyone with write access. Branch protection has no required reviews and does not enforce admins (checked), so a collaborator can merge their own PR and that code then runs on Depot. Acceptable for a one-person team; revisit when contributors are added.
3. **No other group may serve Depot labels or accept public repositories without the pin.** Not verified from this session (see "Open verification").
4. **Token and secrets.** Workflow-level `permissions: contents: read` is unchanged and repository default workflow permissions are `read` with `can_approve_pull_request_reviews: false` (checked). These jobs use no secrets. `pull_request_target` is not used anywhere and must not be added to this workflow.
5. **Fork pull requests.** Repository setting `fork-pr-contributor-approval` is `all_external_contributors` (checked): every external contributor's workflow run needs maintainer approval. Even after approval the job runs on GitHub-hosted runners.
6. **Cache isolation.** Per Depot's documentation (not verified here), Depot runners transparently use Depot Cache for `actions/setup-node` (`cache: npm`), scoped by repository with no branch isolation. Because only trusted main runs execute on Depot runners, nothing from a PR can write to it, if the pin in item 2 holds. Do not move PR jobs to Depot runners without revisiting this (see "Heavy CI on Depot for trusted PRs" below). Depot cache disks (`depot/cache-mount`) are organization-wide and are not used here.
7. **Credential persistence.** Checkout does not persist the token (above). Per Depot's documentation (not verified here), runners are ephemeral EC2 instances that are never reused.
8. **Kill switch.** Repository variable `DEPOT_RUNNERS=off` sends the next run back to `ubuntu-latest` without a code change.

## Open verification (owner, one-time, before merging)

This session's token cannot read organization runner settings (`admin:org` scope missing). Please confirm, or run the commands after `gh auth refresh -h github.com -s admin:org`:

```powershell
gh api orgs/Kemetra-Labs/actions/runner-groups --jq '.runner_groups[] | {name, visibility, allows_public_repositories, restricted_to_workflows, selected_workflows}'
gh api orgs/Kemetra-Labs/actions/runners --jq '.runners[] | {name, labels: [.labels[].name]}'
```

Expected: exactly one group serves the label `depot-ubuntu-24.04-4`; it has `restricted_to_workflows: true` with `selected_workflows` equal to the single `ci.yml@refs/heads/main` entry (after the trusted-PR rollout below: that entry plus `ci-depot-pr.yml@refs/heads/main`); every other group either contains no Depot runners or has `allows_public_repositories: false`.

**The Default-group question (blocks merge).** Depot's documentation says its runners register in the organization's **default** runner group, and its setup guide asks you to enable "Allow public repositories" on Default. If the Depot runners live in Default, pinning Default to one workflow affects the whole organization, and leaving Default unpinned means a Backstage-OS pull request that edits `runs-on` could run on Depot, which is exactly the bypass this design must prevent. Confirm that the Depot runners are in a **dedicated** group (not Default) and that Default either has no Depot runners or does not allow public repositories. Also confirm that no other repository needs the label: a search of the default-branch workflow files of all 8 Kemetra-Labs repositories for `depot-ubuntu` found 0 hits on 2026-11-26 (GitHub code search can lag), and `depot jobs` could not list actual usage because it needs a Depot organization token, which this session does not have. Retail-Tower-Erp's earlier Depot runs were Depot CI runs, not runner jobs.

Checked from this session with `gh api` on 2026-11-26 (`repos/Kemetra-Labs/Backstage-OS/branches/main/protection`, `.../actions/permissions/workflow`, `.../actions/permissions/fork-pr-contributor-approval`, `.../actions/runners`): branch protection on `main` requires only `Playwright (chromium + webkit)` (source GitHub Actions, app id 15368, `strict: false`, no required reviews, admins not enforced); default workflow permissions `read`; fork PR approval `all_external_contributors`; no repository-level self-hosted runners registered. Everything said about Depot's own behaviour (cache scope, ephemeral instances, runner group registration) comes from Depot's documentation and was not tested.

## Validation done before review

- `ci.yml` parses; the job set, names, `needs`, matrices, shard counts and `if:` conditions are identical to `main` (only `runs-on` and the checkout `with:` differ in two jobs).
- Routing simulation (a Python re-implementation of the logic, not GitHub's own evaluation; GitHub parses the real expression for the first time on push): push main and manual run on main use Depot; pull request (same repo or fork), manual run on another branch, a push to a fork's own main, and `DEPOT_RUNNERS=off` use `ubuntu-latest`.
- Run in this session on 2026-11-26: `bash .github/scripts/test-classify-changes.sh`: 41 passed. `bash .github/scripts/test-ci-gate.sh`: 19 passed. (They do not read runner labels.)
- The workflow cannot be run on Depot runners without pushing; the first run after merge is the activation test (below).

## Activation and benchmark

Because the PR run itself stays on GitHub-hosted runners, activation happens on the first push to `main` after merge (the workflow change is a `.github/` change, so the classifier selects every suite). Then:

```powershell
# the five heavy jobs of that run, with runner label, duration, status
gh api repos/Kemetra-Labs/Backstage-OS/actions/runs/<run-id>/jobs --jq '.jobs[] | [.name, .runner_name, .labels[0], .started_at, .completed_at, .conclusion] | @tsv'
depot jobs --repo Kemetra-Labs/Backstage-OS --runner-label depot-ubuntu-24.04-4 --output json
depot jobs metrics <github-job-id> --repo Kemetra-Labs/Backstage-OS --output json   # CPU and memory
depot jobs analytics --repo Kemetra-Labs/Backstage-OS --job "App e2e" --output json
```

Record at least three runs. Compare with the GitHub-hosted baseline (run 45858400387, 2026-11-26): chromium 1034 s, WebKit shards 812, 860, 581 s, server 54 s, whole run 1061 s. Expected from the Depot CI pilot, **not yet measured on runners**: about 1.65x faster per job. Accept if test counts are unchanged (chromium 1242 passed + 59 skipped, WebKit 1225 passed + 76 skipped across shards; server 49 suites, 753 tests) and there are no new failures or flakes. Confirm Docker and Testcontainers work on the first `server` job.

## Rollback (history, PR #121 until PR-A)

1. Fastest, no PR: set the repository variable and re-run.
   ```powershell
   gh variable set DEPOT_RUNNERS --body off --repo Kemetra-Labs/Backstage-OS
   gh workflow run ci.yml --ref main --repo Kemetra-Labs/Backstage-OS
   ```
   Use a fresh `workflow run` (manual runs always select every suite). Do not rely on `gh run rerun`: whether a re-run re-reads `vars` was not verified. The variable only affects runs that start after it is set. A job already queued for a Depot runner that never gets one (Depot outage, the pin rejecting it, the Depot app uninstalled, a label typo) is **not** bounded by `timeout-minutes`, which only starts when a runner picks the job up; GitHub's own queue limit is much longer (about a day, from memory, not verified), and the `gate` of that run waits for it. So always cancel the stuck run first with `gh run cancel <run-id>` (or `POST /repos/Kemetra-Labs/Backstage-OS/actions/runs/<id>/force-cancel`), then start the fresh run.
2. Revert the PR (restores `ubuntu-latest` in both jobs).
3. Stop the leak of cost or access entirely: remove the workflow pin or the repository from the runner group, or uninstall the Depot GitHub App.

Merge protection for pull requests is unaffected by a Depot outage: PR runs never use Depot and the required check comes from `gate`, which never leaves GitHub-hosted runners. The `gate` result on the push-to-`main` commit itself is affected while a Depot job is stuck or failing (it waits or goes red), which is why step 1 says to cancel and re-run.

## Heavy CI on Depot for trusted PRs, `main` on GitHub-hosted only: rollout proposal (not implemented)

Status: proposal, 2026-11-28, for owner approval. No workflow, setting, variable or spend changes until separately approved. Rollout step 2 (PR-A, #208: `main` back to GitHub-hosted, chromium in 2 shards, static check) is merged. Step 3 (PR-B: `ci-depot-pr.yml`, `depot-trust.sh`, `depot-result.sh`, the gate rules) is implemented with `DEPOT_PR_RUNNERS` unset, so nothing runs on Depot; steps 4 to 6 (owner settings, switch, verification) are not done. It replaces the advisory-duplicate design merged in PR #203.

Goal (owner, 2026-11-28): get the most practical value out of the Depot allocation.
- Depot runs the real heavy suites for trusted PRs. `main` runs on GitHub-hosted runners only (owner decision, 2026-11-28).
- Those results feed the required gate. There is no permanent duplicate run.
- GitHub Actions stays the orchestrator, and light jobs stay on GitHub-hosted runners.
- Untrusted PRs and an explicit fallback run on GitHub-hosted runners.

Every claim about GitHub or Depot behaviour is marked **VERIFIED** (source read 2026-11-28) or **UNVERIFIED**.

### Activation gates (owner, before anything is switched on)

None of these can be read from a Claude session:
- `gh api orgs/Kemetra-Labs/actions/runner-groups` returns 403 without `admin:org`.
- Depot billing has no CLI.
- `depot org show` works and returns org `98wtf0b53j`, but shows no balance.

The rollout stops at the first "no".

1. **Runner group.** `gh auth refresh -h github.com -s admin:org`, then run the query in "Open verification" above.
   - Required: one dedicated group (not Default) serves `depot-ubuntu-24.04-*`, with `restricted_to_workflows: true`.
   - Required: no other group serves Depot labels to public repositories.
   - If this organisation's GitHub plan cannot restrict a group to workflows, stop. Today's `main` routing is not safe either. The docs quoted below are the Enterprise Cloud pages; whether Free or Team can restrict a group is **UNVERIFIED**.
2. **Grant and billing.** In the Depot dashboard, record:
   - the plan;
   - the remaining grant or credit balance and its expiry;
   - this month's GitHub Actions runner minutes;
   - a **usage cap**, set to the grant or budget. Usage caps exist on every plan: **VERIFIED**, [pricing](https://depot.dev/pricing).
3. **Depot Cache.** In Depot org settings, note whether "Allow Actions jobs to automatically connect to Depot Cache" is on. The setting's name comes from Depot's agent skill and is **UNVERIFIED** on the public docs. See "Cache" for why this proposal does not depend on it.

### Measured today (2026-11-28, `gh api …/runs/<id>/jobs`)

| | GitHub-hosted, PR runs (n=11) | Depot `-4`, `main` push runs (n=9) |
|---|---|---|
| Queue to start | 2 to 3 s | about 1 s |
| App e2e chromium (1 job, the critical path) | 907 s mean | 658 s (1.38x) |
| App e2e WebKit, 3 shards (longest / sum) | about 781 s / 2011 s | about 470 s / 1248 s (1.61x) |
| Server, Postgres via Testcontainers | 116 s | 58 s (2.0x) |
| Whole run = time to `gate` | 963 s = 16.0 min | 679 s = 11.3 min |
| Setup steps (checkout, node, npm ci with cache, browser install) | 40 to 60 s per job | about 10 s per job |

PR runs: 46183706864, 46179636750, 46172003610, 46158664695, 46151915208, 46151637143, 46148818233, 46142098412, 46139490157, 46136878963, 46135131097. `main` on Depot: 46185022428, 46181142336, 46173347865, 46164248607, 46164194725, 46144067040, 46140788132, 46136470441, 46131663081.

Rate, 2026-11-16 to 2026-11-28:
- PR runs: 113 heavy out of 266, about 282 heavy PR runs a month.
- `main`: 82 heavy pushes, about 205 a month.

One heavy run on Depot is 32.7 elapsed min = 65.5 billed min = **$0.39**. **VERIFIED**: `-4` costs $0.012 per minute with a 2x multiplier ([runner types](https://depot.dev/docs/github-actions/runner-types)), and additional usage costs $0.006 per billed minute ([pricing](https://depot.dev/pricing)).

### The proposal

**Trust rule.**
- `main`: push and manual runs on `main` run on GitHub-hosted runners only (point 1). `ci-depot-pr.yml` never runs tests for `main`.
- A PR is trusted for Depot when all of these hold:
  - its head repository is this repository;
  - its run actor and triggering actor are not bots (`[bot]`);
  - its changes (merge ref against its first parent) touch **nothing under `.github/`**.

Everything else runs exactly as today on GitHub-hosted runners: forks, bots, CI-editing PRs, and any run where a check fails.

**Trust boundary, stated plainly.** `gate` runs `ci-gate.sh` from the PR's merge ref, and a PR run uses the PR's own `ci.yml`. So a PR that edits `.github/` can already make the required check pass without running any tests, today and after this change. That includes a fork, once a maintainer clicks approve. The real controls for that are maintainer review of `.github/` diffs and the fork-approval setting. What this design adds is protection against mistakes and races (stale runs, wrong commit, outages), and the guarantee that no PR code ever gets a Depot runner through its own workflow file.

**1. `main`: back to GitHub-hosted only.** In `ci.yml`, `app-e2e` and `server` get `runs-on: ubuntu-latest`. This replaces the `DEPOT_RUNNERS` expression, so `ci.yml` no longer names any Depot label. `persist-credentials: false` and `cache: npm` stay; no `main` job reads Depot Cache any more.
- Cost of this: the `main` push run, and the `gate` on each merged commit, go from 11.3 min (Depot, measured) back to about 16 to 18 min. That is about 5 to 7 min more. Merging PRs is not affected, because `strict: false`.
- Depot spend for `main` drops to zero, about 13,400 billed min a month.

**2. Trusted PRs: a pinned dispatcher.** A PR's own `CI` runs on `refs/pull/N/merge` and can never match a branch pin. **VERIFIED**: "Pin non-reusable workflows to a branch … Only jobs directly defined within the selected workflows will have access to the runner group" ([GitHub](https://docs.github.com/en/enterprise-cloud@latest/actions/how-tos/manage-runners/larger-runners/control-access)). So the Depot jobs for PRs live in a new file, `ci-depot-pr.yml`. It is triggered by `workflow_run: { workflows: [CI], types: [requested] }`, and GitHub always reads and runs it from the default branch. **VERIFIED**: "GITHUB_REF: Default branch"; the workflow must exist on the default branch ([events](https://docs.github.com/en/actions/reference/workflows-and-actions/events-that-trigger-workflows#workflow_run)).
- `run-name: depot-pr ${{ github.event.workflow_run.id }} ${{ github.event.workflow_run.run_attempt }}`. This binds each Depot run to exactly one attempt of one `CI` run. Every `CI` run produces such a run of `main`'s file; only `admit` decides whether it runs any tests.
- Job `admit` runs on a GitHub-hosted runner and executes no PR code. It uses the event payload and git only, under `shell: bash`, and every error fails closed (no Depot job). It requires all of these:
  - `github.event.workflow_run.event == 'pull_request'`;
  - `github.event.workflow_run.path == '.github/workflows/ci.yml'`. This rejects `main` pushes, so there is no duplicate `main` run, and it rejects any other workflow named `CI`, for example one added on a PR branch;
  - `github.event.workflow_run.head_repository.full_name == github.repository`;
  - `github.event.workflow_run.pull_requests[0].number` is present; if it is empty, reject;
  - neither the actor nor the triggering actor is a bot;
  - `vars.DEPOT_PR_RUNNERS == 'on'`.
- Once those pass, `admit`:
  - fetches `refs/pull/<n>/merge` and records its SHA as `MERGE`. This is the same commit the PR's `CI` tests as `github.sha`, unless `main` moved in between; that case is handled in point 3;
  - computes `git diff --name-only "MERGE^1" "MERGE" -- .github/` into a variable, which is exactly the PR's own changes. If it is not empty, `admit` rejects;
  - runs `main`'s `classify-changes.sh pull_request MERGE^1 MERGE` and keeps only `app_e2e` and `server`. By design the classifier fails safe to "all suites", which costs minutes but opens nothing.
- Jobs `app-e2e` (matrix as in `ci.yml`) and `server` check out `MERGE` and run on `depot-ubuntu-24.04-4`. Each job's **name carries the tested SHA**, for example `app-e2e chromium 1/2 @ <MERGE>`. The name is set from `main`'s file and `admit`'s output, so PR code cannot change it. Each job has:
  - `permissions: contents: read`, under workflow-level `permissions: {}`;
  - `persist-credentials: false`;
  - no `secrets.` reference;
  - no cache: `setup-node` without `cache:` (and `package-manager-cache: false` on setup-node v5 or later), no `actions/cache`, and workflow-level `cache-mode: none`.
- Concurrency group `depot-pr-${{ github.event.workflow_run.head_repository.full_name }}-${{ github.event.workflow_run.head_branch }}` with `cancel-in-progress: true`. It never uses `github.ref` or `github.head_ref`, which are `main` and empty in a `workflow_run` run.

**3. The gate consumes the Depot result. No duplicate run.** In the PR's `CI` (`ci.yml`):
- `classify` also outputs `delegate=true` or `delegate=false`: true when it is a same-repo, non-bot PR run, its changes touch nothing under `.github/`, and `DEPOT_PR_RUNNERS == 'on'`. Any mismatch with `admit` fails safe:
  - `classify` delegates but `admit` refuses: the result is `unavailable`, and the fallback runs;
  - `classify` does not delegate but `admit` admits: a one-off extra Depot run, not a bypass.
- New GitHub-hosted job `depot-result`: `needs: classify`, runs only if `delegate`, `permissions: actions: read`, `timeout-minutes: 50`. It looks for runs of `.github/workflows/ci-depot-pr.yml` with:
  - `event == workflow_run`;
  - `head_branch == main`;
  - `display_title == "depot-pr <github.run_id> <github.run_attempt>"`.

  **Exactly one** run must match; zero or more than one means `unavailable`. It then checks that the run has the exact expected job set: 5 `app-e2e` jobs (chromium 2 shards, WebKit 3) and `server`. The set is derived from this PR run's own `classify` outputs, never from the jobs present in the Depot run. Every job name must carry this run's `github.sha`. Per suite, it outputs:
  - `failure`: any expected job concluded `failure`, whatever the other jobs did. This takes precedence, so a real failure is never retried away;
  - `success`: every expected job concluded `success`;
  - `unavailable`: anything else, meaning any of:
    - no matching run within 3 min;
    - `admit` skipped or refused;
    - a missing or extra job;
    - a SHA mismatch (`main` moved);
    - a job `cancelled`;
    - a job still queued after 10 min (an outage, or the pin rejecting it);
    - anything still running at an internal deadline of 45 min.

  It never trusts commit statuses, which anyone with write access can post. When it reports `failure` for any suite, the job itself also **ends in failure**. "Re-run failed jobs" then re-runs it under a new attempt.
- `app-e2e` and `server` (GitHub-hosted, as today) run when all of these hold:
  - `!cancelled()`;
  - the suite is selected;
  - (`delegate` is false, **or** `depot-result` did not succeed and reported no `failure`, **or** `depot-result` reports the suite as anything other than `success` or `failure`, which covers malformed output).

  So:
  - on a trusted PR they skip, and Depot's result counts;
  - on an outage, a mismatch or a broken `depot-result` they run on GitHub-hosted runners: the merge is slower, never blocked;
  - a real test **failure** on Depot does not fall back. It fails the gate.
- **Retrying a flaky Depot failure:** use "Re-run failed jobs" (or "Re-run all jobs") on the PR's `CI`. Because `depot-result` failed, it re-runs under a new attempt. GitHub's docs say `requested` does not occur on re-runs (**VERIFIED in the docs**, same events page; not tested here). So the new attempt finds no matching Depot run, reports `unavailable`, and the suites run on GitHub-hosted runners. A retry is always a real re-test, never a reuse of an old result.
- `ci-gate.sh`, for `app_e2e` and `server`:
  - `delegate` must be exactly `true` or `false`;
  - if `delegate` is false: the rules are as today, and `depot-result` must be `skipped`;
  - if `delegate` is true and `depot-result` reports `failure` for a selected suite: fail;
  - if `delegate` is true otherwise: the suite passes if `depot-result` succeeded, reports `success` and the GitHub-hosted job was skipped. It also passes if the GitHub-hosted job succeeded with `ran=true`, which is the fallback after `unavailable`, after a crashed or timed-out `depot-result`, or after malformed output;
  - every other combination fails.

  `test-ci-gate.sh` gains these cases.
- The gate job and its name `Playwright (chromium + webkit)` stay on `ubuntu-latest`. Branch protection is unchanged.

**4. Runner size and shards.** Both Playwright configs pin `workers: 1`, so 8 or 16 vCPU would mostly sit idle.
- Keep `-4`. Chromium is the critical path, so the cheapest real gain is **chromium in 2 shards**, in both `ci-depot-pr.yml` and `ci.yml`.
  - On Depot it costs the same minutes plus about 10 s of setup, and the wall time goes from about 658 to about 340 s. The whole Depot run then takes about 8 to 8.5 min, set by WebKit's longest shard.
  - On GitHub-hosted (`main`, untrusted PRs, fallback) it is free, and the wall time goes from about 907 to about 480 s. WebKit's longest shard, about 781 s, then sets the pace.
  - These are estimates, **UNVERIFIED** until measured.
- `--workers=2` on `-4` measured 1.4x to 1.7x per job in the earlier Depot CI rounds (see "Further speed"). That is the condition under which `-8` could pay off. It is a separate, measured step, not part of this rollout.

**5. Cache.** Depot Cache is per repository with no branch isolation: "Cache isn't isolated by branch" (**VERIFIED**, [Depot overview](https://depot.dev/docs/github-actions/overview)). PR code on a Depot runner can reach the job's runtime token, and so the cache backend. That last point is public research, **UNVERIFIED** and not tested. Cache keys do not stop a writer who chooses its own key. So trust isolation cannot be enforced *inside* Depot Cache for one repository.
- The proposal: **no Depot job restores or saves an Actions cache.** Only PR jobs run on Depot, and `main` runs no Depot job at all, so nothing `main` restores can come from Depot Cache. If `main` is ever moved back to Depot, its Depot jobs must run without `cache: npm`, because Depot Cache stays tainted once PR code has run there.
- Measured value of the cache today: `npm ci` takes 1 s on Depot with the cache. Without it, the extra time is **UNVERIFIED**, estimated at 5 to 20 s per job, about 1 to 3% of a run.
- GitHub-hosted jobs (`root`, `app-check`, `live-e2e`) keep their GitHub cache. That is safe only because a `workflow_run` run gets read-only access to the default branch's cache scope by default. **VERIFIED in the docs**: [dependency caching, low-trust triggers](https://docs.github.com/en/actions/reference/workflows-and-actions/dependency-caching#cache-access-for-low-trust-workflow-triggers). The workflow-level key `cache-mode: none` (same page) goes further and removes read access as well. GitHub's enforcement of this is not tested here, so rollout step 6 checks it. Precondition: PR-A (`main` off Depot) lands before PR-B.
- A static check fails if any job in `ci.yml` names a `depot-` label, or if `ci-depot-pr.yml` contains `cache:` (other than `cache-mode: none`), `actions/cache`, a write-capable `cache-mode`, a `setup-node` above v4 without `package-manager-cache: false`, or `secrets.`.

**6. Docker build acceleration: not applicable.** `ci.yml` builds no images. `server` and `live-e2e` only pull the Postgres image for Testcontainers. Image builds exist only in `deploy/pilot/smoke.sh`, which runs locally. Revisit if a CI image build is added.

**7. Pin and kill switches.**
- The runner group's selected workflows end with exactly one entry, `ci-depot-pr.yml@refs/heads/main`. `ci.yml`, the file every PR can edit, then has no Depot access on any ref.
  - Change it in two saves, so the list is never empty: first **add** `ci-depot-pr.yml@refs/heads/main`, then, after PR-A, **remove** `ci.yml@refs/heads/main`. How GitHub treats an empty list is **UNVERIFIED**.
- `DEPOT_RUNNERS` is retired once PR-A merges, because nothing reads it any more.
- `DEPOT_PR_RUNNERS` is new and off unless set to `on`. Off means no delegation and no Depot PR jobs: PRs run as today.

### Expected effect

| | Today | After (`-4`) | After + chromium 2 shards |
|---|---|---|---|
| Trusted PR, time to `gate` (merge-ready) | 16.0 min | about 12 min (`admit` about 0.5 + Depot 11.3 + `depot-result` overhead) | about 9 min (estimate) |
| `main`, time to `gate` | 11.3 min (Depot) | about 16 to 18 min (GitHub-hosted) | about 13 to 14 min (estimate) |
| Untrusted or CI-editing PR | 16.0 min | 16.0 min (GitHub-hosted, unchanged) | unchanged |
| GitHub-hosted heavy jobs per trusted PR | 5 | 0, plus `depot-result` waiting on a free runner | 0 |

**Depot consumption** at today's rate:
- Trusted PRs: about 18,500 billed min a month (282 heavy PR runs × 65.5). This is an upper bound: it assumes every heavy PR qualifies and selects both suites; a server-only run costs about 2 billed min.
- `main`: 0. Today `main` uses about 13,400 billed min a month (205 × 65.5), so the net change is about +5,100.
- Rates come from the 12 days 2026-11-16 19:37Z to 2026-11-28 20:10Z (113 heavy PR runs), scaled to 30 days.
- Total: about **18,500 billed minutes, about 9,200 elapsed**, or about $111 a month at the $0.006 list price.
- Startup plan (20,000 included): no overage, about 1,500 minutes of headroom (about 23 heavy PR runs).
- Developer plan (2,000 included): about **$99 a month** of overage (today about $68).
- A grant or credit balance offsets this. Gate 2 records the balance so it can be compared with this burn rate.

### Rollout (each step separately approved)

1. Owner: activation gates 1 to 3. Stop at the first "no".
2. **PR-A, `main` back to GitHub-hosted only, no spend.** In `ci.yml`, `app-e2e` and `server` get `runs-on: ubuntu-latest` (keep `cache: npm`). Split chromium into 2 shards. Add the static check (no `depot-` label in `ci.yml`). Update `CLAUDE.md` (the Depot runner paragraph, `DEPOT_RUNNERS`). Verify on 3 `main` runs: every job on `ubuntu-latest`, test counts unchanged, `gate` time.
3. **PR-B.** Add `ci-depot-pr.yml` (chromium 2 shards), `delegate`, `depot-result`, the extra `app-e2e`/`server` condition, and the `ci-gate.sh` logic with tests. Merge it with `DEPOT_PR_RUNNERS` unset, so PRs behave exactly as today.
4. Owner: **add** `ci-depot-pr.yml@refs/heads/main` to the group's selected workflows and save. Then **remove** `ci.yml@refs/heads/main` and save. Confirm the usage cap. Optionally run `gh variable delete DEPOT_RUNNERS --repo Kemetra-Labs/Backstage-OS`.
5. Owner: `gh variable set DEPOT_PR_RUNNERS --body on --repo Kemetra-Labs/Backstage-OS`.
6. Verify on real PRs:
   - **App-only same-repo PR.** The Depot jobs run on `depot-ubuntu-24.04-4`. The PR's GitHub-hosted heavy jobs are `skipped`. `gate` passes through `depot-result`. Test counts equal the GitHub-hosted baseline (chromium 1242 + 59 skipped; WebKit 1225 + 76; server 753).
   - **`workflow_run` admitted by the pin.** The Depot jobs start within seconds. If they stay queued, `depot-result` reports `unavailable` after 10 min, the GitHub-hosted fallback runs, and the gate still passes. Then switch the variable off and investigate.
   - **Negative cases.** A docs-only PR, a PR touching `.github/`, a fork or bot PR, and `DEPOT_PR_RUNNERS=off` each give no Depot job and GitHub-hosted heavy jobs as today.
   - **Failure path.** A PR with a deliberately failing test (owner's go) shows Depot `failure` and a red `gate`, with no fallback run.
   - **Merge-ref binding.** On the app-only PR, the Depot job names carry the same SHA as the PR run's `github.sha`. After pushing to `main` while a PR's `CI` is running, that PR reports `unavailable` and falls back.
   - **Cache read-only.** In a Depot PR job log, no cache is restored or saved. `gh cache list --ref refs/heads/main` shows no entry created during a `ci-depot-pr` run.
   - After 7 days: billed minutes against the estimate, the grant burn rate, flakes, and median time to `gate`.

### Rollback

- PRs, instant: `gh variable set DEPOT_PR_RUNNERS --body off --repo Kemetra-Labs/Backstage-OS`. The next push delegates nothing.
- Stop the workflow: `gh workflow disable ci-depot-pr.yml --repo Kemetra-Labs/Backstage-OS`. Delegated runs then fall back after the 3-minute wait.
- Cancel stale Depot runs. After `unavailable`, a Depot job that is still queued stays queued (`depot-result` has no `actions: write`), and it would spend minutes once Depot recovers. Cancel them with `gh run list --workflow ci-depot-pr.yml --status queued --json databaseId --jq '.[].databaseId'`, then `gh run cancel <id>` for each. The usage cap bounds the worst case.
- `main` runs no Depot job, so it needs no Depot rollback. To move `main` back to Depot later:
  - restore the routing expression **without** `cache: npm`;
  - add `ci.yml@refs/heads/main` back to the group first, so `main` jobs never wait for a runner.
- Cut Depot off at the group with a lever that fails closed: set `allows_public_repositories` to false, or uninstall the Depot app. Never empty the workflow list.

### Why not the other shapes

- **Advisory duplicate (the design merged in PR #203).** It doubles execution and does not shorten merge time. The owner rejected it.
- **PR `CI` jobs directly on Depot.** A branch pin cannot admit `refs/pull/*`, and any rule that did would also admit a PR's own edited `ci.yml`.
- **Commit status as the required check.** Anyone with write access can forge it. `depot-result` reads the jobs of the run bound to its own `CI` attempt instead.
- **Depot CI (`.depot/workflows`) or merge queue.** A new CI system or a new merge flow, against Delivery First.
- **`pull_request_target`.** Forbidden.

## Further speed (separate PRs, later)

Measured on Depot CI in the benchmark rounds (`depot-poc.md`, `depot-poc-round2.md` in the shared notes), not on runners: native shards 3 to 6, timing-balanced splitting (`depot/tests-run-action`, only inside Depot CI or Depot runner jobs), `--workers=2` (1.4x to 1.7x per job, no failures in repeated runs), cache disk (saves 5 to 8 s per job). Each needs its own review; none is part of this change.

Depot verification marker (rollout step 6): PR will be closed unmerged.
