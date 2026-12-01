# BACK-143 slice 1: PR check runs and review state (GitHub, read-only)

Scope: the observations behind the Code Review Room's **Checks** and **Review status** fields. Releases and deployments are not in this slice and stay "not read". Synthetic and canned transports only; no real GitHub read has been made.

## What is read

For each open PR on the single page the observer already reads (at most 20), after the PR list and sequentially, no retry:

| Part | Path (allowlisted in `github.fetch-transport.ts`) | Stored record |
| --- | --- | --- |
| Check runs | `/repos/<repo>/commits/<head sha>/check-runs?per_page=100` | `pr_checks` |
| Reviews | `/repos/<repo>/pulls/<n>/reviews?per_page=100` | `pr_reviews` |

At most 40 extra requests per read. Source refs: `github:<repo>#pull/<n>/checks` and `/reviews`. The PR record gains `headSha` (full lower-case sha1, else null).

## Contract

- **Counts only.** No check names, log URLs, reviewer logins or review bodies are stored.
- **Checks**: `passed` is `completed` + `success` only. `failed` (failure, timed_out, startup_failure), `pending` (any status but completed), `skipped` (skipped, neutral), `cancelled`, `other` (action_required, stale, unknown values). Every run is in exactly one bucket. `total`/`returned`/`complete`: a page smaller than `total_count` is a lower bound. Zero runs is "no runs reported", never success. Commit statuses and required-check rules are not read.
- **Reviews**: latest standing verdict per reviewer (APPROVED / CHANGES_REQUESTED / DISMISSED; a later comment does not undo either; pending drafts ignored; ordered by submission time). `outdated` = standing verdicts given on a commit other than the head (null when the head is unknown). A full page is a lower bound. Required-review rules and mergeability are not read.
- **Failures** are `pr_detail_status` records (never `ok`), isolated to their PR and part: they do not change the list or source state. A denied, not-visible, rate-limited, unavailable, network or timeout failure ends that part for the rest of the run; the remaining PRs get `not_attempted`. A PR with no usable head commit gets `no_head_commit`. A malformed body is `error/malformed`.
- **Read model**: `items[].checks` / `items[].reviews` are `null` (not read) when the latest read holds no record. Every record shown is written to the evidence access log (BACK-183). The latest read is the only one shown; a failed newer read never leaves older counts visible. Grant revocation hides them with the source.
- **App**: counts show only for a current read (stale or unreachable: "Not read"). They are read facts, not a health verdict: the PR verdict stays unknown.
- `memory.policy.ts` lists the three kinds as deliberately unread by memory (`UNREAD_KINDS`).

## Activation gate (owner decision, BACK-143 Q1)

The installation token is minted down-scoped with `metadata`, `pull_requests` and `issues` read (`github.app-token.ts`). Reviews are covered by `pull_requests: read`. **Check runs need `checks: read`**, which neither the App nor the mint requests yet. Until the owner approves adding it to both, a real read answers 403/404 and the room shows "Not read: the source refused this read". Adding it is a one-line change to `MINT_PERMISSIONS` plus the App permission; requesting a permission the App lacks fails the whole mint, so the two must change together.

## Not covered

Release and deployment observations, commit statuses, pagination beyond one page, check-run annotations/logs, and any real-source proof.
