# dsh-teacher（掌握式教学导师）

给 [DeepSeek Harness](https://github.com/deepseek-ai/deepseek-harness) 用的掌握式教学插件。

聊天 agent 的默认行为是"讲完"：一条回复倒完整章，然后问"懂了吗"。这个插件把相反的
行为变成唯一允许的行为——它把一份不可协商的教学协议注入每一次模型请求，并注册四个把这些
教学状态落盘的 Host 工具，于是 agent 不能在没有证据的情况下宣布"你学会了"。

[English](README.md)

## 能力

| 组成 | 作用 |
| --- | --- |
| `teacher-protocol` 提示词段 | 一轮只讲一个最小知识点；讲完必出题；每道题必须带来源或显式声明 `self_contained`；未达阈值不许推进；三级提示阶梯；`TODO(你)` 留白练习。 |
| `teacher_brief` | 开讲前先确认"今日产出"。没有产出定义，agent 拒绝开讲。 |
| `teacher_quiz` | `plan` 记录带来源的题；`record` 按阈值判分，未通过自动把知识点降为 `review`。有未判分的题时拒绝出新题。 |
| `teacher_course` | 进度台账（`learning` / `review` / `passed`）；标 `passed` 必须附 `evidence`；`list` 给出下一待教点。 |
| `teacher_notes` | 笔记追加写入 `.dsh-teacher/notes/<知识点>.md`，作为学习证据。 |

所有状态都是工作区里的普通文件：

```
.dsh-teacher/
  state.json        # 按日期的今日产出、各知识点状态、测验记录
  notes/<知识点>.md  # 追加写入的笔记
```

不联网、零依赖、零构建、不需要任何凭证。

## 安装

要求 DSH `0.2.x`。插件是纯 ESM，没有构建产物，所以从 git 安装不需要 `prepare` 脚本授权。

直接从 GitHub（`github:owner/repo`、clone 地址、完整仓库地址都行）：

```bash
dsh plugin --profile <profile> add github:hydroge813/dsh-teacher
dsh plugin --profile <profile> add https://github.com/hydroge813/dsh-teacher
```

在末尾加 `#v0.2.1` 可以钉住某个发布版本。

从本地 checkout 安装——路径必须是绝对路径，相对路径会被拒绝：

```bash
git clone https://github.com/hydroge813/dsh-teacher
dsh plugin --profile <profile> add "$PWD/dsh-teacher"
```

桌面版的入口是 **设置 → 插件 → 安装**，把同样的 spec 粘进去；也可以让 agent 调用
`plugin_manager`：`action: "install_bundle"`，`target: "github:hydroge813/dsh-teacher"`。

之后重启 DSH 应用（桌面端：退出后重新打开；`dsh web`：重启服务），确认工具列表里有四个
`teacher_*` 工具，且输入框左端出现「教师模式」按钮。

卸载：`dsh plugin --profile <profile> remove dsh-teacher`。

## 使用

直接说你想能做到什么：

> 今天想搞懂为什么 lim(x→0) sin x/x = 1

agent 会先 `teacher_brief(set, ...)` 定下今日产出，然后只讲一个最小知识点，接着
`teacher_quiz(plan, ...)` 出题。你作答，它 `teacher_quiz(record, score, ...)` 判分。低于阈值
就必须换一种讲法重讲、重新出题——协议和工具状态都不允许它推进。

这些卡点由工具执行，不只是提示词里的一句话：

- 今天没有产出定义 → `teacher_brief(get)` 明确拒绝开讲；
- 出题既没有 `source` 也没有 `self_contained: true` → 拒绝；
- `score` 低于阈值 → 知识点变 `review`，无法被标 `passed`；
- `teacher_course` 标 `passed` 却没有 `evidence` → 拒绝。

看进度：说"看下我的进度"，它会调 `teacher_course(list)`。

## 教师模式开关

桌面端输入框左端有一个「教师模式」按钮，点一下即可对当前会话整体关掉/重开教学协议：

- **开**（默认）：协议每轮注入，四个 `teacher_*` 工具正常接受调用；
- **关**：system prompt 里不再有教学协议，工具直接拒绝（"教师模式已关闭……"），agent 回到普通助手行为。

任何客户端也可以直接用命令：

```text
/teacher status   # → 教师模式：开启 / 关闭
/teacher on
/teacher off
```

开关按会话（session id）保存、只存在内存里，DSH 重启后回到**开启**。按钮走的就是同一条
Host 命令，所以按钮和命令共享一个开关。

客户端半是一个预构建的 `client.js`，与 Host 入口同目录发布（`exports["./client"]` +
`dsh.client: { platform: "web" }`），不需要打包。首次安装后需要完整重启 DSH 应用才会加载
客户端半；纯 Web 部署会忽略它。

## 状态格式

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

写入是原子的（`state.json.tmp` + rename）。读不到或解析失败一律当作空状态，截断的文件只会
退化成"还没有进度"，不会把会话弄崩。

## 改造

- **教学规则** —— 改 `index.js` 里的 `TEACHER_PROTOCOL`，工具不用动。
- **通过阈值** —— 给 `teacher_quiz(plan)` 传 `threshold`，默认 `0.8`。
- **笔记语言/风格** —— 笔记正文由 agent 写，只有文件位置是固定的。

可配置阈值和按学习者隔离的状态目录是 `0.2.0` 的候选；`0.1.0` 保持单工作区台账。

## 开发

```bash
npm test        # node --test，需要 Node >= 22
```

测试把插件挂在一个假的 Cordis host 上（捕获 `systemPrompt.section`、`tools.register`、
`workingDirectory.ensure`），跑通每个工具，包括所有拒绝路径和落盘产物。`index.js` 不 import
任何 `@deepseek-ai/*`，所以跑测试不需要装 DSH。

```
dsh-teacher/
  index.js              # cordis 插件：提示词段 + 四个工具
  cordis.patch.yml      # 把插件行插入 profile 的 bundle patch
  package.json          # dsh.bundle.patch、locale/icon 导出、engines.dsh
  locale/{en,zh}.json   # 插件卡片标题与描述
  icon.svg
  test/plugin.test.mjs  # 假 host 集成测试
```

## 兼容性

在 DSH `0.2.2` 上开发与验证。用到的 API（`systemPrompt.section`、`tools.register`、
`workingDirectory.ensure`、`ctx.effect`）属于稳定扩展面；`engines.dsh` 声明为
`>=0.2.0-0 <0.3.0`。

## 局限（先说清楚）

- **题目由模型写**。工具只能卡来源、阈值和状态，判断不了题目本身好不好。
- `score` 是模型在 `teacher_quiz(record)` 里自报的。这是一副纪律脚手架，不是独立阅卷器。
- 状态按工作区而非按人隔离：多人共用同一工作区会共用同一份台账。
- 笔记是追加式 markdown，同一知识点重讲会让同一个文件变长。

## 许可

MIT
