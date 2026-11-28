# CI on Depot runners (trusted main only)

Status: live on `main` since PR #121 (merged 2026-11-26); every push run since then put `app-e2e` and `server` on `depot-ubuntu-24.04-4` (measured below). The runner-group pin in "Open verification" is still not confirmed from a Claude session (org admin scope missing). Tracker: BACK-112. A rollout proposal for the real heavy suites of trusted PRs and `main` on Depot, feeding the required gate, is in "Heavy CI on Depot for trusted PRs and `main`" (not implemented). This page documents the `runs-on` routing in `.github/workflows/ci.yml` for the jobs `app-e2e` and `server`.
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
6. **Cache isolation.** Per Depot's documentation (not verified here), Depot runners transparently use Depot Cache for `actions/setup-node` (`cache: npm`), scoped by repository with no branch isolation. Because only trusted main runs execute on Depot runners, nothing from a PR can write to it, if the pin in item 2 holds. Do not move PR jobs to Depot runners without revisiting this (see "Heavy CI on Depot for trusted PRs and `main`" below). Depot cache disks (`depot/cache-mount`) are organization-wide and are not used here.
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

## Heavy CI on Depot for trusted PRs and `main`: rollout proposal (not implemented)

Status: proposal, 2026-11-28, for owner approval. No workflow, setting, variable or spend changes until separately approved. It replaces the advisory-duplicate design merged in PR #203.

Goal (owner, 2026-11-28): get the most practical value out of the Depot allocation.
- Depot runs the real heavy suites for trusted PRs and for `main`.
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

**Trust rule.** A run is *trusted* when all of these hold:
- it is a push or manual run on `main`; or
- it is a PR whose head repository is this repository, whose run actor and triggering actor are not bots (`[bot]`), and whose diff changes **nothing under `.github/`**.

Everything else, meaning forks, bots, CI-editing PRs and any check that fails, runs exactly as today on GitHub-hosted runners.

**1. `main`: unchanged routing, already live.** `ci.yml` keeps sending `app-e2e` and `server` to Depot on `refs/heads/main`. It stays pinned through `ci.yml@refs/heads/main`.

**2. Trusted PRs: a pinned dispatcher.** A PR's own `CI` runs on `refs/pull/N/merge` and can never match a branch pin. **VERIFIED**: "Pin non-reusable workflows to a branch … Only jobs directly defined within the selected workflows will have access to the runner group" ([GitHub](https://docs.github.com/en/enterprise-cloud@latest/actions/how-tos/manage-runners/larger-runners/control-access)). So the Depot jobs for PRs live in a new file, `ci-depot-pr.yml`. It is triggered by `workflow_run: { workflows: [CI], types: [requested] }`, and GitHub always reads and runs it from the default branch. **VERIFIED**: "GITHUB_REF: Default branch"; the workflow must exist on the default branch ([events](https://docs.github.com/en/actions/reference/workflows-and-actions/events-that-trigger-workflows#workflow_run)).
- `run-name: depot-pr ${{ github.event.workflow_run.head_sha }}`. This is set from `main`'s file, so a PR cannot forge it.
- Job `admit` runs on a GitHub-hosted runner and executes no PR code.
  - It applies the trust rule, using the event payload and git only. The `.github/` check is a `git diff --name-only BASE HEAD -- .github/` held in a variable under `shell: bash`, so it fails closed.
  - It applies `vars.DEPOT_PR_RUNNERS == 'on'`.
  - It runs `main`'s `classify-changes.sh` on the PR diff and selects `app_e2e` and `server` only.
- Jobs `app-e2e` (matrix as in `ci.yml`) and `server` run on `depot-ubuntu-24.04-4` against the head SHA:
  - `permissions: contents: read`, workflow-level `permissions: {}`;
  - `persist-credentials: false`;
  - no `secrets.` reference;
  - no cache: `cache-mode: none`, and no `cache:` or `actions/cache`.
- Concurrency `depot-pr-<event>-<head repo>-<head branch>`, `cancel-in-progress: true`.

**3. The gate consumes the Depot result. No duplicate run.** In the PR's `CI` (`ci.yml`):
- `classify` also outputs `delegate=true` when the same trust rule holds and `DEPOT_PR_RUNNERS == 'on'`. It runs in the PR run, but it computes the same thing as `admit`. Any mismatch fails safe (see the fallback below).
- New GitHub-hosted job `depot-result` (`needs: classify`, only if `delegate`, `permissions: actions: read`). It waits for the run of `.github/workflows/ci-depot-pr.yml` that meets all of these:
  - `event == workflow_run`;
  - `head_branch == main`;
  - `display_title == "depot-pr <this head SHA>"`.

  A PR cannot create such a run without merging to `main`. It reads that run's job conclusions and outputs, per suite, `success`, `failure` or `unavailable`.
  - `unavailable` means one of: no matching run within 3 min, `admit` did not select the suite, or a Depot job still queued after 10 min (an outage, or the pin rejecting the job).
  - It does **not** trust commit statuses, which anyone with write access can post.
- `app-e2e` and `server` (GitHub-hosted, as today) get one more condition. They run when selected **and** (not `delegate` **or** `depot-result` reports that suite `unavailable`). So:
  - On a trusted PR they skip, and Depot's result counts.
  - On a Depot outage or mismatch they run automatically on GitHub-hosted runners. The merge is slower but never blocked.
  - A real test **failure** on Depot does not fall back. It fails the gate, so a flaky or red Depot run cannot be retried away silently.
- `ci-gate.sh`: for `app_e2e` and `server`, a selected suite passes if either the GitHub-hosted job succeeded with `ran=true`, or `delegate` is true, the job was skipped, and `depot-result` reports that suite `success`. Every other combination fails. `test-ci-gate.sh` gains these cases.
- The gate job and its name `Playwright (chromium + webkit)` stay on `ubuntu-latest`. Branch protection is unchanged.

**4. Runner size and shards.** Both Playwright configs pin `workers: 1`, so 8 or 16 vCPU would mostly sit idle.
- Keep `-4`. With chromium as the critical path, the cheapest real gain is **chromium in 2 shards**: the same Depot minutes plus about 10 s of setup, with the wall time going from about 658 to about 340 s. That puts the whole Depot run at about 8 to 8.5 min, set by WebKit's longest shard. This is an estimate, **UNVERIFIED** until measured.
- `--workers=2` on `-4` measured 1.4x to 1.7x per job in the earlier Depot CI rounds (see "Further speed"). That is the condition under which `-8` could pay off. It is a separate, measured step, not part of this rollout.

**5. Cache.** Depot Cache is per repository with no branch isolation: "Cache isn't isolated by branch" (**VERIFIED**, [Depot overview](https://depot.dev/docs/github-actions/overview)). PR code on a Depot runner can reach the job's runtime token, and so the cache backend. That last point is public research, **UNVERIFIED** and not tested. Cache keys do not stop a writer who chooses its own key. So trust isolation cannot be enforced *inside* Depot Cache for one repository.
- The proposal: **no Depot job restores or saves an Actions cache**, on `main` or on PRs. `main`'s Depot `app-e2e` and `server` drop `cache: npm`.
- Measured value of the cache today: `npm ci` takes 1 s on Depot with the cache. Without it, the extra time is **UNVERIFIED**, estimated at 5 to 20 s per job, about 1 to 3% of a run.
- GitHub-hosted jobs keep their GitHub cache. A `workflow_run` run gets read-only access to the default branch's cache scope, and `cache-mode: none` lowers it further. **VERIFIED**: [dependency caching, low-trust triggers](https://docs.github.com/en/actions/reference/workflows-and-actions/dependency-caching#cache-access-for-low-trust-workflow-triggers).
- A static check fails if any Depot-routed job, or `ci-depot-pr.yml`, contains `cache:` (other than `cache-mode: none`), `actions/cache`, a write-capable `cache-mode`, or `secrets.`.

**6. Docker build acceleration: not applicable.** `ci.yml` builds no images. `server` and `live-e2e` only pull the Postgres image for Testcontainers. Image builds exist only in `deploy/pilot/smoke.sh`, which runs locally. Revisit if a CI image build is added.

**7. Pin and kill switches.**
- The runner group's selected workflows become two entries: `ci.yml@refs/heads/main` (kept) and `ci-depot-pr.yml@refs/heads/main` (added). Add, never replace, and never save an empty list; how GitHub treats an empty list is **UNVERIFIED**.
- `DEPOT_RUNNERS=off` sends `main` to GitHub-hosted runners, as today.
- `DEPOT_PR_RUNNERS` is new and off unless set to `on`. Off means no delegation and no Depot PR jobs: PRs run as today.

### Expected effect

| | Today | After (`-4`) | After + chromium 2 shards |
|---|---|---|---|
| Trusted PR, time to `gate` (merge-ready) | 16.0 min | about 12 min (`admit` about 0.5 + Depot 11.3 + `depot-result` overhead) | about 9 min (estimate) |
| `main`, time to `gate` | 11.3 min | 11.3 min | about 8.5 min (estimate) |
| Untrusted or CI-editing PR | 16.0 min | 16.0 min (GitHub-hosted, unchanged) | unchanged |
| GitHub-hosted heavy jobs per trusted PR | 5 | 0, plus `depot-result` waiting on a free runner | 0 |

**Depot consumption** at today's rate:
- Trusted PRs: about 18,500 billed min a month, assuming every heavy PR qualifies (upper bound).
- `main`: about 13,400.
- Total: about **31,900 billed minutes, about 16,000 elapsed**.
- Against the Startup plan's 20,000 included, that is about 11,900 over, roughly **$71 a month** of overage. On Developer (2,000 included) it is roughly **$179**.
- A grant or credit balance offsets this. Gate 2 records the balance so it can be compared with this burn rate (about $190 a month list price at $0.006 per billed minute).

### Rollout (each step separately approved)

1. Owner: activation gates 1 to 3. Stop at the first "no".
2. **PR-A, `main` only, low risk.** Drop `cache: npm` from the Depot-routed jobs, split chromium into 2 shards, and add the static cache/secrets check. Verify on 3 `main` runs: test counts unchanged, `gate` time, billed minutes.
3. **PR-B.** Add `ci-depot-pr.yml`, `delegate`, `depot-result`, the extra `app-e2e`/`server` condition, and the `ci-gate.sh` logic with tests. Merge it with `DEPOT_PR_RUNNERS` unset, so PRs behave exactly as today.
4. Owner: **add** `ci-depot-pr.yml@refs/heads/main` to the group's selected workflows, and confirm the usage cap.
5. Owner: `gh variable set DEPOT_PR_RUNNERS --body on --repo Kemetra-Labs/Backstage-OS`.
6. Verify on real PRs:
   - **App-only same-repo PR.** The Depot jobs run on `depot-ubuntu-24.04-4`. The PR's GitHub-hosted heavy jobs are `skipped`. `gate` passes through `depot-result`. Test counts equal the GitHub-hosted baseline (chromium 1242 + 59 skipped; WebKit 1225 + 76; server 753).
   - **`workflow_run` admitted by the pin.** The Depot jobs start within seconds. If they stay queued, `depot-result` reports `unavailable` after 10 min, the GitHub-hosted fallback runs, and the gate still passes. Then switch the variable off and investigate.
   - **Negative cases.** A docs-only PR, a PR touching `.github/`, a fork or bot PR, and `DEPOT_PR_RUNNERS=off` each give no Depot job and GitHub-hosted heavy jobs as today.
   - **Failure path.** A PR with a deliberately failing test (owner's go) shows Depot `failure` and a red `gate`, with no fallback run.
   - After 7 days: billed minutes against the estimate, the grant burn rate, flakes, and median time to `gate`.

### Rollback

- PRs, instant: `gh variable set DEPOT_PR_RUNNERS --body off --repo Kemetra-Labs/Backstage-OS`. The next push delegates nothing.
- Stop the workflow: `gh workflow disable ci-depot-pr.yml --repo Kemetra-Labs/Backstage-OS`. Delegated runs then fall back after the 3-minute wait.
- `main`: `DEPOT_RUNNERS=off`, as today. Cancel a stuck run and start a fresh manual run (see "Rollback" above).
- Cut Depot off at the group with a lever that fails closed: set `allows_public_repositories` to false, or uninstall the Depot app. Never empty the workflow list.

### Why not the other shapes

- **Advisory duplicate (this PR's first draft).** It doubles execution and does not shorten merge time. The owner rejected it.
- **PR `CI` jobs directly on Depot.** A branch pin cannot admit `refs/pull/*`, and any rule that did would also admit a PR's own edited `ci.yml`.
- **Commit status as the required check.** Anyone with write access can forge it. `depot-result` reads the run of a `main`-only workflow instead.
- **Depot CI (`.depot/workflows`) or merge queue.** A new CI system or a new merge flow, against Delivery First.
- **`pull_request_target`.** Forbidden.

## Further speed (separate PRs, later)

Measured on Depot CI in the benchmark rounds (`depot-poc.md`, `depot-poc-round2.md` in the shared notes), not on runners: native shards 3 to 6, timing-balanced splitting (`depot/tests-run-action`, only inside Depot CI or Depot runner jobs), `--workers=2` (1.4x to 1.7x per job, no failures in repeated runs), cache disk (saves 5 to 8 s per job). Each needs its own review; none is part of this change.
