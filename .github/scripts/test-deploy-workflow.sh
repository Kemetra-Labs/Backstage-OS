#!/usr/bin/env bash
# Structural test of .github/workflows/deploy-kawalys.yml (BACK-174 S3): it parses as YAML and keeps the safety shape
# the owner approved. Needs python3 with PyYAML (present on GitHub's ubuntu runners).
# Usage: bash .github/scripts/test-deploy-workflow.sh [workflow-file]   (exit 0 = all checks pass)
set -uo pipefail

HERE="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
WF="${1:-$HERE/../workflows/deploy-kawalys.yml}"
[[ -f "$WF" ]] || { echo "FAIL: $WF not found" >&2; exit 1; }

python3 - "$WF" <<'PY'
import re, sys
import yaml

path = sys.argv[1]
with open(path, encoding="utf-8") as fh:
    text = fh.read()
wf = yaml.safe_load(text)
problems = []
def need(cond, msg):
    if not cond:
        problems.append(msg)

on = wf.get("on", wf.get(True))
need(isinstance(on, dict) and list(on) == ["workflow_dispatch"], "workflow_dispatch must be the only trigger")
inputs = (on or {}).get("workflow_dispatch", {}).get("inputs", {}) if isinstance(on, dict) else {}
need(set(inputs) == {"release_sha", "mode"}, "inputs must be exactly release_sha and mode")
need(inputs.get("mode", {}).get("type") == "choice" and inputs.get("mode", {}).get("options") == ["dry-run", "deploy"],
     "mode must be a choice of dry-run, deploy")
need(wf.get("permissions") == {}, "top-level permissions must be {}")
conc = wf.get("concurrency", {})
need(isinstance(conc, dict) and conc.get("cancel-in-progress") is False and "${{" not in str(conc.get("group", "${{")),
     "one fixed concurrency group without cancel-in-progress")
need("pull_request_target" not in text, "pull_request_target is never used")

jobs = wf.get("jobs", {})
need(list(jobs) == ["preflight", "plan", "deploy"], "jobs must be preflight, plan, deploy")
expect_perms = {
    "preflight": {"contents": "read", "actions": "read", "checks": "read"},
    "plan": {"id-token": "write", "contents": "read"},
    "deploy": {"id-token": "write", "contents": "read"},
}
expect_env = {"preflight": None, "plan": "kawalys-plan", "deploy": "kawalys-pilot"}
for name, job in jobs.items():
    need(job.get("runs-on") == "ubuntu-latest", f"{name}: runs-on must be ubuntu-latest")
    need(job.get("permissions") == expect_perms.get(name), f"{name}: permissions must be {expect_perms.get(name)}")
    need(job.get("environment") == expect_env.get(name), f"{name}: environment must be {expect_env.get(name)}")
    for i, step in enumerate(job.get("steps", [])):
        uses = step.get("uses")
        if uses:
            need(re.fullmatch(r"[A-Za-z0-9_.-]+/[A-Za-z0-9_./-]+@[0-9a-f]{40}", uses) is not None, f"{name} step {i}: {uses} must be pinned by SHA")
        run = step.get("run")
        if run is not None:
            need("${{" not in run, f"{name} step {i} ({step.get('name')}): no ${{{{ }}}} inside run:, pass values through env:")
        if uses and uses.startswith("actions/checkout@"):
            need((step.get("with") or {}).get("persist-credentials") is False, f"{name} step {i}: checkout needs persist-credentials: false")
need("if" not in jobs.get("preflight", {}), "preflight has no job-level if: a dispatch from another ref must fail, not skip")
need(jobs.get("plan", {}).get("needs") == "preflight", "plan needs preflight")
# The needs context holds direct dependencies only: deploy reads preflight's digests, so it must list both.
need(jobs.get("deploy", {}).get("needs") == ["preflight", "plan"], "deploy needs [preflight, plan]")
for name, job in jobs.items():
    used = set(re.findall(r"needs\.([a-z_-]+)\.", yaml.safe_dump(job)))
    deps = job.get("needs", [])
    deps = [deps] if isinstance(deps, str) else deps
    need(used <= set(deps), f"{name}: reads needs.{sorted(used - set(deps))} without listing them in needs")
need(jobs.get("deploy", {}).get("if") == "inputs.mode == 'deploy'", "deploy runs only when mode == deploy")
for name in ("preflight", "plan", "deploy"):
    steps = jobs.get(name, {}).get("steps", [])
    first = steps[0] if steps else {}
    need("refs/heads/main" in str(first.get("run", "")) and first.get("env", {}).get("RUN_REF") == "${{ github.ref }}",
         f"{name}: the first step must refuse any ref other than refs/heads/main")
for name, var in (("plan", "KAWALYS_PLAN_ROLE_ARN"), ("deploy", "KAWALYS_DEPLOY_ROLE_ARN")):
    roles = [s for s in jobs.get(name, {}).get("steps", []) if str(s.get("uses", "")).startswith("aws-actions/configure-aws-credentials@")]
    need(len(roles) == 1 and roles[0].get("with", {}).get("role-to-assume") == "${{ vars.%s }}" % var, f"{name}: assumes vars.{var} exactly once")
# BACK-174 S6: the plan runs status with the candidate bff image; admission policy v2 admits additive or risky only.
def step(job, name):
    found = [s for s in jobs.get(job, {}).get("steps", []) if s.get("name") == name]
    return found[0] if len(found) == 1 else {}
plan_run = step("plan", "Run KawalysDeployPlan")
need("LIMIT=960 " in str(plan_run.get("run", "")), "plan: polls KawalysDeployPlan beyond its 900 s document timeout (960 s)")
need(int(jobs.get("plan", {}).get("timeout-minutes", 0)) * 60 > 960 + 300, "plan: job timeout leaves room beyond the 960 s poll")
need(plan_run.get("env", {}).get("BFF_IMAGE") == "${{ needs.preflight.outputs.bff_image }}"
     and "BffImage: [$b]" in str(plan_run.get("run", "")), "plan: KawalysDeployPlan gets BffImage (the preflight digest)")
admission = str(step("plan", "Admit the pending migrations").get("run", ""))
PLAN_RE = "^(none|additive:[0-9a-f]{64}|risky:[0-9a-f]{64})$"
need(PLAN_RE in admission and "--summary" in admission, "plan: admission accepts none|additive|risky and writes the summary")
deploy_guard = str(jobs.get("deploy", {}).get("steps", [{}])[0].get("run", ""))
need(PLAN_RE in deploy_guard, "deploy: the guard accepts exactly none|additive|risky plans")
need("destructive:" not in admission + deploy_guard, "no destructive plan is ever accepted")
ledger = str(step("plan", "Write the plan ledger").get("run", ""))
need("migration-summary.json" in ledger, "plan: the ledger and job summary show the per-file migration summary")
need("`\\(.note" in ledger, "plan: the risk note cell is wrapped in backticks (no autolinking)")
need("migration-summary.json" not in admission.replace('--summary "$LIVE/migration-summary.json"', ""),
     "plan: the admission step never prints the summary to the public log")
need("secrets." not in text.replace("secrets.GITHUB_TOKEN", ""), "no secret other than the job token is referenced")
need("AWS-RunShellScript" not in text, "AWS-RunShellScript is never sent")

if problems:
    for p in problems:
        print(f"FAIL: {p}", file=sys.stderr)
    sys.exit(1)
print(f"test-deploy-workflow: {path} parses and keeps its safety shape")
PY
