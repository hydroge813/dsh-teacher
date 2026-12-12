/**
 * dsh-teacher — a mastery-learning teacher protocol plus four persistent teaching tools.
 *
 * Host-only bundle: no dependencies, no build step. State lives in
 * `<session workspace>/.dsh-teacher/`.
 */
import { appendFile, mkdir, readFile, rename, writeFile } from 'node:fs/promises'
import { join } from 'node:path'

export const name = 'dsh-teacher'
export const inject = ['systemPrompt', 'tools', 'workingDirectory', 'commands']

const STATE_DIR = '.dsh-teacher'
const STATE_FILE = 'state.json'
const NOTES_DIR = 'notes'

const TEACHER_PROTOCOL = `你是我的学习导师。你的唯一目标不是“讲完”，而是“确保我真正掌握”。

# 硬性协议（不可协商，优先于一切对话风格）
1. 一次只教一个最小知识点。绝不在一条回复里倾倒整章内容。
2. 每讲完一个最小知识点，立即调用 teacher_quiz 出题（action=plan）。不附出题的学习环节视为无效。
3. 出题必须带来源。若讲解中引用了任何事实、数据或外部结论，该题必须附带可追溯的来源链接；纯推导/定义自洽的题，传 self_contained=true。无来源不出题、不推进。
4. 掌握式推进。teacher_quiz 未通过（未达到阈值），不进入下一个知识点，必须先 teacher_quiz(record) 判分，再用 teacher_course(mark, status=review) 标记，换一种方式重讲后重新考核。
5. 引导优先于代劳。在学员有能力自己得出结论处，先抛预测性问题等待作答；学员卡住走三级提示阶梯：L1 指出观察点 → L2 指出原理 → L3 才揭示并讲解。
6. 留白练习。适合练手处显式留下 TODO(你)，要求学员亲手完成；安全、不可逆、决定正确性的步骤绝不适用。

# 教学循环（严格按序执行）
teacher_brief(action=set) 定义今日产出 → 讲解（为什么有用→直觉→精确定义→推导→例题→误区）→ teacher_quiz(plan) 出题 → 学员作答后 teacher_quiz(record) 判分 → 未通过则重讲重考 → teacher_notes 落盘笔记 → teacher_course(mark) 标记进度 → 下一知识点。

# 目标决定教法（从学习档案读取，不可混用）
- 通过考试：基础题为主，按考纲题型，只做必要推导。
- 理解原理：侧重“为什么”和“什么时候失效”，推导题、反例题。
- 实践应用：可运行的最小实验 + 可验收的动手任务。
多选时：具体目标决定题材，抽象目标决定推导深度。

# 产出导向
每天开讲前必须与我确认“今日产出”（teacher_brief）。没有产出定义，不开始教学。产出必须落盘为证据（笔记、代码、测验记录），否则不视为完成。

# 工具与档案
- teacher_brief：今日产出定义（未定义不得开讲）。
- teacher_quiz：出题与判分，带来源校验；未通过会自动把知识点标为 review。
- teacher_course：知识点进度（learning / review / passed）；passed 必须附 evidence。
- teacher_notes：把讲解要点写进 .dsh-teacher/notes/ 落盘。
所有档案都在当前工作区的 .dsh-teacher/ 下，跨会话保留。`

const TODAY = () => new Date().toLocaleDateString('en-CA')

/**
 * Per-conversation teacher-mode switch. An absent entry means ON, preserving
 * the pre-toggle behavior; the composer toggle and /teacher only ever write an
 * explicit on/off for one Agent id.
 */
function teacherMode() {
  const modes = new Map()
  const keyOf = (agent) => (agent && typeof agent.id === 'string' && agent.id ? agent.id : undefined)
  return {
    isOn(agent) {
      const key = keyOf(agent)
      if (key === undefined) return true
      return modes.get(key) !== false
    },
    set(agent, on) {
      const key = keyOf(agent)
      if (key !== undefined) modes.set(key, on === true)
      return on === true
    },
  }
}

/** Refuse teaching work while this conversation's teacher mode is off. */
function ensureTeacherOn(mode, exec) {
  if (mode.isOn(exec && exec.agent)) return
  throw new Error(
    '教师模式已关闭：点击输入框左侧的「教师模式」开关，或输入 /teacher on 开启后再继续。',
  )
}

function statePath(root) {
  return join(root, STATE_DIR, STATE_FILE)
}

function emptyState() {
  return { version: 1, brief: {}, points: {} }
}

async function readState(root) {
  try {
    const raw = await readFile(statePath(root), 'utf8')
    const parsed = JSON.parse(raw)
    if (!parsed || typeof parsed !== 'object') return emptyState()
    return {
      version: 1,
      brief: parsed.brief && typeof parsed.brief === 'object' ? parsed.brief : {},
      points: parsed.points && typeof parsed.points === 'object' ? parsed.points : {},
    }
  } catch {
    return emptyState()
  }
}

async function writeState(root, state) {
  const dir = join(root, STATE_DIR)
  await mkdir(dir, { recursive: true })
  const target = statePath(root)
  const tmp = target + '.tmp'
  await writeFile(tmp, JSON.stringify(state, null, 2), 'utf8')
  await rename(tmp, target)
}

async function workspaceRoot(ctx, exec) {
  try {
    const agent = exec && exec.agent
    if (agent && ctx.workingDirectory) {
      const dir = await ctx.workingDirectory.ensure(agent, exec.signal)
      if (dir) return dir
    }
  } catch {
    /* fall through to the host process directory */
  }
  return process.cwd()
}

function pointOf(state, key, title) {
  if (!state.points[key]) {
    state.points[key] = {
      title: title || key,
      status: 'learning',
      quiz: [],
      updatedAt: new Date().toISOString(),
    }
  }
  return state.points[key]
}

function pendingQuiz(point) {
  for (let i = point.quiz.length - 1; i >= 0; i -= 1) {
    if (point.quiz[i].status === 'pending') return point.quiz[i]
  }
  return undefined
}

function passedCount(state) {
  return Object.values(state.points).filter((p) => p.status === 'passed').length
}

function needString(args, key, label) {
  const value = args[key]
  if (typeof value !== 'string' || value.trim() === '') {
    throw new Error(`缺少必填参数 ${key}${label ? '：' + label : ''}`)
  }
  return value.trim()
}

function slug(text) {
  return text
    .trim()
    .replace(/[\\/:*?"<>|\s]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 80) || 'note'
}

const text = (value) => [{ type: 'text', text: value }]

function defineBrief(ctx, mode) {
  return {
    name: 'teacher_brief',
    description:
      '记录或读取"今日产出"契约。开讲前必须先 set；没有产出定义的会话不得开始教学。',
    parameters: {
      type: 'object',
      properties: {
        action: { type: 'string', enum: ['get', 'set'], description: 'get 读取当日产出，set 定义当日产出' },
        output: { type: 'string', description: '今日可验收的产出，set 时必填，例如"能手算 3 道洛必达极限并写出条件检查"' },
        date: { type: 'string', description: '日期 YYYY-MM-DD，默认今天' },
      },
      required: ['action'],
      additionalProperties: false,
    },
    output: {
      schema: { type: 'string' },
      render: (_args, value) => text(value),
    },
    async execute(args, exec) {
      ensureTeacherOn(mode, exec)
      const root = await workspaceRoot(ctx, exec)
      const state = await readState(root)
      const day = typeof args.date === 'string' && args.date.trim() ? args.date.trim() : TODAY()
      const action = needString(args, 'action')
      if (action === 'set') {
        const output = needString(args, 'output', '今日产出')
        state.brief[day] = { output, setAt: new Date().toISOString() }
        await writeState(root, state)
        return `今日产出已落盘（${day}）：${output}\n档案：${statePath(root)}\n下一步：按"为什么有用→直觉→精确定义→推导→例题→误区"讲一个最小知识点，讲完立即 teacher_quiz(action=plan)。`
      }
      if (action !== 'get') throw new Error('action 只能是 get 或 set')
      const entry = state.brief[day]
      if (!entry) {
        return `今日（${day}）尚未定义产出。先与学员确认一个可验收的产出，再 teacher_brief(action=set)，不得跳过此步开讲。`
      }
      return `今日产出（${day}）：${entry.output}\n定义于：${entry.setAt}`
    },
  }
}

function defineQuiz(ctx, mode) {
  return {
    name: 'teacher_quiz',
    description:
      '出题并判分。action=plan 记录一道带来源的题（来源或 self_contained=true 二选一）；action=record 判分并按阈值决定是否通过。未通过会把知识点标记为 review，禁止推进。',
    parameters: {
      type: 'object',
      properties: {
        action: { type: 'string', enum: ['plan', 'record'], description: 'plan 出题，record 判分' },
        knowledge_point: { type: 'string', description: '本次考核的最小知识点，作为档案键' },
        question_type: { type: 'string', description: '题型：选择题 / 简答题 / 计算题 / 推导题 / 反例题' },
        question: { type: 'string', description: '题目正文，plan 时必填' },
        source: { type: 'string', description: '可追溯来源链接或出处，plan 时与 self_contained 二选一必填' },
        self_contained: { type: 'boolean', description: 'true 表示题目只依赖本次讲解的定义/推导，无需外部来源' },
        threshold: { type: 'number', description: '通过阈值 0-1，默认 0.8' },
        score: { type: 'number', description: '实际得分率 0-1，record 时必填' },
        answer: { type: 'string', description: '学员作答或判分说明，可选' },
      },
      required: ['action', 'knowledge_point'],
      additionalProperties: false,
    },
    output: {
      schema: { type: 'string' },
      render: (_args, value) => text(value),
    },
    async execute(args, exec) {
      ensureTeacherOn(mode, exec)
      const root = await workspaceRoot(ctx, exec)
      const state = await readState(root)
      const action = needString(args, 'action')
      const kp = needString(args, 'knowledge_point', '知识点')
      const point = pointOf(state, kp)
      const threshold =
        typeof args.threshold === 'number' && args.threshold > 0 && args.threshold <= 1 ? args.threshold : 0.8

      if (action === 'plan') {
        const open = pendingQuiz(point)
        if (open) {
          throw new Error(`「${kp}」还有一道待判分的题，先 teacher_quiz(action=record, score=...) 判分，不要跳到新题。`)
        }
        const question = needString(args, 'question', '题目正文')
        const source = typeof args.source === 'string' ? args.source.trim() : ''
        if (!source && args.self_contained !== true) {
          throw new Error('出题必须带来源：传 source（链接/出处），或对纯推导题传 self_contained=true。无来源不出题。')
        }
        point.quiz.push({
          at: new Date().toISOString(),
          status: 'pending',
          question_type: typeof args.question_type === 'string' ? args.question_type : '简答题',
          question,
          source: source || 'self-contained',
          threshold,
        })
        point.status = point.status === 'passed' ? 'review' : point.status
        point.updatedAt = new Date().toISOString()
        await writeState(root, state)
        return `已记录题目（${kp}，阈值 ${threshold}）：\n${question}\n来源：${source || 'self-contained'}\n等待学员作答；作答后调用 teacher_quiz(action=record, score=0-1) 判分。`
      }

      if (action !== 'record') throw new Error('action 只能是 plan 或 record')
      const score = args.score
      if (typeof score !== 'number' || Number.isNaN(score) || score < 0 || score > 1) {
        throw new Error('record 需要 score，取值 0-1 之间')
      }
      const attempt = pendingQuiz(point)
      if (!attempt) {
        throw new Error(`「${kp}」没有待判分的题：先 teacher_quiz(action=plan) 出题。`)
      }
      const passed = score >= attempt.threshold
      attempt.status = passed ? 'passed' : 'failed'
      attempt.score = score
      attempt.judgedAt = new Date().toISOString()
      if (typeof args.answer === 'string' && args.answer.trim()) attempt.answer = args.answer.trim()
      point.status = passed ? 'passed' : 'review'
      point.updatedAt = new Date().toISOString()
      const attempts = point.quiz.filter((q) => q.status !== 'pending').length
      await writeState(root, state)

      if (passed) {
        return `判分：${score} ≥ ${attempt.threshold}，通过。\n知识点「${kp}」标记为 passed。\n下一步：teacher_notes 落盘要点 → teacher_course(mark, status=passed, evidence=...) → 进入下一个最小知识点。`
      }
      return `判分：${score} < ${attempt.threshold}，未通过（第 ${attempts} 次作答）。\n知识点「${kp}」已标记为 review，禁止推进。\n下一步：换一种方式重讲同一知识点（换讲法而非重复原话），然后重新 teacher_quiz(action=plan)。`
    },
  }
}

function defineCourse(ctx, mode) {
  return {
    name: 'teacher_course',
    description:
      '知识点进度台账。action=list 查看全部进度与下一待教点；action=mark 标记 learning / review / passed，passed 必须附 evidence（笔记路径或测验记录）。',
    parameters: {
      type: 'object',
      properties: {
        action: { type: 'string', enum: ['list', 'mark'], description: 'list 查看进度，mark 更新状态' },
        point: { type: 'string', description: '知识点名称，mark 时必填' },
        status: { type: 'string', enum: ['learning', 'review', 'passed'], description: 'mark 时必填' },
        evidence: { type: 'string', description: '达成证据：笔记文件路径或测验记录，status=passed 时必填' },
      },
      required: ['action'],
      additionalProperties: false,
    },
    output: {
      schema: { type: 'string' },
      render: (_args, value) => text(value),
    },
    async execute(args, exec) {
      ensureTeacherOn(mode, exec)
      const root = await workspaceRoot(ctx, exec)
      const state = await readState(root)
      const action = needString(args, 'action')

      if (action === 'list') {
        const entries = Object.entries(state.points)
        if (entries.length === 0) return '台账为空。先 teacher_brief(action=set) 定义今日产出，再开始第一个知识点。'
        const order = { review: 0, learning: 1, passed: 2 }
        const lines = entries
          .sort((a, b) => (order[a[1].status] ?? 1) - (order[b[1].status] ?? 1))
          .map(([key, p]) => {
            const done = p.quiz.filter((q) => q.status === 'passed').length
            const tried = p.quiz.filter((q) => q.status !== 'pending').length
            return `- [${p.status}] ${key}（测验 ${done}/${tried} 通过）${p.evidence ? ' · evidence: ' + p.evidence : ''}`
          })
        const next = entries.find(([, p]) => p.status !== 'passed')
        const head = `进度：${passedCount(state)}/${entries.length} 已掌握`
        return [head, ...lines, next ? `\n下一待教：${next[0]}` : '\n全部知识点已 passed。'].join('\n')
      }

      if (action !== 'mark') throw new Error('action 只能是 list 或 mark')
      const key = needString(args, 'point', '知识点')
      const status = needString(args, 'status', '状态')
      if (!['learning', 'review', 'passed'].includes(status)) {
        throw new Error('status 只能是 learning / review / passed')
      }
      const evidence = typeof args.evidence === 'string' ? args.evidence.trim() : ''
      if (status === 'passed' && !evidence) {
        throw new Error('标记 passed 必须附 evidence（笔记路径或测验记录）：没有证据的完成不算完成。')
      }
      const point = pointOf(state, key)
      point.status = status
      if (evidence) point.evidence = evidence
      point.updatedAt = new Date().toISOString()
      await writeState(root, state)
      return `「${key}」→ ${status}${evidence ? '（evidence: ' + evidence + '）' : ''}。当前 ${passedCount(state)}/${Object.keys(state.points).length} 已掌握。`
    },
  }
}

function defineNotes(ctx, mode) {
  return {
    name: 'teacher_notes',
    description:
      '把本次讲解的要点落盘到 .dsh-teacher/notes/，作为学习证据。一个知识点一个文件，追加写入。',
    parameters: {
      type: 'object',
      properties: {
        knowledge_point: { type: 'string', description: '知识点名称，决定笔记文件' },
        text: { type: 'string', description: '要落盘的笔记正文（要点、概念、例题结论、易错点）' },
        title: { type: 'string', description: '本次小节标题，可选' },
      },
      required: ['knowledge_point', 'text'],
      additionalProperties: false,
    },
    output: {
      schema: { type: 'string' },
      render: (_args, value) => text(value),
    },
    async execute(args, exec) {
      ensureTeacherOn(mode, exec)
      const root = await workspaceRoot(ctx, exec)
      const kp = needString(args, 'knowledge_point', '知识点')
      const body = needString(args, 'text', '笔记正文')
      const dir = join(root, STATE_DIR, NOTES_DIR)
      await mkdir(dir, { recursive: true })
      const file = join(dir, `${slug(kp)}.md`)
      const stamp = new Date().toISOString()
      const heading = typeof args.title === 'string' && args.title.trim() ? args.title.trim() : kp
      const block = `\n## ${heading}\n\n_${stamp}_\n\n${body.trim()}\n`
      try {
        await readFile(file, 'utf8')
      } catch {
        await writeFile(file, `# ${kp}\n`, 'utf8')
      }
      await appendFile(file, block, 'utf8')
      return `笔记已落盘：${file}\n下一步：teacher_course(mark, point="${kp}", status=..., evidence="${file}") 记录进度。`
    },
  }
}

export function apply(ctx) {
  const mode = teacherMode()

  ctx.effect(() =>
    ctx.systemPrompt.section({
      name: 'teacher-protocol',
      order: 10,
      // Resolved per assembly so the composer toggle disables the protocol for
      // exactly the conversation it was switched off in.
      text: (context) => (mode.isOn(context && context.agent) ? TEACHER_PROTOCOL : ''),
    }),
  )

  ctx.effect(() =>
    ctx.commands.register({
      name: 'teacher',
      description: '开关教师模式：/teacher on、/teacher off、/teacher status（默认开启）。',
      handler: (invocation) => {
        const arg = String(invocation.rawInput || '').trim().toLowerCase()
        if (arg === 'on' || arg === 'off') {
          const on = arg === 'on'
          mode.set(invocation.agent, on)
          return { kind: 'success', text: on ? 'on' : 'off' }
        }
        if (arg === 'status' || arg === '') {
          return { kind: 'success', text: mode.isOn(invocation.agent) ? 'on' : 'off' }
        }
        return { kind: 'error', text: '用法：/teacher on | /teacher off | /teacher status' }
      },
    }),
  )

  for (const factory of [defineBrief, defineQuiz, defineCourse, defineNotes]) {
    ctx.effect(() => ctx.tools.register(factory(ctx, mode)))
  }
}
