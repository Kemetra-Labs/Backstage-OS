# BACK-116: least-privilege Lightsail operator for pilot deploys, 29 Nov 2026

Status: **For owner approval. Nothing created.** Written 2026-11-29 against `origin/main` `8e9cede89e04cb4e0a03b9976160fa3bca7fdecc`. No AWS account call was made for this document, and no credential was requested or written. The only AWS source consulted is the public Service Authorization Reference page "Actions, resources, and condition keys for Amazon Lightsail".

Goal: the agent stops deploying the pilot (`kawalys-pilot`, `eu-central-1`) as the account's **root** identity, and uses a non-root operator that can do only what the documented deploy path does.

## 1. Call inventory (the deploy and verify path)

| API action (IAM action) | Why | Documented in |
| --- | --- | --- |
| `OpenInstancePublicPorts` (`lightsail:OpenInstancePublicPorts`) | Open port 22 to one /32 for the deploy session | `BACK-117/execution-plan.md` "Access used" (~line 69); `release-6-plan.md` item 2 |
| `GetInstanceAccessDetails` (`lightsail:GetInstanceAccessDetails`) | Short-lived SSH key and host name for the session | same; `BACK-116/hosting-preflight.md` section 3 |
| `PutInstancePublicPorts` (`lightsail:PutInstancePublicPorts`) | Restore the exact saved firewall (22 `lightsail-connect` only; 80/443 Cloudflare ranges only); also the release 7 step 7 firewall narrowing | `execution-plan.md` ~line 69, ~line 102 and the step 7 row (~line 51) |
| `GetInstancePortStates` (`lightsail:GetInstancePortStates`) | Save the rules before the change and verify them after ("Firewall verified after each") | `execution-plan.md` ~lines 69 and 102. The specific read call is INFERRED: the docs say "saved" and "verified" without naming it |
| `GetInstance` (`lightsail:GetInstance`) | Read-only check of state, IP and firewall; the post-switch test in section 6. It also returns the instance ARN needed in section 2 | not named in the docs; added for section 6 |
| `GetInstances` (`lightsail:GetInstances`) | Read-only listing (the 27 Nov preflight used it) | `hosting-preflight.md` section 1 (REPORTED) |

Local steps with no AWS call: SSH itself, and deleting the temporary key file on the agent's machine (no Lightsail key pair is created in the documented path).

Deliberately not included: `CloseInstancePublicPorts` (`Put` already restores the full rule set), `CreateInstanceSnapshot` (excluded: not on the deploy path, and a snapshot of the host would copy `.env.pilot`, which BACK-128 treats as a secret; add later only by owner decision), `DeleteInstance`, `StopInstance`, `RebootInstance`, `StartInstance`, static IP actions, `CreateInstances`, `DeleteKnownHostKeys`, and every IAM, billing, Route 53, SSM, S3 or other-service action.

## 2. Policy

Resource scoping, per the Service Authorization Reference page named above (VERIFIED 2026-11-29):

- Resource-scoped to the Instance resource type: `OpenInstancePublicPorts`, `PutInstancePublicPorts`, `GetInstanceAccessDetails` (each lists `Instance*` as the required resource).
- **Cannot be resource-scoped, so `"Resource": "*"`:** `GetInstance`, `GetInstancePortStates`, `GetInstances`. The page lists no resource type for any of them. All three are Read.
- The Instance ARN format on that page is `arn:${Partition}:lightsail:${Region}:${Account}:Instance/${Id}`. **UNKNOWN:** whether `${Id}` is the instance name or a generated identifier. Do not guess: the owner copies the full ARN as returned by `GetInstance` (field `arn`) or shown in the Lightsail console, and pastes it into the policy. A wrong ARN fails closed (the three write-class actions are denied), so it is safe to try.

Replace the resource string in the second statement with the real ARN. Account ids are not secrets, but keep the edited copy out of the repo.

```json
{
  "Version": "2012-10-17",
  "Statement": [
    {
      "Sid": "ReadOnlyNoResourceLevel",
      "Effect": "Allow",
      "Action": [
        "lightsail:GetInstance",
        "lightsail:GetInstances",
        "lightsail:GetInstancePortStates"
      ],
      "Resource": "*",
      "Condition": { "StringEquals": { "aws:RequestedRegion": "eu-central-1" } }
    },
    {
      "Sid": "DeployAccessAndFirewallOnKawalysPilot",
      "Effect": "Allow",
      "Action": [
        "lightsail:GetInstanceAccessDetails",
        "lightsail:OpenInstancePublicPorts",
        "lightsail:PutInstancePublicPorts"
      ],
      "Resource": "arn:aws:lightsail:eu-central-1:<ACCOUNT_ID>:Instance/<ID-FROM-kawalys-pilot-ARN>",
      "Condition": { "StringEquals": { "aws:RequestedRegion": "eu-central-1" } }
    }
  ]
}
```

No explicit `Deny` is needed: IAM denies everything not allowed above. Do not attach any other policy (no `AdministratorAccess`, no `ReadOnlyAccess`, no `AmazonLightsailFullAccess`).

Residual power, stated plainly: `PutInstancePublicPorts` can open any port on this one host, and `GetInstanceAccessDetails` gives shell access to it. The operator is therefore host-admin for `kawalys-pilot` and nothing else in the account. That is the same power the deploy already needs.

## 3. Owner procedure (console, short)

1. In the Lightsail console, open `kawalys-pilot` and copy the instance ARN (or read it from `GetInstance`). Paste it into the second statement in section 2.
2. **Preferred:** in IAM Identity Center, create a permission set from the policy (inline), session duration 1 hour, and assign it to a dedicated operator user in this account. Require MFA at sign-in. Credentials are short-lived by design.
3. **Fallback if Identity Center is not enabled:** in IAM, create a role with the policy and a trust policy limited to one named identity with `aws:MultiFactorAuthPresent` = `true`, maximum session 1 hour. Avoid an IAM user with long-lived access keys; if one is unavoidable, attach only this policy, enable MFA, and rotate the keys after each release window.
4. Reconnect the AWS connection you configured for Claude using this operator identity instead of root (re-authorize it through that connection's own settings). Releases 6 and 7 already list this re-authorization as open. Never paste an access key, secret, session token or SSO value into chat, Jira or the repo.
5. Once section 6 passes: in the account's security credentials page, confirm the root user has **no access keys** and delete any that exist. Keep root MFA on and use root only for account-level tasks outside the agent.

## 4. What this does NOT fix

- The SSH key is still a short-lived key per session, and the agent still sees the host while connected.
- Secrets in `.env.pilot` stay owner-typed in browser SSH (BACK-128 option a; the four migration variables in release 7 are typed by the owner). This operator does not change custody.
- It does not limit what an operator with shell access does on the host, and it does not cover the Neon, Cloudflare, GitHub or Descope identities.
- `PutInstancePublicPorts` still replaces the whole rule set, so the saved rules must be restored exactly.

## 5. Open questions

- UNKNOWN: whether the Instance ARN `${Id}` is the name or an identifier (section 2). Resolved by reading the real ARN.
- UNKNOWN: whether the account has IAM Identity Center enabled (the preflight did not read it). Section 3 gives the fallback.
- INFERRED: that `GetInstancePortStates` and `GetInstance` are the read calls behind "firewall saved and verified". If the agent uses another read call, the first denial names the action and the owner decides whether to add it.
- UNKNOWN: whether any root access keys exist. The 27 Nov preflight says only that the connection is root.

## 6. Verification after the switch (record outcomes only)

1. Read-only: `GetInstance` for `kawalys-pilot` succeeds with the operator identity. Record "allowed".
2. Forbidden: Lightsail has no dry-run, so use the **IAM Policy Simulator** in the console. Select the operator role or user, service Lightsail, and simulate `lightsail:DeleteInstance`, `lightsail:CreateInstanceSnapshot` and `lightsail:StopInstance` against the instance ARN, plus one non-Lightsail action such as `iam:ListUsers`. All four must show "implicitly denied". Record "denied".
3. Scope: simulate `lightsail:PutInstancePublicPorts` against a different instance ARN. Expect "implicitly denied".
4. Record the outcomes (allowed or denied, date) in the BACK-116 Jira ticket and the next release record. Do not record identities, ARNs or keys.
