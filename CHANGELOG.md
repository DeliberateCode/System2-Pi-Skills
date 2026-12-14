# Changelog

## [0.0.1]

### Added

- `/skill:consult` asks a fresh Pi worker for a second opinion using only `read`, `grep`, `find` and `ls`.
- `/skill:stateless-loop` runs bounded, sequential passes in the same working tree. It distinguishes a passing acceptance check (`check_passed`) from completion reported without a check (`worker_reported_complete`).
- Both skills let you choose an exact Pi `provider/model` per invocation or inherit the current model. The selection stays fixed across loop passes without changing the parent session.
- Both utilities support cancellation, execution deadlines and bounded output. They work independently or alongside System2.
