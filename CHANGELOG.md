# Changelog

## [0.2.0]

### Removed

- Retired `/skill:deliberate-inquiry` and `system2_inquiry` from this package as deliberate inquiry graduates into System2 Core `1.7.1`, so only one package supplies them. Update Core to `1.7.1` first: with Core `1.7.0` or older, inquiry is unavailable until you do.

### Changed

- In eligible Orca bot chats, `/skill:consult` asks before sending the question and supplied evidence to a tool-free reviewer. This mode does not run Pi agent request hooks. Ordinary Pi consultations retain checkout inspection, and `/skill:stateless-loop` is unchanged.

## [0.1.0]

### Added

- `/skill:deliberate-inquiry` challenges assumptions, investigates available evidence, preserves owner authority and returns substantive recommendations as an advisory Inquiry Brief.
- `system2_inquiry` keeps one tool-free interviewer across inquiry rounds on the current model. Interviews stay in memory by default, can use explicitly authorized native session storage and resume only from the original parent branch.

### Changed

- Deliberate inquiry now carries settled decisions into a concise assignment, asks the primary to investigate material gaps before escalating unresolved facts or reserved choices, and keeps comparative advice visibly advisory.
- `consult` and `stateless-loop` honor Pi's effective tool selection without bypassing explicit exclusions or live withdrawals. Checked workers receive the fixed command and literal ordered arguments as context while the caller retains execution.

### Fixed

- Worker summaries and diagnostics preserve ordinary code explanations and type annotations while retaining targeted credential redaction.
- Stateless loops treat ambiguous nonzero check results as repair evidence for the next available pass, while launch failures, blockers, cancellation, timeouts and output caps still stop the run.

## [0.0.1]

### Added

- `/skill:consult` asks a fresh Pi worker for a second opinion using only `read`, `grep`, `find` and `ls`.
- `/skill:stateless-loop` runs bounded, sequential passes in the same working tree. It distinguishes a passing acceptance check (`check_passed`) from completion reported without a check (`worker_reported_complete`).
- Both skills let you choose an exact Pi `provider/model` per invocation or inherit the current model. The selection stays fixed across loop passes without changing the parent session.
- Both utilities support cancellation, execution deadlines and bounded output. They work independently or alongside System2.
