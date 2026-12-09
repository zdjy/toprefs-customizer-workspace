---
name: repo-onboard
description: 向知识空间新增关联、接入或纳管业务代码仓库，自动探查周边候选 Git 仓库，或盘点收拢存量业务仓中的历史文档、AGENTS.md/CLAUDE.md、技能与 AI 工具配置（.claude/.mcp.json/.cursor）。日常跨仓编码或仅拉取已登记仓库时不自动启用。
disable-model-invocation: true
---

# 业务仓纳管与 4 桶盘点收拢

在当前知识空间新增关联业务仓库（尤其是已有历史文档、规则、技能或工具配置的存量老仓）时，按以下 4 步执行：

1. **自动探查候选并打通跨仓配置**：若用户未直接给出仓库路径或远端地址，先运行 `npm run workspace:discover`（跨层级扫描跑 `npm run workspace:discover -- --dir <上级目录>`，只读提取同级/周边 Git 仓的脱敏远端、最近提交日期及存量文档/配置线索），按近期活跃度列出未关联候选仓供用户勾选确认；确认工程稳定 `id`、`name`、指向空间外部的可移植相对路径（如 `../<repo>`）、不含个人凭据的 `repo` 地址及可选的一句话 `note`（技术栈或改前必读提示）后，直接运行一键命令 `npm run workspace:add -- <本地路径或远端Git地址> --note "<一句话职责或必读提示>"`（仓库超 15 个时可加 `--group "<分组>"`），自动完成共享清单与本机配置写入、按需克隆、刷新 `AGENTS.md` 受管块（及分组索引）并同步 `.claude/settings.local.json`、`.codex/config.toml` 与 `workspace.code-workspace`。若用户同时希望把个人积累的通用技能共享给团队，可顺带运行 `npm run workspace:discover -- --skills` 只读盘点本机 `~/.agents/skills`、`~/.claude/skills` 中可迁入 `.agents/skills/` 的自建技能并一并纳入下步审批。
2. **只读扫描与 4 桶分类审批**：由于会话统一从主空间启动后宿主默认不再加载子仓配置，须一并只读扫描目标业务仓的文档、`AGENTS.md`/`CLAUDE.md`、技能目录及工具配置层（`.claude/settings.json` 权限与 Hooks、`.claude/agents/` 子智能体、`.claude/commands/`、`.claude/rules/`、`.mcp.json`、`.cursor/rules/`；**严格跳过 `.env`、`.claude/settings.local.json` 私密项及私钥文件，若 `.mcp.json` 含明文密钥只提取变量名，绝不读取或复制明文凭据**）。若为全新空仓，核对根 `AGENTS.md`/`CLAUDE.md` 回指入口就绪后直接执行 `npm run workspace:check` 收尾；若含存量资产，按以下 **4 桶**列成清单表交用户确认，**未获批准前不得写入或删改业务仓库**：
   - `shared`（跨仓通用文档 / PRD / 架构设计 / 接口契约 / 共享规范，以及跨仓通用的 Hooks / 权限白名单、子智能体、命令或已改为 `${ENV_VAR}` 占位符的 MCP 连接器）→ 业务文档迁入 `src/content/` 对应目录并补齐标准元数据，项目特有的跨仓编码/工程规范新建独立文件如 `harness/rules/project-standards.md`（不直接改动模板维护的 `harness/rules/coding-standards.md`），跨仓复用的团队自有技能迁入 `.agents/skills/<技能名>/`，跨仓定制轻量 CLI 脚本迁入 `tools/`（直接以 `node tools/<脚本>.mjs` 调用，不改动模板维护的 `package.json`，后续 `template:pull` 均不会覆盖或报漂移）；工具配置合入主空间 `.claude/settings.json`（支持保底合并，追加不含个人绝对路径的团队白名单或 Hooks 不会触发模板漂移）、`.claude/` 子目录或根 `.mcp.json`（并在 `.env.example` 登记变量名）；
   - `duplicate`（多仓重复拷贝的规则、技能或配置项）→ 以当前已验证行为与安全约束为基线逐项比对差异，只增量合入确有增益且不放宽既有护栏（如禁强推、禁自动推送、凭据边界）的部分，原业务仓标记清理旧重复副本；
   - `repo-specific`（仅属单个仓库的目录说明、启动/测试命令、单仓领域规范或仅针对该子仓生效的命令/钩子）→ 文档与命令说明**保留在原业务仓不动**（若需从主空间触发单仓钩子或命令放行，改为限定该子仓路径的规则），仅按 [业务工程 Agent 入口模板](../../../harness/templates/agent-entry.md) 在其根 `AGENTS.md` 顶部前置指向本空间的回指链接（并可补一行 `@AGENTS.md` 的 `CLAUDE.md`）；
   - `installed`（用户本机全局安装的外部公共技能）→ 保持原样不搬运。
3. **分支保护执行**：用户批准清单后，先在本知识空间落盘迁入资料与共享配置，运行 `npm run knowledge:catalog && npm run check:content`（改了 `.mcp.json` 时补跑 `npm run workspace:init` 同步多端）；涉及移除业务仓重复副本或改写其已有 `AGENTS.md` 时，**必须在对应业务仓新建本地分支（如 `chore/workspace-onboard`）提交**，绝不直接脏改业务仓默认主分支，未经用户要求不自动 `git push`。
4. **输出纳管报告**：完成后运行 `npm run workspace:check`，汇总新增工程 `id`、清单每项资产最终去向、各业务仓新建的本地分支名及检查结果。
