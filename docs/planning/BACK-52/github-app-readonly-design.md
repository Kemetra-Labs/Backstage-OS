# BACK-52: Read-only GitHub App for Backstage-OS — design and runbook delta

**Status: G1 approved by the owner on 2026-12-01 (four read permissions, no contents). C1 is the PR that adds this file. Nothing else has been run.** No App, installation, key, secret, IAM role or
permission was created or changed. Prepared 1 Dec 2026 against `origin/main` `c96d1c0`.

This is a **delta** on what already exists. It does not repeat:
- `docs/planning/BACK-52/activation-checklist.md`: steps 1–7, acceptance proofs A1–A4, rollback.
- `docs/planning/BACK-52/real-transport-plan.md`: token flow and path allowlist.
- BACK-128 `rotation-procedure.md`: secret inventory (S6 is this key) and custody options.

Tags: **SOURCE-VERIFIED** (read in code at `c96d1c0`), **VERIFIED** (checked live, read-only), **PROPOSED**, **NOT RUN**.

## 1. What already exists (no new build needed)

| Piece | State |
| --- | --- |
| Token minting: RS256 App JWT (9 min), `POST /app/installations/<id>/access_tokens` down-scoped to **one repository id** and a fixed permission set; token in memory only, renewed 5 min before expiry, never logged or returned | SOURCE-VERIFIED `server/src/connectors/github/github.app-token.ts` |
| Read transport: GET only, fixed host `api.github.com`, path allowlist (`/repos/<repo>`, `/pulls`, `/issues`, `/commits/<sha>/check-runs`, `/pulls/<n>/reviews`), redirects never followed, 10 s timeout | SOURCE-VERIFIED `github.fetch-transport.ts` |
| Config: `KAWALYS_GITHUB_APP_ID`, `KAWALYS_GITHUB_INSTALLATION_ID`, `KAWALYS_GITHUB_APP_PRIVATE_KEY` (all or none), `KAWALYS_GITHUB_REFRESH_MINUTES` (≥15); read from the **process environment only** | SOURCE-VERIFIED `server/src/config/github-app.ts` |
| Repository pinning by numeric id in `KAWALYS_APPROVED_SOURCES`; revoke via `source-disconnect` | SOURCE-VERIFIED, TESTED (activation checklist) |

## 2. Repository (decision: repo ID)

`Kemetra-Labs/Backstage-OS`, numeric id **1459201920**, owner type Organization, **public** (VERIFIED with a read-only
`GET /repos/Kemetra-Labs/Backstage-OS`, 1 Dec 2026). Neither value is secret. Approved-sources entry and project key
follow checklist step 1.

## 3. App permissions (decision: checks:read) — two corrections to the earlier proposal

| Permission | Needed by code? | Proposal |
| --- | --- | --- |
| Metadata: read | Yes (mandatory for any App) | Grant |
| Pull requests: read | Yes: `/pulls`, `/pulls/<n>/reviews` | Grant |
| Issues: read | **Yes**: the observer reads `/issues` (`github.observer.ts`), and the mint already requests it | Grant (missing from the earlier proposal) |
| Checks: read | **Yes**: BACK-143 reads `/commits/<sha>/check-runs`. Today the mint does **not** request it, so real check-run reads would be refused | Grant, **and** add `checks: 'read'` to `MINT_PERMISSIONS` (code slice C1) |
| Contents: read | **No**: no code path reads file contents or commits | **Do not grant** (least privilege). Add later only with a feature that needs it |
| Everything else, all org/account permissions, webhooks, OAuth-on-install | No | None / off |

Install: owned by the **Kemetra-Labs** organisation, "Only on this account", **Only select repositories → Backstage-OS**.

**Ordering constraint:** a mint that asks for a permission the App lacks fails entirely. So the App must have `checks:read`
**before** a release containing C1 is activated. Code can merge first (GitHub stays off until configured).

## 4. Key custody: AWS Secrets Manager (decision: token custody)

Facts that shape this: the pilot host is **Lightsail** (no EC2 instance profile); the only planned AWS identity on the
host is the **SSM hybrid-activation node role** in `docs/DEPLOY-KAWALYS.md` (S5), **not set up yet**; the BFF reads the
key from its environment only.

**Option A (PROPOSED, recommended): host fetch at start, no code change, no new dependency.**
1. Secret `kawalys/pilot/github-app-private-key`, region `eu-central-1`, SecretString = the PEM. Encrypted with the
   default `aws/secretsmanager` KMS key (a customer-managed key adds cost and no benefit at one reader).
2. IAM: the SSM node service role gets **only** `secretsmanager:GetSecretValue` on that one secret ARN. The GitHub OIDC
   plan/deploy roles get **nothing** on it. A resource policy on the secret denies `GetSecretValue` to every principal
   except the node role (writes stay with the owner's admin identity).
3. Start: the deploy step reads the secret into the environment of `docker compose up` for `bff` only, never into a
   file and never into `.env.pilot`:
   `KAWALYS_GITHUB_APP_PRIVATE_KEY="$(aws secretsmanager get-secret-value --secret-id kawalys/pilot/github-app-private-key --query SecretString --output text)" dcm up -d --force-recreate bff`
4. Honest limit: the value still sits in the `bff` container's environment, visible to root on the host via
   `docker inspect` (same exposure as today's 0600 env file). "Only the BFF reads it" holds at the AWS level
   (only the host role), not inside the host.

**Option B (later): the BFF calls Secrets Manager itself** at startup. Removes the key from the container env, but adds
`@aws-sdk/client-secrets-manager` and a config change, both needing separate approval. Revisit before customer data.

**Prerequisites:** S5 SSM node registration done; AWS CLI v2 on the host. If S5 slips, the fallback is the existing
checklist path (owner places the key in the 0600 `.env.pilot`), but that departs from the approved custody, so it needs
its own approval.

Cost: about USD 0.40/month for one secret plus negligible API calls.

## 5. Rotation

- **Planned (every 90 days, or when an operator changes):** GitHub allows several active keys per App, so there is no
  downtime. (1) Owner generates a new key in the App settings, straight into a password manager. (2) `PutSecretValue`
  on the same secret (new version becomes `AWSCURRENT`). (3) Recreate `bff` (§4 step 3). (4) Confirm one refresh
  records `ok`. (5) Delete the old key in GitHub. (6) Delete the downloaded `.pem` locally. Record UTC times and key
  fingerprints (the SHA-256 GitHub shows), never the key.
- **Emergency (suspected leak):** suspend the installation first (stops new tokens **and** invalidates issued ones),
  then delete the leaked key, then rotate as above and unsuspend. Deleting the key alone leaves already-minted
  tokens valid for up to one hour.
- Secrets Manager automatic rotation is not used: GitHub has no API to create App keys.

## 6. Audit evidence (no secrets, ever)

| Evidence | Source |
| --- | --- |
| Every `GetSecretValue` on the secret, with principal and time; expected principal: node role only | CloudTrail event history (90 days, free) |
| Secret resource policy and the node role policy, as text | IAM / Secrets Manager console |
| App creation, install, permission changes, key create/delete | Kemetra-Labs org audit log (`integration_installation`, `integration`) |
| Permission screen as text (four Read-only lines), "1 repository selected" | App settings |
| Observations recorded, source access, revoke | Kawalys audit rows and evidence access log (BACK-183) |
| No token or key in logs: count must be `0` | Activation checklist A4 command |

## 7. Slices and approval gates (each needs Ahmed's own approval card in the thread)

| # | Step | Who | Reversible |
| --- | --- | --- | --- |
| G1 | Approve this design and the permission set in §3 | Ahmed | Yes |
| C1 | Code PR: add `checks: 'read'` to the mint, extend `github-app-token.spec.ts`, update checklist step 2 to four permissions. Green CI, merge by approval card | Claude | Yes |
| G2 | Create the App in Kemetra-Labs with §3 permissions, install on Backstage-OS only; record App ID and installation id | Ahmed (GitHub UI) | Yes (uninstall/delete) |
| G3 | Custody: S5 SSM node; create the secret, resource policy and node-role grant (§4). Key goes from GitHub straight into Secrets Manager by Ahmed | Ahmed (Claude can prepare exact IaC/CLI text, never handles the key) | Yes |
| G4 | Activation per checklist steps 3–5 (deploy with the secret fetch, bind, one refresh, proofs A1–A4) | Ahmed approves; deploy gate as today | Yes (rollback §6 of checklist) |

## 8. Risks

- `issues:read` exposes issue titles/state of a public repo: low sensitivity today; becomes relevant if the same App is
  later installed on private repos (keep "Only select repositories").
- One App key is the whole credential: custody and rotation in §4–5 are the controls; suspension is the kill switch.
- Option A keeps the key in the container env (see §4.4).
