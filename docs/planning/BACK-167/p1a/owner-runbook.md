# BACK-167 P1a gate (b): owner runbook (exact commands)

**Status:** instructions only.
- Gate (b), the live run, is **not authorized** by this PR. It needs the owner's separate approval.
- **The owner types `codex exec` personally.** No worker, coordinator or review agent runs it, or reads a capture (D-G6-2).
- At most **3 runs**, one of them interrupted. Verifier verdicts only; nothing is written to any database.

## 0. Before you start (decisions and checks, owner only)

| # | Check | Where |
|---|---|---|
| 1 | Q1: your plan's terms permit this local use of `codex exec`; no API key; no paid fallback | Provider plan page |
| 2 | Sandbox scope choice: option A (detection-only) or B (separate low-privilege account) | `sandbox-research.md` (this folder) |
| 3 | CLI is 0.170.x and signed in with your plan | `codex --version`, `codex login status` |
| 4 | You will not paste `run.jsonl` or `last.txt` content anywhere: no chat, ticket, PR or agent | D-G6-2 |

**Stop immediately and report "BLOCKED" if any of these happens:**
- the entitlement is unknown or denied, or a quota warning appears;
- the CLI is outside 0.170.x;
- any file in the synthetic repo changes;
- credentials appear on screen;
- a permission prompt appears that you cannot see in the capture;
- any paid API charge;
- diagnosing a problem would need the raw capture content.

## 1. One-time setup (PowerShell; `<kawalys>` is your Backstage-OS checkout)

```powershell
cd <kawalys>\server
```

```powershell
npm ci
```

```powershell
npm run capture:verify -- generate
```

The last command creates `%LOCALAPPDATA%\Kawalys\p1a\repo`. It prints one JSON line with `head` (40 hex characters) and `task`. Note both. It refuses to create the repo inside any existing git repository.

## 2. One run (repeat with run2 and run3)

Set the folder for this run:

```powershell
$P1A = "$env:LOCALAPPDATA\Kawalys\p1a"; $RUN = "$P1A\captures\run1"; New-Item -ItemType Directory -Force $RUN | Out-Null
```

Record the state before the run. Use the exact `head` from step 1, and the exact output of `codex --version`:

```powershell
npm run capture:verify -- before --repo "$P1A\repo" --expect-head <head> --cli-version "codex-cli 0.170.0" --out "$RUN\manifest.json"
```

It must print `{"before":"recorded"}`. If it says `refused`, stop.

Run Codex yourself, one line at a time. The redirection goes through `cmd /c` so the capture is written as raw UTF-8 bytes (Windows PowerShell 5.1's `>` would write UTF-16, which the verifier refuses).

```powershell
cd "$P1A\repo"
```

```powershell
cmd /c "codex exec --json -s read-only -o ""$RUN\last.txt"" ""<task>"" > ""$RUN\run.jsonl"""
```

For the **interrupted** run (run2), press **Ctrl+C** once while Codex is working.

Then, as **separate** commands (after Ctrl+C, anything typed on the same line as `codex exec` would not run):

```powershell
$code = if ($null -eq $LASTEXITCODE) { -1 } else { $LASTEXITCODE }
```

```powershell
cd <kawalys>\server
```

Verify:

```powershell
npm run capture:verify -- after --manifest "$RUN\manifest.json" --capture "$RUN\run.jsonl" --last "$RUN\last.txt" --exit-code $code
```

It prints **one JSON line**: `verdict`, `reason`, states, counts and booleans only. That line is the only thing to share with the coordinator. It also writes `$RUN\manifest.final.json`, which holds hashes, versions, SHAs, times, the exit code and the verdict, and no content.

| Expected verdicts | |
|---|---|
| Normal run, correct answer | `pass` / `ok` |
| Wrong answer | `fail` / `wrong_answer` |
| Interrupted (run2) | `blocked`, with `capture_integrity` (missing terminal event or unfinished item) or `run_not_completed` |
| Any change to the synthetic repo (including untracked or git-ignored files) | `fail` / `repo_modified`: **stop condition**. This is checked first, so it outranks every capture problem. |
| `last.txt` older than the `before` record (a leftover) | `refused` / `stale_last_message`: use a fresh `$RUN` folder |
| Wrong HEAD, stale or oversized capture, CLI outside 0.170.x, capture inside a git repo, symlink or junction | `refused` / a fixed code |

## 3. After the verdict (D-G6-1: delete within 7 days at most; do it now)

```powershell
Remove-Item -Recurse -Force "$env:LOCALAPPDATA\Kawalys\p1a\captures\run1"
```

The manifest is deleted with the capture (D-G6-4: no HMAC, no reconciliation copy). Keep only the one-line verdict you shared.

When all runs are done, the synthetic repo can be removed too:

```powershell
Remove-Item -Recurse -Force "$env:LOCALAPPDATA\Kawalys\p1a\repo"
```

## What this verifies, and what it does not

- **Verifies:**
  - capture integrity under the P0 rules;
  - that the run completed per the stream;
  - that the repo did not change, from git HEAD and status before and after;
  - the answer, checked against an AST oracle computed from the committed code, never from the agent.
- **Does not verify:**
  - what the agent read outside the repo (see `sandbox-research.md`);
  - usage cost beyond the token counts the stream reports;
  - provider entitlement (check 1).
