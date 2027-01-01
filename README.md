# System2-Pi-Skills

**`/skill:consult`** gets a fresh assessment of your checkout or supplied evidence. **`/skill:stateless-loop`** runs successive fresh workers on one authorized change. Workers share your files, not conversation history. A loop can edit files and run commands.

> Deliberate inquiry (`/skill:deliberate-inquiry` and `system2_inquiry`) graduated into System2 Core `1.7.1` and was retired from this package in `0.2.0`, so only one package supplies it. To keep inquiry available throughout, update Core to `1.7.1` first, then this package. In between, Core uses the `system2_inquiry` tool from version `0.1.0`, and `/system2-doctor` reports it. With Core `1.7.0` or older, version `0.2.0` leaves you without inquiry until you update Core.

## Load the package

Use the Pi CLI with a configured model on macOS, Linux or native Windows (minimum and tested Pi version **1.10.0**). Pi loads the TypeScript extension directly. No build, extra configuration or System2 installation required.

Review the source first: extensions run with your permissions. Choose one installation method below.

### Install from GitHub

Once the package is available at [DeliberateCode/System2-Pi-Skills](https://github.com/DeliberateCode/System2-Pi-Skills), run:

```sh
pi install git:github.com/DeliberateCode/System2-Pi-Skills
```

### Load a local checkout

From your project, substitute the absolute path to the package:

```sh
pi -e /path/to/System2-Pi-Skills                 # this invocation only
pi install /path/to/System2-Pi-Skills            # personal Pi settings
pi install /path/to/System2-Pi-Skills --local    # this project's .pi/settings.json
```

Local paths load in place.

### Native Windows

Use the Windows Pi CLI with Node.js. WSL is not required. For example, from PowerShell:

```powershell
pi -e 'C:\Projects\System2-Pi-Skills'
```

Use a local drive path, not a network share or a drive-relative path like `C:work`. For loop workers, keep Pi's built-in `bash` tool enabled with a working Bash installation, such as Git for Windows. The package does not switch to PowerShell when Bash is disabled.

### After installation

By default, `pi install` adds the package to your personal Pi settings. For either source, add `--local` to install only for the current project. Project settings require project trust.

Start `pi` or use `/reload`. If either skill is missing from the `/` menu, check startup warnings, duplicate names, resource filters and `enableSkillCommands`. Load the package root, not just the skills.

To unload, omit `-e` or run `pi remove` with the same source and scope you installed, then restart. For example, use `pi remove git:github.com/DeliberateCode/System2-Pi-Skills` for a personal GitHub install.

## Ask in plain language

Loading starts no workers. Each skill guides the parent model to turn your request into a tool call. Enter one example at a time, adapting paths and checks to your project:

```text
/skill:consult Review src/parser.ts for off-by-one errors. Cite locations and explain the impact. Use a different configured family if available.

/skill:stateless-loop Fix the failing parser cases. Change only src/parser.ts. Use node --test tests/parser.test.mjs as the fixed check. At most two passes.

/skill:stateless-loop Clarify only the installation section of README.md. Preserve all commands. No executable check.
```

For a diff review, supply the diff as context: the consulting worker has no shell.

### Consultation modes

**Inspect** (default) starts a fresh Pi worker to inspect the checkout, as in the parser example above. **Evidence** makes one tool-free request through Pi's configured model registry. It sends fixed review instructions and the supplied question and context, not files, history or parent instructions. It cannot verify the supplied facts independently.

```text
/skill:consult Use only this evidence: capacity 14 jobs, peak demand 17. What is the shortfall?
```

In interactive Pi, scroll through the model and complete assignment in the editor. Submit unchanged, then choose **Send this request once**. Editing, cancelling or declining sends nothing. Include applicable constraints and omit secrets. The parent session can retain tool inputs.

**Authorization:** Direct requests skip the parent agent's prompt and provider-request hooks. Do not use evidence mode if policy requires them. RPC clients and sessions with a transient system prompt require a trusted launcher to pass the bare Pi extension flag `--system2-evidence-only` (place it before another option or `--`). This disables both inspection and loop workers. Only opt in if policy permits direct requests and the client supports the full `editor` preview and explicit `select` confirmation. Neither a tool argument nor confirmation grants this launch permission. Unsupported configurations fail rather than switch modes.

## Choose a worker model

`consult` and `stateless-loop` let you choose a model **for one invocation** without changing the model in your current Pi session. If you omit the model, the worker uses your session's current model. Every pass of a stateless loop uses the same selection, even though each pass starts a fresh worker.

Run `pi --list-models` in your shell or open `/model` in Pi. Replace the example IDs below with the exact `provider/model` from your configuration, preserving spelling and case:

```text
/skill:consult Use my-provider/review-model to review src/parser.ts for off-by-one errors. Do not edit files.

/skill:stateless-loop Use my-provider/coding-model to fix the parser tests. Edit only src/parser.ts. Check with node --test tests/parser.test.mjs. At most two passes.
```

You can also ask for a family in plain language, such as “Use a different configured model family for this review.” The parent model chooses and reports an exact ID, asking for clarification if the choice matters. The tools' `model` field accepts only an exact ID, not a family name or fuzzy match.

If the selected model is unavailable, ambiguous, virtual or outside your session's model scope, the tool fails rather than silently switching models. Check the reported ID to confirm which model ran. A fresh consultation with the same model is not a cross-family review.

Authenticate through Pi (`/login`). Using a Pi model doesn't reproduce a vendor app's prompts, tools or subscription terms. Worker calls may incur charges.

## Tool inputs

These are model-only Pi tools, not shell commands or `codemode` functions. Omit unused fields for defaults. No extra keys or `null` placeholders.

| Tool | Required nonblank strings | Optional fields |
| --- | --- | --- |
| `system2_consult` | `question` | `mode` (`inspect` by default, or `evidence`), `timeoutSeconds` (900) |
| `system2_stateless_loop` | `task` (goal and completion criteria), `scope` (authorized changes and boundaries) | `maxPasses` (positive safe integer, default 3), `workerTimeoutSeconds` (900), `check` |

Both also accept `context` (string, up to 256 KiB UTF-8), `model` (exact selector above) and `thinking` (`off`, `minimal`, `low`, `medium`, `high`, `xhigh` or `max`). Pi adjusts thinking to model capabilities; omission uses child defaults for workers or the current thinking level for evidence. Timeouts are numbers from `0.001` to `2147483.647` seconds, rounded down to whole milliseconds.

Example `check` for the parser request:

```json
{"command":"node","args":["--test","tests/parser.test.mjs"],"timeoutSeconds":300}
```

The caller fixes `command` (nonblank executable) and `args` (required string array; `[]` for none). Neither permits NUL. `timeoutSeconds` defaults to 300. Pi runs the check in the same directory without shell expansion. Specify a shell explicitly only if authorized. Review invoked scripts and tests: fixed arguments don't freeze their contents.

On Windows, use an executable such as `node.exe` with `["--test","tests/parser.test.mjs"]`. The runner does not interpret shell syntax or invoke batch shims such as `npm.cmd`. If the check needs a shell, authorize the shell and its exact arguments explicitly.

## Interpret results

Progress names the model at consultation or pass start; child output isn't streamed. Read `outcome` in the result text or `details`. Exit zero alone isn't enough: Pi must also return intact events, a usable final answer and a non-aborted final settlement.

A consultation returns `completed` with the assessment, `failed` with a reason, or `cancelled`. A completed response is advice, not proof.

Loops count worker launches, not checks. Every worker receives the original assignment. If you supply a check, each worker sees the exact `command` and literal `args` in order as fixed acceptance context, not the timeout. Later passes receive the latest summary and check evidence separately.

Only the final response counts: one JSON object, bare or JSON-fenced, with `status` (`complete`, `continue` or `blocked`), string `summary` and a nonblank string `blocker` if blocked. Malformed or blocked reports stop without checking. Otherwise only the caller runs the fixed check, if supplied, once after each worker exits, with no preflight.

| Loop outcome | Evidence |
| --- | --- |
| `check_passed` | `complete` and the named check exited zero on that pass. Only that check passed. |
| `worker_reported_complete` | `complete` **without an executable check**. Review the edits yourself. |
| `limit_reached` | No attempts remain. An ordinary nonzero check or `continue` (even with exit zero) would otherwise start another pass. |
| `blocked` | The worker explicitly reported `blocked` and named a missing prerequisite or decision. |
| `failed` | A setup, launch, execution or protocol error, timeout or output cap stopped the run. |
| `cancelled` | The caller stopped the run. No further check or pass starts. |

A nonzero check exit with a message like `Invalid API key` is evidence for the next available repair pass, not proof of missing credentials.

Look for the selected model, attempts, summary and any blocker or diagnostic. The latest `check` includes `command`, not its arguments, and may include `code` and `diagnostic`. Name the full check from the original call (e.g. `node --test tests/parser.test.mjs`). Evidence may predate a failure or blocker. Redaction is best effort: it targets patterns such as private key blocks and authentication headers, not ordinary assignments like `token = lexer.next()`. Keep secrets out of inputs (including check arguments) and output.

## Boundaries and recovery

- **One writer.** Each `--no-session` worker inherits the same canonical working directory, agent directory, environment and applicable context. No alternate `cwd` or resumable loop. Wait before assigning another writer: the overlap guard covers one extension instance only. Failure, cancellation and unloading don't undo edits.
- **Tools, not a sandbox.** Inspection selects `read`, `grep`, `find`, `ls`; loops add `edit`, `write`, `bash`. Neither gets MCP tools or resources, `codemode`, `tool_search`, `subagent` or the utilities. Trusted extensions can still run code or alter behavior. Scope doesn't confine filesystem access.
- **Parent restrictions.** A plain `--tools` allowlist overrides `defaultTools`, `--no-tools` and `--no-builtin-tools`. A modifier-only list adjusts the defaults or starts with no built-ins under either disabling flag. Missing, excluded or visibly overridden required built-ins prevent launch. Workers can use `grep`, `find` and `ls` when they're merely off by default. A removal recorded on the current session branch blocks launch until the tool is active again. The runner also detects withdrawals of tools it saw active on that branch at session start or before a worker, but can miss unrecorded changes between checks.
- **Trust.** Workers reuse established trust only for the same protected project, otherwise `--no-approve`. The runner saves no trust decisions. It rechecks directories, trust, whether protected resources exist and enabled filesystem extension entries before launch, not file contents or subsequent changes. Review changes before reloading. Context files can load without trust.
- **Configuration.** Use the Pi CLI with normal provider and policy configuration. Workers support local resource paths, discovery and context restrictions, offline mode and model scope. Missing resources, inline CLI keys, transient system prompts, unknown extension flags or nonlocal transient sources can prevent dispatch. If a `No models match pattern` warning could refer to the selected model, the runner returns `failed` even if the worker answered.
- **Finite input and output.** Worker assignments travel as JSON data. On Windows, all assignments use a temporary `@file` to avoid the command-line limit; use a private per-user temp directory because files inherit its Windows permissions. On macOS and Linux only envelopes over 64 KiB use a temporary file. The runner removes these files during cleanup. OS argument, memory and model context limits still apply. Each worker and check has a separate 16 MiB combined stdout/stderr cap; overflow fails the run. Returned assessments are shortened after 32,768 UTF-16 units, summaries and diagnostics after 2,048, check names after 256. Parent sessions can retain tool inputs and results.
- **Cancellation.** Press `Escape` to abort in Pi. Terminating the active worker or check can take time. Keep work in the foreground: detached descendants may survive.
- **System2.** This package does not activate workflows, replace `subagent` or advance gates. During an active workflow only the lead dispatches utilities. Specialists return to the lead; the extension rejects recognized specialist prompts. Workers must not delegate, widen scope, weaken acceptance criteria or ship. No outcome grants approval.

## Verify locally

From source with Node 24 and `pi` on `PATH`, run without live model calls. The tests use an offline model to exercise both tools through real Pi workers and a literal-argument executable check.

If `pi` is a Windows command shim, first set `PI_CLI_JS` for the tests to the absolute JavaScript entry of your Pi installation. For example, for a global npm install in PowerShell:

```powershell
$env:PI_CLI_JS = Join-Path (npm root -g) '@earendil-works\pi-coding-agent\dist\bundle\cli.js'
```

Then run:

```sh
npm test
node tests/load.mjs .
```

For comparison with a trusted sibling System2 checkout, run `SYSTEM2_PI_DIR=../System2/distributions/pi npm test` and `node tests/load.mjs . ../System2/distributions/pi`. Without the variable the suite skips that comparison.

**Optional live smoke (POSIX shell with `cmp`):** from the package root, use a disposable directory and configured model. Expect the first `cmp` to exit 1.

```sh
(
  pkg="$PWD"
  work=$(mktemp -d ./smoke.XXXXXX) && cd "$work" || exit 1
  printf '41\n' > answer.txt
  printf '42\n' > expected.txt
  cmp answer.txt expected.txt || test "$?" -eq 1 || exit 1
  pi -e "$pkg"
)
```

Enter these separately:

```text
/skill:consult Compare answer.txt with expected.txt. Explain the mismatch without editing.
/skill:stateless-loop Make answer.txt match expected.txt exactly. Edit only answer.txt. Check with cmp answer.txt expected.txt. At most two passes.
```

Expect `completed` and the model ID, then `check_passed`, one or two attempts and `cmp` exit 0. If available, try another family's exact `provider/model` before repair and confirm the ID. Inspect the files before discarding the smoke directory.
