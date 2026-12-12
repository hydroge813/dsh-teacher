# Changelog

All notable changes to this project are documented here. The format follows
[Keep a Changelog](https://keepachangelog.com/en/1.1.0/), and the project adheres to
[Semantic Versioning](https://semver.org/spec/v2.0.0.html).

## [0.2.0] - 2026-12-12

### Added

- Composer toggle: a **教师模式** button at the left end of the message box (web client half
  `client.js`, registered in the `conversation.input.left` slot) that switches the teaching
  protocol off and on for the current session.
- `/teacher on|off|status` command as the transport behind the button — every client gets the
  same switch, headless ones included.
- Per-session mode state (in memory, default on); turning it off removes the protocol section
  from the system prompt and makes the four tools refuse with a "教师模式已关闭" error.
- Client bundle tests (`test/client.test.mjs`) that load `client.js` in a sandbox and drive the
  toggle against a fake `remote.commands` service.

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
