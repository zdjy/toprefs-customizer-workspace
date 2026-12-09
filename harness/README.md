# Ai Workspace harness

Harness 在这个模板里指支撑 Agent 持续工作的约定、上下文入口、任务记录和验证工具。这是一套项目级基础配置，不绑定模型、账号、个人插件或业务框架。

## 结构

| 位置 | 职责 |
| --- | --- |
| `AGENTS.md` | Agent 的仓库入口、边界、资料规则和完成标准 |
| 业务仓库根 `AGENTS.md` | 顶部链接 workspace 入口（下方可保留仅属该仓的启动/测试命令与单仓专属规范），解决独立仓库启动时的规则发现 |
| `src/content/` | 人和 Agent 共用的产品、视觉、测试、项目引用资料 |
| `code/projects.example.json` | 可提交的本地引用配置骨架 |
| `code/projects.local.json` | 每个人的空间名称和业务工程路径，不提交 |
| `.mcp.json` / `.env.example` | 项目共享外部工具 / MCP 连接器骨架（凭据仅存本机环境变量，`workspace:init` 同步 Codex） |
| `harness/templates/` | 需求、决策、任务与验收模板 |
| `harness/tasks/` | 复杂任务的在办进度、证据和交接（结案后按月归入 `archive/YYYY-MM/`） |
| `harness/rules/coding-standards.md` | 跨仓通用代码底线：最小改动、术语与契约先行、边界错误处理与测试回归证据 |
| `harness/rules/data-security.md` | 数据分类、服务端脱敏、最小字段、日志缓存、认证材料与生命周期的集中约束 |
| `scripts/workspace.mjs` | 初始化配置、校验结构和本地路径 |
| `scripts/check-content.mjs` | 检查内容、导航、链接与渲染 |
| `npm run check` | 不依赖私人路径的统一质量检查 |

从 [workspace AGENTS.md](../AGENTS.md) 开始。标准入口文件名为 `AGENTS.md`；Codex 从项目根到启动目录查找，不递归搜索旁边的 workspace，也不能依赖 Git 根之外的父目录入口。项目总目录与每个业务仓库分别放置最小入口，链接同一份 workspace 规则。其他 Agent 按各自支持方式读取，不假设任意工具会自动加载。配置参考：[官方 AGENTS.md 文档](https://learn.chatgpt.com/docs/agent-configuration/agents-md)，2026-09-28 核验。

## 页面维护

在左侧“空间配置 → Harness 管理”中维护团队规则。工作规则、协作说明和角色 Skill 可直接编辑文字并预览；角色名称、职责、目录使用表单。保存写回本 workspace 的规则文件，无需修改前端组件；不向业务工程写入规则副本。workspace 缺失文件时可使用内置模板创建。

个人角色和仓库路径仍在“配置中心”保存，团队规则在“Harness 管理”独立保存。团队规则可提交，个人配置应只留在本机；`code/projects.local.json` 已由 `.gitignore` 忽略并取消 Git 跟踪。

## 角色配置

`harness/roles.json` 定义团队目录职责，`.agents/skills/workspace-*/SKILL.md` 提供角色工作指引。个人可在网页“空间配置 → 配置中心”勾选多个角色，或运行 `npm run workspace:role -- PM QA`。角色保存在 roles 数组，普通任务的修改范围取所选角色目录的并集。各角色均可维护 `harness/tasks/` 中自己的任务记录。角色规则是 Agent 协作约定，不是文件系统权限。共享模板维护和明确授权的跨角色任务按任务范围执行。

## 开始工作

```sh
npm ci
npm run workspace:init
npm run workspace:check
npm run dev
```

复制 `code/projects.example.json` 的 `workspace:init` 创建本地配置、建立 `.claude/skills` 跨平台技能链接、在缺失时补全媒体尺寸清单（已有清单不覆盖以保留过期检查），并将共享工程速览同步进 `AGENTS.md` 受管块，不创建业务工程；若 `projects.example.json` 已登记 `repo`，可运行 `npm run workspace:clone`（或 `npm run workspace:clone -- --projects <id>` 按需挑仓）克隆缺失工程、按 `id` 增量同步到 `projects.local.json`、为缺少根 `AGENTS.md` 的工程自动补建回指入口（已有文件不覆盖），并同步生成本机 `.claude/settings.local.json`、`.codex/config.toml`（含 `writable_roots` 与 `.mcp.json` 连接器受管块）与 `workspace.code-workspace`。没有关联工程时，空列表合法。

首次关联业务工程时可先运行 `npm run workspace:discover` 只读探查周边候选 Git 仓，按 [Agent 入口模板](templates/agent-entry.md) 设置最小 `AGENTS.md`（接入含历史文档或规则的存量老仓时按 [repo-onboard 技能](../.agents/skills/repo-onboard/SKILL.md) 做 4 桶盘点收拢），再运行 `workspace:check`。经外部 MCP / CLI 读取的工单、文档或讨论结论须先提炼沉淀入 `src/content/` 权威正文再改业务仓；单仓缺陷归对应业务仓 Issue Tracker，跨仓特性在 `harness/tasks/` 建总项并与各仓 PR / Issue 互链。日常跨仓研发推荐优先从本 workspace（大本营）启动会话并先运行 `npm run task:start`（刷新远端计数跑 `npm run task:start -- --fetch`）同步空间并只读巡检业务子仓分支、未提交改动与远端时效，让 `.agents/skills/`（及 `CLAUDE.md` / `.claude/skills`）原生挂载；从项目总目录或业务工程启动时亦应先循入口读取本 workspace 规则。多 Agent 并发任务通过 `npm run workspace:worktree`（优先跑 `npm run workspace:worktree -- isolate <标识> --projects <id>` 在已授权业务仓内基于干净主干原地切分身、当前会话免重开直接读写；也支持在已有空间 Worktree 内跑 `npm run workspace:worktree -- isolate --projects <id>`，或跑 `npm run workspace:worktree -- create <标识> --projects <id>` 成套创建空间+业务仓分身）隔离执行；项目自有技能可放入 `.agents/skills/<项目技能>/`、定制 CLI 脚本放入 `tools/`，模板升级不会覆盖。现有会话需显式重读更新文件；新会话按工具的发现机制加载。首次配置后核对 Agent 报告的规则来源与完成标准。

## 场景速查路由

按当前任务意图快速选用内置技能或命令，避免记混或误触重流程。标「（手动）」的技能同时带 `disable-model-invocation: true` 与 `agents/openai.yaml` 的 `policy.allow_implicit_invocation: false`，Claude Code 与 Codex 均不会自动加载，需用 `/技能名` 或点名调用（`cover`、`verify-workspace` 同属此类）：

| 场景 | 优先入口（技能 / 命令） | 说明 |
| --- | --- | --- |
| 多人/跨仓开工巡检 | `npm run task:start` | 快进同步本空间（纯只读跳过拉取跑 `npm run task:start -- --no-pull`），并只读核查业务子仓分支、未提交改动、落后复验手册、搁置未结/待核对卡、已勾完待归档卡与活跃卡堆积 |
| 任务卡按月归档 / 查在办清单 | `npm run task:archive` | 将已结案任务卡移入 `harness/tasks/archive/YYYY-MM/`（部分交付跑 `npm run task:archive -- <任务> --partial`）并自动修正可确定的相对链接，或跑 `npm run task:archive -- --list` 查看在办状态 |
| 多窗口并发改同一业务仓 | `npm run workspace:worktree -- isolate <标识> --projects <id>` | 在业务仓内基于主干原地切出干净分身，免重开对话；回收前用 `npm run workspace:worktree -- list` 核对合并态（已合入·可回收 / 未合提交）与未提交改动 |
| 查项目资料 / 历史决策 | `npm run knowledge:find -- <关键词>` | 先查目录再读权威正文并附出处；高价值新结论经确认后回写正文 |
| 需求模糊 / 架构分歧排雷 | [grill](../.agents/skills/grill/SKILL.md) | 沿决策树追问、对齐术语表；拍不了板时可输出异步干系人问卷 |
| 收到外部 Issue / 飞书文档需求 | [task-intake](../.agents/skills/task-intake/SKILL.md) | 提炼任务卡并定位受影响的权威正文与业务工程 |
| 长调研 / 会议纪要沉淀或知识库体检 | [knowledge-lint](../.agents/skills/knowledge-lint/SKILL.md) / `npm run knowledge:lint` | 级联更新多篇权威正文，或排查孤儿页、超期草稿、未关闭分歧、来源字面量、跨文档矛盾与 AI 套话 |
| 先评审方案与任务再编码 | [spec-dev](../.agents/skills/spec-dev/SKILL.md)（手动） | 仅在用户明确启用 Spec 模式时走 `Doc → Tasks → Changes → Verify` |
| 接入存量业务仓 / 纳管本机技能 | [repo-onboard](../.agents/skills/repo-onboard/SKILL.md)（手动） / `npm run workspace:add` | 4 桶盘点去重后建仓入口，不污染业务仓主分支 |
| 为业务仓建或校准端到端复验手册 | [create-verify-skill](../.agents/skills/create-verify-skill/SKILL.md)（手动） / `npm run workspace:check` | 落盘 `.agents/skills/verify-<id>/`（含可选 `scripts/`、端口归属与隔离拒跑约束）；维护模式源码核对 + 实跑后以 clean/changed/blocked 收口 |
| 复验知识站本地编辑保存冲突（双模式） | [verify-workspace](../.agents/skills/verify-workspace/SKILL.md)（手动） | 在临时空间用真实浏览器分别复验本地服务与文件夹直连保存冲突，不污染真实资料 |
| 跨仓或高风险代码交单前评审 | [code-review](../.agents/skills/code-review/SKILL.md) | 爆炸半径核对 + 零上下文独立挑刺（子 Agent 显式带规则上岗；可实跑缺陷须实跑证伪才定级阻塞项，高风险可升多视角 Council，默认 ≤3 轮），严守 Full-Stop |
| 整仓体检 / 找可删代码与无测试高风险点 | [code-review](../.agents/skills/code-review/SKILL.md) 模式 B | 一次性只读报告，每条附 `文件:行` 与证据等级，不改代码 |
| 盘点代码中的临时捷径（`shortcut:` 注释） | `npm run workspace:debt` | 汇总本空间与关联业务仓的捷径债，标出未写升级触发条件的 `no-trigger` 条目；`task:start` 只提示计数 |
| 跨仓进展周报 | [workspace-pom](../.agents/skills/workspace-pom/SKILL.md) | 只读汇总各业务仓提交与任务卡，按修缺陷 / 还技术债 / 新功能归类并列出等你决定的事项 |
| 对话纠偏或踩坑复盘固化 | [learn-rule](../.agents/skills/learn-rule/SKILL.md) | 按 4 层唯一落点沉淀为权威正文、项目规则、单仓速查或反向测试 |
| 调研一个主题并沉淀 / 把某个回答存下来 | [knowledge-lint](../.agents/skills/knowledge-lint/SKILL.md) 多来源调研 / 问答快照 | 核心结论必查反方、逐篇串行编译；快照只新建不合并，所引正文变化由 `knowledge:lint` 提示 |
| 修业务仓缺陷 | [task-intake](../.agents/skills/task-intake/SKILL.md) + `verify-<工程id>` | 先按复验手册在真实应用复现留证，再四步排障，修后同路径复验 |
| 用户回来问进展 / 说没看懂 | [知识治理规则「跟上进度」](rules/knowledge-governance.md#跟上进度) | 大白话说清变化 + 「等你决定」清单 |
| 怎么向 Agent 描述需求/排障，或评估新提示词要不要收录 | [prompt-recipes.md](templates/prompt-recipes.md) | 按需参考：仅问怎么写提示词时帮忙填空拼装，或作新提示词去重与防开倒车闸门；不作为默认规则 |

## 任务闭环

1. **理解目标**：从需求和已有资料中定位任务，说明预期产物和验收方式。
2. **准备上下文**：链接必要设计、约束、决策和工程 ID。复杂任务复制任务模板；简单文案改动无需建立计划文档。
3. **执行**：资料与空间模板在本仓库修改。业务实现在配置指向的工程执行实际命令；不能假定切换目录会自动加载 workspace 规则。各工程的工作规则由项目按需在 `harness/rules/` 自行维护（内置[通用编码规范](rules/coding-standards.md)、[数据安全规则](rules/data-security.md)、[知识治理规则](rules/knowledge-governance.md)与[Spec 开发流程](rules/spec-development.md)）。
4. **同步知识**：设计、架构、服务、依赖和组件/接口/数据/部署契约变更，在原任务内更新当前权威正文及相关图表。README 和任务记录不能替代知识沉淀。
5. **验证**：运行业务检查及受影响的知识检查；有关联工程时执行 `workspace:check`（同步校验真实路径与已有 `verify-<工程id>` 结构）。重点业务仓可用 [create-verify-skill](../.agents/skills/create-verify-skill/SKILL.md) 生成项目自有的 `.agents/skills/verify-<工程id>/` 端到端复验手册；跨仓或高风险改动交单前用 [code-review](../.agents/skills/code-review/SKILL.md) 做爆炸半径核对与零共享上下文对抗评审。有实际浏览器或测试结果才记录“通过”，失败记录现象和下一步。
6. **交接与改进**：列出知识更新位置、实际证据与未解决问题。漏记或重复失败可用 [learn-rule](../.agents/skills/learn-rule/SKILL.md) 分层沉淀为权威正文、集中规则或反向检查；模糊设计前置澄清用 [grill](../.agents/skills/grill/SKILL.md)，长资料级联编译与知识健康巡检用 [knowledge-lint](../.agents/skills/knowledge-lint/SKILL.md)。

本模板不强制每次任务创建卡片、启动子 Agent 或审批设计文档，也不自动运行其他仓库的命令。用户明确启用 Spec 时，遵循 [Spec 开发流程](rules/spec-development.md)，使用 [spec-dev 技能](../.agents/skills/spec-dev/SKILL.md) 和 [Spec 任务模板](templates/spec-task.md)。

比如：“按 Spec 模式实现收藏功能，本轮先出方案，等我确认。”方案确认后生成任务，任务再次确认后才能写实现代码。任务记录统一放在 `harness/tasks/<任务标识>/task.md`；需求和设计继续维护当前权威正文。新会话从业务仓启动时，循 workspace 入口显式读取技能，不假设会自动发现相邻仓库的技能。规则、技能和模板目前通过文件编辑器维护，尚未登记为 Harness 页面可编辑项。

## 长期知识管理

所有角色遵循[知识治理规则](rules/knowledge-governance.md)。人从站内“项目知识导航”找当前依据，AI 优先运行 `npm run knowledge:find -- 关键词`（无参列全库 `current` 清单；`knowledge-catalog.json` 作机器校验与离线兜底），再读取权威主题。当前维护、后续规划、参考和历史分开，审批状态独立显示。

稳定主题正文持续更新，决策记录变化原因，任务日志记录推进过程，正式基线与大规模迁移保留快照。普通迭代不新增整套 PRD，不靠文件名“最终版”确定依据。详见站内“知识管理指南”。

内容修改后运行 `npm run knowledge:catalog` 更新目录；`check:content` 检查元数据、唯一权威、替代关系及派生目录同步。规则适用于产品、视觉、研发、测试、运维与项目管理，角色只决定责任范围。

自进化依靠每次任务“读取依据、实现与知识同步、验证、提炼经验”的闭环。`npm run workspace:check` 检查本机工程配置、已登记的仓库路径和复验技能结构；通过不代表所有服务均已登记、实际端口与部署一致，或业务契约与正文相符。当前没有后台守护程序自动重写设计；不以自动生成目录冒充知识更新。

## 资料和模板

- `templates/requirement.md`：问题、用户场景、范围、验收标准。
- `templates/decision.md`：方案选择、依据、影响和替代方案。
- `templates/verification.md`：环境、用例、实际结果、证据与缺陷。
- `templates/task.md`：上下文、计划、进度、验证和交接。
- `templates/prompt-recipes.md`：高阶提问填空样例、内置能力指路与新提示词准入规则（按需查阅，不复制到 `src/content/`）。

带 frontmatter 的模板复制到 `src/content/` 后，替换所有占位内容与 slug，再建立相对文档链接。视觉成果放既有视觉分类，并链接关联需求与验收。任务日志保留在 `harness/tasks/`（结案后用 `npm run task:archive` 按月收归 `harness/tasks/archive/YYYY-MM/`），不自动发布到资料网站；提交前可用 `git ls-files --others --exclude-standard` 仅列出尚未跟踪的新增文件。

## 验证入口

| 命令 | 使用时机 |
| --- | --- |
| `npm run check:content` | 修改项目资料后 |
| `npm run knowledge:lint` | 定期或大改后只读巡检孤儿文档（0 入链）、超期未复核、停滞草稿、`Disputed`/`Outdated` 标注块、引用来源字面量、原始资料的入链情况（无人引用、仅收录、现行正文引用）、术语表缺口嫌疑与所引正文已更新或归档替代的问答快照 |
| `npm run workspace:debt` | 盘点 `shortcut:` 捷径债（含关联业务仓），机器可读输出跑 `npm run workspace:debt -- --json` |
| `npm run task:archive` | 按月将已结案任务卡移入 `harness/tasks/archive/YYYY-MM/`（部分交付跑 `npm run task:archive -- <任务> --partial`）并自动修正可确定的相对链接；查看在办清单跑 `npm run task:archive -- --list` |
| `npm run check:harness` | 检查规则文件、角色范围和页面保存边界 |
| `npm run test:harness` | 修改本地引用脚本后 |
| `npm run template:check` | 项目空间检测模板拥有路径相对基础版本的本地漂移；未配置 `.template-version.json` 时跳过 |
| `npm run template:pull -- --to <tag> --dry-run` | 升级模板前只读预览将更新、新增与保留的文件及技能撞名检查，不改文件 |
| `npm run check` | 修改 workspace 模板或 harness 后，共享 CI 也可直接运行 |
| `npm run workspace:check` | 本机初始化、工程入口或服务结构变化后，检查本机工程引用路径、配置与业务仓复验技能结构 |

根 `AGENTS.md`（受管工程块除外）、根 `README.md`、`code/README.md`、本页、`harness/tasks/README.md`、内置通用规则与模板、内置自研技能文档（及模板仓自身 `src/content/` 出厂文档）中直接给出的 `npm run` 命令（含显式写出的本仓命令参数合法性、`--` 透传分隔符与悬空透传参数片段拦截）及直调本仓脚本路径（`scripts/`、`.agents/skills/`、`tools/`），以及非 `src/content/` 受管指南中的仓内本地文件链接，连同已登记本仓脚本自身输出的 `--help` / `usage` 用法文本，由 `check:harness` 对照本仓脚本清单、真实 CLI 参数规格与磁盘真源一次全量检查。上述入口中提及业务工程专属命令请写作 `npm --prefix <业务仓路径> run <脚本名>`；工程契约和数据库检查不是模板自带命令。

`check` 不要求私有配置存在，不依赖任何业务工程。构建不导入 `code/` 下的配置。静态站点只发布 `dist/`，不能以“已加入 gitignore”为理由把个人文件放入 `public/`。

`workspace:check` 不执行关联业务仓的测试，也不比对业务架构正文或数据库结构；各项目应记录自己的契约和验证入口。

## 规则与执行方式对照

按“机械拦截优先于文字规则”维护：每条关键规则写明由什么兜底，没有就写「仅文字」。`check:harness` 校验表中 `npm run` 命令真实存在，并提示「仅文字」条数；用户纠正的错误若落在「仅文字」行，优先升级为检查（见 [learn-rule](../.agents/skills/learn-rule/SKILL.md)）。项目自有规则可在表尾追加行。

| 规则 | 出处 | 执行方式 |
| --- | --- | --- |
| 不执行强推、硬重置、强制清理、强删分支、清空暂存等破坏性 git 命令 | `.claude/settings.json` | deny 拦截（仅 Claude Code 读取）+ `npm run check:harness` 守护清单 |
| 不强推、不删除远端分支或标签（对所有 Agent 与手敲命令生效） | `npm run workspace:hooks` 安装的 pre-push 钩子 | `npm run workspace:hooks`（需本机各仓自行启用，业务仓用 `npm run workspace:hooks -- --dir <仓库路径>`，无检查脚本的仓只做拦截；`--no-verify` 可绕过，确需强推设 `AI_WORKSPACE_ALLOW_FORCE_PUSH=1`） |
| 未经用户要求不推送、不发布、不建远程单据 | 根 `AGENTS.md`「验证与完成」 | 仅文字 |
| 技能 description 精简、流程技能写明何时不启用、重流程仅手动调用 | 本表 | `npm run check:harness` |
| 根 `AGENTS.md` 扣除受管工程块后不超过 10 KB | 本表 | `npm run check:harness` |
| 根入口、受管规则/模板/自研技能（及模板仓出厂正文）中的 `npm run` 命令（含显式本仓命令参数）、直调本仓脚本、受管指南仓内链接及已登记脚本 `--help` 用法须真实存在且签名合法 | 本页「验证入口」 | `npm run check:harness` |
| 文档元数据完整、同主题唯一 current、派生目录同步 | [知识治理规则](rules/knowledge-governance.md) | `npm run check:content` |
| 孤儿文档、超期复核、标注块格式、来源字面量 | [knowledge-lint](../.agents/skills/knowledge-lint/SKILL.md) | `npm run knowledge:lint`（只报告） |
| 项目空间不直改模板拥有的文件 | [learn-rule](../.agents/skills/learn-rule/SKILL.md) | `npm run template:check` |
| 关联工程路径有效、共享配置无本机私有路径 | 根 `AGENTS.md`「验证与完成」 | `npm run workspace:check` |
| 临时捷径用 `shortcut:` 注释写清上限与升级条件 | [通用编码规范](rules/coding-standards.md) §1 | `npm run workspace:debt`（只提示） |
| 设计、接口、部署契约变更同步权威正文 | [知识治理规则](rules/knowledge-governance.md) | 仅文字：变更时对照实际实现与权威正文人工核验 |
| 不吞错、解释魔法数字、测试测行为 | [通用编码规范](rules/coding-standards.md) §3–4 | 仅文字（业务仓 Lint 与测试可兜底） |
| 交付关键结论标注证据等级，安全性依赖的事实至少到 ④ 级 | [通用编码规范](rules/coding-standards.md) §4 | 仅文字 |
| 问答快照只新建不改写，所引正文更新后复核 | [knowledge-lint](../.agents/skills/knowledge-lint/SKILL.md) | `npm run knowledge:lint`（只报告） |
| 调研核心结论先查反方证据 | [knowledge-lint](../.agents/skills/knowledge-lint/SKILL.md) | 仅文字 |
| 提交与 PR 说明写清为什么 / 改了什么 / 怎么证明 | [通用编码规范](rules/coding-standards.md) §4 | 仅文字 |
| 缺陷先按复验手册复现再修 | [task-intake](../.agents/skills/task-intake/SKILL.md) | 仅文字 |
| “修好了 / 变快了”类结论只写已证实 / 未证实 / 无法判断 | [通用编码规范](rules/coding-standards.md) §4 | 仅文字 |
| 跨仓进展周报只读、基于提交与任务卡、不含个人邮箱与路径 | [workspace-pom](../.agents/skills/workspace-pom/SKILL.md) | 仅文字 |
| 搁置未结/待核对任务卡超期提醒、已勾完卡归档提醒与结案按月归档 | [任务记录说明](tasks/README.md) | `npm run task:start`（提示）与 `npm run task:archive`（归档） |

## 为另一个项目复制模板

1. 复制模板，不复制 `projects.local.json`、`node_modules/`、`dist/` 和已有任务执行记录。
2. 更新 README、首页、页面品牌文字和图片、示例中的空间名称和 `AGENTS.md` 标题。
3. 按新项目替换模板介绍和示例资料，保留资料分类及模板。历史搭建记录不作为新项目事实或当前验证结果。
4. 本机初始化代码引用，运行统一检查。
5. 在新 workspace 集中维护工程规则；在业务仓库创建仅链接该 workspace 的 `AGENTS.md`，再核对实际工程路径与适用的工程契约。业务源码与技术设计保持分离。

## 产品设计可视化

Harness 中选择 **PM · 产品设计技能**，入口为 [.agents/skills/workspace-pm/SKILL.md](../.agents/skills/workspace-pm/SKILL.md)。入口按图表、可维护逻辑和交互原型分别路由 Visual Explainer、Mermaid Diagrams、专用 PM 原型技能（shadcn + Tailwind），并约定当前 workspace 的中文排版、彩色手绘评审风格与组件状态。

技能随项目 `.agents/skills/` 分发。`CLAUDE.md`（`@AGENTS.md`）与 `.claude/settings.json` 随仓库版本化共享；`.claude/skills` 由 `npm run workspace:init` 在本机自动创建（macOS/Linux 相对软链、Windows 目录联接 Junction），避免跨平台软链失效与两份规则漂移。新会话从本 workspace 启动后可发现；已运行会话按路径读取更新规则。没有修改个人全局技能。
需求、文章、课程和技术封面使用项目内[封面技能](../.agents/skills/cover/SKILL.md)。模型依据内容和实际页面自动选择场景、原图、比例、配色与背景，直接生成后检查；不要求用户逐项选择设计参数。当前需求广场按 16:9 生成无字封面。素材、目录与准备脚本随技能保存，不依赖个人全局技能。

原型按 [PM 原型技能](../.agents/skills/workspace-pm-prototype/SKILL.md) 的步骤生成；图表按 [PM 产品设计技能](../.agents/skills/workspace-pm/SKILL.md) 选择渲染方式。工作空间不提供统一的图表或原型 npm 脚本；生成产物后仍须实际打开检查。

### 外采设计技能上游出处

| 技能目录 | 上游仓库与路径 | 基准提交 | 许可 |
| --- | --- | --- | --- |
| `frontend-design` | `anthropics/skills` · `skills/frontend-design` | `34040c9c` | Apache-2.0 |
| `mermaid-diagrams` | `softaworks/agent-toolkit` · `skills/mermaid-diagrams` | `3027f20f` | MIT |
| `visual-explainer` | `nicobailon/visual-explainer` · `plugins/visual-explainer` | `7163c3e1` | MIT |
| `shadcn` | `shadcn-ui/ui` · `skills/shadcn` | `a87a63b2` | MIT |
