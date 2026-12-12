# Changelog

All notable changes to this project are documented here. The format follows
[Keep a Changelog](https://keepachangelog.com/en/1.1.0/), and the project adheres to
[Semantic Versioning](https://semver.org/spec/v2.0.0.html).

## [0.1.0] - 2026-12-12

### Added

- `teacher-protocol` prompt section: one smallest point per turn, a quiz after every point,
  sourced questions, threshold-gated progress, hint ladder, `TODO(你)` practice.
- `teacher_brief` tool: daily output contract, refuses to read as "start teaching" without one.
- `teacher_quiz` tool: `plan` records a sourced question, `record` scores it and demotes the
  point to `review` on failure; refuses stacked pending questions.
- `teacher_course` tool: `learning` / `review` / `passed` ledger, `passed` requires `evidence`,
  `list` reports the next point to teach.
- `teacher_notes` tool: append-only notes under `.dsh-teacher/notes/`.
- Atomic `state.json` persistence scoped to the session workspace.
- Fake-host integration tests (`npm test`) and a GitHub Actions CI workflow (Node 22, 24).
- Plugin card metadata (`locale/en.json`, `locale/zh.json`) and an original SVG icon.
