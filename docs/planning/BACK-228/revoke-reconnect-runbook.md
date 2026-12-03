# BACK-228: revoke and reconnect a GitHub source on the pilot — operator runbook

Approved by the owner on 2026-12-03 (plan in the project files, `BACK-228/plan.md`). Parent BACK-48; the product
lifecycle is BACK-131; the live connection is BACK-52 (`docs/planning/BACK-52/activation-checklist.md`).

Every command below runs **on the pilot host** as root through SSM `RunShellScript`, inside the **running** `bff`
container (`docker exec`). Do not use a one-off `dcm run` container: the deploy passes the GitHub App key only to the
running `bff`, and the operator commands need that container's database and approval settings.

```bash
c=$(docker ps -qf label=com.docker.compose.project=kawalys-pilot -f label=com.docker.compose.service=bff)
[ "$(echo "$c" | grep -c .)" = 1 ] || { echo "REFUSED: expected one running bff container"; exit 1; }
```

The commands print source ids and fixed messages only. They never print a token, a key, a session or an environment
value. `source-connect` printed each source id when the source was first connected.

## 1. Choose the mechanism

| Mechanism | Use when | Effect | Undo | Who |
| --- | --- | --- | --- | --- |
| **(b) Revoke the grant** (default) | Stop reading one repository. | The owner's grant on that source is revoked. The next refresh refuses it with **zero** GitHub calls. Its evidence disappears from every screen. | §3 reconnect, after a fresh owner sign-in. | Owner runs the command. |
| **(a) Withdraw approval** | Take a repository off the pilot for good, or make sure nobody can reconnect it. | The entry leaves `KAWALYS_APPROVED_SOURCES` (committed in `deploy/pilot/github-source.env`). Refresh, connect and reconnect all refuse it, with zero GitHub calls. | Restore the entry and deploy again. | PR (Claude or owner), then a deploy (owner). |
| **(c) Suspend the App installation** | Emergency: suspected key or token leak. | GitHub refuses every token request and invalidates tokens already issued, for **every** repository. Each refresh still sends one token request to GitHub, so this is not "zero calls". Kawalys grants are untouched. | Unsuspend in GitHub. Then run one refresh. | Owner, in the GitHub UI (a GitHub App change). |

For a leak, (c) comes first, then the key rotation in `docs/planning/BACK-52/github-app-readonly-design.md` §5 (in the
project files).

## 2. Revoke (mechanism b)

```bash
docker exec "$c" node dist/ops/source-disconnect.js <source id>
docker exec "$c" node dist/ops/source-refresh.js
```

Expected evidence:
- `<source id> revoked`
- The refresh prints `<source id> refused` for it. Other sources still print `ingested <n>`.
- An audit row `source.disconnected` with the owner as actor.
- Optional strict count: run the refresh with the fetch counter from BACK-52 step G (`node --import <hook>`). It must
  show `0` calls for that repository.
- Portfolio no longer shows the repository's GitHub reads.

A second revoke of the same source is refused: `no active grant of the owner on that source (unknown, or already revoked)`.

## 3. Reconnect after a revoke

1. The owner signs in on the pilot (`/sign-in`, magic link). This creates a new session.
2. **Within 5 minutes** of that sign-in:

```bash
docker exec "$c" node dist/ops/source-reconnect.js <source id>
docker exec "$c" node dist/ops/source-refresh.js
```

Expected evidence:
- `<source id> reconnected`
- The refresh prints `<source id> ingested <n>`.
- An audit row `source.reconnected`. The revoked grant row stays in place: history is append-only.
- Portfolio shows the repository's reads again.

Refusals (exit code 1, nothing written):

| Message | Meaning | What to do |
| --- | --- | --- |
| `no owner sign-in within the last 5 minutes: sign in on the pilot, then run this again` | The owner's newest active session is older than 5 minutes, signed out or expired. | Sign in again and rerun within 5 minutes. |
| `the source cannot be reconnected: unknown, not approved for its project, or never held by the owner` | Wrong id, or the source was withdrawn from `KAWALYS_APPROVED_SOURCES` (mechanism a). | Check the id. A withdrawn source needs its entry restored and a deploy first. |
| `no owner is bound yet: the owner must sign in once first` | The database has no owner binding. | Sign in once. |

Reconnecting a source whose grant is still active changes nothing and prints `<source id> reconnected`.

How the sign-in is proven: the command reads the creation time of the owner's newest active session from the auth
database. The database sets that time itself, and no runtime role can insert or change it (`migrations/0002`). The
repository then checks it is at most 5 minutes old on its own clock, re-checks the approved set under the project lock
and appends a new grant. There is no flag that skips these checks.

## 4. Withdraw approval (mechanism a)

1. Remove the entry from `deploy/pilot/github-source.env` in a PR.
2. Deploy that release (owner).
3. Run `source-refresh`: the source prints `refused`.

To undo: restore the entry, deploy, then reconnect (§3) if its grant was also revoked.

## 5. Suspend the App (mechanism c)

GitHub: organisation Kemetra-Labs, Settings, GitHub Apps, "Kawalys Pilot Reader", Configure, **Suspend**. The org audit
log records it. A refresh then prints `<source id> failed (<error class>)` for every source. Unsuspend on the same
screen, then run one refresh and confirm `ingested <n>`.
