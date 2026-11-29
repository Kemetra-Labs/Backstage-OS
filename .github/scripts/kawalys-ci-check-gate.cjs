#!/usr/bin/env node
// Exact-SHA required-check guard of the Deploy Kawalys workflow (BACK-174 S3). Read-only and fail-closed: it reads
// three JSON files the workflow fetched with a read-only token and makes no network call.
// Provenance: light ADAPT of Kemetra-Labs/Retail-Tower-Erp .github/release/ci-check-gate.cjs (origin/main, RT-1471):
// same judging rules; the required check is fixed to Kawalys's only required check on main, the `gate` job of
// .github/workflows/ci.yml (name "Playwright (chromium + webkit)"); `schedule` is dropped (ci.yml has none) and the
// RT-specific proof hint is removed.
//
// The release SHA passes only when ALL hold:
//   - a check run with the required name from the GitHub Actions app (slug github-actions) has head_sha == the SHA;
//   - its details_url names a run of THIS repository's ci.yml whose event is push or workflow_dispatch, branch main,
//     head SHA the release SHA, not from a fork (a pull_request run that shares the SHA cannot stand in);
//   - the check run is the one GitHub made for that Actions job (same id, name, SHA, status, conclusion, check_run_url),
//     so a check run created through the Checks API cannot pass;
//   - the newest such run decides (a run with no started_at is newest) and every run tied for newest is completed/success.
//
// CLI: node kawalys-ci-check-gate.cjs --checks FILE --runs FILE --jobs FILE --sha SHA --repo OWNER/NAME
//   --checks: [{id, name, status, conclusion, slug, started_at, head_sha, details_url}]
//   --runs:   [{id, path, event, head_branch, head_sha, repository, head_repository}]
//   --jobs:   [{id, run_id, name, status, conclusion, head_sha, check_run_url}]
// Exit 0 = pass, 1 = refused, 2 = usage.
"use strict";

const fs = require("node:fs");

const REQUIRED = [{ name: "Playwright (chromium + webkit)", workflow: ".github/workflows/ci.yml" }];
const TRUSTED_SLUG = "github-actions";
const TRUSTED_EVENTS = ["push", "workflow_dispatch"];
const TRUSTED_BRANCH = "main";
const SHA_RE = /^[0-9a-f]{40}$/;
const REPO_RE = /^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/;
const JOB_URL_RE = /^(\d+)\/job\/(\d+)$/;
const MAX_FILE_BYTES = 8 * 1024 * 1024;
const NEWEST = "￿";

function readJson(file) {
  try {
    const st = fs.lstatSync(file);
    return st.isFile() && st.size <= MAX_FILE_BYTES ? JSON.parse(fs.readFileSync(file, "utf8")) : null;
  } catch {
    return null;
  }
}

const isObject = (v) => v !== null && typeof v === "object" && !Array.isArray(v);
const isText = (v) => typeof v === "string" && v !== "";
// One line, no control or line-separator characters (U+2028/9), bounded: API text never starts a workflow command.
const UNSAFE_RE = new RegExp("[\\u0000-\\u001f\\u007f\\u2028\\u2029]+", "g");
const clean = (text) => String(text).replace(UNSAFE_RE, " ").slice(0, 400);

function trustedRun(wfRun, workflow, sha, repo) {
  return Boolean(wfRun) && wfRun.path === workflow && TRUSTED_EVENTS.includes(wfRun.event) && wfRun.head_branch === TRUSTED_BRANCH &&
    wfRun.head_sha === sha && wfRun.repository === repo && wfRun.head_repository === repo;
}

function provenanceProblem(check, runsById, jobsById, workflow, sha, repo) {
  const prefix = `https://github.com/${repo}/actions/runs/`;
  const url = check.details_url;
  const match = typeof url === "string" && url.startsWith(prefix) ? JOB_URL_RE.exec(url.slice(prefix.length)) : null;
  if (!match) return `its details_url does not name a workflow run of ${repo}`;
  const [, runId, jobId] = match;
  const wfRun = runsById.get(runId);
  if (!trustedRun(wfRun, workflow, sha, repo)) {
    return `workflow run ${runId} is not a ${workflow} ${TRUSTED_EVENTS.join("/")} run on ${TRUSTED_BRANCH} of ${repo} for the release SHA`;
  }
  if (String(check.id) !== jobId) return `its id ${String(check.id)} is not the job id in its details_url (${jobId})`;
  const job = jobsById.get(jobId);
  if (!job || String(job.run_id) !== runId) return `Actions job ${jobId} is not in the job list of run ${runId}`;
  if (job.name !== check.name || job.head_sha !== sha) return `Actions job ${jobId} has another name or head SHA`;
  if (job.check_run_url !== `https://api.github.com/repos/${repo}/check-runs/${jobId}`) return `Actions job ${jobId} does not name this check run`;
  if (job.status !== check.status || job.conclusion !== check.conclusion) return `Actions job ${jobId} and the check run disagree on the result`;
  return null;
}

function judgeChecks({ checks, runs, jobs, sha, repo }) {
  const problems = [];
  const notes = [];
  if (typeof sha !== "string" || !SHA_RE.test(sha)) problems.push("release SHA is not a 40-character lowercase hex SHA");
  if (typeof repo !== "string" || !REPO_RE.test(repo)) problems.push("repository is not OWNER/NAME");
  if (!Array.isArray(checks)) problems.push("check runs for the release SHA are unreadable");
  if (!Array.isArray(runs)) problems.push("workflow runs for the release SHA are unreadable");
  if (!Array.isArray(jobs)) problems.push("Actions jobs of the workflow runs are unreadable");
  if (problems.length > 0) return { problems, notes };

  const runsById = new Map(runs.filter((r) => isObject(r) && (typeof r.id === "number" || isText(r.id))).map((r) => [String(r.id), r]));
  const jobsById = new Map(jobs.filter((j) => isObject(j) && (typeof j.id === "number" || isText(j.id))).map((j) => [String(j.id), j]));
  const valid = checks.filter(isObject);
  const seen = new Set(valid.map((r) => String(r.id)));
  const when = (r) => (isText(r.started_at) ? r.started_at : NEWEST);

  for (const { name, workflow } of REQUIRED) {
    const counted = [];
    for (const r of valid.filter((c) => c.name === name && c.slug === TRUSTED_SLUG)) {
      if (r.head_sha !== sha) {
        problems.push(`check '${name}' reports head SHA '${String(r.head_sha ?? "none")}', not the release SHA`);
        continue;
      }
      const why = provenanceProblem(r, runsById, jobsById, workflow, sha, repo);
      if (why) problems.push(`check '${name}' is not from a trusted ${workflow} run: ${why}`);
      else counted.push(r);
    }
    // The reads are not one snapshot: a trusted job with no check run in the evidence (a re-run starting) refuses.
    for (const j of jobs) {
      if (isObject(j) && j.name === name && !seen.has(String(j.id)) && trustedRun(runsById.get(String(j.run_id)), workflow, sha, repo)) {
        problems.push(`Actions job ${String(j.id)} is named '${name}' but has no check run in the evidence (a re-run started during the read?)`);
      }
    }
    const newest = counted.reduce((max, r) => (when(r) > max ? when(r) : max), "");
    const red = counted.filter((r) => when(r) === newest).find((r) => r.status !== "completed" || r.conclusion !== "success");
    const result = counted.length === 0 ? "missing" : !red ? "success" : red.status !== "completed" ? "pending" : (red.conclusion ?? "pending");
    notes.push(`check '${name}': ${result}`);
    if (result !== "success") problems.push(`required check '${name}' is '${result}' on the release SHA`);
  }
  return { problems: problems.map(clean), notes: notes.map(clean) };
}

function main(argv) {
  const get = (flag) => (argv.includes(flag) ? argv[argv.indexOf(flag) + 1] : undefined);
  const [checksFile, runsFile, jobsFile, sha, repo] = ["--checks", "--runs", "--jobs", "--sha", "--repo"].map(get);
  if (!checksFile || !runsFile || !jobsFile || !sha || !repo || argv.length !== 10) {
    console.error("usage: kawalys-ci-check-gate.cjs --checks FILE --runs FILE --jobs FILE --sha SHA --repo OWNER/NAME");
    return 2;
  }
  const result = judgeChecks({ checks: readJson(checksFile), runs: readJson(runsFile), jobs: readJson(jobsFile), sha, repo });
  result.notes.forEach((n) => console.log(n));
  result.problems.forEach((p) => console.log(`::error::${p}`));
  console.log(`Deploy CI check gate: ${result.problems.length ? "REFUSED" : "PASS"}`);
  return result.problems.length ? 1 : 0;
}

if (require.main === module) process.exitCode = main(process.argv.slice(2));

module.exports = { REQUIRED, judgeChecks, main };
