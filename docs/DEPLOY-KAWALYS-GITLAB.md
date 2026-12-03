# Deploy Kawalys from GitLab: owner setup, cutover validation and rollback (BACK-221)

The GitLab port of [DEPLOY-KAWALYS.md](DEPLOY-KAWALYS.md). Same host, same SSM documents, same runner
(`.github/scripts/kawalys-ssm-run.sh`) and the same migration admission; only the CI side moves. Jobs:
`.gitlab/ci/deploy/release.gitlab-ci.yml`, script `.gitlab/ci/deploy/kawalys-release.sh`.
**The GitHub path (Images + Deploy Kawalys, GHCR) stays unchanged as the rollback path.**

> Nothing here is set up yet. Until it is, the plan job stops at its first check (fail closed): no role variable, no AWS call.

**Run:** set the protected project variable `KAWALYS_RELEASE` to `depot` (or `native` during a Depot outage), then Build → Pipelines → Run pipeline on `main` with **no** pipeline variables. Set it back to `none` afterwards.
- It runs every suite (`gate`), builds and verifies bff and web, runs the preflight and the plan.
- Not playing `kawalys-deploy` is the dry run.
- Playing it asks for your approval of `kawalys-pilot`, then deploys.
- Ledgers and the Jira comment are in each job's `release/` artifact (kept one year).

## What is checked, and by whom
| Check | GitHub path | GitLab path |
| --- | --- | --- |
| Required check passed on the exact SHA | `kawalys-ci-check-gate.cjs` reads the GitHub runs | Native: `gate` is a `needs` of every release job in the same pipeline, which runs for exactly `$CI_COMMIT_SHA` |
| Images built from that SHA | an Images run on the SHA | built in the same pipeline; their digests are passed as artifact files (never dotenv or variables) and cross-checked against this pipeline's registry tag |
| Immutable images | `ghcr.io/kemetra-labs/kawalys-{bff,web}@sha256:` | `registry.gitlab.com/qanater-group2/kawalys/images/{bff,web}@sha256:`; the host and the SSM documents accept exactly these two paths per slot. Any job token or Developer can push to them, so the boundary is the artifact chain plus the role trust, not the repository |
| Owner approval | GitHub environment `kawalys-pilot` reviewer, read back by the job | GitLab protected environment `kawalys-pilot` with an approval rule; AWS trust requires `environment_protected:true` and tier `production` |
| Separate plan and deploy roles | `sub` pins the GitHub environment | `sub` pins tier `other` (plan) or `production` (deploy), both protected |

## 1. GitLab settings (project `qanater-group2/Kawalys`)
1. **ID token subject.** Set `ci_id_token_sub_claim_components` to `["project_path","ref_type","ref","environment_protected","deployment_tier"]` (Projects API, GitLab 18.7+).
   - **First check Depot's trust for this project.** If it matches the full `sub` string rather than `project_path`/`ref`, update it in the same change.
   - Re-run one Depot image job afterwards either way.
2. **Environments** (Operate → Environments, then Settings → CI/CD → Protected environments):
   | Environment | Tier | Protected: allowed to deploy | Approval rule |
   | --- | --- | --- | --- |
   | `kawalys-plan` | `other` | **you only** | none |
   | `kawalys-pilot` | `production` | **you only** | 1 approval: you |

   - Deploy access is what puts `environment_protected:true` into the token, so only you may hold it. The trust pins the `ref` claim to `main`, but a fork merge request from a fork's `main` carries the same `ref`: never run fork merge request pipelines in this project (Settings → CI/CD → General pipelines), and keep deploy access to you alone.

   - Allow the pipeline's triggerer to approve: you are the only approver.
   - The AWS trust pins the tier, not the environment name, so `kawalys-pilot` must stay the **only** protected environment with tier `production`, and `kawalys-plan` the only protected one with tier `other`.
   - Turn on **Prevent outdated deployment jobs** (Settings → CI/CD → General pipelines) and **untick** its sub-option "Allow job retries for rollback deployments", so an old deploy job with a stale migration plan cannot be replayed.
3. **CI/CD variables** (none secret):
   - `KAWALYS_PLAN_ROLE_ARN`: environment scope `kawalys-plan`, protected.
   - `KAWALYS_DEPLOY_ROLE_ARN`: environment scope `kawalys-pilot`, protected.
   - `AWS_REGION` and `KAWALYS_SSM_NODE_TAG`: protected, same values as on GitHub.
4. **Pipeline variables (required).** Set "Minimum role to use pipeline variables" to **No one allowed**. Add `KAWALYS_RELEASE` as a protected project variable, value `none`; set it to `depot` or `native` for a release and back to `none` after.
   - Why it is required: a pipeline variable such as `BASH_ENV`, `NODE_OPTIONS` or static AWS keys would run code in, or redirect, the plan and deploy jobs while they hold the AWS role. `kawalys-release.sh` refuses those it knows of and the jobs unset the shell ones, but the runner's own shell starts before either, so the setting is the control.

## 2. AWS (each existing role keeps its GitHub statement; add one GitLab statement)
- Register the OIDC provider `https://gitlab.com` with audience `sts.amazonaws.com`.
- Add this statement to **kawalys-plan-role**. For **kawalys-deploy-role**, use the same with `deployment_tier:production`:
```json
{"Effect": "Allow",
 "Principal": {"Federated": "arn:aws:iam::<ACCOUNT_ID>:oidc-provider/gitlab.com"},
 "Action": "sts:AssumeRoleWithWebIdentity",
 "Condition": {"StringEquals": {
   "gitlab.com:aud": "sts.amazonaws.com",
   "gitlab.com:sub": "project_path:qanater-group2/Kawalys:ref_type:branch:ref:main:environment_protected:true:deployment_tier:other"}}}
```
- The plan job prints its observed claims. Pin exactly the printed `sub`, and never use a wildcard.
- The permission policies are unchanged (section 3 of DEPLOY-KAWALYS.md).

## 3. Registry access from the pilot host (pull only)
1. In GitLab, create a **project deploy token** with only `read_registry` and an expiry date. It is a credential: never paste it into the repository, a ticket or CI.
2. On the host as root (the SSM documents run with `HOME=/root`), run `docker login registry.gitlab.com -u <token-username> --password-stdin`.
3. Verify with `docker pull registry.gitlab.com/qanater-group2/kawalys/images/bff@sha256:<digest>`, taking the digest from the first preflight. Then confirm that the same pull fails without the login (the project is private).
4. GHCR stays public and anonymous, so the rollback path needs nothing.

## 4. SSM documents
Upload the regenerated `KawalysDeployPlan` and `KawalysDeploy` (`deploy/pilot/ssm/`) as new default versions. They now accept GHCR **or** this GitLab registry, per slot, by digest only. CI still has no document-write permission.

## 5. Cutover validation (minimum; after sections 1–4)
1. A web pipeline on `main` with `KAWALYS_RELEASE=depot`. In the same pipeline, play `bff-image-native` and `web-image-native` once to prove the fallback builder. It must show:
   - `bff-release-depot` and `web-release-depot` verified (digest, SBOM, provenance);
   - the preflight ledger;
   - the plan printing `environment_protected=true deployment_tier=other`, assuming the plan role and ending `planned`;
   - `kawalys-deploy` held **waiting for approval** after you play it (this replaces GitHub's reviewer read-back);
   - after your approval, `deployed`.
2. One GitHub **Deploy Kawalys** `dry-run` on a GHCR release, which proves the widened SSM documents still accept the rollback path.
3. Mirror direction:
   - Turn off the pull mirror. Add a GitLab → GitHub push mirror whose identity is allowed to push to GitHub's protected `main` (a bypass actor). Read 2026-12-03: `main` requires the check `Playwright (chromium + webkit)`, has `enforce_admins=false`, no push restriction and no rulesets, so a push of an untested commit is accepted only from an **admin** identity. Use an owner-created fine-grained token limited to this one repository (Contents: read and write, nothing else), and set the mirror to protected branches only with divergent refs kept. Not yet proven against GitHub: the first sync is the proof (step below); a rejected push leaves GitHub unchanged and the mirror `failed`.
   - Confirm that a merge on GitLab appears on GitHub `main`. The host fetches release commits from GitHub, so a deploy before the push has synced refuses with `release_not_on_main` or `fetch_failed` (fail closed).

## 6. Rollback (keeps every commit)
- **Never roll back by re-running an old `kawalys-deploy` job** (or the environment's "Re-deploy"/"Rollback" button): its migration plan was admitted against the database state of that time. Roll back with a new pipeline on the commit you want, or with the GitHub path below.
- **Deploy:** run GitHub **Images**, then **Deploy Kawalys**, on a GHCR release. The host accepts GHCR digests in every slot. A host now running GitLab images rolls back to GHCR ones as an ordinary deploy.
- **Source of truth:**
  1. Stop merging on GitLab.
  2. Confirm that GitHub `main` and GitLab `main` are at the same SHA. If they differ, stop: a mirror `failed` with "Some refs have diverged" means GitHub `main` was not overwritten; reconcile by hand (push the GitLab-only commits to GitHub first), never by force.
  3. **Relax GitLab `main` first:** set "Allowed to push and merge" to Maintainers (undo the cutover's "No one"). A pull mirror is subject to branch protection and cannot update a `main` set to "No one"; its import error then reads "You are not allowed to push code to protected branches on this project", and nothing is delivered.
  4. Remove the push mirror, then turn the pull mirror back on with **overwrite diverged branches off**, and press "Update now".
  5. Wait until `main` is at the same SHA on both sides before declaring the rollback done. Delivery took about 6.5 minutes in the rehearsal (2026-12-03, throwaway pair), not seconds.
  6. GitHub branch protection was never changed, apart from the push mirror's bypass. Remove that bypass.
- **Nothing is rewritten:** no force-push is needed in either direction.
