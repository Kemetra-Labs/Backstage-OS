# CI on Depot runners (trusted main only)

Status: live on `main` since PR #121 (merged 2026-11-26); every push run since then put `app-e2e` and `server` on `depot-ubuntu-24.04-4` (measured below). The runner-group pin in "Open verification" is still not confirmed from a Claude session (org admin scope missing). Tracker: BACK-112. A design for running the heavy pull-request jobs on Depot is in "Pull requests on Depot: design for owner decision" (not implemented). This page documents the `runs-on` routing in `.github/workflows/ci.yml` for the jobs `app-e2e` and `server`.
Scope: infrastructure only. No test, shard, classifier, gate or job-name change. The repository stays public. Depot CI (`.depot/workflows`) is not used.

## What changed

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

## Security model

1. **The routing expression is defence in depth, not the barrier.** Pull requests (same repo or fork) and `workflow_dispatch` from other branches resolve to `ubuntu-latest` through the ternary. But a pull request run reads `ci.yml` from its own merge ref, so a same-repo PR author, or a fork contributor after a maintainer's approval click, can write `runs-on: depot-ubuntu-24.04-4` unconditionally, and the ternary does nothing against that. **The only barrier for that case is item 2. It is an organization setting this session could not verify: do not merge until it is confirmed.**
2. **Runner group allowlist (owner setting, NOT verified from this session).** The Depot runner group must restrict workflows to `Kemetra-Labs/Backstage-OS/.github/workflows/ci.yml@refs/heads/main`. With that pin, a run on `refs/pull/N/merge` or on a feature branch cannot use the group even if it asks for the label: the job waits unassigned and never runs. A stronger confirmation (needs a pushed branch, so it needs the owner's approval): open a throwaway same-repo PR whose workflow requests the Depot label unconditionally and check that its job stays queued, then close the PR.
   **Trust model:** "trusted main" means anyone with write access. Branch protection has no required reviews and does not enforce admins (checked), so a collaborator can merge their own PR and that code then runs on Depot. Acceptable for a one-person team; revisit when contributors are added.
3. **No other group may serve Depot labels or accept public repositories without the pin.** Not verified from this session (see "Open verification").
4. **Token and secrets.** Workflow-level `permissions: contents: read` is unchanged and repository default workflow permissions are `read` with `can_approve_pull_request_reviews: false` (checked). These jobs use no secrets. `pull_request_target` is not used anywhere and must not be added to this workflow.
5. **Fork pull requests.** Repository setting `fork-pr-contributor-approval` is `all_external_contributors` (checked): every external contributor's workflow run needs maintainer approval. Even after approval the job runs on GitHub-hosted runners.
6. **Cache isolation.** Per Depot's documentation (not verified here), Depot runners transparently use Depot Cache for `actions/setup-node` (`cache: npm`), scoped by repository with no branch isolation. Because only trusted main runs execute on Depot runners, nothing from a PR can write to it, if the pin in item 2 holds. Do not move PR jobs to Depot runners without revisiting this (see "Pull requests on Depot" below). Depot cache disks (`depot/cache-mount`) are organization-wide and are not used here.
7. **Credential persistence.** Checkout does not persist the token (above). Per Depot's documentation (not verified here), runners are ephemeral EC2 instances that are never reused.
8. **Kill switch.** Repository variable `DEPOT_RUNNERS=off` sends the next run back to `ubuntu-latest` without a code change.

## Open verification (owner, one-time, before merging)

This session's token cannot read organization runner settings (`admin:org` scope missing). Please confirm, or run the commands after `gh auth refresh -h github.com -s admin:org`:

```powershell
gh api orgs/Kemetra-Labs/actions/runner-groups --jq '.runner_groups[] | {name, visibility, allows_public_repositories, restricted_to_workflows, selected_workflows}'
gh api orgs/Kemetra-Labs/actions/runners --jq '.runners[] | {name, labels: [.labels[].name]}'
```

Expected: exactly one group serves the label `depot-ubuntu-24.04-4`; it has `restricted_to_workflows: true` with `selected_workflows` equal to the single `ci.yml@refs/heads/main` entry; every other group either contains no Depot runners or has `allows_public_repositories: false`.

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

## Rollback

1. Fastest, no PR: set the repository variable and re-run.
   ```powershell
   gh variable set DEPOT_RUNNERS --body off --repo Kemetra-Labs/Backstage-OS
   gh workflow run ci.yml --ref main --repo Kemetra-Labs/Backstage-OS
   ```
   Use a fresh `workflow run` (manual runs always select every suite). Do not rely on `gh run rerun`: whether a re-run re-reads `vars` was not verified. The variable only affects runs that start after it is set. A job already queued for a Depot runner that never gets one (Depot outage, the pin rejecting it, the Depot app uninstalled, a label typo) is **not** bounded by `timeout-minutes`, which only starts when a runner picks the job up; GitHub's own queue limit is much longer (about a day, from memory, not verified), and the `gate` of that run waits for it. So always cancel the stuck run first with `gh run cancel <run-id>` (or `POST /repos/Kemetra-Labs/Backstage-OS/actions/runs/<id>/force-cancel`), then start the fresh run.
2. Revert the PR (restores `ubuntu-latest` in both jobs).
3. Stop the leak of cost or access entirely: remove the workflow pin or the repository from the runner group, or uninstall the Depot GitHub App.

Merge protection for pull requests is unaffected by a Depot outage: PR runs never use Depot and the required check comes from `gate`, which never leaves GitHub-hosted runners. The `gate` result on the push-to-`main` commit itself is affected while a Depot job is stuck or failing (it waits or goes red), which is why step 1 says to cancel and re-run.

## Pull requests on Depot: design for owner decision (not implemented)

Status: design only, 2026-11-28. Nothing here is changed yet. No workflow, setting, variable or spend changes without the owner's approval. This section replaces the earlier follow-up sketch: its options 2 and 3 are covered under "Why the alternatives lose".

Every claim about GitHub or Depot behaviour is marked **VERIFIED** (with the source read on 2026-11-28) or **UNVERIFIED**. Numbers come from `gh run list` / `gh api .../actions/runs/<id>/jobs` on 2026-11-28.

### Decision in one paragraph

Add one new workflow, `.github/workflows/ci-depot-pr.yml`, which GitHub always runs from `main`. When the normal `CI` run of a same-repository pull request starts, this workflow runs `app-e2e` and `server` against the PR head commit on Depot. It posts the result as an advisory commit status, `Depot heavy suite (advisory)`. The PR's own `CI` run is unchanged: its heavy jobs stay on GitHub-hosted runners and `gate` stays the only required check. A Depot outage or a Depot failure therefore never blocks merging. The PR author gets the heavy-suite verdict about 4 minutes sooner (12 instead of 16 minutes). Merge time does not change. Cost: about $0.39 per heavy PR run, roughly $70 to $110 a month at the current PR rate. One cheaper option needs weighing first: re-sharding the heavy jobs on GitHub-hosted runners is free and probably faster (see "Why the alternatives lose", F).

### Measured baseline

| | GitHub-hosted, PR runs (n=11, 2026-11-28) | Depot `-4`, push runs on `main` (n=9, 2026-11-28) | Speed-up |
|---|---|---|---|
| App e2e chromium (1 job, the critical path) | mean 907 s (745 to 990) | mean 658 s (649 to 672) | 1.38x |
| App e2e WebKit, 3 shards summed | mean 2011 s | mean 1248 s | 1.61x |
| Server (Node 24, Testcontainers) | mean 116 s | mean 58 s | 2.0x |
| Whole run, created to completed | mean 963 s = 16.0 min (853 to 1036) | mean 679 s = 11.3 min (669 to 692) | 1.42x |

Runs measured. PR: 46183706864, 46179636750, 46172003610, 46158664695, 46151915208, 46151637143, 46148818233, 46142098412, 46139490157, 46136878963, 46135131097. Main on Depot: 46185022428, 46181142336, 46173347865, 46164248607, 46164194725, 46144067040, 46140788132, 46136470441, 46131663081.

Depot jobs started about 1 s after they were queued; GitHub-hosted jobs started after 2 to 3 s.

Per-job results match the earlier Depot CI benchmark for WebKit and server (1.4x to 1.7x). Chromium gains only 1.38x, and because it runs as one job it stays the critical path on Depot too.

Rate over 2026-11-16 to 2026-11-28 (12 days): 266 completed PR `CI` runs. 113 of them ran longer than 7 minutes, which means they ran the heavy suite: about 9.4 a day, or 282 a month. 41 runs were cancelled because a newer push superseded them. On `main`, 82 push runs were heavy, about 205 a month.

### Exact flow

1. Someone pushes to a same-repository PR branch. GitHub starts the PR's `CI` run (`pull_request` event, merge ref `refs/pull/N/merge`) on GitHub-hosted runners, exactly as today.
2. The start of that run fires `workflow_run` with `types: [requested]` for `ci-depot-pr.yml`.
   - GitHub reads that workflow from the default branch, and its `GITHUB_REF` is the default branch. **VERIFIED**: [events that trigger workflows, `workflow_run`](https://docs.github.com/en/actions/reference/workflows-and-actions/events-that-trigger-workflows#workflow_run), "GITHUB_REF: Default branch". The same page notes this event "will only trigger a workflow run if the workflow file exists on the default branch".
   - A PR therefore cannot change this workflow's steps or its `runs-on`. It can only change the code under test.
3. Job `admit` runs on a GitHub-hosted runner and executes no PR code. It proceeds only if all of these hold:
   - `github.repository == 'Kemetra-Labs/Backstage-OS'`
   - `github.event.workflow_run.event == 'pull_request'`
   - `github.event.workflow_run.head_repository.full_name == github.repository`. This rejects every fork. The values come from GitHub's event payload, not from the PR.
   - `vars.DEPOT_PR_RUNNERS == 'on'`. This is a new kill switch, off by default, separate from `DEPOT_RUNNERS`.
   - The PR head SHA matches `^[0-9a-f]{40}$`.
   - Measured with git only: `git diff --name-only $(git merge-base origin/main HEAD_SHA) HEAD_SHA` shows **no path under `.github/`**. This is the literal rule "a PR that edits `ci.yml` (or any workflow or CI script) never gets a Depot runner". Such PRs keep only the GitHub-hosted heavy jobs.

   It then runs **`main`'s** `classify-changes.sh pull_request <merge-base> <head-sha>` and passes on only `app_e2e` and `server`. A docs-only or root-only PR therefore costs nothing on Depot.
4. Jobs `app-e2e` (the same 4-job matrix as `ci.yml`) and `server` run on `depot-ubuntu-24.04-4`, only for the suites `admit` selected. Each one:
   - checks out `admit`'s verified head SHA with `persist-credentials: false`
   - has `permissions: contents: read`
   - uses no secrets and no cache of any kind (see "Cache poisoning" below)
   - uploads failure traces under a `depot-pr-` artifact prefix that nothing downloads.
5. Job `announce` (GitHub-hosted, `permissions: statuses: write`, no checkout) posts `pending` on the head SHA as soon as `admit` passes. Job `report` (the same, `if: always()`) reads only `needs.*.result` and posts `success`, `failure` or `error`. Context: `Depot heavy suite (advisory)`. The status links to the run.
   - The status shows in the PR's checks list next to `gate`.
   - It is not a required check, so it cannot block a merge. **VERIFIED** from branch protection, which requires only `Playwright (chromium + webkit)`; see "Open verification".
6. Concurrency group `depot-pr-<head_branch>` with `cancel-in-progress: true`: a newer push cancels the older Depot run, as `CI` already does for itself. The branch name reaches the workflow only as a group name and through `env:`, never interpolated into a shell line.

Behaviour to know:
- **Re-runs.** A re-run of the PR's `CI` does not trigger Depot. **VERIFIED**: same page, "The `requested` activity type does not occur when a workflow is re-run". To repeat the Depot run, re-run the `ci-depot-pr.yml` run itself.
- **What is tested.** Depot tests the PR head commit, while `CI` tests the merge ref. Branch protection has `strict: false`, so the two can differ when `main` has moved. The required `gate` stays authoritative.
- **A PR that adds a workflow named `CI`.** It also fires `workflow_run`, because GitHub matches by workflow name (**UNVERIFIED** for a workflow that exists only on a PR branch). `admit` rejects it anyway, because the PR touches `.github/`.

### Why this keeps the hard constraints

| Constraint | How |
|---|---|
| Runner group stays pinned; a PR editing `ci.yml` gets no Depot runner | The group's allowlist gains exactly one entry, `.../ci-depot-pr.yml@refs/heads/main`, a file a PR cannot change (step 2). The PR's own `CI` run still resolves to `refs/pull/N/merge`, so a `runs-on: depot-…` written into a PR's `ci.yml` keeps failing the pin, as today. `admit` also refuses every PR that touches `.github/`. GitHub: "Pin non-reusable workflows to a branch … Only jobs directly defined within the selected workflows will have access to the runner group" (**VERIFIED**, [controlling access to runner groups](https://docs.github.com/en/enterprise-cloud@latest/actions/how-tos/manage-runners/larger-runners/control-access)). That GitHub matches a `workflow_run` job against `@refs/heads/main` is **UNVERIFIED**; verification step 3 proves it. |
| Fork PRs never touch Depot | `admit` checks `head_repository.full_name` on a GitHub-hosted runner before any Depot job can start, and the Depot jobs `needs: admit`. Fork runs also still need maintainer approval (`all_external_contributors`, checked 2026-11-26). |
| No cache poisoning | See "Cache poisoning" below: no job in the new workflow uses a cache, and the two Depot-routed jobs in `ci.yml` stop reading one. |
| Required check stays GitHub-hosted | `ci.yml`, `gate`, branch protection: unchanged. The new status is advisory. |
| No secrets, no write token, no credential left on disk | `permissions: {}` at workflow level. Depot jobs get `contents: read`, `announce` and `report` get `statuses: write`. No `secrets.` reference anywhere in the file. `persist-credentials: false` on every checkout. `workflow_run` runs *could* read secrets ("able to access secrets and write tokens", **VERIFIED**, same events page), which is why the file must reference none and set every permission explicitly. The implementation PR adds a static check for this. |
| No `pull_request_target` | Not used. Note that `workflow_run` + checking out PR code belongs to the same risk class (GitHub's "pwn request" warning). The risk is accepted only because `admit` limits it to same-repository PRs, and their authors already have write access and can run arbitrary code in their own `pull_request` runs today. Revisit when contributors without full trust get write access (same trust model as the main-only setup above). |

### Cache poisoning

- **GitHub's cache.** A `workflow_run` run resolves to the default branch. GitHub gives such low-trust triggers read-only access to the default branch's cache scope ("Runs triggered by any other event that resolves to the default branch are given read-only access … This includes … `workflow_run`"), and a workflow can lower this to `cache-mode: none`. Both **VERIFIED**: [dependency caching, cache access for low-trust workflow triggers and `cache-mode`](https://docs.github.com/en/actions/reference/workflows-and-actions/dependency-caching#cache-access-for-low-trust-workflow-triggers). The new workflow sets `cache-mode: none`.
- **Depot Cache.** On Depot runners, the Actions cache API goes to Depot Cache, which is scoped by repository with no branch isolation: "Cache isn't isolated by branch. Cache entries from main and other branches contribute to the same namespace" (**VERIFIED**, [Depot runners overview](https://depot.dev/docs/github-actions/overview)). Whether Depot honours GitHub's read-only rule or `cache-mode` is **UNVERIFIED**, so the design assumes it does not. PR test code can reach the job's runtime token, and therefore the cache backend, without any cache step in the workflow: public research, **UNVERIFIED**, deliberately not tested.
- **Fix by construction.** No job that runs on `main` reads a Depot-backed cache. The implementation PR removes `cache: npm` and `cache-dependency-path` from `setup-node` in `ci.yml`'s `app-e2e` and `server`, the two Depot-routed jobs, and the new workflow uses no cache at all. Then anything a PR job manages to write into Depot Cache is never restored by `main`.
  - Measured cost: `npm ci` takes 1 to 4 s today with a warm cache. Without one it downloads from the registry; the extra time is **UNVERIFIED**, estimated at 10 to 30 s per job.
  - `npm ci` also checks every tarball against the lockfile's integrity hash.
- **GitHub-hosted jobs on `main`.** `root`, `app-check` and `live-e2e` keep their GitHub cache. The read-only rule above protects them.
- **Guard against regression.** The implementation PR adds a few lines to the existing CI script tests. They fail if `cache:` appears in a Depot-routed job or in `ci-depot-pr.yml`.
- **Optional extra.** Turning off Depot's org setting "Allow Actions jobs to automatically connect to Depot Cache" (**UNVERIFIED**: named in Depot's own agent skill for runners, not found on the [Depot Cache overview](https://depot.dev/docs/cache/overview) page; what the cache action does on a Depot runner afterwards is also unverified) removes the shared store altogether. It is not required for the design.

### Workflow changes (prose and pseudo-YAML; `ci.yml` not edited here)

New file `.github/workflows/ci-depot-pr.yml`:

```yaml
name: CI Depot PR (advisory)
on:
  workflow_run:
    workflows: [CI]
    types: [requested]
permissions: {}                 # every job opts in to the least it needs
cache-mode: none                # GitHub cache; Depot Cache is handled by "no cache steps" + ci.yml change
concurrency:
  group: depot-pr-${{ github.event.workflow_run.head_branch }}
  cancel-in-progress: true

jobs:
  admit:                        # GitHub-hosted; never executes PR code
    runs-on: ubuntu-latest
    timeout-minutes: 5
    permissions: { contents: read }
    if: >-
      github.repository == 'Kemetra-Labs/Backstage-OS'
      && github.event.workflow_run.event == 'pull_request'
      && github.event.workflow_run.head_repository.full_name == github.repository
      && vars.DEPOT_PR_RUNNERS == 'on'
    outputs: { sha, app_e2e, server }
    steps:
      - checkout (main, fetch-depth: 0, persist-credentials: false)
      - env: { HEAD_SHA: ${{ github.event.workflow_run.head_sha }} }
        run: |
          [[ "$HEAD_SHA" =~ ^[0-9a-f]{40}$ ]] || exit 1
          git fetch --no-tags origin "$HEAD_SHA"
          BASE=$(git merge-base origin/main "$HEAD_SHA")
          if git diff --name-only "$BASE" "$HEAD_SHA" | grep -q '^\.github/'; then  # no Depot for CI edits
            echo "app_e2e=false" >> "$GITHUB_OUTPUT"; echo "server=false" >> "$GITHUB_OUTPUT"; exit 0
          fi
          bash .github/scripts/classify-changes.sh pull_request "$BASE" "$HEAD_SHA" \
            | grep -E '^(app_e2e|server)=' >> "$GITHUB_OUTPUT"   # main's classifier, PR's diff
          echo "sha=$HEAD_SHA" >> "$GITHUB_OUTPUT"

  announce:                     # GitHub-hosted; posts "pending"
    needs: admit
    if: needs.admit.outputs.app_e2e == 'true' || needs.admit.outputs.server == 'true'
    runs-on: ubuntu-latest
    permissions: { statuses: write }
    steps: [ gh api POST repos/{repo}/statuses/{sha}  state=pending  context="Depot heavy suite (advisory)" ]

  app-e2e:                      # same matrix as ci.yml: chromium 1/1, webkit 1/3..3/3
    needs: admit
    if: needs.admit.outputs.app_e2e == 'true'
    runs-on: depot-ubuntu-24.04-4   # unconditional: this file only ever runs from main
    timeout-minutes: 30
    permissions: { contents: read }
    steps: checkout ref=needs.admit.outputs.sha (persist-credentials: false); setup-node 22 WITHOUT cache;
           npm-ci.sh; playwright install --with-deps <project>; npm run e2e -- --project --shard;
           upload app/test-results on failure as depot-pr-app-e2e-<project>-<shard>

  server:                       # Node 24, Testcontainers Postgres; same rules, setup-node WITHOUT cache
    needs: admit
    if: needs.admit.outputs.server == 'true'
    runs-on: depot-ubuntu-24.04-4
    timeout-minutes: 15
    permissions: { contents: read }

  report:                       # GitHub-hosted; reads only needs.*.result, never artifacts
    needs: [admit, announce, app-e2e, server]
    if: always() && needs.announce.result == 'success'
    runs-on: ubuntu-latest
    permissions: { statuses: write }
    steps: [ gh api POST .../statuses/{sha}  state=success|failure|error from needs results ]
```

The `npm-ci.sh` and Playwright scripts come from the PR checkout. They are identical to `main`'s, because `admit` refuses any PR that touches `.github/`.

Changes to `ci.yml` (same implementation PR):
- `app-e2e` and `server`: drop `cache: npm` and `cache-dependency-path` from `setup-node`.
- Nothing else. Routing, the gate, job names, the classifier and the `DEPOT_RUNNERS` expression stay as they are.

The classifier needs no change: the new file lives under `.github/`, which already selects every suite.

### Owner settings (numbered checklist, in this order, after the implementation PR is approved)

1. **Prerequisite, still open:** confirm the items in "Open verification" above. That means a dedicated Depot runner group (not Default), `restricted_to_workflows: true`, and no other group serving Depot labels to public repositories. This design relies on the same pin.
2. Merge the implementation PR with `DEPOT_PR_RUNNERS` unset. `admit` then skips, no Depot job runs and nothing is spent.
3. In GitHub org settings → Actions → Runner groups → the Depot group → Selected workflows, **add** `Kemetra-Labs/Backstage-OS/.github/workflows/ci-depot-pr.yml@refs/heads/main` next to the existing `ci.yml@refs/heads/main` entry. Add nothing else: no wildcard, no PR ref.
4. In Depot org settings, set a monthly **usage cap** before enabling. Usage caps exist on every plan (**VERIFIED**, [Depot pricing](https://depot.dev/pricing), "Usage caps: Included"). Suggested: the current monthly spend + $150.
5. Create the repository variable: `gh variable set DEPOT_PR_RUNNERS --body on --repo Kemetra-Labs/Backstage-OS`.
6. Recommended, not blocking: Depot egress filtering (org settings → GitHub Actions Runners → Egress Rules; Linux only; **UNVERIFIED**: described in Depot's own agent skill for runners, public docs page not read). It applies org-wide, so it also covers `main`'s Depot jobs. Default deny, then allow:
   - the npm registry
   - Playwright's browser download hosts
   - Docker Hub (Testcontainers pulls the Postgres and Ryuk images)
   - GitHub (`github.com`, `codeload`, `objects.githubusercontent.com`)

   Depot already allowlists `depot.dev`, the GitHub Actions service IPs and the AWS service IPs (**UNVERIFIED**, same source). The exact Playwright and Docker hostnames are **UNVERIFIED**; prove them on a manual `main` run before relying on them. Without filtering, PR code on Depot can reach the internet, exactly as it can on GitHub-hosted runners today. There are no secrets on the runner.

Not changed: branch protection, `DEPOT_RUNNERS`, workflow permissions defaults and fork-approval settings.

### Cost (Depot public pricing, read 2026-11-28)

- `depot-ubuntu-24.04-4` costs **$0.012 per elapsed minute**, with a minutes multiplier of 2x. Billed minutes = elapsed × multiplier, at $0.006 per billed minute beyond the plan's included minutes. **VERIFIED**: [Depot runner types, Billing](https://depot.dev/docs/github-actions/runner-types).
- Included GitHub Actions minutes: Developer $20/month, 2,000; Startup $200/month, 20,000. Billing is per second. **VERIFIED**: [Depot pricing](https://depot.dev/pricing).
- Which plan Kemetra-Labs is on is **UNVERIFIED** (not readable without a Depot org token). Both are shown.

| | Elapsed min | Billed min | $ |
|---|---|---|---|
| One heavy PR run (chromium 658 s + WebKit 1248 s + server 58 s, Depot means) | 32.7 | 65.5 | **$0.39** |
| Server-only PR | about 1.2 | about 2.4 | about $0.01 |
| A month at today's rate (282 heavy PR runs; cancelled runs add some partial minutes) | about 9,200 | about 18,500 | see below |

- `main` already uses about 13,400 billed minutes a month (205 heavy pushes × 65.5). That is an estimate from the 12-day rate; the window includes days before Depot was turned on.
- **Developer plan:** the 2,000 included minutes are already used by `main`, so PR jobs add the full **about $111/month**.
- **Startup plan:** about 6,600 included minutes are left after `main`, so PR jobs add about 11,900 billed minutes, **about $71/month**.
- GitHub-hosted minutes stay free (public repository), and the PR's `CI` still runs everything there.

### Expected time saved per PR

- **Time to the heavy-suite verdict.** Today the verdict comes with `gate`: mean 16.0 min (853 to 1036 s) after the push. On Depot it is about `admit` (about 0.5 min, an estimate: full-history checkout plus the classifier) + 11.3 min (measured `main` Depot runs) + the cache-less `npm ci` (UNVERIFIED, under 0.5 min). That makes **about 12 min, roughly 4 min sooner** (range about 2.5 to 6 min, depending on the GitHub-hosted spread).
- **Time to mergeable:** unchanged. `gate` still waits for the GitHub-hosted heavy jobs.
- **Ceiling.** The single chromium job (658 s on Depot) is the floor. More Depot speed needs chromium shards (see F below).

### Why the alternatives lose

- **A. Let the PR's own `CI` jobs use Depot** (second runner group or allowlist for `refs/pull/*`). GitHub says to pin non-reusable workflows to a branch (**VERIFIED**, link above). Ref patterns or wildcards are not documented (**UNVERIFIED**; treat this option as closed). Worse, any such entry would match a PR's *own* edited `ci.yml`, which is exactly the forbidden case.
- **B. Maintainer-dispatched run** (`workflow_dispatch` with a SHA). It has the same security properties as the recommendation, but the maintainer clicks for every PR, so the feedback is no faster in practice. It is the fallback if `workflow_run` is ever not admitted by the pin.
- **C. Gate delegates the heavy suites to Depot** (skip the GitHub-hosted jobs, poll the Depot status). This is the only variant that also shortens time-to-merge. But the required check would then depend on Depot: an outage blocks merging until someone flips the switch and re-runs. It also needs a long polling job and checks against forged statuses. That breaks a hard constraint.
- **D. Merge queue on Depot.** It changes the merge flow, not PR feedback, and it needs merge queue enabled. Not pursued.
- **E. `pull_request_target`.** Forbidden by policy.
- **F. Free: re-shard on GitHub-hosted runners.** This option does not lose on cost or speed; the owner should weigh it first. Today chromium is one job of 754 s of tests and WebKit is 3 jobs totalling 1681 s of tests, on run 46183706864 (fixed cost about 40 to 60 s per job). Two chromium shards and four WebKit shards would put each job at about 7 to 9 min. The whole run would then take about 9 to 10 min, against 16 today, and the **required `gate` gets faster too**, at $0 and with no security change. This is an estimate: each shard repeats the Vite build, and shard balance can be uneven, so it is **UNVERIFIED** until measured. The Depot design above composes with it: with chromium in two shards, the Depot verdict would come in about 7 to 8 min.

### Rollback

Fastest first. None of these touch the required check, which never depended on the new workflow.

1. **Stop new runs immediately:** `gh workflow disable ci-depot-pr.yml --repo Kemetra-Labs/Backstage-OS`. Cancel any in-flight run: `gh run cancel <id>`, or `POST /repos/Kemetra-Labs/Backstage-OS/actions/runs/<id>/force-cancel` if it is stuck in the queue. A stale `pending` advisory status left on a commit is harmless, because it is not required. Whether `report` (`if: always()`) still runs after a cancel is **UNVERIFIED**.
2. **Kill switch:** `gh variable set DEPOT_PR_RUNNERS --body off --repo Kemetra-Labs/Backstage-OS`. `admit` then skips, from the next PR push on. It is independent of `DEPOT_RUNNERS`, which keeps controlling `main`.
3. **Remove the allowlist entry** `ci-depot-pr.yml@refs/heads/main` from the runner group, after step 1. Otherwise new Depot jobs would wait unassigned, since `timeout-minutes` only starts once a runner picks a job up.
4. **Revert the implementation PR.** If only the cache change in `ci.yml` causes trouble, reverting that hunk is safe only after steps 1 and 2 have made sure no PR job runs on Depot.

### Verification plan (owner, after approval and the settings above)

1. **Pin still holds for PR code.** Re-run the group query from "Open verification" and check that `selected_workflows` lists exactly the two `@refs/heads/main` entries.
   - Optional and stronger (it pushes a branch, so it needs the owner's go): a throwaway same-repo PR whose `ci.yml` asks for `depot-ubuntu-24.04-4` unconditionally. Its `CI` job must stay queued, and `admit` must refuse it because the PR touches `.github/`. Close the PR afterwards.
2. **Positive path.** Push a small same-repo PR that changes only `app/`.
   ```powershell
   gh run list --workflow ci-depot-pr.yml --repo Kemetra-Labs/Backstage-OS --limit 3
   gh api repos/Kemetra-Labs/Backstage-OS/actions/runs/<depot-run-id>/jobs --jq '.jobs[] | [.name, .labels[0], .conclusion] | @tsv'
   gh api repos/Kemetra-Labs/Backstage-OS/commits/<head-sha>/statuses --jq '.[] | [.context, .state, .created_at] | @tsv'
   ```
   Expect: `admit` succeeds; the 5 test jobs run on `depot-ubuntu-24.04-4`; `Depot heavy suite (advisory)` goes `pending` and then `success`; the PR's `gate` passes independently.
3. **`workflow_run` admitted by the pin.** The test jobs in step 2 start within seconds. If they stay `queued`, the pin does not match `workflow_run` jobs: cancel the run, switch the variable off, and use fallback B.
4. **Negative paths, each must produce no Depot job:**
   - a docs-only PR (`admit` selects nothing)
   - a PR touching `.github/`
   - `DEPOT_PR_RUNNERS=off`
   - a fork PR (watch the next real external PR; `admit` is skipped).
5. **No cache restore.** In the logs of the Depot jobs, both the new workflow and `main`'s `app-e2e`/`server`, `setup-node` reports no cache restore and there is no cache-save post step. `grep -n "cache" .github/workflows/ci-depot-pr.yml` shows only `cache-mode: none`.
6. **Time and cost.** For 5 heavy PRs, compare the advisory status time with the `gate` completion time (expected: about 4 min sooner). After 7 days, compare Depot billing (dashboard, or `depot jobs analytics --repo Kemetra-Labs/Backstage-OS` with the owner's own Depot token) with the estimate: about 65 billed minutes per heavy PR run.

Accept if the test counts in the Depot jobs equal those in the GitHub-hosted jobs of the same PR, there are no new flakes over a week, and the cost is within about 25% of the estimate. Otherwise roll back (step 2) and record why here.

## Further speed (separate PRs, later)

Measured on Depot CI in the benchmark rounds (`depot-poc.md`, `depot-poc-round2.md` in the shared notes), not on runners: native shards 3 to 6, timing-balanced splitting (`depot/tests-run-action`, only inside Depot CI or Depot runner jobs), `--workers=2` (1.4x to 1.7x per job, no failures in repeated runs), cache disk (saves 5 to 8 s per job). Each needs its own review; none is part of this change.
