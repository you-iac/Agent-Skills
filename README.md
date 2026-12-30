# Agent-Skills

让 Codex 和 Claude Code 用自然语言管理个人技能。每个人从这里安装同一个 [agent-skills-manager](skills/agent-skills-manager/SKILL.md)，在自己的 GitHub 私有仓库同步清单与配置。无需 Fork，也无需本仓库写权限。

```text
you-iac/Agent-Skills（公开）
├── develop ── 测试和 PR ──▶ main
└── main ── 安装或升级管理 Skill ──▶ 各用户的设备

用户 A 的电脑  ◀──▶  A/Agent-Skills-Config（私有，main）  ◀──▶  用户 A 的笔记本
用户 B 的电脑  ◀──▶  B/Agent-Skills-Config（私有，main）  ◀──▶  用户 B 的服务器
```

## 首次使用

把下面这段话发给有 GitHub 权限的 Agent。将 Codex 换成 Claude Code 即可用于另一端。

> 请从 https://github.com/you-iac/Agent-Skills 的 main 安装 agent-skills-manager，仅给本机 Codex 使用。用我当前已授权的 GitHub 账号初始化个人同步。如果没有 Agent-Skills-Config，请创建私有仓库并推送空清单。如果已有，拉取并预览已审查的版本。不要覆盖独立安装或主动升级第三方技能。权限不足就停止并告诉我。

需要 Git、Node.js ≥ 22.20、npm，以及当前 Agent 已有的 GitHub 身份与 Git HTTPS 读写权限。首次缺库时需要创建个人私库的权限，已有库只需能访问和读写该库。支持已授权的 GitHub CLI（gh）或具备等价能力的宿主工具，见 [Skill 操作说明](skills/agent-skills-manager/SKILL.md)。仅能读取公开仓库不足以完成私人同步。

遇到权限不足会报错并停止。管理 Skill 不办理登录、不切换账号、不保存令牌、不修改凭据。不要把令牌发到对话中。已有同名公开库、Fork、账号不一致或旧版配置工作树时停止，不自动改名、覆盖或迁移。

### 手动安装（使用已授权的 gh）

先检查有无同名独立安装。命令中的 `-a codex` 只安装管理 Skill 到 Codex。Claude Code 使用 `-a claude-code`，两端同时安装用 `-a codex claude-code`。

```bash
D="${AGENT_SKILLS_HOME:-$HOME/.agent-skills}"
npm install --prefix "$D/tools" --ignore-scripts --no-save skills@1.13.1 yaml@2.9.1
S="$D/tools/node_modules/skills/bin/cli.mjs"
node "$S" list -g --json
node "$S" add https://github.com/you-iac/Agent-Skills/tree/main/skills/agent-skills-manager -g -s agent-skills-manager -a codex
K="$HOME/.agents/skills/agent-skills-manager/scripts"
node "$K/github.mjs" init && node "$K/sync.mjs" plan
```

Windows PowerShell 使用以下命令。

```powershell
$D = if ($env:AGENT_SKILLS_HOME) { $env:AGENT_SKILLS_HOME } else { Join-Path $HOME '.agent-skills' }
npm.cmd install --prefix "$D/tools" --ignore-scripts --no-save skills@1.13.1 yaml@2.9.1
$S = Join-Path $D 'tools/node_modules/skills/bin/cli.mjs'
node $S list -g --json
node $S add https://github.com/you-iac/Agent-Skills/tree/main/skills/agent-skills-manager -g -s agent-skills-manager -a codex
$K = Join-Path $HOME '.agents/skills/agent-skills-manager/scripts'
node "$K/github.mjs" init
if ($LASTEXITCODE -eq 0) { node "$K/sync.mjs" plan }
```

若仅安装到 Claude Code，确认管理 Skill 的实际位置，必要时将 K 指向其 scripts 目录。首次空清单显示“无需变更”是正常结果。已有清单时先核对目标。第三方技能默认对两端启用，单端使用可在本机覆盖中逐个指定 `agents: [codex]`。确认后运行 `node "$K/sync.mjs" apply`，再运行 plan 验证。Agent 未发现新技能时重开会话。

## 目录与操作

```text
公开仓库
├── README.md
├── skills/agent-skills-manager/
│   ├── SKILL.md                  自然语言操作入口
│   └── scripts/
│       ├── github.mjs            初始化和快进同步个人私库
│       ├── config.mjs            配置校验与单项提交
│       └── sync.mjs              预览、冻结恢复和原生设置
└── tests/sync.mjs                隔离测试

每台设备的 D（默认 ~/.agent-skills，可用 AGENT_SKILLS_HOME 指定）
├── tools/                        固定版本的上游 CLI 和 YAML 解析器
├── live/                         本机受管技能及原生设置记录
└── config/                       当前用户的 Agent-Skills-Config 独立仓库
    ├── .gitignore
    ├── README.md
    ├── settings.yaml
    ├── skills-lock.json
    └── settings.local.yaml       可选，仅本机，Git 忽略
```

`github.mjs init` 只在首次缺库时创建私库并初始化。已有库时只快进。`github.mjs pull` 拉取并快进，`github.mjs push` 先同步再推送个人 main。仅首次空仓库会自动推送初始文件。日常本地提交、应用到 Agent、推送由用户分别授权。没有后台服务或数据库。更新管理 Skill 时审查公开 main 并重新运行上面的 add，个人配置保持独立。

## 日常使用

向 Codex 的 `$agent-skills-manager` 或 Claude Code 的 `/agent-skills-manager` 提出请求。也可以直接用自然语言。

| 可以这样说 | 应有的结果 |
| --- | --- |
| 列出两端技能，标出独立安装和暂停的项目 | 对照实际目录、锁及本机覆盖，只读 |
| 从 QingYunA/answer-me-with-html 添加同名技能，先给我看审查结果 | 在临时目录准备候选，确认具体版本后单独提交 |
| 共享开启 always-on，默认不要弹浏览器 | 修改共享设置，生成一个配置提交，不重装技能 |
| 只在这台机器上关掉 always-on，技能只给 Claude Code 用 | 写本机覆盖，保留共享设置，不提交 |
| 检查 answer-me-with-html 更新，先比较版本 | 展示来源、提交差异和风险，确认后才更新锁 |
| 从远端同步并按已确认版本恢复 | 仅快进，核对审查记录，按需调整 |
| 移除这项受管技能，同时清理共享设置 | 一次删除提交，解除自己的链接，保留独立副本 |
| 确认把刚才的配置提交推到 origin/main | 检查远端和待推提交，仅推送个人 main |

本地提交、写入 Agent 目录、推送是三个独立动作。没有授权就只做请求范围内的步骤。断网时仍能使用已恢复的技能。多个账号请分别设置 `AGENT_SKILLS_HOME`，避免共用配置目录。出现分叉先看 `git -C "$D/config" log --left-right --oneline HEAD...FETCH_HEAD`，保留双方提交，等待人工处理。

## 共享与本机配置

添加并批准技能后，可在 D/config/settings.yaml 中使用下面的示例。在同目录的 `settings.local.yaml` 只写要覆盖的字段，保留版本号和技能名。两个文件按字段合并，优先级为 **本机 > 共享 > 原生默认**，列表整体替换。

```yaml
schema_version: 1
skills:
  answer-me-with-html:
    agents: [codex, claude-code]
    always_on: true
    open: false
    mode: auto
    update_check: false
```

- 所有技能支持 `agents`，默认两端启用，空数组暂停并保留已下载副本。其他原生设置按技能逐项适配，当前仅提供上述测试技能的四项设置。
- [answer-me-with-html 的 always-on](https://github.com/QingYunA/answer-me-with-html#always-on-mode-recommended) 是 Agent 规则。管理器仅维护带标记的段落，保留其他文字。Codex 选择 `CODEX_HOME` 下非空的 `AGENTS.override.md` 或 `AGENTS.md`，默认目录 `~/.codex`。Claude Code 用 `CLAUDE_CONFIG_DIR/CLAUDE.md`，默认 `~/.claude/CLAUDE.md`。
- `open` 和 `update_check` 使用布尔值，`mode` 可选 auto、light、dark。仅对 `AM_HOME/config.json`（默认 `~/.answer-me-with-html/config.json`）中受管键做增量修改。已有的原生个人值优先保留，手改受管值后该键退出托管。要恢复共享控制，先在原生配置中撤销对应个人值。
- Git 仅跟踪私有仓库的四个文件。共享数据使用白名单，拒绝未知字段、任意路径和注释。凭据、令牌、私钥与设备路径留在系统原生配置中。不要强制添加忽略文件，也不要把敏感信息写进说明或提交消息。

## 同步边界

1. `skills add / update / remove` 在临时项目产生候选锁。审查通过后，`node "$K/sync.mjs" record NAME SHA HASH` 记录新增或更新。删除及单项共享设置变更用 `node "$K/sync.mjs" record NAME`。每次仅接受一个技能的变更。SHA 和 HASH 取完整的 `commit`、`computedHash`。
2. [上游项目锁 v2](https://github.com/vercel-labs/skills/blob/v1.13.1/README.md#lock-file-content-hash) 支持按提交恢复与内容校验。当前策略接受 GitHub 的 `owner/repo`、安全的相对技能路径和可移植小写名称，管理 Skill 自身、裸本地路径、任意下载 URL 和无固定提交的来源不进清单。Git 提交里的 `Reviewed-skill` 供恢复核对，不能代替签名认证，须信任个人仓库的写入者。
3. D/live 下每个技能使用一个独立的上游项目。仅缺少或变化的条目执行 `skills install --frozen-lockfile`，校验成功后才替换。失败可重试，同一次应用中的其他已完成项会保留。删除走 `skills remove`。上游 `skills sync` 面向 npm 依赖，不用于这里的 Git 同步。详见 [CLI 命令说明](https://github.com/vercel-labs/skills/blob/v1.13.1/docs/commands.md)。
4. 用目录符号链接连接 [Codex](https://developers.openai.com/codex/skills/) 的 `~/.agents/skills` 和 [Claude Code](https://code.claude.com/docs/en/skills) 的个人技能目录。Windows 使用目录联接。两者都指向当前设备上的受管副本，其他共享 `~/.agents/skills` 的工具也可能发现它。不要对这些链接执行上游全局批量 update/remove。发现同名独立安装、手改内容、受管规则冲突或脏工作树时停止。

## 开发验证

在项目根目录运行。准备一份包含 0.6.5 和 0.6.6 两个发布提交的测试仓库及上文 D/tools 中的依赖。

```bash
git clone --bare https://github.com/QingYunA/answer-me-with-html.git "$D/test-html.git"
node tests/sync.mjs "$D/test-html.git" "$D/tools"
```

测试使用临时 HOME、模拟的 GitHub 账号与权限、本地裸仓库和真实 skills CLI。覆盖拒绝越权、从零建库、重复初始化、旧版冻结恢复、跨设备快进、配置覆盖、更新、断网重试、分叉、独立安装保护及删除。不执行第三方技能脚本，不写入真实 Agent 目录。
