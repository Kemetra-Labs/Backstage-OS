# BACK-52 activation: owner-runnable checklist for release 7

**Status: checklist for owner approval. Nothing here has been run.** There is no App, no installation, no key and no
GitHub access. This turns section 5 of [real-transport-plan.md](real-transport-plan.md) into steps. Prepared 28 Nov 2026
against `origin/main` `7c9d087`, where slice A is merged (#182) and deployed **inactive** in release 6 (BACK-117 §12,
REPORTED). Every step needs its own explicit go-ahead from the owner.

**Update (activation-enablers change, BACK-52 H5).** The code-side gates G0.2, G0.3 and G0.4, and the 15-minute wait in
step 4.3, are closed in code and tests: the compose files pass the five GitHub settings through, and three operator
commands run from the image's `dist/` (`source-connect`, `source-disconnect`, `source-refresh`). They take effect on the
host only after that change is merged, checked out on the host, and a release containing it is deployed. Nothing has been
run on the host.

Tags: **SOURCE-VERIFIED** (read in repo code or config at `7c9d087`), **TESTED** (an existing automated test proves it with
fakes; CI, not re-run here), **REPORTED** (committed record), **UNKNOWN**, **NOT RUN**.

## Decisions this rests on (not new)

| Decision | What the owner approved, 28 Nov 2026 (plan §6 and its status line) |
| --- | --- |
| P | GitHub App installation token, **down-scoped on every mint** to one repository id and `metadata`, `pull_requests`, `issues` and `checks` read (`checks` added 2026-12-01 for BACK-143 check runs; `contents` deliberately not requested). Not a personal access token. |
| Q | The numeric repository id is **pinned in `KAWALYS_APPROVED_SOURCES`**. No schema change. |
| S | Refreshes come from an **in-process scheduler**, off unless `KAWALYS_GITHUB_REFRESH_MINUTES` is set (15 minimum). No new route. |
| T | The initial binding is made by the **operator command `npm run source:connect`**, through the BACK-131 policy. No route. |

BACK-131 identity rules that still apply (first-slice plan §4 and §8, merged in #173; SOURCE-VERIFIED in
`server/src/evidence/source-approval.ts`):
- Approved identities are a **set per project key**. With the variable unset, every connect is refused.
- A malformed entry **stops startup**. The error names the variable, never the value.
- References are lower-cased. The `#id` is **never part of identity matching**.
- A project's first connect is the only connect. A reconnect after a revoke needs a sign-in within the last 5 minutes.

**Format.** Every entry carries its project key: `<project-key>=github:<owner>/<repo>#<id>`, for example
`myproj=github:owner/repo#123456` (SOURCE-VERIFIED, `source-approval.ts`; the plan now says the same). Without the prefix
the BFF refuses to start.

## 0. Gates before step 1 (all must be true)

| # | Gate | State |
| --- | --- | --- |
| G0.1 | BACK-128 rotation done and recorded ([rotation-procedure.md](../BACK-128/rotation-procedure.md)), and the owner has decided custody for the App key | NOT RUN |
| G0.2 | **Env pass-through merged and checked out on the host.** `compose.yml` and `compose.managed.yml` now pass `KAWALYS_APPROVED_SOURCES`, `KAWALYS_GITHUB_APP_ID`, `KAWALYS_GITHUB_INSTALLATION_ID`, `KAWALYS_GITHUB_APP_PRIVATE_KEY` and `KAWALYS_GITHUB_REFRESH_MINUTES` to `bff`, each as `${NAME:-}`: unset on the host means empty in the container, which keeps GitHub off (TESTED: `pilot-compose-github.spec.ts`; `github-activation-db.spec.ts` boots with all five empty: no scheduler, no log line, zero calls; the smoke checks the rendered config and the running container). The change is in the host checkout's compose file. The **bff image must also contain the new operator commands** (a release built from this change or later); the release 6 image has `source-connect.js` only. | Closed in code; host checkout NOT RUN |
| G0.3 | **How to run the operator commands on the host.** `npm run source:connect` builds first and cannot run in the image (`--omit=dev`, `dist/` only). Run the compiled file in a one-off `bff` container instead, which inherits exactly `bff`'s environment and the digest-pinned image: `dcm run --rm --no-deps --entrypoint node bff dist/ops/source-connect.js`. The same form runs `source-disconnect.js <source id>` and `source-refresh.js`. The smoke runs all three this way in the built image (fixed refusals, database reached, one-off container removed). | Settled in code (smoke); host NOT RUN |
| G0.4 | **How a revoke happens in production.** Mechanism (b) now exists: `dcm run --rm --no-deps --entrypoint node bff dist/ops/source-disconnect.js <source id>` revokes the bound owner's grant through `disconnectSource` (audited `source.disconnected`); the runner then refuses with zero GitHub calls (TESTED). `source-connect` cannot restore a revoked grant. Since BACK-228 the way back is `source-reconnect.js <source id>`, run within 5 minutes of an owner sign-in (BACK-131); runbook `docs/planning/BACK-228/revoke-reconnect-runbook.md`. The owner still chooses a, b or c for A3. | Mechanism available; choice open |
| G0.5 | The owner has signed in at least once on the pilot, so an owner binding exists. Without it, `source:connect` refuses ("no owner is bound yet") and the scheduler does nothing. | SOURCE-VERIFIED behaviour; owner sign-in REPORTED (BACK-51 §2) |
| G0.6 | BACK-116: if anyone other than the owner in browser SSH places the key or edits `.env.pilot` (for example the agent over temporary SSH with the root AWS identity), the non-root operator must exist first | Open (Jira) |

## 1. Choose the repository (owner)

- [ ] Choose **one** repository. Record `owner/repo` (lower-case) and a project key (`[a-z0-9][a-z0-9-]{0,62}`).
- [ ] Get its **numeric id** with your own GitHub session, read-only, for example `gh api repos/<owner>/<repo> --jq .id`.
  The id stays fixed when the repository is renamed. Redirects are never followed, so after a rename the old name's 3xx
  is recorded as `unexpected_status`, never `ok` (SOURCE-VERIFIED, `github.fetch-transport.ts`). A body with a different
  id is recorded as `id_mismatch` (TESTED, `github-runner-db.spec.ts`).
- [ ] Record: `owner/repo`, id, project key, UTC time. None of these is secret.

## 2. Create and install the GitHub App (owner, in GitHub)

- [ ] Settings → Developer settings → GitHub Apps → New GitHub App, owned by the account or organisation that owns the repository.
- [ ] Webhook: **untick "Active"**. Subscribe to no events. No callback URL. "Request user authorization (OAuth) during
  installation" off.
- [ ] **Repository permissions:** Metadata **Read-only**, Pull requests **Read-only**, Issues **Read-only**, Checks **Read-only**. Contents **No access**. Everything
  else **No access**. **No organization and no account permissions.**
- [ ] "Where can this GitHub App be installed?": **Only on this account**.
- [ ] Create it and record the **App ID** (public).
- [ ] Generate a private key. Custody follows BACK-128 §9: straight into your password manager, the downloaded file
  deleted, never pasted into chat, Jira or the repo.
- [ ] Install App → **Only select repositories** → the one repository. Record the **installation id**: the number at the end
  of the installation settings URL (`…/installations/<id>`).
- [ ] Record: App ID, installation id, the permissions screen as text (four Read-only lines), "1 repository selected", UTC time.

## 3. Settings for release 7 (owner, in `/opt/kawalys/.env.pilot`, 0600, using `sudoedit`)

All names below are SOURCE-VERIFIED in `server/src` and **only take effect after G0.2**.

| Variable | Value | Rule (code) |
| --- | --- | --- |
| `KAWALYS_APPROVED_SOURCES` | `<project-key>=github:<owner>/<repo>#<id>` | Malformed: startup stops. A GitHub entry without `#id`: `source:connect` refuses and the runner will not read |
| `KAWALYS_GITHUB_APP_ID` | App ID | Positive integer |
| `KAWALYS_GITHUB_INSTALLATION_ID` | Installation id | Positive integer |
| `KAWALYS_GITHUB_APP_PRIVATE_KEY` | The PEM, multi-line or one line with `\n` | RSA only. **Secret.** All three App variables or none: a partial set stops startup |
| `KAWALYS_GITHUB_REFRESH_MINUTES` | `15` or more (up to `10080`) | Unset: no scheduler. Set while all three App variables are absent (or there is no database): one fixed log line, scheduler off. A partial App set stops startup (row above) |

## 4. Deploy, bind, one refresh

Use the `dcm` helper from BACK-128 §4, with all **three** compose files.

1. [ ] **Deploy release 7** (owner approves publish and deploy separately). Follow the release 6 pattern: back up the env
   file, set the digests, `preflight-deploy.sh`, `dcm up -d bff web`, readiness gate. Liveness (`/process`, container
   healthcheck) is not readiness (`/api/health`).
   - The first deploy can be done with the App settings unset, and they can be added in a second recreate. That keeps
     "the new release works" separate from "the GitHub settings parse".
2. [ ] **Bind once**: `dcm run --rm --no-deps --entrypoint node bff dist/ops/source-connect.js` (G0.3). It prints source
   ids only, never a secret (SOURCE-VERIFIED). Expect exactly one id. Running it again returns the same id (idempotent, TESTED),
   except after a revoke: then it refuses with a fixed message (G0.4, TESTED).
3. [ ] **One refresh, now**: `dcm run --rm --no-deps --entrypoint node bff dist/ops/source-refresh.js`. It runs one pass
   through the same guarded runner as the scheduler and exits. It needs the App settings but not
   `KAWALYS_GITHUB_REFRESH_MINUTES`, and it changes nothing about the scheduler (decision S). It prints one line per GitHub
   source: `<source id> ingested <count>`, `refused`, `revoked_mid_run`, or `failed (<error class>)`; only `failed` sets
   exit 1. Never a token or an error message (TESTED). An overlap with a scheduled tick is not tested: with the interval
   on, run it well clear of a tick, or run it with `KAWALYS_GITHUB_REFRESH_MINUTES` unset (recommended for the proofs).
   - Without it, the scheduler's first refresh comes one interval after `bff` starts (`setInterval`, no first tick at
     boot; SOURCE-VERIFIED, `github.scheduler.ts`).
   - Then either keep the interval on, or unset it and recreate `bff` to stop further reads. That is the owner's choice;
     recommendation: stop after the proofs until BACK-49/148/50 need fresh data.
4. [ ] Judge the run by its **status observation**, not the log. GitHub answers such as denied, not visible, rate limited
   or a redirect become a status observation and log nothing (`github.observer.ts`). Only a thrown error leaves the fixed
   line `kawalys-bff: github refresh failed (<error name>)` in `dcm logs bff` (`github.scheduler.ts`). So an empty log
   does not mean success (SOURCE-VERIFIED).
5. [ ] After release 7 is proven, remove the env backups made during it (`sudo shred -u /opt/kawalys/.env.pilot.bak-<…>`):
   from this point every copy holds the App private key. Rollback edits the current file (section 6).

## 5. Acceptance proofs (record outcome and time only)

| # | Proof | How (live) | State |
| --- | --- | --- | --- |
| A1 | **One real permitted observation** | Sign in; open Portfolio, or the investigation room's evidence list, for the project key; at least one repository, PR or issue observation from that repository with its source time and status `ok`. Record the observation type, count and time, not the content | NOT RUN |
| A2 | **Down-scoped token permissions** | Live: the App's permission screen shows exactly four Read-only permissions, and the installation shows one selected repository (step 2 record). The per-mint down-scope (`repository_ids: [<id>]`, four read permissions) is **TESTED** (`github-app-token.spec.ts`). **No live check of a minted token is possible**: nothing logs or exposes the mint response, by design | Ceiling: NOT RUN. Per-token: TESTED only |
| A3 | **Revoke → zero calls** | The owner chooses the mechanism (G0.4): **(a)** remove the entry from `KAWALYS_APPROVED_SOURCES` and recreate `bff`. The runner refuses before building a transport (SOURCE-VERIFIED, `github.runner.ts`). Possible today once G0.2 is done, but it withdraws the approval and does not revoke the grant. **(b)** The operator command `source-disconnect.js <source id>` (G0.4): a real grant revoke, one-way through operator commands. **(c)** Uninstall or suspend the App in GitHub. The mint is then refused (`denied`), but **one token request per tick still reaches GitHub**, so this is not "zero calls". Live evidence for (a) or (b) is indirect: no new observations over two or more intervals after the revoke. GitHub shows no read log for an App. The strict proof is **TESTED**: zero transport calls after a committed revoke, including mid-run and during the mint (`github-runner-db.spec.ts`, `github-activation-db.spec.ts`) | NOT RUN (mechanism undecided) |
| A4 | **No token in logs** | The command below must print `0`. Record the count only; never print matching lines. Also **TESTED**: the token and key appear in no audit row, observation payload or log line, on happy and failing runs (`github-runner-db.spec.ts`) | NOT RUN |

A4 command (copy from here, not from the table):

```bash
dcm logs bff 2>&1 | grep -cE 'ghs_|BEGIN [A-Z ]*PRIVATE KEY|Authorization:'
```

Also: the refresh makes **no write** to GitHub. The only non-GET call is the token mint (SOURCE-VERIFIED and TESTED,
`github-fetch-transport.spec.ts`).

## 6. Rollback

- Stop reads: unset `KAWALYS_GITHUB_REFRESH_MINUTES` (or all GitHub variables) and `dcm up -d --force-recreate bff`. The
  scheduler is off (SOURCE-VERIFIED).
- Revoke the grant: `dcm run --rm --no-deps --entrypoint node bff dist/ops/source-disconnect.js <source id>` (G0.4,
  one-way through operator commands).
- Cut access on GitHub's side: uninstall the App, or delete its key (BACK-128 §9).
- Release rollback by digests alone does **not** stop GitHub reads: once the G0.2 compose file is checked out, the
  release 6 bff image (it already contains slice A) still receives the GitHub variables and starts the scheduler
  (SOURCE-VERIFIED, `create-app.ts`). To stop reads, unset the variables (first bullet) or also revert the checkout.
- Data: observations already ingested stay in the database (forward only). Whether to remove them is a separate owner
  decision. With the grant revoked, readers hide them (BACK-131, TESTED).

## 7. Evidence for BACK-52 (no secrets)

`owner/repo`, repository id, project key, App ID, installation id, permission screen as text, release 7 digests, the
`source:connect` source id, UTC times of bind, first refresh and revoke, A1 to A4 outcomes, and the tests cited as TESTED,
named as CI evidence. Never the key, a token, or a URL with credentials. Anything not done stays NOT RUN.

## 8. Owner decisions this checklist needs

1. The repository and its project key (step 1).
2. Approval of the activation-enablers change (G0.2 compose pass-through, G0.3 host command form) and of a release that contains it.
3. **The revoke mechanism for A3** (G0.4: a, b or c; b is now the `source-disconnect` command, and it is one-way).
4. Who places the key: the owner in browser SSH, or an operator after BACK-116 (G0.6).
5. Whether the refresh interval stays on after the proofs (step 4.3).
6. Separate go-aheads for creating the App, installing it, publishing release 7 and deploying it.
