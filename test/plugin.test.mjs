// Tests the plugin against a fake Cordis host: no DSH install required.
// Run with: npm test   (node --test test/)
import assert from 'node:assert/strict'
import { mkdtemp, readFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { after, test } from 'node:test'
import { fileURLToPath, pathToFileURL } from 'node:url'

const repoRoot = join(dirname(fileURLToPath(import.meta.url)), '..')
const plugin = await import(pathToFileURL(join(repoRoot, 'index.js')).href)
const workspace = await mkdtemp(join(tmpdir(), 'dsh-teacher-test-'))

const sections = []
const tools = new Map()
const commands = new Map()
const disposers = []

const ctx = {
  effect(fn) {
    const dispose = fn()
    if (typeof dispose === 'function') disposers.push(dispose)
  },
  systemPrompt: {
    section(section) {
      sections.push(section)
      return () => {}
    },
  },
  tools: {
    register(definition) {
      assert.ok(!tools.has(definition.name), `duplicate tool ${definition.name}`)
      tools.set(definition.name, definition)
      return () => tools.delete(definition.name)
    },
  },
  commands: {
    register(definition) {
      commands.set(definition.name, definition)
      return () => commands.delete(definition.name)
    },
  },
  workingDirectory: {
    ensure: async () => workspace,
  },
}

plugin.apply(ctx)

const exec = { agent: { id: 'session-test' } }
const call = (name, args) => tools.get(name).execute(args, exec)
const runTeacher = (rawInput) =>
  commands.get('teacher').handler({ agent: exec.agent, rawInput, commandId: 'cmd-1', attachments: [], signal: new AbortController().signal })
const promptText = (agent) => {
  const section = sections.find((entry) => entry.name === 'teacher-protocol')
  return typeof section.text === 'function' ? section.text({ agent }) : section.text
}

after(() => rm(workspace, { recursive: true, force: true }))

test('exports a cordis plugin that injects the services it uses', () => {
  assert.equal(plugin.name, 'dsh-teacher')
  assert.deepEqual(plugin.inject, ['systemPrompt', 'tools', 'workingDirectory', 'commands'])
  assert.equal(typeof plugin.apply, 'function')
})

test('registers one ordered prompt section, one command and four tools', () => {
  assert.equal(sections.length, 1)
  assert.equal(sections[0].name, 'teacher-protocol')
  assert.ok(sections[0].order < 100)
  assert.ok(promptText(exec.agent).includes('一次只教一个最小知识点'))
  assert.deepEqual([...commands.keys()], ['teacher'])
  assert.deepEqual([...tools.keys()].sort(), [
    'teacher_brief',
    'teacher_course',
    'teacher_notes',
    'teacher_quiz',
  ])
})

test('teacher mode defaults to on and reports status through the command', () => {
  assert.equal(promptText(exec.agent).length > 0, true)
  assert.deepEqual(runTeacher('status'), { kind: 'success', text: 'on' })
})

test('turning teacher mode off empties the protocol and suspends the tools', async () => {
  assert.deepEqual(runTeacher('off'), { kind: 'success', text: 'off' })
  assert.equal(promptText(exec.agent), '')
  assert.deepEqual(runTeacher('status'), { kind: 'success', text: 'off' })
  await assert.rejects(call('teacher_brief', { action: 'get' }), /教师模式已关闭/)
  await assert.rejects(
    call('teacher_quiz', { action: 'plan', knowledge_point: 'x', question: 'q', self_contained: true }),
    /教师模式已关闭/,
  )

  // Another conversation keeps its own switch on.
  assert.equal(promptText({ id: 'other-session' }).length > 0, true)

  assert.deepEqual(runTeacher('on'), { kind: 'success', text: 'on' })
  assert.ok(promptText(exec.agent).includes('掌握式推进'))
})

test('the teacher command rejects unknown arguments', () => {
  assert.equal(runTeacher('maybe').kind, 'error')
  assert.match(runTeacher('maybe').text, /用法/)
})

test('teacher_brief gates the session until today output is defined', async () => {
  const gated = await call('teacher_brief', { action: 'get' })
  assert.match(gated, /尚未定义产出/)

  const set = await call('teacher_brief', { action: 'set', output: '能手算 3 道洛必达极限并写出条件检查' })
  assert.match(set, /已落盘/)

  const read = await call('teacher_brief', { action: 'get' })
  assert.match(read, /能手算 3 道洛必达极限并写出条件检查/)
})

test('teacher_quiz refuses unsourced questions and stacked pending questions', async () => {
  await assert.rejects(
    call('teacher_quiz', { action: 'plan', knowledge_point: '洛必达', question: '求 lim x->0 sin x/x' }),
    /出题必须带来源/,
  )

  const planned = await call('teacher_quiz', {
    action: 'plan',
    knowledge_point: '洛必达',
    question_type: '计算题',
    question: '求 lim x->0 sin x / x 并说明条件',
    self_contained: true,
    threshold: 0.8,
  })
  assert.match(planned, /已记录题目/)

  await assert.rejects(
    call('teacher_quiz', { action: 'plan', knowledge_point: '洛必达', question: '另一题', self_contained: true }),
    /还有一道待判分的题/,
  )
})

test('a failed quiz demotes the point to review and blocks progress', async () => {
  const failed = await call('teacher_quiz', { action: 'record', knowledge_point: '洛必达', score: 0.5 })
  assert.match(failed, /未通过/)
  assert.match(failed, /review/)

  const ledger = await call('teacher_course', { action: 'list' })
  assert.match(ledger, /\[review\] 洛必达/)
})

test('a passed retake marks the point passed', async () => {
  await call('teacher_quiz', {
    action: 'plan',
    knowledge_point: '洛必达',
    question: '换讲法后重考：为什么 lim sin x/x = 1',
    self_contained: true,
  })
  const passed = await call('teacher_quiz', { action: 'record', knowledge_point: '洛必达', score: 0.95 })
  assert.match(passed, /通过/)
})

test('teacher_course rejects passed without evidence', async () => {
  await assert.rejects(
    call('teacher_course', { action: 'mark', point: '洛必达', status: 'passed' }),
    /必须附 evidence/,
  )
})

test('teacher_notes persists evidence and the ledger records it', async () => {
  const saved = await call('teacher_notes', {
    knowledge_point: '洛必达',
    title: '条件检查',
    text: '- 0/0 型才可用\n- 求导后极限存在是前提',
  })
  assert.match(saved, /笔记已落盘/)

  const noteFile = join(workspace, '.dsh-teacher', 'notes', '洛必达.md')
  const note = await readFile(noteFile, 'utf8')
  assert.match(note, /# 洛必达/)
  assert.match(note, /求导后极限存在是前提/)

  const marked = await call('teacher_course', {
    action: 'mark',
    point: '洛必达',
    status: 'passed',
    evidence: noteFile,
  })
  assert.match(marked, /passed/)

  const ledger = await call('teacher_course', { action: 'list' })
  assert.match(ledger, /1\/1 已掌握/)
})

test('state.json keeps the quiz history across calls', async () => {
  const state = JSON.parse(await readFile(join(workspace, '.dsh-teacher', 'state.json'), 'utf8'))
  assert.deepEqual(Object.keys(state.brief).length, 1)
  assert.equal(state.points['洛必达'].status, 'passed')
  assert.deepEqual(state.points['洛必达'].quiz.map((q) => q.status), ['failed', 'passed'])
})

test('the client half parses as a browser client module', async () => {
  const source = await readFile(join(repoRoot, 'client.js'), 'utf8')
  assert.match(source, /window\.__ModuleLoader__\.load\(/)
  assert.match(source, /id: 'dsh-teacher'/)
  assert.match(source, /conversation\.input\.left/)
  assert.match(source, /\/teacher status/)
  // The bundle is plain browser script; it must not use ESM syntax.
  assert.equal(/^\s*(import|export)\s/m.test(source), false)
})

test('unloading the plugin removes every registered tool and the command', () => {
  for (const dispose of disposers) dispose()
  assert.equal(tools.size, 0)
  assert.equal(commands.size, 0)
})
