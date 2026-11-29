# Deploy Kawalys: owner setup (BACK-174)

> **Owner action, S5, after Release 7 and BACK-128.** Nothing here is set up yet. Until it is, `.github/workflows/deploy-kawalys.yml` fails closed at its first AWS step. No secret is stored in GitHub: AWS is reached only through GitHub OIDC.

**Run:** Actions → Deploy Kawalys → Run workflow on `main`. Give `release_sha` (a commit on main whose Images run passed) and `mode`:
- `dry-run`: runs preflight and plan only.
- `deploy`: runs the plan, then waits for your approval of `kawalys-pilot`.

Each job uploads a ledger artifact. The deploy summary ends with a ready-to-paste Jira comment.

Runs share one concurrency group (`deploy-kawalys`). GitHub keeps only one queued run per group, so a newer dispatch replaces a queued one. A deploy waiting for approval holds the group.

## 1. GitHub environments (Settings → Environments)
| Environment | Deployment branches | Required reviewers | Variable |
| --- | --- | --- | --- |
| `kawalys-plan` | `main` only | none | `KAWALYS_PLAN_ROLE_ARN` |
| `kawalys-pilot` | `main` only | the owner (leave "prevent self-review" off) | `KAWALYS_DEPLOY_ROLE_ARN` |

Repository variables, none of them secret:
- `AWS_REGION`, e.g. `eu-central-1`.
- `KAWALYS_SSM_NODE_TAG`, a `Key=Value` pair such as `Role=kawalys-pilot`.

A `deploy` run refuses unless preflight reads `kawalys-pilot` back with at least one required reviewer. It is not yet proven that the job's `GITHUB_TOKEN` (`actions: read`) can read that environment. An unreadable result is recorded as `unverified`, which refuses the deploy (fail closed). The first `dry-run` ledger (`environmentGate`) shows which one you get.

## 2. Hybrid activation of the pilot host (one node)
1. Create an IAM service role for the node (`ssm.amazonaws.com` trust, `AmazonSSMManagedInstanceCore`).
2. Create the activation: `aws ssm create-activation --default-instance-name kawalys-pilot --iam-role <SERVICE_ROLE> --registration-limit 1 --expiration-date <now + 24h> --tags Key=Role,Value=kawalys-pilot`. The activation code is a credential: never paste it into the repository, a ticket or CI.
3. On the host, install SSM Agent **3.3.2746.0 or newer**, then run `sudo amazon-ssm-agent -register -code <CODE> -id <ID> -region <REGION>`. Restart the agent.
4. Note the managed node id (`mi-` followed by 17 hex characters), then delete the activation: `aws ssm delete-activation`.
5. Upload the S2 documents `KawalysDeployPlan` and `KawalysDeploy` yourself. CI has no document-write permission.

## 3. IAM roles (one per environment; placeholders in `<>`)
Register the OIDC provider `token.actions.githubusercontent.com` with audience `sts.amazonaws.com`. The trust policy of **kawalys-plan-role** is below. For **kawalys-deploy-role**, use the same policy with `kawalys-pilot` in `sub`:
```json
{"Version": "2012-10-17", "Statement": [{"Effect": "Allow",
  "Principal": {"Federated": "arn:aws:iam::<ACCOUNT_ID>:oidc-provider/token.actions.githubusercontent.com"},
  "Action": "sts:AssumeRoleWithWebIdentity",
  "Condition": {"StringEquals": {
    "token.actions.githubusercontent.com:aud": "sts.amazonaws.com",
    "token.actions.githubusercontent.com:sub": "repo:Kemetra-Labs/Backstage-OS:environment:kawalys-plan",
    "token.actions.githubusercontent.com:job_workflow_ref": "Kemetra-Labs/Backstage-OS/.github/workflows/deploy-kawalys.yml@refs/heads/main",
    "token.actions.githubusercontent.com:ref": "refs/heads/main"}}}]}
```
Each job prints its observed claims (`kawalys-oidc-claims.cjs`) in the run summary.
- If the organization uses the immutable subject form `repo:Kemetra-Labs@<ID>/Backstage-OS@<ID>:...`, pin exactly the printed `sub`.
- Never use a wildcard.
- Never rename the workflow file: `job_workflow_ref` pins it.
- `job_workflow_ref` works as a condition key; the Retail Tower deploy role relies on it. If STS still denies while every printed claim matches, remove only the `ref` condition: `job_workflow_ref` already pins `@refs/heads/main`.

The permission policy of **kawalys-plan-role** is below. For **kawalys-deploy-role**, use the same policy with `document/KawalysDeploy`:
```json
{"Version": "2012-10-17", "Statement": [
  {"Sid": "SendOnlyThisDocumentToThisNode", "Effect": "Allow", "Action": "ssm:SendCommand", "Resource": [
    "arn:aws:ssm:<REGION>:<ACCOUNT_ID>:document/KawalysDeployPlan",
    "arn:aws:ssm:<REGION>:<ACCOUNT_ID>:managed-instance/<mi-NODE_ID>"]},
  {"Sid": "ReadResults", "Effect": "Allow",
   "Action": ["ssm:GetCommandInvocation", "ssm:DescribeInstanceInformation"], "Resource": "*"},
  {"Sid": "NoShellNoSessionNoDocumentWrites", "Effect": "Deny", "Action": ["ssm:StartSession",
    "ssm:CreateDocument", "ssm:UpdateDocument", "ssm:UpdateDocumentDefaultVersion", "ssm:DeleteDocument",
    "ssm:UpdateDocumentMetadata", "ssm:ModifyDocumentPermission"], "Resource": "*"},
  {"Sid": "NoRunShellScript", "Effect": "Deny", "Action": "ssm:SendCommand",
   "Resource": "arn:aws:ssm:*:*:document/AWS-RunShellScript"}]}
```
There is no `iam:*` deny. The policy grants no IAM action, so it would be redundant; give each role no other policy. Set each role's ARN as the variable of its environment (section 1).

## 4. What the workflow checks before it touches AWS
- The run was dispatched from `main`.
- The SHA is on `main`.
- The required check `Playwright (chromium + webkit)` passed on that exact SHA, in a `ci.yml` push or dispatch run, judged by `kawalys-ci-check-gate.cjs`.
- A successful Images run exists for that SHA.
- Both image digests (`name@sha256:...`) resolve anonymously from GHCR.

**Migrations.** The plan job reads the applied list from the host and runs `deploy-admission.mjs` with the B6 classifier (`server/src/db/migration-risk.ts`):
- It admits only `none`, or pending files that are all declared and detected additive.
- Anything else refuses.
- A classifier that is missing or does not load refuses too (fail closed).
- Risky and destructive migrations stay a manual owner step (BACK-64 runbook).

**Cost.** SSM Run Command is about $0.002 per invocation; a deploy makes two.
