# BACK-128: runtime secret custody and rotation of the two exposed DB role passwords

**Status: procedure for owner approval. Nothing here has been run.** No secret was read, rotated or moved. Prepared
28 Nov 2026 against `origin/main` `7c9d087`. Sources: the BACK-117 execution plan (sections 2, 11, 12) and release 6
plan, `deploy/pilot/` (compose files and the two env examples), the BACK-64 runbook (sections 10 and 11), BACK-114
section 9, BACK-116 section 5, the BACK-51 evidence bundle, and `server/src/config/`. Jira BACK-128 was read, not written.

Tags: **SOURCE-VERIFIED** (read in repo code or config at `7c9d087`), **REPORTED** (written in a committed record, not
re-checked here), **UNKNOWN** (needs the owner, the host or Neon), **NOT RUN** (not done yet).

## 1. Why this exists

The BACK-117 execution record (section 11) and the BACK-51 evidence bundle both say two database role passwords
appeared in chat. They are referred to below only as **"the two DB role passwords"** (REPORTED). The pilot is healthy, but
that does not make those values safe. BACK-128 needs four things: a named inventory, an approved procedure, verified
replacement, and evidence that holds role names and timestamps only. It also blocks BACK-52 activation (Jira link).

**Which two roles are affected is UNKNOWN from the repo.** The owner identifies them privately (step R0) and records only
the role names.

## 2. Secret inventory (names only)

| # | Role or secret | Kind | Where it is used | Where it is kept today | Evidence |
| --- | --- | --- | --- | --- | --- |
| S1 | `kawalys_app` | Neon login role | Runtime: inside `KAWALYS_DATABASE_URL_APP`, read by `bff` | Neon (console); host `/opt/kawalys/.env.pilot`, mode 0600 | SOURCE-VERIFIED (role names: `server/src/db/provision.ts`; variables: `compose.managed.yml`); host file REPORTED (BACK-117 §2) |
| S2 | `kawalys_auth` | Neon login role | Runtime: inside `KAWALYS_DATABASE_URL_AUTH`, read by `bff` | Same as S1 | Same as S1 |
| S3 | `kawalys_migrator` | Neon login role | Ops only: `KAWALYS_ROLE_PASSWORD_MIGRATOR`, read by `ops` (`db-admin`) | Neon only. Must not stay in `.env.pilot` after ops (`env.managed.example`) | SOURCE-VERIFIED (compose `ops` block); removal REPORTED |
| S4 | `kawalys_owner` | Neon admin role (not superuser) | Ops only: inside `KAWALYS_ADMIN_DATABASE_URL` (direct host) | Neon only. Not kept on the host after ops (BACK-117 §2) | REPORTED (BACK-114 §9) |
| S5 | `KAWALYS_ROLE_PASSWORD_APP`, `KAWALYS_ROLE_PASSWORD_AUTH` | Ops inputs | `db-admin provision`, only while ops runs | Absent from the host after ops | SOURCE-VERIFIED (names); absence REPORTED |
| S6 | `KAWALYS_GITHUB_APP_PRIVATE_KEY` | GitHub App RSA key (future) | `bff` token minting (BACK-52) | Does not exist yet | SOURCE-VERIFIED (`server/src/config/github-app.ts`) |
| S7 | Cloudflare Origin CA private key | TLS key | `web` (Caddy), mounted from `KAWALYS_ORIGIN_CERT_DIR` | Host only, created there, never left it | REPORTED (BACK-117 §11). Out of scope; listed for completeness |
| S8 | `/opt/kawalys/.env.pilot.bak-<UTC timestamp>` | Env file copies | Deploy rollback | Host. At least one exists (`.bak-20261128T122343Z`, release 6) | REPORTED (BACK-117 §12). **Probably holds the exposed values (step R6)** |

Not secrets (public identifiers, listed so nobody rotates them by mistake): `KAWALYS_DESCOPE_PROJECT_ID`,
`KAWALYS_OWNER_SUBJECT`, `KAWALYS_ALLOWED_HOSTS`, `KAWALYS_SITE_ADDRESS`, `KAWALYS_APPROVED_SOURCES`,
`KAWALYS_GITHUB_APP_ID`, `KAWALYS_GITHUB_INSTALLATION_ID`, and the image digests.

## 3. Owner decision BACK-128 Q1 (custody)

This is BACK-128's own "Q1". It has nothing to do with BACK-52 decision letter Q. One recommendation per item, with
alternatives. The owner decides.

| Item | Recommendation | Alternatives | Why |
| --- | --- | --- | --- |
| **Rotation window** | A short window soon (about 20 minutes), before BACK-52 activation and before any real data. One owner, synthetic data, so the cost is a few minutes of 503 per runtime role (the P2 wait plus the manual edit). | Combine it with the release 7 deploy (one host session, but a larger change at once). Or rotate at any time with no window (acceptable today because nobody else uses the pilot). | A Neon reset takes effect at once and leaves no overlap (runbook §11, REPORTED), so some 503 is unavoidable. Doing it before activation keeps one change at a time. |
| **Operator** | **The owner**: the Neon console for the reset, and Lightsail **browser SSH** to edit `.env.pilot` and recreate `bff`. The agent writes the commands and checks `/api/health` from outside. It never sees a value. | (b) The agent through the Neon connector plus temporary SSH, as in releases 3 to 6. That path uses the **root** AWS identity (BACK-116 open), and the new value would pass through the agent's tooling. (c) Wait for the BACK-116 non-root operator. | (a) keeps every value with the owner and needs no AWS identity. (b) conflicts with BACK-116 and with "never request values". |
| **Role set** | **The two DB role passwords** (required). Also rotate the other runtime role if it is not one of the two, because it costs nothing extra in the same window. | Only the two (the minimum the ticket requires). Or all four Neon roles (S1 to S4). The ops roles have no runtime dependency, so rotating them causes no downtime. | Required scope is the exposed values. Rotating extra runtime roles in the same window is cheap hygiene. |
| **Injection method** | Keep the **0600 `/opt/kawalys/.env.pilot`** (owned by `ubuntu`, outside the checkout, never in an image), which is BACK-58's current state and BACK-116 §5's recommendation. Type values from the Neon console in an editor, never as a command argument. | AWS SSM Parameter Store `SecureString` (needs an IAM identity on the host, BACK-116 §5). A secret manager CLI on the host, such as `op run` (a new tool on the host, needs its own approval). A file mount or Docker secret (needs a **code change**: config reads the process environment only, SOURCE-VERIFIED in `database-config.ts` and `github-app.ts`). | The pilot holds no customer data. Revisit before customer data (BACK-116 §5). |

## 4. Rotation procedure (the two DB role passwords)

Every host command uses the **three** compose files (BACK-117 §11, REPORTED). Without `compose.origin-cert.yml`,
Caddy goes back to automatic certificates. On the host, from the checkout `/opt/kawalys/repo` (runbook "Origin
certificate" step 6, REPORTED; `dcm` and `preflight-deploy.sh` use relative `deploy/pilot/...` paths, so a wrong
directory makes R3 fail while `/api/health` is already 503):

```bash
cd /opt/kawalys/repo && git rev-parse --short HEAD   # confirm the checkout in R0, before any reset
dcm() { docker compose -p kawalys-pilot -f deploy/pilot/compose.managed.yml -f deploy/pilot/compose.deploy.yml \
  -f deploy/pilot/compose.origin-cert.yml --env-file /opt/kawalys/.env.pilot "$@"; }
```

**R0. Before the window (owner, private).** Name the two affected roles, using role names only (for example `kawalys_app`).
Confirm the BACK-128 Q1 choices. Check that the readiness gate passes now (step R4 command). Record the start time (UTC).

**R1. Back up the env file without keeping exposed values longer than needed.**
`sudo cp -p /opt/kawalys/.env.pilot /opt/kawalys/.env.pilot.pre-rotation`. Keep the mode at 0600. This copy holds the
exposed values. It exists only to recover a typo and is destroyed in R6.

**R2. Reset one role in Neon (owner, console).** Project `kawalys-pg18` → branch `main` → Roles → the role → Reset password.
Neon shows the new value. Copy it straight into your own password manager, never into chat, Jira or a file in the
checkout. Record the role name and the UTC time.
- For a runtime role (S1 or S2), the old value stops working at once (runbook §11, REPORTED). New connections from `bff`
  then fail until R3, and `/api/health` answers 503.
- For an ops role (S3 or S4), nothing on the host changes. Skip R3. The next ops run takes the new value as a temporary
  variable, which is removed afterwards.

**R3. Update the host and recreate `bff` (owner, browser SSH).** In `sudoedit /opt/kawalys/.env.pilot`, replace only the
password part of the matching URL (`KAWALYS_DATABASE_URL_APP` for `kawalys_app`, `KAWALYS_DATABASE_URL_AUTH` for
`kawalys_auth`). Keep `sslmode=verify-full&channel_binding=require` and URL-encode the password if needed (`env.managed.example`).
Then:

```bash
stat -c '%a %U' /opt/kawalys/.env.pilot          # expect: 600 ubuntu
bash deploy/pilot/preflight-deploy.sh /opt/kawalys/.env.pilot
dcm up -d --force-recreate bff
```

**R4. Readiness gate (runbook §11, unchanged).**

```bash
ready=no
for i in $(seq 1 10); do
  curl -fsS --max-time 5 https://kawalys.kemetralabs.com/api/health | grep -q '"ready":true' && { ready=yes; break; }
  sleep 3
done
[ "$ready" = yes ] || { echo "NOT READY: see section 7"; false; }
```

**R5. Repeat R2 to R4 for the second role.** One role at a time, so a failure points at a single value.

**R6. Remove every copy of the exposed values (owner, host).**
- List the env copies: `ls -l /opt/kawalys/.env.pilot.bak-* /opt/kawalys/.env.pilot.pre-rotation`.
- Every copy made **before** R2 holds exposed or superseded values. Remove them with `sudo shred -u <file>`. **Effect on
  deploy rollback:** after this, rolling back a release means editing the image digests in the current `.env.pilot`
  (runbook "Release rollback", step 2). Never restore an old env file.
- If a value was ever typed as a command argument, clear it from shell history (`history -c` in that shell, and check
  `~/.bash_history`). Whether this applies is UNKNOWN.
- Lightsail snapshots: none exist (BACK-116 §10, REPORTED). If any were taken since, they hold the old env file.
- Neon branches: check in the console that `main` is the only branch (the BACK-114 drill branches were deleted,
  REPORTED). Whether a branch keeps its own copy of role passwords after a reset on `main` is UNKNOWN; delete any extra
  branch or rotate there too.

**Editing note (UNKNOWN until R0).** `sudoedit` refuses a file in a directory the invoking user can write to. If
`/opt/kawalys` is owned by `ubuntu`, edit as `ubuntu` with an editor whose backup and swap files are off (for example
`vim -n -c 'set nobackup nowritebackup' /opt/kawalys/.env.pilot`), then recheck the mode with `stat`.

**R7. Record the evidence (section 6).**

## 5. Proving the old values are invalid (without handling them)

| Proof | How | Handles an old value? | State |
| --- | --- | --- | --- |
| P1. Neon records the reset | Neon console → project → operations or role details: a password reset per role, with time | No | NOT RUN |
| P2. The live app was refused with the old value | Between R2 and R3, wait about 15 s (pools close idle connections after 10 s, runbook §11), then call `/api/health` once. **503 shows Neon refused a fresh connection made with the old value**, which was still in `.env.pilot`. Record the status code and time | No | NOT RUN. Whether existing open sessions survive a Neon reset is UNKNOWN, which is why you wait for the pool to drop them |
| P3. After R3, ready with the new value | R4 passes | No | NOT RUN |
| P4 (optional, owner only) | On the owner's own machine, a single `psql` connection attempt with the old value from the owner's private record must fail with an authentication error. Never pasted anywhere; record only "auth failed" and the time | **Yes**, so owner only, local only | Optional |

P1 plus P2 is enough for the BACK-128 criterion "previously exposed values invalidated". P4 adds direct proof for the
ops roles (S3, S4), where P2 does not apply because nothing on the host uses them.

## 6. Runtime health: liveness and readiness

- **Liveness:** the `bff` container healthcheck calls `http://127.0.0.1:8787/process` every 3 s. It never touches the
  database, so Neon can suspend (SOURCE-VERIFIED, `compose.managed.yml`; `server/src/health/process.controller.ts`).
  **A `healthy` result from `dcm ps` does not prove the database is reachable.** It will show `healthy` even during the
  P2 window.
- **Readiness:** `https://kawalys.kemetralabs.com/api/health`. Caddy strips `/api` and sends it to the BFF's `/health`,
  which queries the database and answers `{"ready":true}` or 503 (SOURCE-VERIFIED: `Caddyfile` `handle_path /api/*`,
  `readiness.controller.ts`). The first call after Neon suspends can take about 1.8 s, which is why the gate retries
  (REPORTED, runbook §11).

## 7. Rollback

- **Never put an exposed value back** (Jira BACK-128). Rolling back means a **new** reset in Neon (R2) followed by R3 and
  R4 with that new value.
- If R4 fails after R3, check the edited URL first: encoding, `sslmode=verify-full`, and the pooled host for runtime roles
  (runbook §11). `.env.pilot.pre-rotation` is there only to compare the non-password parts of the URL. Its password is
  dead after R2.
- The BFF checks both logins at boot, so a malformed URL **or** a refused password stops it, and `restart:
  unless-stopped` then restarts it in a loop (SOURCE-VERIFIED: `server/src/main.ts`, `compose.managed.yml`).
  `dcm logs bff --tail 50` shows only configuration errors (variable names, at most a URL query parameter name) or a
  `runtime role check:` line naming the role, followed by `kawalys-bff failed to start`, never the password.
- A failed rotation does not touch data. Migrations and schema are not involved.

## 8. Evidence record (role names and timestamps only)

Record this in BACK-128 (by the owner, or by the agent with approval). Never include values, URLs with credentials,
screenshots of the console, or log excerpts that contain a URL.

| Role | Action | UTC time | Outcome | Proof ids | Operator |
| --- | --- | --- | --- | --- | --- |
| `<role name>` | Neon password reset | | done / failed | P1, P2 (`503` at hh:mm:ss) | owner |
| `<role name>` | `.env.pilot` updated, `bff` recreated | | readiness `ready:true` at hh:mm:ss | P3 | owner |
| (each copy) | Env copies destroyed (count only) | | n files | R6 | owner |
| (optional) | Old value refused (owner's local check) | | auth failed | P4 | owner |

Also record which BACK-128 Q1 options were chosen, and mark any proof not done as NOT RUN or BLOCKED. Handoff: BACK-117
(operational record) and BACK-51 (operational follow-up line). Rotation alone does not make the pilot ready.

## 9. The future GitHub App private key (S6)

| Topic | Plan |
| --- | --- |
| Form | One RSA PEM in `KAWALYS_GITHUB_APP_PRIVATE_KEY`. A one-line value with `\n` escapes is accepted (SOURCE-VERIFIED, `normalisedPem` in `github-app.ts`). A non-RSA key, or only some of the three App variables, stops startup with an error that names the variable, not the value. |
| Where it lives | Same custody as the DB URLs (BACK-128 Q1): `/opt/kawalys/.env.pilot`, 0600. The owner generates it in the GitHub App settings, puts it in their password manager, types or pastes it in `sudoedit` over browser SSH, and deletes the downloaded `.pem` from their machine. Never in chat, Jira, the repo or an image. In the process it lives only in memory; the installation token it mints is held in memory, never logged or stored (SOURCE-VERIFIED, `github.app-token.ts` header and leak tests). |
| **Blocker** | `compose.managed.yml` passes variables to `bff` one by one, and none of the `KAWALYS_GITHUB_*` names or `KAWALYS_APPROVED_SOURCES` are in that list. `--env-file` only fills `${...}` placeholders, so a value in `.env.pilot` **never reaches the container** today (SOURCE-VERIFIED). Activation needs a separate, owner-approved compose PR. See the BACK-52 activation checklist, section 0. |
| Rotation | GitHub lets an App have more than one private key at a time (GitHub behaviour, not verified in this repo). 1) Generate a new key. 2) Replace the variable and `dcm up -d --force-recreate bff`. 3) Wait for one scheduled refresh and confirm it did not record `denied`. 4) Delete the old key in the App settings; the old key stops working at once. Installation tokens already minted stay valid until they expire (at most 1 hour, GitHub behaviour). Restarting `bff` drops the in-memory token. |
| When | After any suspected exposure, at once. A routine interval is an owner decision; this doc does not invent one. |
| Evidence | App id, key fingerprint as GitHub shows it (public), timestamps. Never the key. |
| Operator | Same as the DB rotation. If an agent or operator ever places the key over the AWS path, BACK-116 (non-root operator) must be done first. |

## 10. Owner decisions this document needs

1. **BACK-128 Q1**: window, operator, role set, injection method (section 3).
2. Which two roles are affected (R0, names only).
3. Whether to run the optional P4.
4. Approval to shred the old env copies, and acceptance that deploy rollback then means editing the digests (R6).
5. The routine rotation interval for the GitHub App key, if any (section 9).
