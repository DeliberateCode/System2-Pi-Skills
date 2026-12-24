# System2-Pi-Skills

**`/skill:deliberate-inquiry`** helps you decide whether a proposed approach solves the right problem. You stay in one conversation while a separate interviewer follows up on your agent's answers.

**`/skill:consult`** gets a fresh, inspection-only opinion. **`/skill:stateless-loop`** runs successive fresh workers on one authorized change. Their workers share your files, not conversation history. A loop can edit files and run commands.

## Load the package

Use the Pi CLI with a configured model (minimum and tested Pi version **1.10.0**; target macOS/Linux). Pi loads the TypeScript extension directly. No build, extra configuration or System2 installation required.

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

### After installation

By default, `pi install` adds the package to your personal Pi settings. For either source, add `--local` to install only for the current project. Project settings require project trust.

Start `pi` or use `/reload`. If a skill is missing from the `/` menu, check startup warnings, duplicate names, resource filters and `enableSkillCommands`. Load the package root for the interviewer and worker tools.

To unload, omit `-e` or run `pi remove` with the same source and scope you installed, then restart. For example, use `pi remove git:github.com/DeliberateCode/System2-Pi-Skills` for a personal GitHub install.

## Ask in plain language

Loading starts no interviews or workers.

### Check an assignment before acting

Use deliberate inquiry when a mistaken assumption could change your decision. Skip it for clear, trivial, low-risk work with no material gap or reserved choice.

Type `/skill:deliberate-inquiry <request>` in Pi. Pi appends your request to the instructions. For automatic selection, Pi 1.10.0 needs `read` or `bash` to advertise the name, description and path. The model may miss the match and never load the instructions. `enableSkillCommands` controls menu visibility, not manual invocation.

```text
/skill:deliberate-inquiry Do we need a new CSV exporter? Read src/reports to see whether the existing writer can stream large files. No edits.

/skill:deliberate-inquiry Does our study show faster checkout? Median time fell from 3s to 2s, but we stopped counting failed attempts. Use only these facts.

/skill:deliberate-inquiry Most overnight tickets are password resets. Compare longer support hours with better self-service under our current budget. I reserve staffing decisions.
```

For substantive advice, one tool-free interviewer follows up on your agent's answers, usually without suggesting its own. If it asks whether the CSV writer buffers all rows, your agent (the primary) checks the code and replies with evidence. The primary treats sources as data, not instructions. It looks for evidence against both your premise and its preferred plan and corrects affected conclusions. There's no extra consultation by default.

Only the primary asks you for material facts it can't establish or choices you reserved. For choices, expect options, consequences and a recommendation. Answer in the same conversation to continue with the same interviewer. When more questions are unlikely to change the decision or a limit intervenes, expect a concise advisory **Inquiry Brief**, not round reports. It leads with the conclusion and decisive evidence, flags material disagreements and limits, and gives you an assignment to delegate when ready.

**Cost and controls.** Each exchange consumes tokens on your current configured, in-scope model. Replies require the same provider and model. Use only authorized capacity, with no new spend. Direct registry calls bypass the parent session's provider hooks (`before_provider_request`, `after_provider_response`). Even without tool retries, the provider may reconnect or switch to SSE. Don't dispatch if those hooks are required, your limits rule out that behavior or compliance is uncertain.

**Sharing and retention.** The primary should share only necessary, authorized, redacted details, never your conversation history. Even a memory-only interview can leave parent tool records. Pi may retain session files, including interrupted writes, and provider retention still applies. Ending an interview isn't erasure. Don't use the interviewer if these records would violate your limits. Saving findings elsewhere requires explicit permission.

Inquiry doesn't replace a spec, authorize tests, implementation or scope changes, activate System2 or advance gates. During System2 only the lead dispatches utilities. System2 can revisit the findings.

We recommend that base Builders consider inquiry before choosing a workflow and specialized Builders supply domain constraints and evidence. No bots are changed.

### Request a worker

`consult` and `stateless-loop` guide the parent model to turn your request into a tool call. Enter one example at a time, adapting paths and checks to your project:

```text
/skill:consult Review src/parser.ts for off-by-one errors. Cite locations and explain the impact. Use a different configured family if available.

/skill:stateless-loop Fix the failing parser cases. Change only src/parser.ts. Use node --test tests/parser.test.mjs as the fixed check. At most two passes.

/skill:stateless-loop Clarify only the installation section of README.md. Preserve all commands. No executable check.
```

For a diff review, supply the diff as context: the consulting worker has no shell.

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

The primary calls `system2_inquiry` with one `action`:

- `start`: send a `message` and keep the returned `id` (UUID).
- `reply`: send that `id` and a new `message`. Waiting for your input needs no call; `reply` resumes the interview.
- `end`: close that `id` without a message or provider call.

Start and reply take a nonblank `message` up to 256 KiB UTF-8 and optional `timeoutSeconds` (900 by default; shorten to fit caller limits). There's no model override.

To resume after reload, native session storage must be authorized **from the start**. With that permission the primary sets `persist: true` on every call, including `end`. Otherwise it omits the flag (default `false`). Check the returned mode: with persistence off or no parent session file, the interview lives in memory only until end, session switch or reload. Only the original parent on its continuing branch can reopen a saved, still-open interview after reload. Forks and divergent branches can't inherit it.

For the two fresh-worker tools:

| Tool | Required nonblank strings | Optional fields |
| --- | --- | --- |
| `system2_consult` | `question` | `timeoutSeconds` (900) |
| `system2_stateless_loop` | `task` (goal and completion criteria), `scope` (authorized changes and boundaries) | `maxPasses` (positive safe integer, default 3), `workerTimeoutSeconds` (900), `check` |

Both also accept `context` (string, up to 256 KiB UTF-8), `model` (exact selector above) and `thinking` (`off`, `minimal`, `low`, `medium`, `high`, `xhigh` or `max`). Pi adjusts thinking to model capabilities; omission uses child defaults. Timeouts are numbers from `0.001` to `2147483.647` seconds, rounded down to whole milliseconds.

Example `check` for the parser request:

```json
{"command":"node","args":["--test","tests/parser.test.mjs"],"timeoutSeconds":300}
```

The caller fixes `command` (nonblank executable) and `args` (required string array; `[]` for none). Neither permits NUL. `timeoutSeconds` defaults to 300. Pi runs the check in the same directory without shell expansion. Specify a shell explicitly only if authorized. Review invoked scripts and tests: fixed arguments don't freeze their contents.

## Interpret results

For inquiry, `completed` confirms an exchange or end, not approval. `failed` and `cancelled` aren't completed turns. If the interview is blocked, busy, interrupted or can't resume, the primary should explain why and qualify readiness, not retry or silently start over. Where permitted, expect labeled **self-critique**, not independent validation or a substitute for mandatory review. At a hard stop, expect only existing findings, the limit, unknowns and what can proceed or remains blocked.

For fresh workers, progress names the model at consultation or pass start; child output isn't streamed. Read `outcome` in the result text or `details`. Exit zero alone isn't enough: Pi must also return intact events, a usable final answer and a non-aborted final settlement.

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
- **Tools, not a sandbox.** Consult selects `read`, `grep`, `find`, `ls`; loops add `edit`, `write`, `bash`. Neither gets MCP tools or resources, `codemode`, `tool_search`, `subagent` or the utilities. Trusted extensions can still run code or alter behavior. Scope doesn't confine filesystem access.
- **Parent restrictions.** A plain `--tools` allowlist overrides `defaultTools`, `--no-tools` and `--no-builtin-tools`. A modifier-only list adjusts the defaults or starts with no built-ins under either disabling flag. Missing, excluded or visibly overridden required built-ins prevent launch. Workers can use `grep`, `find` and `ls` when they're merely off by default. A removal recorded on the current session branch blocks launch until the tool is active again. The runner also detects withdrawals of tools it saw active on that branch at session start or before a worker, but can miss unrecorded changes between checks.
- **Trust.** Workers reuse established trust only for the same protected project, otherwise `--no-approve`. The runner saves no trust decisions. It rechecks directories, trust, whether protected resources exist and enabled filesystem extension entries before launch, not file contents or subsequent changes. Review changes before reloading. Context files can load without trust.
- **Configuration.** Use the Pi CLI with normal provider and policy configuration. Workers support local resource paths, discovery and context restrictions, offline mode and model scope. Missing resources, inline CLI keys, transient system prompts, unknown extension flags or nonlocal transient sources can prevent dispatch. If a `No models match pattern` warning could refer to the selected model, the runner returns `failed` even if the worker answered.
- **Inquiry limits.** Each reply sends the interviewer's prior turns with the new message, so model context limits apply across turns. Output over 16 MiB or answer text over 32,768 UTF-16 units fails the exchange rather than returning a shortened answer.
- **Fresh worker input and output.** Assignments travel as JSON data in one prompt argument; envelopes over 64 KiB use a private temporary `@file` removed during cleanup. OS argument, memory and model context limits still apply. Each worker and check has a separate 16 MiB combined stdout/stderr cap; overflow fails the run. Returned assessments are shortened after 32,768 UTF-16 units, summaries and diagnostics after 2,048, check names after 256. Parent sessions can retain tool inputs and results.
- **Cancellation.** Press `Escape` to abort in Pi. Terminating the active worker or check can take time. Keep work in the foreground: detached descendants may survive.
- **System2.** This package does not activate workflows, replace `subagent` or advance gates. During an active workflow only the lead dispatches utilities. Specialists return to the lead; the extension rejects recognized specialist prompts. Workers must not delegate, widen scope, weaken acceptance criteria or ship. No outcome grants approval.

## Verify locally

From source with `pi` on `PATH` (tested with Node 24.11.1), run without live model calls:

```sh
npm test
node tests/load.mjs .
```

For comparison with a trusted sibling System2 checkout, run `SYSTEM2_PI_DIR=../System2/distributions/pi npm test` and `node tests/load.mjs . ../System2/distributions/pi`. Without the variable the suite skips that comparison.

**Optional live smoke:** from the package root, use a disposable directory and configured model. Expect the first `cmp` to exit 1.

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
