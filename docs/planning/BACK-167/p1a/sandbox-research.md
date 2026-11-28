# BACK-167 P1a: what `codex exec -s read-only` (0.170.0) enforces on Windows

**Status:** research note for the owner before gate (b), 2026-11-28. Read-only source inspection of `openai/codex` tag `rust-v0.170.0`, commit `29eb79e9866b3262a777fdf8195c1b9e63684c91` (Apache-2.0). **Nothing was run:** no codex, no model, no build.

Permalink base: `https://github.com/openai/codex/blob/29eb79e9866b3262a777fdf8195c1b9e63684c91/` (written `C/` below).

Labels:
- **SOURCE**: read in the pinned code.
- **INFERENCE**: reasoning from it.
- The tag's `docs/sandbox.md` only links to the vendor site, so there are no in-repo docs claims.

The source research was done by a Sonnet subagent. I re-read the two decisive points myself: the default backend selection and `get_platform_sandbox`. **Every other permalink below is as reported by that subagent and was not independently re-read.** Treat those as REPORTED until checked.

## Verdict, stated plainly

1. **Reads outside the working directory are ALLOWED in every Windows mode.** "Read-only" is defined as *read the whole disk*:
   - the profile is `:root` Read (SOURCE `C/codex-rs/protocol/src/permissions.rs#L597-L604`);
   - `SandboxPolicy::ReadOnly` reports full-disk read access (SOURCE `C/codex-rs/protocol/src/protocol.rs#L1275-L1281`, `#L1423-L1450`).

   So the agent can read anything the owner's Windows account can read, for example `%USERPROFILE%`, other repositories and browser profiles. What it reads can go to OpenAI as model context.
2. **On Windows no OS sandbox is active by default in 0.170.0.**
   - The backend is opt-in through `[windows] sandbox = "elevated" | "unelevated" | "mxc"` in Codex's `config.toml`.
   - Unset, it resolves to `SandboxType::None` (SOURCE `C/codex-rs/core/src/config/windows_sandbox_config.rs#L95-L121`).
   - `get_platform_sandbox` returns `None` on Windows unless the sandbox is enabled (SOURCE `C/codex-rs/sandboxing/src/manager.rs#L50-L62`).
   - With no backend, `-s read-only` is a policy label that no OS mechanism enforces.
3. **With no backend, the only gate is approval policy, which is a prompt-level control, not an OS boundary.**
   - `codex exec` uses `AskForApproval::Never` (SOURCE `C/codex-rs/exec/src/lib.rs#L632`).
   - A command that no exec-policy rule allows is `Forbidden` in that state (SOURCE `C/codex-rs/core/src/exec_policy.rs#L880-L909`). The code comment calls the filesystem restriction "only a policy shape".
   - `apply_patch` is rejected (SOURCE `C/codex-rs/core/src/safety.rs#L95-L125`).
   - An explicit allow rule in the user's exec-policy rules is evaluated first and can still permit a command. That path was not read in full.

## Table (Windows, `codex exec -s read-only`)

| Aspect | Backend unset (default) | `unelevated` | `elevated` |
|---|---|---|---|
| Sandbox active | **No** (SOURCE) | opt-in | opt-in |
| Reads outside cwd | **Allowed** (SOURCE: policy) | **Allowed** (SOURCE: the backend requires full-disk read, `C/codex-rs/windows-sandbox-rs/src/lib.rs#L746-L750`) | **Allowed** (SOURCE: `C/codex-rs/windows-sandbox-rs/src/resolved_permissions.rs#L107-L118`) |
| Writes | No OS enforcement; approval gate only | Blocked by a write-restricted token (SOURCE: `C/codex-rs/windows-sandbox-rs/src/token.rs#L499-L511`; INFERENCE: ACL effect) | Blocked (sandbox user and ACLs; INFERENCE) |
| Network from commands the agent runs | Allowed at OS level | **Not blocked:** only proxy env hints and curl/wget shims (SOURCE `C/codex-rs/windows-sandbox-rs/src/env.rs#L126-L165`) | Blocked by Windows Filtering Platform filters for the sandbox user (SOURCE `C/codex-rs/windows-sandbox-rs/src/wfp.rs#L318-L348`) |
| Child processes | Unrestricted (INFERENCE) | Inherit the restricted token (INFERENCE) | Same sandbox user (INFERENCE) |
| Setup failure | n/a | Error propagates; no silent downgrade found (SOURCE) | Error propagates; an unavailable service may fall back to the UAC helper (SOURCE `C/codex-rs/windows-sandbox-rs/src/identity.rs#L438`) |

The Codex process's own connection to OpenAI is not a "command the agent runs" and is never blocked: it carries the model context.

## Not known from source alone

- **This machine's effective setting.** Codex logs the selection to `<codex_home>\.sandbox\` as "Windows sandbox selection: …" (SOURCE `C/codex-rs/core/src/windows_sandbox.rs#L61-L82`). The owner can check their own `config.toml`. Nothing was read from this machine's Codex configuration.
- The headless error text and exit code when elevated setup needs admin rights.
- Whether the unelevated token blocks every write (world-writable directories are a known Windows caveat).
- Child-process containment, and the MXC backend.
- Anything about runtime behaviour.

## What this means for gate (b), and the owner's choice

The P1a task is narrow and read-only: list untested exports in a 2-file synthetic repo. But **no Windows mode limits reads to the repo.** The host-read and egress boundary from BACK-167 comment 19249 is therefore not enforced by Codex, and the owner chooses one of:

| Option | What it is | Residual risk | Cost |
|---|---|---|---|
| **A. Detection-only with a narrow task, plus a local command audit** | Keep the owner's account. Run the narrow synthetic task. Today the verifier reports only declined and failed command flag counts; it does **not** yet audit what commands touched. The command audit is future work: a small follow-up that flags, as a count only, any command whose text references a path outside the synthetic repo. The command text would never be printed (D-G6-2). | A read outside the repo **can happen**, and its content can reach OpenAI before it is detected. Detection is after the fact. | Low. The outside-path audit is a small code change in a separate PR if A is chosen. |
| **B. Separate low-privilege local account** | Create a standard (non-admin) Windows user that holds only the synthetic repo and its own Codex login. Run gate (b) from that account. | Reads are limited to what that account can read (OS-enforced by NTFS permissions). | Owner-only actions: create the account, and sign in to Codex there (a credential action under the delegation rules). |
| Add-on to A or B: `[windows] sandbox = "elevated"` | Blocks writes and network for commands the agent runs | Does **not** limit reads | Owner-only: admin setup on the machine |

**Owner decision (2026-11-28, BACK-167 comment 19252): Option B selected; Option A rejected.** The owner-operated isolation and readiness checklist is [`owner-runbook.md`](owner-runbook.md).

**Recommendation at the time of writing:** B, if the owner accepts the one-time setup cost, because it is the only option that bounds reads. A is acceptable only together with the synthetic-only scope (D-G6-5) and with the understanding that a stray read is detected, not prevented.
