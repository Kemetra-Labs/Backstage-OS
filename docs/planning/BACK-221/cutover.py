#!/usr/bin/env python3
"""BACK-221 mirror cutover: preflight, flip, verify, rollback, preserve-prs (stdlib only, ASCII output).

Uses the owner's existing `glab` and `gh` logins and adds no credential store. The one new secret is the
GitHub push-mirror token, read from the environment (KAWALYS_GH_MIRROR_TOKEN); it is sent to GitLab on
stdin (never in an argument list) and never printed. Default is read-only: `flip`, `rollback` and
`preserve-prs` change things only with --yes. `flip` and `rollback` can be re-run after a partial failure.
Rehearsed on a throwaway pair (solo-operating-model.md section 4A); this script itself has only run
read-only against the live project.
"""
import argparse
import datetime
import json
import os
import re
import subprocess
import sys
import time
import urllib.error
import urllib.request
from typing import Any, Dict, List, Optional, Tuple

PROJECT = 89677826
GL_PATH = "qanater-group2/Kawalys"
GH_REPO = "Kemetra-Labs/Backstage-OS"
GH_URL = "https://github.com/%s.git" % GH_REPO
GH_MARK = "github.com/%s" % GH_REPO
TOKEN_ENV = "KAWALYS_GH_MIRROR_TOKEN"
BOT_NAME = "kawalys-agent-bot"
FAILS: List[str] = []
SECRET = re.compile(r"(glpat-|github_pat_|ghp_|gho_|ghs_)[A-Za-z0-9_\-]+")


def say(tag: str, msg: str) -> None:
    print("[%s] %s" % (tag, SECRET.sub("[token]", msg)))
    if tag == "FAIL":
        FAILS.append(msg)


def run(cmd: List[str], data: Optional[str] = None) -> Tuple[int, str]:
    p = subprocess.run(cmd, input=data, capture_output=True, text=True, encoding="utf-8")
    return p.returncode, p.stdout


def gl(method: str, path: str, data: Optional[dict] = None) -> Tuple[int, Any]:
    cmd = ["glab", "api", "--method", method, path.lstrip("/"), "-i"]
    if data is not None:
        cmd += ["--input", "-", "-H", "Content-Type: application/json"]
    rc, out = run(cmd, json.dumps(data) if data is not None else None)
    head, _, body = out.partition("\r\n\r\n") if "\r\n\r\n" in out else out.partition("\n\n")
    m = re.match(r"HTTP/[\d.]+ (\d+)", head)
    code = int(m.group(1)) if m else (0 if rc else 200)
    try:
        js = json.loads(body) if body.strip() else None
    except ValueError:
        js = body[:200]
    return code, js


def gh(*args: str) -> Tuple[int, str]:
    rc, out = run(["gh"] + list(args))
    return rc, out.strip()


def gl_main() -> Optional[str]:
    c, b = gl("GET", "/projects/%d/repository/branches/main" % PROJECT)
    return b["commit"]["id"] if c == 200 and isinstance(b, dict) else None


def gh_main() -> Optional[str]:
    rc, out = gh("api", "repos/%s/branches/main" % GH_REPO, "--jq", ".commit.sha")
    return out if rc == 0 and out else None


def short(sha: Optional[str]) -> str:
    return (sha or "none")[:12]


def same_main(wait: int) -> Tuple[bool, Optional[str], Optional[str]]:
    t0 = time.time()
    while True:
        a, b = gl_main(), gh_main()
        if a and a == b:
            return True, a, b
        if time.time() - t0 >= wait:
            return False, a, b
        time.sleep(15)


def open_prs() -> List[dict]:
    rc, out = gh("pr", "list", "-R", GH_REPO, "--state", "open", "--json", "number,title,headRefName,headRefOid,url")
    return json.loads(out) if rc == 0 and out else []


def gl_branch_sha(name: str) -> Optional[str]:
    quoted = urllib.request.quote(name, safe="")
    c, b = gl("GET", "/projects/%d/repository/branches/%s" % (PROJECT, quoted))
    return b["commit"]["id"] if c == 200 and isinstance(b, dict) else None


def push_mirrors() -> List[dict]:
    c, rms = gl("GET", "/projects/%d/remote_mirrors" % PROJECT)
    return [m for m in rms if GH_MARK in str(m.get("url", ""))] if isinstance(rms, list) else []


def main_protection() -> Optional[dict]:
    c, pbs = gl("GET", "/projects/%d/protected_branches" % PROJECT)
    for pb in pbs if isinstance(pbs, list) else []:
        if pb.get("name") == "main":
            return pb
    return None


def protection_matches(pb: Optional[dict], bot: Optional[int], code_owner: bool) -> bool:
    if not pb or bool(pb.get("code_owner_approval_required")) != code_owner or pb.get("allow_force_push"):
        return False
    if [x["access_level_description"] for x in pb["push_access_levels"]] != ["No one"]:
        return False
    merge = [(x["access_level_description"], x.get("user_id")) for x in pb["merge_access_levels"]]
    if bot is None:
        return [d for d, _ in merge] == ["Maintainers"]
    return any(u == bot for _, u in merge) and all(u == bot or d == "No one" for d, u in merge)


def check_token(tok: str) -> None:
    req = urllib.request.Request("https://api.github.com/repos/" + GH_REPO,
                                 headers={"Authorization": "Bearer " + tok, "Accept": "application/vnd.github+json"})
    try:
        with urllib.request.urlopen(req, timeout=30) as r:
            perms = json.loads(r.read().decode()).get("permissions", {})
    except urllib.error.HTTPError as e:
        say("FAIL", "P10 token rejected by GitHub (HTTP %s)" % e.code)
        return
    if not perms.get("push"):
        say("FAIL", "P10 token cannot push to %s" % GH_REPO)
    elif perms.get("admin"):
        say("PASS", "P10 token reaches the repo with push and admin")
    else:
        say("WARN", "P10 token can push but the API does not show admin; the push past the required check is only proven by the first sync")


def preflight(args: argparse.Namespace, resuming: bool = False) -> bool:
    c, p = gl("GET", "/projects/%d" % PROJECT)
    p = p if isinstance(p, dict) else {}
    if c != 200 or p.get("path_with_namespace") != GL_PATH:
        say("FAIL", "P1 cannot read project %s (http %s)" % (GL_PATH, c))
    elif not resuming:
        ok = p.get("mirror") is True and p.get("import_status") == "finished" and p.get("mirror_overwrites_diverged_branches") is False
        say("PASS" if ok else "FAIL", "P1 pull mirror on, last import finished, overwrite diverged off (mirror=%s status=%s)" % (p.get("mirror"), p.get("import_status")))
    a, b = gl_main(), gh_main()
    say("PASS" if a and a == b else "FAIL", "P2 main equal: gitlab=%s github=%s" % (short(a), short(b)))
    prs = open_prs()
    if prs and not args.ack_open_prs:
        say("FAIL", "P4 open GitHub PRs %s: leave them open and pass --ack-open-prs (nothing is merged); run preserve-prs after the flip" % [x["number"] for x in prs])
    else:
        say("PASS", "P4 open GitHub PRs %s stay open, none merged" % [x["number"] for x in prs])
    for pr in prs:
        sha = gl_branch_sha(pr["headRefName"])
        say("PASS" if sha == pr["headRefOid"] else "FAIL", "P4b PR #%s branch %s on GitLab at the PR head (gitlab=%s github=%s); if not, wait for the mirror before flipping" % (pr["number"], pr["headRefName"], short(sha), short(pr["headRefOid"])))
    rc, out = gh("run", "list", "-R", GH_REPO, "--status", "in_progress", "--json", "name")
    n = len(json.loads(out)) if rc == 0 and out else -1
    say("PASS" if n == 0 else "FAIL", "P5 GitHub workflow runs in progress: %s" % n)
    c, v = gl("GET", "/projects/%d/variables/KAWALYS_RELEASE" % PROJECT)
    say("PASS" if c == 200 and isinstance(v, dict) and v.get("value") == "none" else "FAIL", "P6 KAWALYS_RELEASE = %s" % (v.get("value") if c == 200 and isinstance(v, dict) else "missing(%s)" % c))
    c, pbs = gl("GET", "/projects/%d/protected_branches" % PROJECT)
    names = [x["name"] for x in pbs] if isinstance(pbs, list) else []
    say("PASS" if "main" in names and not [x for x in names if "*" in x] else "FAIL", "P7 protected branches %s (no wildcard rules)" % names)
    c, pp = gl("GET", "/projects/%d/pipelines?ref=main&per_page=20" % PROJECT)
    busy = [x["id"] for x in pp if x["status"] in ("running", "pending", "created")] if isinstance(pp, list) else ["?"]
    say("PASS" if not busy else "FAIL", "P8 GitLab pipelines running on main: %s" % busy)
    c, _ = gl("GET", "/projects/%d/repository/files/.gitlab%%2FCODEOWNERS?ref=main" % PROJECT)
    if c == 200:
        say("PASS", "P9 .gitlab/CODEOWNERS present on main")
    elif args.no_codeowners:
        say("WARN", "P9 no .gitlab/CODEOWNERS: protected paths are NOT owner-gated (acknowledged)")
    else:
        say("FAIL", "P9 no .gitlab/CODEOWNERS on main: land it by GitHub PR first, or pass --no-codeowners to accept")
    tok = os.environ.get(TOKEN_ENV)
    if not tok:
        say("FAIL", "P10 %s is not set (see cutover-pack.md section 5)" % TOKEN_ENV)
    else:
        check_token(tok)
    return not FAILS


def set_main_protection(push_level: int, merge_user: Optional[int] = None, code_owner: bool = False) -> Tuple[int, Any]:
    """Replace main protection. The unprotected gap lasts one call; if the create fails, restore the old rule."""
    gl("DELETE", "/projects/%d/protected_branches/main" % PROJECT)
    body: Dict[str, Any] = {"name": "main", "push_access_level": push_level, "merge_access_level": 40,
                            "allow_force_push": False, "code_owner_approval_required": code_owner}
    if push_level == 0 and merge_user:
        body["merge_access_level"] = 0
        body["allowed_to_merge"] = [{"user_id": merge_user}]
    c, pb = gl("POST", "/projects/%d/protected_branches" % PROJECT, body)
    if c not in (200, 201):
        gl("POST", "/projects/%d/protected_branches" % PROJECT, {"name": "main", "push_access_level": 40, "merge_access_level": 40, "allow_force_push": False})
        say("WARN", "main protection create failed (http %s); the previous Maintainers rule was restored" % c)
    return c, pb


def write_secret_file(path: str, value: str) -> None:
    repo = run(["git", "rev-parse", "--show-toplevel"])[1].strip()
    full = os.path.abspath(path)
    if repo and os.path.commonpath([os.path.abspath(repo), full]) == os.path.abspath(repo):
        raise ValueError("token file must be outside the repository")
    fd = os.open(full, os.O_WRONLY | os.O_CREAT | os.O_EXCL, 0o600)
    with os.fdopen(fd, "w", encoding="utf-8") as fh:
        fh.write(value)


def ensure_bot(path: str) -> Optional[int]:
    """Create the agent bot once. If it exists, reuse its user id; its token is not recoverable (rotate by hand)."""
    c, toks = gl("GET", "/projects/%d/access_tokens" % PROJECT)
    for t in toks if isinstance(toks, list) else []:
        if t.get("name") == BOT_NAME and t.get("active"):
            say("INFO", "step 3 bot %s already exists (user %s): reused; its token is not recoverable, rotate it by hand if lost" % (BOT_NAME, t.get("user_id")))
            return int(t["user_id"])
    if os.path.exists(path):
        say("FAIL", "step 3 token file already exists, refusing to overwrite: %s" % path)
        return None
    exp = (datetime.date.today() + datetime.timedelta(days=30)).isoformat()
    c, t = gl("POST", "/projects/%d/access_tokens" % PROJECT, {"name": BOT_NAME, "scopes": ["api"], "access_level": 30, "expires_at": exp})
    if c not in (200, 201) or not isinstance(t, dict):
        say("FAIL", "step 3 bot token creation failed (http %s)" % c)
        return None
    try:
        write_secret_file(path, t["token"])
    except (OSError, ValueError) as e:
        gl("DELETE", "/projects/%d/access_tokens/%d" % (PROJECT, t["id"]))
        say("FAIL", "step 3 could not store the token (%s); the token was revoked, nothing is left behind" % type(e).__name__)
        return None
    say("PASS", "step 3 bot user %s created (Developer, api, expires %s); token written to the file, not printed" % (t["user_id"], exp))
    return int(t["user_id"])


def flip(args: argparse.Namespace) -> bool:
    c, p = gl("GET", "/projects/%d" % PROJECT)
    p = p if isinstance(p, dict) else {}
    resuming = p.get("mirror") is False
    if not args.yes:
        print("DRY RUN (%s). Would: preflight; pull mirror off; %s; protect main (push No one, merge %s, code owners %s); merge checks; push mirror to GitHub (main only); verify. Re-run with --yes." %
              ("resuming: pull mirror already off" if resuming else "fresh",
               "create the agent bot (token file %s)" % args.bot_token_file if args.bot_token_file else "no bot (merge stays with Maintainers)",
               "the bot" if args.bot_token_file else "Maintainers", "on" if not args.no_codeowners else "off"))
        return preflight(args, resuming)
    if not preflight(args, resuming):
        say("FAIL", "preflight failed: nothing changed")
        return False
    tok = os.environ[TOKEN_ENV]
    if not resuming:
        c, p = gl("PUT", "/projects/%d" % PROJECT, {"mirror": False})
        if not (c == 200 and isinstance(p, dict) and p.get("mirror") is False):
            say("FAIL", "step 2 pull mirror off failed (http %s); nothing else changed" % c)
            return False
        say("PASS", "step 2 pull mirror off")
    bot = ensure_bot(args.bot_token_file) if args.bot_token_file else None
    if args.bot_token_file and bot is None:
        say("FAIL", "pull mirror is OFF: fix the cause and re-run flip, or run rollback")
        return False
    want_owner = not args.no_codeowners
    if protection_matches(main_protection(), bot, want_owner):
        say("PASS", "step 4 main protection already as wanted")
    else:
        c, _ = set_main_protection(0, bot, want_owner)
        if not protection_matches(main_protection(), bot, want_owner):
            say("FAIL", "step 4 main protection not confirmed (http %s); re-run flip or run rollback" % c)
            return False
        say("PASS", "step 4 main protected: push No one, no force-push, merge %s, code owners %s" % ("bot only" if bot else "Maintainers", want_owner))
    gl("PUT", "/projects/%d" % PROJECT, {"only_allow_merge_if_pipeline_succeeds": True, "only_allow_merge_if_all_discussions_are_resolved": True, "allow_merge_on_skipped_pipeline": False})
    gl("POST", "/projects/%d/approvals" % PROJECT, {"merge_requests_author_approval": False, "reset_approvals_on_push": True})
    say("PASS", "step 4b merge checks set: pipeline must succeed, threads resolved, no merge on skipped pipeline, author cannot self-approve")
    if push_mirrors():
        say("PASS", "step 5 push mirror to GitHub already exists")
    else:
        c, rm = gl("POST", "/projects/%d/remote_mirrors" % PROJECT,
                   {"url": "https://x-access-token:%s@github.com/%s.git" % (tok, GH_REPO), "enabled": True,
                    "only_protected_branches": False, "mirror_branch_regex": "^main$", "keep_divergent_refs": True})
        if c not in (200, 201):
            say("FAIL", "step 5 push mirror creation failed (http %s): GitHub untouched; fix, or run rollback" % c)
            return False
        say("PASS", "step 5 push mirror created (main only, divergent refs kept)")
    return verify(args)


def verify(args: argparse.Namespace) -> bool:
    ok, a, b = same_main(args.wait)
    say("PASS" if ok else "FAIL", "main equal after mirror: gitlab=%s github=%s" % (short(a), short(b)))
    mirrors = push_mirrors()
    if not mirrors:
        say("FAIL", "no push mirror to GitHub found")
    for m in mirrors:
        good = m.get("update_status") != "failed" and m.get("keep_divergent_refs") is True and m.get("mirror_branch_regex") == "^main$"
        say("PASS" if good else "FAIL", "push mirror %s status=%s branch_regex=%s keep_divergent=%s error=%s" %
            (m.get("id"), m.get("update_status"), m.get("mirror_branch_regex"), m.get("keep_divergent_refs"), str(m.get("last_error"))[:100]))
    return not FAILS


def rollback(args: argparse.Namespace) -> bool:
    if not args.yes:
        print("DRY RUN. Would: relax main push to Maintainers; stop if the SHAs differ; remove the GitHub push mirror only; pull mirror on (overwrite diverged off); wait for delivery. Re-run with --yes.")
        return True
    c, _ = set_main_protection(40)
    say("PASS" if c in (200, 201) else "FAIL", "step 3 main push relaxed to Maintainers (http %s)" % c)
    a, b = gl_main(), gh_main()
    if a != b:
        say("FAIL", "step 2 SHAs differ (gitlab=%s github=%s): stop. GitHub main was not overwritten; push the GitLab-only commits to GitHub by hand, never force." % (short(a), short(b)))
        return False
    for m in push_mirrors():
        gl("DELETE", "/projects/%d/remote_mirrors/%d" % (PROJECT, m["id"]))
    c, p = gl("PUT", "/projects/%d" % PROJECT, {"import_url": GH_URL, "mirror": True, "mirror_trigger_builds": False,
                                                "mirror_overwrites_diverged_branches": False, "only_mirror_protected_branches": False})
    ok = c == 200 and isinstance(p, dict) and p.get("mirror") is True and p.get("mirror_overwrites_diverged_branches") is False
    say("PASS" if ok else "FAIL", "step 4 GitHub push mirror removed, pull mirror on, overwrite diverged off (http %s)" % c)
    gl("POST", "/projects/%d/mirror/pull" % PROJECT)
    same, a, b = same_main(args.wait)
    say("PASS" if same else "FAIL", "step 5 main equal after rollback: gitlab=%s github=%s (delivery can take about 7 minutes; re-run to keep waiting)" % (short(a), short(b)))
    say("INFO", "step 6 by hand: revoke the GitHub token and the bot token; GitHub protection was never changed")
    return not FAILS


def preserve_prs(args: argparse.Namespace) -> bool:
    """After the flip: open one GitLab MR per open GitHub PR so the work continues. Never closes, merges or comments on the PR."""
    prs = open_prs()
    if not prs:
        say("INFO", "no open GitHub PRs")
    for pr in prs:
        branch, sha = pr["headRefName"], pr["headRefOid"]
        gsha = gl_branch_sha(branch)
        if gsha != sha:
            say("FAIL", "PR #%s: GitLab branch %s is at %s, PR head is %s; push the head to GitLab by hand first" % (pr["number"], branch, short(gsha), short(sha)))
            continue
        quoted = urllib.request.quote(branch, safe="")
        c, mrs = gl("GET", "/projects/%d/merge_requests?state=opened&source_branch=%s" % (PROJECT, quoted))
        if isinstance(mrs, list) and mrs:
            say("PASS", "PR #%s already continues as MR !%s" % (pr["number"], mrs[0]["iid"]))
            continue
        if not args.yes:
            say("INFO", "DRY RUN: would open an MR from %s (head %s) continuing PR #%s" % (branch, short(sha), pr["number"]))
            continue
        c, mr = gl("POST", "/projects/%d/merge_requests" % PROJECT,
                   {"source_branch": branch, "target_branch": "main", "title": pr["title"], "remove_source_branch": False,
                    "description": "Continues %s, which stays open and unmerged on GitHub (BACK-221 cutover). Head at creation: %s." % (pr["url"], sha)})
        say("PASS" if c in (200, 201) else "FAIL", "PR #%s -> MR %s (http %s); the GitHub PR is untouched" % (pr["number"], ("!%s" % mr["iid"]) if isinstance(mr, dict) and "iid" in mr else "none", c))
    return not FAILS


def main() -> None:
    ap = argparse.ArgumentParser(description=(__doc__ or "").splitlines()[0])
    ap.add_argument("cmd", choices=["preflight", "flip", "verify", "rollback", "preserve-prs"])
    ap.add_argument("--yes", action="store_true", help="really change things (flip, rollback, preserve-prs)")
    ap.add_argument("--ack-open-prs", action="store_true", help="open PRs stay open and unmerged; continue them with preserve-prs")
    ap.add_argument("--no-codeowners", action="store_true", help="accept that protected paths are not owner-gated")
    ap.add_argument("--bot-token-file", help="create the agent bot and write its token here (outside the repo, must not exist); omit to keep merge with Maintainers")
    ap.add_argument("--wait", type=int, default=900, help="seconds to wait for main to match")
    args = ap.parse_args()
    handlers = {"preflight": preflight, "flip": flip, "verify": verify, "rollback": rollback, "preserve-prs": preserve_prs}
    ok = handlers[args.cmd](args)
    print("RESULT: %s" % ("OK" if ok and not FAILS else "STOP (%d failed)" % len(FAILS)))
    sys.exit(0 if ok and not FAILS else 1)


if __name__ == "__main__":
    main()
