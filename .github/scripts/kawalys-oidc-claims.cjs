#!/usr/bin/env node
// Print-only check of the GitHub Actions OIDC token claims of a Deploy Kawalys job (BACK-174 S3). It reads one token
// on stdin, decodes (never verifies) its payload, prints an allowlist of non-secret claims and compares them with the
// values the owner's IAM trust policies pin (docs/DEPLOY-KAWALYS.md). AWS STS verifies the signature and decides; this
// only makes a deny diagnosable. No network call, no secret, never prints the token or the full payload.
// Provenance: ADAPTED (small) from Kemetra-Labs/Retail-Tower-Erp services/backend-core/deploy/lab/oidc-claims-check.cjs
// (origin/main, RT-722): Kawalys repository, environments and workflow file; the subject is accepted in the plain form
// repo:OWNER/REPO:environment:ENV or the immutable form repo:OWNER@ID/REPO@ID:environment:ENV, and the observed value
// is printed so the owner pins exactly that, never a wildcard.
//
// Usage: printf '%s' "$TOKEN" | node kawalys-oidc-claims.cjs --environment kawalys-plan|kawalys-pilot [--summary FILE]
// Exit 0: every expected claim matches. 1: one is missing or differs. 2: usage error or an unreadable token.
"use strict";

const fs = require("node:fs");

const OWNER = "Kemetra-Labs";
const REPO = "Backstage-OS";
const ENVIRONMENTS = ["kawalys-plan", "kawalys-pilot"];
const WORKFLOW_REF = `${OWNER}/${REPO}/.github/workflows/deploy-kawalys.yml@refs/heads/main`;
const JWT_RE = /^[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]*$/;
const MAX_TOKEN_CHARS = 16 * 1024;

class UsageError extends Error {}

const subjectRe = (env) => new RegExp(`^repo:${OWNER}(@[0-9]+)?/${REPO}(@[0-9]+)?:environment:${env}$`);

/** [claim, expected (for the table), matcher] in table order. */
function expectations(env) {
  const eq = (v) => (o) => o === v;
  return [
    ["iss", "https://token.actions.githubusercontent.com", eq("https://token.actions.githubusercontent.com")],
    ["aud", "sts.amazonaws.com", eq("sts.amazonaws.com")],
    ["sub", `repo:${OWNER}/${REPO}:environment:${env} (or the immutable OWNER@ID/REPO@ID form)`, (o) => subjectRe(env).test(o)],
    ["repository", `${OWNER}/${REPO}`, eq(`${OWNER}/${REPO}`)],
    ["environment", env, eq(env)],
    ["ref", "refs/heads/main", eq("refs/heads/main")],
    ["job_workflow_ref", WORKFLOW_REF, eq(WORKFLOW_REF)],
  ];
}

function decodeClaims(token) {
  if (!token) throw new UsageError("no token on stdin");
  if (token.length > MAX_TOKEN_CHARS || !JWT_RE.test(token)) throw new UsageError("input is not a three-part JWT");
  let claims;
  try {
    claims = JSON.parse(Buffer.from(token.split(".")[1], "base64url").toString("utf8"));
  } catch {
    throw new UsageError("token payload is not JSON");
  }
  if (claims === null || typeof claims !== "object" || Array.isArray(claims)) throw new UsageError("token payload is not a JSON object");
  return claims;
}

const clean = (t) => String(t).replace(/[^\x20-\x7E]/g, "?").replace(/::/g, ": :").replace(/\|/g, "/").replace(/`/g, "'").slice(0, 200);

function observe(claims, name) {
  const v = claims[name];
  if (v === undefined || v === null) return null;
  if (Array.isArray(v)) return v.length === 1 && typeof v[0] === "string" ? v[0] : `[${v.length} values]`;
  return typeof v === "string" || typeof v === "number" || typeof v === "boolean" ? String(v) : "<non-scalar value>";
}

function render(env, claims) {
  const rows = expectations(env).map(([claim, expected, match]) => {
    const observed = observe(claims, claim);
    return { claim, expected, observed, status: observed === null ? "MISSING" : match(observed) ? "MATCH" : "MISMATCH" };
  });
  const bad = rows.filter((r) => r.status !== "MATCH").length;
  const text = [
    `### OIDC claims of the ${env} job (deploy-kawalys.yml)`,
    "",
    "| Claim | Expected (trust policy) | Observed | Status |",
    "| --- | --- | --- | --- |",
    ...rows.map((r) => `| \`${r.claim}\` | \`${clean(r.expected)}\` | ${r.observed === null ? "-" : `\`${clean(r.observed)}\``} | ${r.status} |`),
    "",
    bad === 0
      ? `Result: all ${rows.length} claims match. Pin \`sub\` exactly as observed above.`
      : `Result: ${bad} of ${rows.length} claims are missing or differ. Correct the trust policy to the observed value, never to a wildcard.`,
    "",
  ].join("\n");
  return { text, ok: bad === 0 };
}

function parseArgs(argv) {
  const args = {};
  for (let i = 0; i < argv.length; i += 2) {
    if (!["--environment", "--summary"].includes(argv[i]) || argv[i + 1] === undefined) throw new UsageError("usage: --environment ENV [--summary FILE]");
    args[argv[i].slice(2)] = argv[i + 1];
  }
  if (!ENVIRONMENTS.includes(args.environment)) throw new UsageError(`--environment must be one of ${ENVIRONMENTS.join(", ")}`);
  return args;
}

function main(argv) {
  try {
    const args = parseArgs(argv);
    const { text, ok } = render(args.environment, decodeClaims(fs.readFileSync(0, "utf8").trim()));
    process.stdout.write(text);
    if (args.summary) fs.appendFileSync(args.summary, text);
    return ok ? 0 : 1;
  } catch (err) {
    if (!(err instanceof UsageError)) throw err;
    console.error(`kawalys-oidc-claims: ${err.message}`);
    return 2;
  }
}

if (require.main === module) process.exitCode = main(process.argv.slice(2));

module.exports = { decodeClaims, expectations, render, main };
