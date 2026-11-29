# Release 7 deploy plan (BACK-117)

**Status: Plan for owner approval. Nothing here has been run.** Prepared 29 Nov 2026 against `origin/main`
`36d255061a384e321f73aa95e653647b13b6e2ab` (`36d2550`, PR #212). Nothing is published, deployed or run against Neon,
Lightsail, GitHub Apps or Descope. No secret was read or requested.
Live today: release 6 (checkout `0b8300f`, VERIFIED as an ancestor of `36d2550`; bff
`sha256:157b14c35140f82afb7cd01da8c073cc2384c0cb04a3106bd2fd3102c1bf012a`, web
`sha256:d448dfc99df3151109b92ac1b57dff0e07b72eaaf0d15783bc7169f47924f826`; REPORTED in execution-plan.md section 12).

Labels: **VERIFIED** (read in the repo at the SHA above), **REPORTED** (written in a committed record, not re-checked),
**UNKNOWN** (needs the owner, the host or Neon), **PASS / FAIL / NOT RUN** (a check's outcome; every host or Neon check is
NOT RUN).

## 1. What release 7 contains

`git log 0b8300f..36d2550` is 30 commits. Runtime effects on the pilot:

| PR | What | Runtime effect on the pilot |
| --- | --- | --- |
| #196 BACK-52 enablers | `compose.yml` and `compose.managed.yml` pass five GitHub settings to `bff` as `${NAME:-}` (`KAWALYS_APPROVED_SOURCES`, `KAWALYS_GITHUB_APP_ID`, `..._INSTALLATION_ID`, `..._PRIVATE_KEY`, `..._REFRESH_MINUTES`); three operator commands in the image (`source-connect`, `source-disconnect`, `source-refresh`, run as `node dist/ops/<name>.js`) | **GitHub stays off.** All five are unset on the host, so they are empty in the container: no scheduler, no log line, zero GitHub calls (VERIFIED, tests in section 5). Release 6 already carried the transport, inactive. The commands do nothing unless an operator runs them |
| #212 BACK-183 | Evidence access log, owner-only `GET /governance/access-log` and `GET /governance/read-scope`, the `#/access` page, **migration 0007** | See section 2. Every evidence read now writes audit rows (fail closed). New owner-only routes (404 for everyone else). Visible: `#/access` for the owner |
| #202 BACK-181, #206 BACK-182, #209 BACK-121, #214 BACK-122 | App only: evidence triad on verdict screens, correlation scenario (fixture), Code Review Room, scene model | Visible in the web image. `#/review` shows **no data in live mode**: it says live data is unavailable (BACK-120; `reviewRoomViewIn`, `ReviewRoom.tsx`). The scenario and triad are fixture or view logic, no new request |
| #188 BACK-49 | `GET /portfolio` returns `limit` and `capped` besides `projects` | Additive response fields. The database holds no granted GitHub source, so the list is empty |
| #187, #204 K.Brain | Cognition read cap (4 in flight, then 503 at once), learning clock check, candidate size limit | Server-side reads only; the database holds no cases yet (O1) |
| #198 BACK-167 | Capture verifier files under `server/src/ops/` and `connectors/codex-capture/` | Compiled into the image's `dist/`; operator-only, not started by `up`, no route |
| Docs, tests and CI only: #185 #186 #189 #190 #191 #192 #193 #194 #195 #197 #199 #200 #201 #203 #205 #207 #208 #210 #211 #213 | Planning docs, tests, local walk (#201), restore rehearsal and release manifest (#211), CI and Depot workflows (#208, #213) | **No runtime effect** |

New required settings: **none** (the diff adds no new `process.env` read besides the five optional GitHub names). Optional
settings stay unset: the five above. `KAWALYS_ALLOWED_HOSTS` and the other release 6 settings stay as they are.

## 2. The database step: migration 0007

- **What it is (VERIFIED, `server/migrations/0007_evidence_access_log.sql`).** One additive `CHECK` on `audit_events`
  that only constrains rows with `action = 'evidence.read'` (target `evidence`, an actor, metadata exactly `{via}` with one
  of `list|get|decisions|investigation|portfolio|search`), and one partial index `audit_events_evidence_reads`. No new
  table, role, grant or trigger change. Adding the CHECK validates existing audit rows under a brief `ACCESS EXCLUSIVE`
  lock; the table is tiny.
- **First migration since the Neon setup.** BACK-114 reports migrations 0001 to 0006 applied on `kawalys-pg18`
  (REPORTED, `neon-pg18-readiness.md` section 9). 0007 is the only one pending, **assuming** nothing else changed the
  database: confirm with the pre-check in section 4 (UNKNOWN until run).
- **How migrations are applied in this deploy path (VERIFIED).** The BFF never migrates at startup (`server/src/main.ts`
  only opens the database and checks both logins). Migrations run only through the `ops` container,
  `dcm --profile ops run --rm ops migrate --apply`, as `kawalys_migrator` over the direct Neon host, using the bff image
  (`compose.deploy.yml` gives `ops` the same digest as `bff`, so the migration files are those of the release). It needs
  four temporary variables in `.env.pilot` that the owner types: `KAWALYS_ADMIN_DATABASE_URL` (direct host, never
  `-pooler`) and the three `KAWALYS_ROLE_PASSWORD_*` (non-empty and pairwise different; only the migrator one is used to
  connect, `db-admin.ts`). They are removed afterwards (runbook section 11). Note: BACK-128 rotation must be done first,
  so these hold the new values.
- **Forward only.** The runner records checksums in `kawalys.schema_migrations` and has no down step. **Rolling code back
  does not roll back 0007.**
- **Does release 6 code tolerate 0007 present? VERIFIED (source), not exercised against a database.** At `0b8300f` the
  only writers of `audit_events` are `insertAuditRowInTransaction` (callers: `owner.bound`, `project.created`,
  `investigation.created`, `source.connected`, `source.reconnected`, `source.disconnected`, `decision.recorded`,
  `note.recorded`) and nothing writes `evidence.read` (`evidence.read` there is a capability name only). No migration or
  trigger inserts audit rows. The CHECK passes for every other action, the index only adds, and release 6's readiness
  check reads table privileges, not a migration list. So release 6 runs unchanged on a 0007 database. This is also what
  lets the migration run **before** the code switch.
- **Release 7 behaviour after 0007.** Every evidence record returned by `GET /evidence`, `/evidence/:id`, `/decisions`,
  `/investigations/:id`, `/portfolio/:projectId` and `/cognition/projects/:id/search` writes one `evidence.read` row, in the
  read's own transaction (search: a second transaction, awaited before the answer). **If the row cannot be written the
  read fails with 500: fail closed.** Empty answers and 404s log nothing. A full evidence page writes up to 500 rows. The
  log is append-only and has no purge yet (BACK-141). With no cases and no granted source today, expect no rows.
- **Backup before migrate.** Take a Neon restore point and write its UTC time in the manifest (the history window is
  plan-dependent, UNKNOWN here; BACK-114 drilled branch restore to a timestamp, REPORTED). The change is additive and the
  database holds synthetic data only, so the proportionate backup is that timestamp, not a dump.

## 3. Order of operations (each step needs its own explicit go)

| # | Step | Who | Gate |
| --- | --- | --- | --- |
| 1 | **BACK-128 rotation done and recorded** ([rotation-procedure.md](../BACK-128/rotation-procedure.md): R0 to R7, evidence section 8), which is gate G0.1 of the BACK-52 checklist. Not part of this plan | owner | **Go 1: rotation window.** State today: NOT RUN |
| 2 | Merge nothing else; confirm CI on `main` at the release commit is green (section 6) | agent | none |
| 3 | **Publish:** run the Images workflow on `main` at the release commit; fill the manifest (section 7); confirm anonymous pull | agent | **Go 2: publish** |
| 4 | **Deploy:** env backup, release checkout, digests, preflight, `pull`, owner types the four ops variables, **migrate (0007)**, remove them, `up -d bff web`, readiness gate. Temporary SSH and firewall restore as in release 6, or owner in browser SSH | agent or owner (decision 3) | **Go 3: deploy** (includes migration 0007) |
| 5 | Post-deploy verification (section 4), results recorded without secrets | agent, owner for Gate B check 2 and the page checks | none |
| 6 | **BACK-52 activation**, per [activation-checklist.md](../BACK-52/activation-checklist.md), after step 5 | owner and agent | **Separate gos** (App creation, install, key placement). **Not part of this deploy.** GitHub stays off because the five settings stay unset |

Env hygiene: the release 6 pattern backs up `.env.pilot` before the deploy. After rotation (R6) the old backups are
destroyed, so a rollback never restores an old env file: it edits the digests in the current file (section 6, and
runbook "Release rollback"). The backup made for this deploy holds post-rotation values; shred it once release 7 is
proven.

### Deploy commands (reference; owner approves, nothing run)

On the host, from `/opt/kawalys/repo`, with the `dcm` helper of BACK-128 section 4 (three `-f` files):

```bash
sudo cp -p /opt/kawalys/.env.pilot /opt/kawalys/.env.pilot.bak-$(date -u +%Y%m%dT%H%M%SZ)
git fetch origin && git checkout <release commit>      # then set the two digests in .env.pilot
bash deploy/pilot/preflight-deploy.sh /opt/kawalys/.env.pilot
dcm config -q && dcm pull
# owner adds the four ops variables with an editor (values never on a command line), then:
dcm --profile ops run --rm ops migrate --apply         # expect: applied: 0007_evidence_access_log.sql
# owner removes the four lines again
dcm up -d bff web                                       # then the readiness gate (runbook section 11)
```

## 4. Post-deploy verification

Record outcomes without secrets. All NOT RUN until the owner approves the deploy.

**Gate B, all six BACK-172 checks** (runbook "Gate B checklist"; release 6 record in execution-plan.md section 12). Use
`<site>` = `kawalys.kemetralabs.com`.

| # | Check | PASS looks like |
| --- | --- | --- |
| 1 | Forged client address ignored (`CF-Connecting-IP` and `X-Forwarded-For` sent from a known address) | Forged `CF-Connecting-IP` refused by Cloudflare (403); 13 sign-in attempts with 13 forged `X-Forwarded-For` values give 404 for the first 10, then 429 (one bucket per real client) |
| 2 | Sign-in limit per real client, **second network** (NOT RUN at release 6: one network only) | See below |
| 3 | Unknown Host refused on a completed exchange | Through Cloudflare, `Host: evil.example` is not 200 (release 6: 403); inside the host the BFF answers 404 uniform envelope with `cache-control: no-store`, and 200 without the header |
| 4 | Origin guard | `POST /api/auth/session` with `Origin: https://evil.example` answers 404 |
| 5 | Container health | `dcm ps bff` is `healthy`; `/api/health` is 200 with `"ready":true` |
| 6 | Forged request id | `curl -sSI -H 'x-request-id: forged-id-12345' https://<site>/api/process` returns a different server UUID |

**Check 2, exactly (owner, phone on mobile data).** The limit is a fixed 60-second window of 10 attempts per real client
(`sign-in-rate-limiter.ts`, default 10). The aim is to show a client on another network is still answered while the first
client is limited.
1. Turn Wi-Fi off on the phone so it uses mobile data. Either use the phone's browser terminal or a terminal app, or turn
   on the phone's hotspot and join the laptop to it (the laptop then is the second network).
2. The agent, from its own network, sends 12 requests `curl -sS -o /dev/null -w '%{http_code}\n' -X POST https://<site>/api/auth/session`
   and keeps sending one every 5 seconds for 90 seconds, printing the time it first sees 429. It tells you "now".
3. While that runs, send **one** such request from the second network (the phone or the hotspot laptop) and read the status.
4. **PASS:** the second network gets **404** (the same refusal the first client got before its limit) while the first
   client is at **429**. **FAIL:** the second network gets 429 (one shared bucket: the real client address is not used),
   or any other status such as 403 or 5xx (record it; it is not a PASS). Do the request within the same minute window.
   Record: both statuses, UTC time, "mobile data", and whether you know it was IPv4 or IPv6. Never the IP address.

**Release 7 specific checks.**

| # | Check | How | PASS looks like |
| --- | --- | --- | --- |
| R7-1 | GitHub off | `dcm logs bff 2>&1 \| grep -c 'github'` | `0`: no scheduler line, no refresh line. Proven by tests `github-activation-db.spec.ts` ("all five settings EMPTY, exactly what the pilot compose passes when the host sets none: starts, no scheduler, no line, no call") and `pilot-compose-github.spec.ts` (VERIFIED in the repo, TESTED in CI; not re-run on the host) |
| R7-2 | The five settings are empty in the container | `dcm exec bff sh -c 'env \| grep -c "^KAWALYS_GITHUB\|^KAWALYS_APPROVED"'` prints the number of names, no values: do not print the lines | All five names present with empty values (count 5); the owner must not add values here |
| R7-3 | `#/access` renders for the owner | Sign in, open `https://<site>/#/access` | Owner sees "What Kawalys can read" and the access log. With no granted source and no evidence read the page shows no sources and "No evidence read is recorded yet." It never says healthy. Other personas see the restricted view |
| R7-4 | `#/review` | Open `https://<site>/#/review` | A **live-data-unavailable** state, not a room with data (live mode has no read for it, BACK-120). Anything showing PR data in live mode would be a FAIL |
| R7-5 | Signed-out `GET /api/governance/access-log` and `/api/governance/read-scope` | `curl` without a cookie | 404 both |
| R7-6 | Migration 0007 present | Owner, Neon SQL editor, **read-only**, three statements below | Section below |

Migration check (read-only; the owner runs it in the Neon console on `kawalys-pg18`; no credentials in this document):

```sql
-- before the migration: expect 0001..0006 only
SELECT name FROM kawalys.schema_migrations ORDER BY name;
-- after: expect 1 row each
SELECT conname FROM pg_constraint WHERE conname = 'audit_events_evidence_read_shape';
SELECT indexname FROM pg_indexes WHERE schemaname = 'kawalys' AND indexname = 'audit_events_evidence_reads';
```

PASS: `schema_migrations` lists `0007_evidence_access_log` after the run, and both catalog queries return one row.

Also as in release 6: `/api/health` ready; `/` and `/sign-in` keep the enforcing CSP; protected routes and
`GET /api/auth/session-state` answer 404 signed out; the Origin CA certificate is still served; both containers healthy.

## 5. BACK-131 / BACK-52 A3: how a revoke happens (OWNER DECISION, not decided)

Coordinator recommendation: **option (b), the `source-disconnect` operator command**
(`dcm run --rm --no-deps --entrypoint node bff dist/ops/source-disconnect.js <source id>`), accepted as **one-way for the
single-owner Alpha**: `source-connect` cannot restore a revoked grant, and a reconnect needs a sign-in within the last 5
minutes (BACK-131) that no route or command offers yet (activation-checklist G0.4, TESTED). Alternatives: (a) remove the
entry from `KAWALYS_APPROVED_SOURCES` and recreate `bff` (withdraws approval, does not revoke the grant); (c) uninstall or
suspend the App in GitHub (one token request per tick still reaches GitHub, so not "zero calls"). This decision is needed
before activation, not before this deploy.

## 6. Preconditions and rollback

**Preconditions.**
1. CI on `main` at the release commit is green. At `36d2550`: CI run 46202903686 (push, 28 Nov 2026) concluded success
   (REPORTED by the Actions API read-only call on 29 Nov; the required `gate` job is part of it).
2. BACK-128 rotation recorded (step 1 above).
3. The AWS connector authorized for the agent, if the agent deploys (release 6 left it open; the AWS CLI worked, as root,
   BACK-116 open), or the owner deploys in browser SSH.
4. Explicit go for publish, and separately for deploy including migration 0007.

**Rollback** (mirrors release 6; the migration is not undone):
1. Take a copy of the current `.env.pilot` (`.bak-<UTC>`, mode 0600). Do not restore a pre-rotation copy.
2. Check out `0b8300f`; set release 6 digests (bff `sha256:157b14c35140f82afb7cd01da8c073cc2384c0cb04a3106bd2fd3102c1bf012a`,
   web `sha256:d448dfc99df3151109b92ac1b57dff0e07b72eaaf0d15783bc7169f47924f826`) in the current env file.
3. `bash deploy/pilot/preflight-deploy.sh /opt/kawalys/.env.pilot`, then `up -d bff web` with the three `-f` files; wait for
   `/api/health` ready. The deploy script auto-restores on a failed readiness as in release 6.
4. **Migration 0007 stays.** Release 6 code runs on it (section 2, VERIFIED by source). Evidence-read rows already written stay
   (append-only). Rollback floors stay: bff release 1, web release 2.
5. The five GitHub settings are unset, so rolling back needs no GitHub step. After a future activation the checklist's
   section 6 applies instead.

## 7. Release manifest (BACK-174), filled for the candidate

```text
Release:        7  (previous: 6, its digests are the rollback target)
Commit:         36d255061a384e321f73aa95e653647b13b6e2ab   CI gate at this SHA: https://github.com/Kemetra-Labs/Backstage-OS/actions/runs/46202903686 PASS (REPORTED)
Images run:     <to be filled at publish>, dispatched on main at the commit above
  bff:          ghcr.io/kemetra-labs/kawalys-bff@sha256:<to be filled at publish>
  web:          ghcr.io/kemetra-labs/kawalys-web@sha256:<to be filled at publish>   (not below the web floor: release 2)
SBOM/provenance: attached to both images (images.yml: sbom true, provenance mode=max)  checked: NOT CHECKED
Migrations:     highest file at the commit: 0007_evidence_access_log.sql; pending on the target: 0007 (UNKNOWN until the pre-check in section 4)
                backup taken before migrate: <Neon restore point UTC time, to be filled at deploy>
Environment:    Lightsail kawalys-pilot, managed (Neon kawalys-pg18); compose files: all three -f files
                (compose.managed.yml + compose.deploy.yml + compose.origin-cert.yml)
Gates checked:  preflight-deploy.sh NOT RUN | /api/health ready:true NOT RUN | TLS issuer Cloudflare Origin CA NOT RUN | Gate B items run: NOT RUN
Credentials:    none in the image, the repository, this manifest or any log; .env.pilot stays on the host (mode 600)
Operator / time (UTC): <who> / <when>
```

## 8. Local smoke evidence (this session, not the host)

Command: `bash deploy/pilot/smoke.sh` at `36d255061a384e321f73aa95e653647b13b6e2ab`, clean checkout, Docker 29.9.3
started with `dockerd` in a cloud session. Started 2026-11-29T00:10:08Z, ended 2026-11-29T00:11:41Z.

**Result: FAIL (environment, not the candidate).** The static checks before the image build passed (compose rendering,
preflight, `KAWALYS_ALLOWED_HOSTS`, digest pinning, origin-cert). The run stopped at the first image build. Final lines,
verbatim:

```text
npm error code SELF_SIGNED_CERT_IN_CHAIN
npm error errno SELF_SIGNED_CERT_IN_CHAIN
npm error request to https://registry.npmjs.org/xtend/-/xtend-4.0.2.tgz failed, reason: self-signed certificate in certificate chain
...
target bff: failed to solve: process "/bin/sh -c npm ci --omit=dev --ignore-scripts && npm cache clean --force" did not complete successfully: exit code: 1
FAIL  images build
exit=1
```

Cause (REPORTED by the session's proxy notes): processes inside containers do not trust the cloud session's outbound
proxy CA, so `npm ci` in `server.Dockerfile` cannot verify the registry. The known workarounds need a Dockerfile or build
context change, which this docs-only PR does not make. **`SMOKE RESULT: ALL PASS` was not reached; the local smoke for
this SHA is therefore NOT PROVEN here.** Whether CI runs `smoke.sh` for this SHA is UNKNOWN here (not checked). Re-run the smoke on a
machine with direct registry access before the publish go (decision 9).


## 9. Decisions for the owner

| # | Decision | Recommendation |
| --- | --- | --- |
| 1 | Run the BACK-128 rotation window **before** this release (its own go) | **Yes**, soon and separately; it is gate G0.1 and keeps one change at a time |
| 2 | Release commit | `36d2550`, or the latest green `main` at publish time (state the SHA in the manifest) |
| 3 | Who deploys and who types the four ops variables for migration 0007 | **Owner types them** in browser SSH (the admin URL and role passwords never pass the agent). The agent may do the rest over temporary SSH as in release 6 (root AWS identity, BACK-116 open; the preferred operator is the least-privilege one in `docs/planning/BACK-116/operator-policy.md`, for owner approval), or the owner does all of it |
| 4 | Go for publish | Separate go, after 1 |
| 5 | Go for deploy, **including the one-way migration 0007** | Separate go; additive, release 6 tolerates it (VERIFIED by source) |
| 6 | Run Gate B including check 2 on a second network | **Yes**, right after readiness; the phone steps are in section 4 |
| 7 | Revoke mechanism for A3 | Recommended: (b) `source-disconnect`, one-way (section 5). **OWNER DECISION, not decided** |
| 8 | BACK-52 activation | Not in this deploy; after the checks, with its own gos (checklist section 8) |
| 9 | Smoke evidence: the local run failed on the sandbox's TLS proxy (section 8) | Automatic from this PR: the Images workflow runs `deploy/pilot/smoke.sh` on the GitHub runner first (job `smoke`) and pushes images only if it passes. No manual smoke run is needed; a FAIL blocks the publish |

## 10. Evidence record template (no secrets)

```text
Release 7 record, <date UTC>
Go 1 rotation: <BACK-128 evidence ref, role names only>      Go 2 publish: <time>      Go 3 deploy: <time>
Images run URL: <url>    bff: sha256:<...>    web: sha256:<...>    anonymous pull: PASS/FAIL
Neon restore point before migrate: <UTC time>    schema_migrations pre: <names>    post: includes 0007: PASS/FAIL
Preflight: PASS/FAIL    readiness ready:true at <UTC>: PASS/FAIL    env backup name: <.bak-...>    firewall restored: yes/no    temp key deleted: yes/no
Gate B 1: <result>   2: <status second network / status first client, mobile data>   3: <statuses>   4: <status>   5: <healthy/ready>   6: <different id yes/no>
R7-1 GitHub log lines: <count>    R7-2 empty settings: <count>    R7-3 #/access: <what the owner saw>    R7-4 #/review: <state>    R7-5 signed-out governance routes: <statuses>
Anything not done: NOT RUN
Operator / time (UTC): <who> / <when>
```
