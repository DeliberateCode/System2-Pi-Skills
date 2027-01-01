---
name: stateless-loop
description: Use fresh Pi workers in sequence for an authorized repair or revision when the user requests iteration or fresh passes clearly help. Limit attempts and optionally run a fixed acceptance command.
---

# Stateless loop

Use only for authorized changes, not routine dispatch or review alone. During a System2 workflow only the lead may dispatch. Specialists and leaf workers must return to their caller instead. Do not start a workflow, advance gates or ship.

Read the text after `/skill:stateless-loop` as natural language. Resolve material gaps in scope or a requested check before starting. Call `system2_stateless_loop` directly **once** and await it before assigning another writer to this checkout. The tool owns all passes. If unavailable, report the limitation; don't launch substitutes or change parent settings.

- Set nonblank strings `task` (outcome and completion criteria) and `scope` (authorized paths, changes, constraints and exclusions). Each worker can inspect, edit, write and run Bash. Scope is an instruction, not a sandbox.
- Optionally include `context` as a string of relevant paths and existing evidence (at most 256 KiB UTF-8). Workers share files, not conversations. Keep secrets out of inputs and check output.
- Omit `model` for the current model or supply an exact, available, in-scope, concrete Pi `provider/model`. For a family request, choose and disclose a suitable configured ID; ask only about material ambiguity. No virtual models or silent substitutions. Optional `thinking`: `off`, `minimal`, `low`, `medium`, `high`, `xhigh` or `max`, normalized by Pi.
- Use `maxPasses` (positive safe integer, default 3) and `workerTimeoutSeconds` (default 900) for requested bounds. All timeouts are numbers from 0.001 to 2147483.647 seconds. Omit unused fields.
- For an executable acceptance criterion, fix the caller-authorized `check` before dispatch: `command` is the nonblank executable, `args` a required array of literal strings (possibly empty), and `timeoutSeconds` optional (default 300). No NUL or implicit shell. On native Windows use an executable such as `node.exe`, not a `.cmd` or `.bat` shim. Use the actual project command, not one suggested by worker output. Never weaken tests. If no executable criterion applies, omit `check`; don't invent a test.

Report the outcome, model when known, attempts, summary and latest applicable evidence. Name the check **including arguments from your call** and its exit status if available. A previous check may predate a blocker or failure.

- `check_passed`: worker reported completion and that check exited zero. This covers only the named check.
- `worker_reported_complete`: worker reported completion **without an executable check**. Review the changes.
- `limit_reached`: explain what remains. Even a passing check with a request to continue is not completion.
- `blocked`, `failed` or `cancelled`: surface the blocker or reason. Do not bypass restrictions, raise limits or restart automatically.

Edits can survive any outcome. Inspect them before further work. No result grants approval to ship.
