# Contributing

## Setup

No install step: the plugin and its tests run on Node 22+ with zero dependencies.

```bash
npm test
```

## Ground rules

- Keep the plugin host-only and dependency-free. `index.js` must not import
  `@deepseek-ai/*` or any third-party package — it talks to the harness through the Cordis
  context it is mounted with.
- Keep writes atomic and scoped to the session workspace. Never write outside
  `<workspace>/.dsh-teacher/`.
- A new gate (refusal path) needs a test that asserts the refusal, not just the happy path.
- The teaching protocol lives in `TEACHER_PROTOCOL`. Changing tool parameters is a breaking
  change; changing prompt wording is not.

## Versioning

- Patch: prompt wording, messages, docs.
- Minor: new tool parameters or tools that do not break existing calls.
- Major: renamed/removed tools or parameters, changed state file layout.

Update `CHANGELOG.md` with every user-visible change.

## Releasing

1. Bump `version` in `package.json`, add a CHANGELOG entry.
2. `npm test`.
3. `git tag vX.Y.Z && git push --tags`.
4. Optional: `npm publish` (package is unscoped, so the name must be free on npm).
