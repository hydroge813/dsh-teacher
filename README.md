# dsh-teacher

A mastery-learning tutor bundle for [DeepSeek Harness](https://github.com/deepseek-ai/deepseek-harness).

Chat agents default to finishing: one reply, a whole chapter, then "understood?". This bundle
makes the opposite behaviour the only allowed one. It injects a non-negotiable teaching
protocol into every model request and registers four host tools that keep the teaching state
on disk, so the agent cannot declare mastery without evidence.

[中文说明](README.zh.md)

## What you get

| Piece | Effect |
| --- | --- |
| `teacher-protocol` prompt section | One smallest point per turn; a quiz after every point; a source or an explicit self-contained flag on every question; no progress below the threshold; a three-step hint ladder; `TODO(你)` practice. |
| `teacher_brief` | Commits today's verifiable output before teaching. Without it the agent refuses to start. |
| `teacher_quiz` | `plan` records a sourced question; `record` scores it against a threshold and demotes the point to `review` on failure. A new question is refused while one is still pending. |
| `teacher_course` | Ledger of `learning` / `review` / `passed`; `passed` is rejected without `evidence`, `list` returns the next point to teach. |
| `teacher_notes` | Appends notes to `.dsh-teacher/notes/<point>.md` as durable evidence. |

Everything the agent learns about you is plain files inside your workspace:

```
.dsh-teacher/
  state.json        # briefs by date, per-point status, quiz attempts
  notes/<point>.md  # appended notes
```

No network calls, no dependencies, no build step, no credentials.

## Install

Requires DSH `0.2.x`. Nothing to build — the plugin is plain ESM, so git installs need no
`prepare`-script approval.

Straight from GitHub (`github:owner/repo`, a clone URL, or a full repository URL all work):

```bash
dsh plugin --profile <profile> add github:hydroge813/dsh-teacher
dsh plugin --profile <profile> add https://github.com/hydroge813/dsh-teacher
```

Pin a release by appending `#v0.2.1`.

From a local checkout — the path must be absolute, a relative one is refused:

```bash
git clone https://github.com/hydroge813/dsh-teacher
dsh plugin --profile <profile> add "$PWD/dsh-teacher"
```

In the desktop app the same specs go into **Settings → Plugins → Install**, or into
`plugin_manager` with `action: "install_bundle"` and `target: "github:hydroge813/dsh-teacher"`.

Then restart the DSH app (desktop: quit and reopen; `dsh web`: restart the server) and check that
the four `teacher_*` tools are listed and the **教师模式** button appears in the composer.

To uninstall: `dsh plugin --profile <profile> remove dsh-teacher`.

## Usage

Start with what you want to be able to do:

> 今天想搞懂为什么 lim(x→0) sin x/x = 1

The agent calls `teacher_brief(set, ...)` to pin down today's output, teaches exactly one
smallest point, then calls `teacher_quiz(plan, ...)` with a question. You answer, it calls
`teacher_quiz(record, score, ...)`. Below the threshold it has to re-teach the same point a
different way and quiz again — the protocol and the tool state both refuse to advance.

The gates are enforced by the tools, not just by prompt text:

- no brief for today → `teacher_brief(get)` says the session may not start;
- question without `source` and without `self_contained: true` → rejected;
- `score` below the threshold → the point becomes `review` and cannot be marked `passed`;
- `teacher_course` `passed` without `evidence` → rejected.

Progress view: ask "看下我的进度" — the agent calls `teacher_course(list)`.

## Teacher mode toggle

The desktop app shows a **教师模式** button at the left end of the message box (composer).
Click it to switch the whole teaching protocol off and back on for the current session:

- **on** (default): the protocol is injected into every request and the four `teacher_*` tools accept calls;
- **off**: the protocol section is dropped from the system prompt and the tools refuse with
  "教师模式已关闭…", so the agent behaves like a plain assistant again.

The same switch is available from any client as a command:

```text
/teacher status   # → 教师模式：开启 / 关闭
/teacher on
/teacher off
```

State is per session (keyed by the session id) and lives in memory: it resets to **on** when
DSH restarts. The button calls the host command, so both entry points share one switch.

The client half ships as a prebuilt `client.js` next to the host entry (`exports["./client"]`,
`dsh.client: { platform: "web" }`), so it needs no bundling. The first install needs a full
restart of the DSH app to pick the client half up; web-only hosts ignore it.

## State format

```json
{
  "version": 1,
  "brief": {
    "2026-12-12": { "output": "能手算 3 道洛必达极限并写出条件检查", "setAt": "..." }
  },
  "points": {
    "洛必达": {
      "title": "洛必达",
      "status": "passed",
      "evidence": ".dsh-teacher/notes/洛必达.md",
      "updatedAt": "...",
      "quiz": [
        { "status": "failed", "score": 0.5, "threshold": 0.8, "question": "..." },
        { "status": "passed", "score": 0.95, "threshold": 0.8, "question": "..." }
      ]
    }
  }
}
```

Writes are atomic (`state.json.tmp` + rename). Unreadable or missing state is treated as empty,
so a truncated file degrades to "no progress yet" instead of crashing a session.

## Customising

- **Teaching rules** — edit `TEACHER_PROTOCOL` in `index.js`; tools stay the same.
- **Pass threshold** — pass `threshold` to `teacher_quiz(plan)`; default `0.8`.
- **Note language/style** — the agent writes the note body; only the file location is fixed.

Configurable thresholds and a per-learner state directory are candidates for `0.2.0`;
`0.1.0` keeps a single workspace-scoped ledger.

## Development

```bash
npm test        # node --test, requires Node >= 22
```

The suite mounts the plugin against a fake Cordis host (captures `systemPrompt.section`,
`tools.register` and `workingDirectory.ensure`) and drives every tool, including the rejection
paths and the on-disk artefacts. `index.js` has no `@deepseek-ai/*` imports, so the tests need
no DSH install.

```
dsh-teacher/
  index.js              # cordis plugin: prompt section + four tools
  cordis.patch.yml      # bundle patch that inserts the plugin row
  package.json          # dsh.bundle.patch, locale/icon exports, engines.dsh
  locale/{en,zh}.json   # plugin card title/description
  icon.svg
  test/plugin.test.mjs  # fake-host integration tests
```

## Compatibility

Built and tested against DSH `0.2.2`. The batch of APIs used (`systemPrompt.section`,
`tools.register`, `workingDirectory.ensure`, `ctx.effect`) is the stable extension surface;
`engines.dsh` is `>=0.2.0-0 <0.3.0`.

## Limitations

- The **model** writes the questions. The tool enforces sources, thresholds and state; it
  cannot judge whether the question is any good.
- `score` is self-reported by the model in `teacher_quiz(record)`. This is a discipline
  scaffold, not an independent grader.
- State is per workspace, not per person: two learners sharing a workspace share the ledger.
- Note files are append-only markdown; re-teaching the same point grows the same file.

## License

MIT
