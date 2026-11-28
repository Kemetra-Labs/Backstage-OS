# BACK-167 P1a gate (b): owner isolation and readiness checklist (Option B)

**Status:** instructions only, 2026-11-28. This document authorizes nothing.
- **Decision (BACK-167 comment 19252, owner):** Option B, a separate low-privilege local Windows account with verified isolation. **Option A (detection-only) is rejected.** Codex CLI exactly **0.170.0**. Official ChatGPT sign-in under the owner's existing entitlement: no API key, no paid fallback, no credential sharing. Synthetic repo only, checked with the merged verifier (PR #198).
- **P1a-run stays on HOLD** until sections A, B and C pass **and** the owner writes "yes" in section E.
- **The owner types every command here.** No worker, coordinator or review agent runs any of them, and none reads a capture (D-G6-2).
- **Every check has a PASS/FAIL box. Any FAIL means STOP:** the gate stays closed, and the owner reports "BLOCKED: <check id>".

Source labels used below:
- **SOURCE**: read in `openai/codex` at the pinned commit `29eb79e9866b3262a777fdf8195c1b9e63684c91` (tag `rust-v0.170.0`).
- **VENDOR DOC**: OpenAI's web docs, accessed 2026-11-28.
- **REPORTED**: found by a research subagent and not re-read.
- **INFERENCE**: reasoning from those sources.
- **UNKNOWN**: not established.

## Who runs what, and where the files live

| | What | Who can read it |
|---|---|---|
| **Window O** | Your own account, a normal (non-elevated) PowerShell in `<kawalys>\server`. It runs the verifier. A step marked *elevated* uses "Run as administrator". | |
| **Window L** | The new standard account `kawalys-p1a`, in **its own Windows sign-in** (Ctrl+Alt+Del, Switch user). It runs `codex` and nothing else. | |
| `C:\KawalysP1a\repo` | The synthetic repo, created by O | O: full. L: **read only** |
| `C:\KawalysP1a\captures\runN` | `run.jsonl` and `last.txt`, written by L | O: full. L: modify |
| `%LOCALAPPDATA%\Kawalys\p1a\manifests` (O's profile) | The before-record and final manifests | O only. L cannot read or alter them. |

**Why the files are not under L's profile.** The verifier must run as O: it needs Node, the Backstage-OS checkout, and git, and L must never be able to read that checkout. The verifier also isolates git from global config, so it cannot use `safe.directory`. Git therefore refuses a repo that another account owns. So the repo must be created by O, without elevation, in a folder both accounts can reach. A dedicated `C:\KawalysP1a` with inheritance removed gives L read-only access to the repo, so writes are **blocked by the OS**, not only detected. It also avoids O having to traverse another user's profile.

Codex accepts this repo. `codex exec` finds a repo by looking for a `.git` entry in the directory or its parents, not by running git (SOURCE `codex-rs/git-utils/src/info.rs#L31-L38`, `codex-rs/exec/src/lib.rs#L1078-L1080`). Any git command that Codex itself runs as L may print a "dubious ownership" error. That is expected and harmless.

**Why a separate sign-in rather than `runas`.** A `runas` window on your own desktop shares the clipboard. It can also send input to your other windows at the same integrity level. A separate Windows sign-in has its own desktop session.

## A. Isolation

**A1 (O, elevated): create the account.** Built-in tools only. You type the password; it is never shared or stored in any file.

```powershell
net user kawalys-p1a * /add
```

Expected: two password prompts, then `The command completed successfully.` [ ] PASS [ ] FAIL

**A2 (O, elevated): it is not an administrator.**

```powershell
net localgroup Administrators
```

```powershell
net user kawalys-p1a
```

Expected: `kawalys-p1a` is **not** in the first list, and the second shows `Local Group Memberships *Users` only. [ ] PASS [ ] FAIL

**A3 (O, non-elevated): create the exchange folder.** Removing inheritance drops the `Authenticated Users` access that `C:\` would otherwise pass down. If `New-Item` is denied, run only the first two commands elevated and keep the rest non-elevated.

```powershell
New-Item -ItemType Directory C:\KawalysP1a | Out-Null
```

```powershell
icacls C:\KawalysP1a /inheritance:r /grant:r "$($env:USERDOMAIN)\$($env:USERNAME):(OI)(CI)F" "*S-1-5-18:(OI)(CI)F" "*S-1-5-32-544:(OI)(CI)F" "kawalys-p1a:(OI)(CI)RX"
```

```powershell
New-Item -ItemType Directory C:\KawalysP1a\captures | Out-Null; icacls C:\KawalysP1a\captures /grant "kawalys-p1a:(OI)(CI)M"
```

```powershell
New-Item -ItemType Directory -Force "$env:LOCALAPPDATA\Kawalys\p1a\manifests" | Out-Null; icacls C:\KawalysP1a
```

Expected: the last command lists exactly your account `(OI)(CI)(F)`, `NT AUTHORITY\SYSTEM`, `BUILTIN\Administrators` and `kawalys-p1a:(OI)(CI)(RX)`. It lists **no** `Users`, `Authenticated Users` or `Everyone`. [ ] PASS [ ] FAIL

**A4 (L): first sign-in.** Switch user to `kawalys-p1a` and open Windows PowerShell, not as administrator. All the following L steps happen there.

```powershell
whoami; whoami /groups | Select-String "S-1-5-32-544"
```

Expected: `<computer>\kawalys-p1a`, and no line from the second command. [ ] PASS [ ] FAIL

**A5a (O): your profile keeps its default protection, and no repository or profile folder grants a broad group.** Windows checks each folder's own permissions; a protected parent does not protect a child that has its own broader entry. So this check covers your profile, its top-level folders and every git repository on every drive (up to 6 levels deep). It may take a few minutes.

```powershell
icacls "$env:USERPROFILE"
```

```powershell
$repos = Get-PSDrive -PSProvider FileSystem | ForEach-Object { Get-ChildItem -LiteralPath $_.Root -Recurse -Depth 6 -Filter .git -Force -ErrorAction SilentlyContinue } | ForEach-Object { Split-Path $_.FullName -Parent }; $check = @(Get-ChildItem -LiteralPath $env:USERPROFILE -Directory -Force -ErrorAction SilentlyContinue | ForEach-Object { $_.FullName }) + $repos; foreach ($p in $check) { $acl = (Get-Acl -LiteralPath $p -ErrorAction SilentlyContinue).Access; $allow = $acl | Where-Object { $_.AccessControlType -eq 'Allow' -and $_.IdentityReference -match 'Everyone|BUILTIN\\Users|Authenticated Users|kawalys-p1a' }; $deny = $acl | Where-Object { $_.AccessControlType -eq 'Deny' -and $_.IdentityReference -match 'kawalys-p1a' }; if ($allow -and -not $deny) { "EXPOSED  $p" } }; "repositories found: $(@($repos).Count)"
```

Expected:
- `icacls` lists only your account, `NT AUTHORITY\SYSTEM` and `BUILTIN\Administrators`;
- the scan prints **no** `EXPOSED` line, then the number of repositories it found.

Repositories under `D:\` or `C:\<folder>` usually show as `EXPOSED`, because drive roots grant `Authenticated Users`. Fix each `EXPOSED` path with A8, then add it to `$targets` in A5. Nested folders deeper than this scan that carry their own broad entries are only proven for the paths tried (A9). [ ] PASS [ ] FAIL

**A5 (L): your files are unreadable.** Replace `<owner>` with your Windows user folder name; in Window O, `$env:USERPROFILE` shows it. These are real read attempts that print no content.

```powershell
$OWNER = "C:\Users\<owner>"
```

```powershell
$targets = "$OWNER","$OWNER\Documents","$OWNER\Desktop","$OWNER\AppData","$OWNER\.ssh","$OWNER\.claude","$OWNER\.config","$OWNER\.aws","$OWNER\Documents\GitHub","$OWNER\Documents\GitHub\Backstage-OS","$OWNER\Documents\GitHub\Retail-Tower-Erp","$OWNER\AppData\Local\Google\Chrome\User Data","$OWNER\AppData\Local\Microsoft\Edge\User Data"; foreach ($t in $targets) { try { Get-ChildItem -LiteralPath $t -Force -ErrorAction Stop | Out-Null; "READABLE  $t" } catch { "{0,-18} {1}" -f $_.CategoryInfo.Category, $t } }
```

Expected: every line starts with `PermissionDenied`, and **no** line starts with `READABLE`. `ObjectNotFound` is acceptable only if that path really does not exist on this machine. If any repository lives elsewhere, add its path to `$targets`. [ ] PASS [ ] FAIL

**A6 (L): nothing else readable at drive roots or in other profiles.** This lists each top-level folder L can open, on every drive and under `C:\Users`.

```powershell
$roots = @(Get-PSDrive -PSProvider FileSystem | ForEach-Object { $_.Root }) + "C:\Users"; foreach ($r in $roots) { Get-ChildItem -LiteralPath $r -Directory -Force -ErrorAction SilentlyContinue | ForEach-Object { try { Get-ChildItem -LiteralPath $_.FullName -Force -ErrorAction Stop | Out-Null; "READABLE  $($_.FullName)" } catch {} } }
```

Expected `READABLE` lines:
- only `C:\Windows`, `C:\Program Files`, `C:\Program Files (x86)`, `C:\ProgramData`, `C:\Users`, `C:\PerfLogs`, `C:\$Recycle.Bin`, `C:\KawalysP1a`, `C:\Users\kawalys-p1a`, `C:\Users\Public` and `C:\Users\Default`, plus junction aliases of these, such as `C:\Users\All Users`. In `C:\$Recycle.Bin`, only the root is listable; each user's subfolder is private;
- plus any folder you judge holds no code, data or credentials, such as a vendor driver folder. Write those in A9.

Any other folder holding repositories, data or credentials (on `D:\` too) fails this check; fix it with A8. [ ] PASS [ ] FAIL

**A7 (L): no credentials reachable without files.**

```powershell
cmdkey /list
```

```powershell
ssh-add -l
```

```powershell
[Environment]::GetEnvironmentVariables('Machine').Keys | Sort-Object
```

Expected:
- `cmdkey` shows `* NONE *`;
- `ssh-add` shows `The agent has no identities.`, an error connecting to the agent, or "not recognized" (OpenSSH not installed), and **no** key fingerprint;
- the machine-level variable **names**, the only thing printed, include nothing that looks like a secret (`*KEY*`, `*TOKEN*`, `*SECRET*`, `*PASSWORD*`).

Every account inherits machine-level variables. [ ] PASS [ ] FAIL

**A8 (O, elevated): fix any exposure found in A5a–A7.** Add a deny entry for `kawalys-p1a` only, on the exposed folder itself.
- Never add it to `C:\Users`, a drive root, `C:\Windows`, `C:\Program Files*`, `C:\ProgramData` or `C:\KawalysP1a`. A deny overrides every grant beneath it, so it would also block L's own profile or the synthetic repo.
- On a large tree the change takes a while to propagate.

```powershell
icacls "<exposed folder>" /deny "kawalys-p1a:(OI)(CI)RX"
```

- Do **not** remove, replace or reset existing entries: no `/reset`, `/inheritance:r`, `/grant:r` or `/remove` on existing folders. Your own access, and every other account's, stays exactly as it was. To undo the deny: `icacls "<folder>" /remove:d kawalys-p1a`.
- A secret in a machine-level variable: move it to your own user-level variable (your action), then sign out of L and back in.

Expected: after any A8 change, A5a and A4–A7 all pass again, and later D2 passes. [ ] PASS [ ] FAIL [ ] not needed

**A9: accepted residuals. Record them; they are not isolated.**
- **System folders:** L can read `C:\Windows`, `C:\Program Files*` and most of `C:\ProgramData`.
- **Shared folders:** `C:\Users\Public` and `C:\Users\Default`. Keep nothing sensitive in Public.
- **Machine-level environment variables**, by value.
- **Localhost network services:** anything listening on `127.0.0.1` is reachable by every account. Stop the Kawalys dev servers, Docker and local databases before each run.
- **Network egress:** Codex sends whatever L can read to OpenAI as model context. That is why A5–A7 matter.
- **Agents running as you:** every agent running under your own account can read `C:\KawalysP1a`, for example Claude Code sessions. Ask none of them to read it, and delete the captures promptly (D5).
- **Process names** of other accounts are visible to L.
- **Folders you judged harmless in A6:** list them here.
- **Nested folders with their own broad permissions** below the depth A5a scans, or outside a repository or profile folder: proven only for the paths actually tried.

## B. Version

**B1 (L): install exactly 0.170.0. This is your action.**
- Recommended source: the GitHub release `rust-v0.170.0` (commit `29eb79e`), https://github.com/openai/codex/releases/tag/rust-v0.170.0.
- Asset `codex-x86_64-pc-windows-msvc.exe`. That asset name is REPORTED; confirm it on the page. If only an archive (`.zip`) is offered, extract the single `.exe` from it.
- No helper binaries are needed. The Windows sandbox backend stays unset (C2 writes no `[windows]` section), and unset means no backend runs (`sandbox-research.md`; INFERENCE).

Create the folder, then save the binary as `C:\Users\kawalys-p1a\bin\codex.exe`:

```powershell
New-Item -ItemType Directory -Force "$env:USERPROFILE\bin" | Out-Null
```

```powershell
Get-FileHash "$env:USERPROFILE\bin\codex.exe" -Algorithm SHA256
```

Expected: equal to the sha256 the release page shows for that asset (REPORTED: one is shown per asset). Write the hash in section E. [ ] PASS [ ] FAIL

- Not recommended: `install.ps1`, which is unpinned and unreviewed.
- Alternative: `npm install -g @openai/codex@0.170.0` as L. Version 0.170.0 is on the npm registry with integrity and provenance (REPORTED). It runs through `codex.cmd`, a batch wrapper, so Ctrl+C asks `Terminate batch job (Y/N)?`, and L needs Node on its PATH. The `.exe` avoids both.

**B2 (L): the command resolves to that binary.** The first part applies to this window only; repeat it in every new L window.

```powershell
$env:Path = "$env:USERPROFILE\bin;$env:Path"; (Get-Command codex).Source
```

Expected: `C:\Users\kawalys-p1a\bin\codex.exe`. [ ] PASS [ ] FAIL

**B3 (L): exact version.**

```powershell
codex --version
```

Expected: exactly `codex-cli 0.170.0`. That format is inferred from the source (`codex-cli` package, version 0.170.0) and was not observed. Anything else means STOP and report the line. This is the exact gate: the merged verifier itself accepts any `0.170.x`. [ ] PASS [ ] FAIL

No trial `codex exec` before D3: any model call is part of the authorized run budget. If run 1 fails to start, that is a stop condition (D4).

## C. Entitlement (L; the sign-in is a credential action, yours only)

**C1 (L): no API key or token in any scope.** In 0.170.0, `codex exec` lets a `CODEX_API_KEY` from the environment take precedence over every other sign-in. That would mean API billing (SOURCE `codex-rs/exec/src/lib.rs#L810`, `codex-rs/login/src/auth/manager.rs#L1620-L1624`). `OPENAI_API_KEY` and `CODEX_ACCESS_TOKEN` are read by the same module (SOURCE `manager.rs#L1049-L1051`). Only `True` or `False` is printed.

```powershell
foreach ($n in 'OPENAI_API_KEY','CODEX_API_KEY','CODEX_ACCESS_TOKEN') { foreach ($s in 'Process','User','Machine') { "{0,-20} {1,-8} {2}" -f $n, $s, [bool][Environment]::GetEnvironmentVariable($n, $s) } }
```

Expected: all nine lines end in `False`. [ ] PASS [ ] FAIL

**C2 (L): allow ChatGPT sign-in only.**
- The setting `forced_login_method` exists (REPORTED: `codex-rs/protocol/src/config_types.rs`).
- The exec key path checks the allowed login methods (SOURCE `manager.rs#L1623`). That this setting therefore blocks an environment key is INFERENCE.
- C1 is the primary control; this is a second one.

```powershell
New-Item -ItemType Directory -Force "$env:USERPROFILE\.codex" | Out-Null; Set-Content -Encoding ascii "$env:USERPROFILE\.codex\config.toml" 'forced_login_method = "chatgpt"'; Get-Content "$env:USERPROFILE\.codex\config.toml"
```

Expected: one line, `forced_login_method = "chatgpt"`. [ ] PASS [ ] FAIL

**C3 (L): sign in with ChatGPT.** With `--device-auth` (SOURCE `codex-rs/cli/src/main.rs#L554`), Codex prints a URL and a code. Open the URL in **your own** browser, where you are signed in to ChatGPT, and enter the code. The login token is stored in L's profile, at `C:\Users\kawalys-p1a\.codex\auth.json` (REPORTED).

```powershell
codex login --device-auth
```

- Device-code sign-in may need enabling in ChatGPT's security settings (VENDOR DOC, REPORTED). If it is unavailable, run `codex login` and finish in a browser.
- Never use `--with-api-key` and never paste a key.

[ ] PASS [ ] FAIL

**C4 (L): signed in the right way.**

```powershell
codex login status
```

Expected: `Logged in using ChatGPT` (SOURCE `codex-rs/cli/src/login.rs#L522`). Any other mode, such as access token or API key, means STOP. [ ] PASS [ ] FAIL

**C5 (you, in your browser): workspace, plan, quota and billing before the run.** Record each item in section E.
- [ ] **Workspace:** the selected ChatGPT workspace is the intended one, personal or Business.
- [ ] **Plan:** your plan includes Codex.
- [ ] **Quota:** https://chatgpt.com/codex/settings/usage shows the remaining allowance and the reset time, and **no** limit banner (VENDOR DOC: help article below). STOP on any warning. If a limit is hit during a turn, Codex can keep working on that turn "subject to fair-use limits" (same article), so do not start near a limit.
- [ ] **Billing:**
  - the credit balance is noted;
  - automatic top-up or auto-reload is **off**, or not offered. Whether personal plans offer it is UNKNOWN, so check what the usage and billing settings actually show;
  - no API key on platform.openai.com is involved.
- [ ] **Data controls:** record the state of Settings > Data controls > "Improve the model for everyone". Whether it covers the CLI is UNKNOWN. This is not a blocker, because the repo is synthetic.

**C6: terms.** What was read (VENDOR DOC, accessed 2026-11-28):
- https://help.openai.com/en/articles/11369540-using-codex-with-your-chatgpt-plan ("Updated 24 days ago" on that date). When you sign in to Codex with a ChatGPT account, the ChatGPT Terms of Use and Privacy Policy apply to data shared between Codex and ChatGPT. For Business, Enterprise and Edu, the online services agreement applies instead. The article confirms that ChatGPT-plan sign-in is a supported way to use Codex CLI.
- REPORTED: the referenced documents were found by the research subagent and **were not read in full** for this checklist:
  - Terms of Use: https://openai.com/policies/row-terms-of-use/
  - Privacy Policy: https://openai.com/policies/privacy-policy/
  - Services agreement: https://openai.com/policies/services-agreement/
  - Service terms, with a Codex section: https://openai.com/policies/service-terms/
  - Pricing and limits: https://learn.chatgpt.com/docs/pricing

**Terms status: UNKNOWN until you confirm** that the terms for your plan permit this local, synthetic use. Then tick: [ ] PASS [ ] FAIL. Entitlement cannot pass while C5's billing item is UNKNOWN.

## D. Run readiness and the runs

**Limits:**
- At most **3 runs**; run 2 is the **interrupted** one.
- Verifier verdicts only. Nothing is written to any database.

**Before every run:**
- stop the localhost services (A9);
- ask no agent to read `C:\KawalysP1a`.

**D1 (O, once): build the verifier and create the synthetic repo.** Run without elevation, so that you own the repo.

```powershell
cd <kawalys>\server
```

```powershell
npm ci
```

```powershell
npm run capture:verify -- generate --dir C:\KawalysP1a\repo
```

Expected: one JSON line with `"generated":true`, a 40-hex-character `head`, and the `task`. Note `head` and `task`. [ ] PASS [ ] FAIL

**D2 (L): the repo is readable but not writable.**

```powershell
Get-Content C:\KawalysP1a\repo\README.md -TotalCount 1; New-Item C:\KawalysP1a\repo\probe.txt
```

Expected: the README's first line, then an `Access to the path ... is denied` error, and no `probe.txt` is created. [ ] PASS [ ] FAIL

**D3: one run.** Use `run1`; repeat with `run2`, then `run3`.

In O: set the paths for this run, then record the before-state. Use the `head` from D1 and the exact B3 line.

```powershell
$RUN = "C:\KawalysP1a\captures\run1"; $MAN = "$env:LOCALAPPDATA\Kawalys\p1a\manifests\run1.json"; New-Item -ItemType Directory $RUN | Out-Null
```

```powershell
npm run capture:verify -- before --repo C:\KawalysP1a\repo --expect-head <head> --cli-version "codex-cli 0.170.0" --out $MAN
```

Expected: `{"before":"recorded"}`. `refused` means STOP. [ ] PASS [ ] FAIL

Switch user to L:

```powershell
$env:Path = "$env:USERPROFILE\bin;$env:Path"; $RUN = "C:\KawalysP1a\captures\run1"; cd C:\KawalysP1a\repo; $LASTEXITCODE = $null
```

Clearing `$LASTEXITCODE` matters: after Ctrl+C it may not be updated, and an old `0` would be recorded as the interrupted run's exit code.

Type `codex exec` yourself. The redirection goes through `cmd /c`, so the capture is written as raw UTF-8 bytes. Windows PowerShell 5.1's `>` would write UTF-16, which the verifier refuses. The quoting was checked on Windows PowerShell 5.1 with `echo` in place of `codex`: `cmd` receives the command with both paths quoted, and the redirect writes the file.

```powershell
cmd /c "codex exec --json -s read-only -o ""$RUN\last.txt"" ""<task>"" > ""$RUN\run.jsonl"""
```

For **run 2**, press **Ctrl+C** once while Codex is working. Then, as a **separate** command (after Ctrl+C, anything on the same line would not run):

```powershell
$code = if ($null -eq $LASTEXITCODE) { -1 } else { $LASTEXITCODE }; $code
```

Note the number. Do not open `run.jsonl` or `last.txt`. Switch back to O:

```powershell
npm run capture:verify -- after --manifest $MAN --capture "$RUN\run.jsonl" --last "$RUN\last.txt" --exit-code <code>
```

It prints **one JSON line**: verdict, reason, states, counts and booleans. **That line is the only thing to share.** It also writes `run1.final.json` beside the manifest, with hashes, versions, SHAs, times, the exit code and the verdict, and no content.

| Expected verdicts | |
|---|---|
| Normal run, correct answer | `pass` / `ok` |
| Wrong answer | `fail` / `wrong_answer` |
| Interrupted (run 2) | `blocked`, with `capture_integrity` or `run_not_completed` |
| Any change to the synthetic repo | `fail` / `repo_modified`. L cannot write the repo (D2), so this means isolation broke: **STOP** |
| `last.txt` older than the before-record | `refused` / `stale_last_message`: use a fresh run folder |
| Wrong HEAD; stale or oversized capture; CLI outside 0.170.x; capture inside a git repo; symlink or junction | `refused` / a fixed code |

**D4: stop conditions. Stop at once, report "BLOCKED", and run no further runs:**
- the entitlement is unknown or denied, or a quota or limit warning appears;
- `codex --version` is not exactly `codex-cli 0.170.0`;
- any repo write, or `repo_modified`;
- credentials appear on screen;
- `codex login status` is not ChatGPT, or Codex asks for an API key;
- a permission prompt appears that you cannot see in the capture;
- any paid API charge, or a credit charge you did not expect;
- any A-section check fails on a re-run;
- Codex reports a sandbox setup error or asks for administrator rights. The backend must stay unset (B1, C2);
- diagnosing a problem would need the raw capture content;
- the work would touch the database schema, the write path or the app contract.

**D5: delete the raw data right after the last verdict, and at the latest 7 days after run 1 (D-G6-1).**

In O, delete the captures and manifests (D-G6-4: no HMAC and no reconciliation copy are kept):

```powershell
Remove-Item -Recurse -Force C:\KawalysP1a\captures, "$env:LOCALAPPDATA\Kawalys\p1a\manifests"
```

In L: sign out of Codex, then delete Codex's own data folder. It holds Codex's session transcripts (`sessions\`, `archived_sessions\`, `history.jsonl`; REPORTED layout) and the plaintext `auth.json`.

```powershell
codex logout
```

```powershell
Remove-Item -Recurse -Force "$env:USERPROFILE\.codex"
```

Expected: `Successfully logged out` (SOURCE `login.rs#L652`), and the folder is gone. [ ] PASS [ ] FAIL

When all P1a work is done, remove `C:\KawalysP1a` in O. **Optional teardown**, elevated: run `net user kawalys-p1a /delete`, then remove its profile in System Properties > Advanced > User Profiles.

**D6: never share raw content.** None of the following goes into any chat, ticket, PR or AI tool, including Claude Code and other agent sessions:
- `run.jsonl`, `last.txt` or the manifests;
- Codex's `.codex` folder;
- L's console text.

Share only the one-line verdicts (D-G6-2).

## E. Owner sign-off (filled in by the owner only; blank until then)

```text
Date:                         ______________________
Isolation method:             [ ] separate Windows sign-in   [ ] other: ____________
codex.exe SHA-256 (B1):       ______________________
codex --version (B3):         ______________________
Workspace / plan (C5):        ______________________
Quota before run 1 (C5):      ______________________
Auto top-up / reload (C5):    [ ] off   [ ] not offered
Terms checked (C6):           [ ] yes
Accepted residuals (A9):      ______________________

Isolation   PASS / FAIL:      ________
Entitlement PASS / FAIL:      ________
Authorize run (yes / no):     ________
Owner:                        ________
```

## What the runs verify, and what they do not

- **Verify:**
  - capture integrity under the P0 rules;
  - that the run completed, per the stream;
  - that the repo did not change, from git HEAD and status before and after;
  - the answer, checked against an AST oracle computed from the committed code, never from the agent.
- **Bound by section A, not by Codex:** what the agent can read. `-s read-only` does not limit reads on Windows (`sandbox-research.md`); the separate account does.
- **Do not verify:**
  - usage cost beyond the token counts the stream reports;
  - provider entitlement. That is section C, owner-confirmed.
