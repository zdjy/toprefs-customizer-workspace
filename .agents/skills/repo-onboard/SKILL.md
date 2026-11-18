---
name: repo-onboard
description: 向知识空间新增关联、接入或纳管业务代码仓库，自动探查周边候选 Git 仓库，或盘点收拢存量业务仓中的历史文档、AGENTS.md/CLAUDE.md 与技能。日常跨仓编码或仅拉取已登记仓库时不自动启用。
---

# 业务仓纳管与 4 桶盘点收拢

在当前知识空间新增关联业务仓库（尤其是已有历史文档、规则或技能的存量老仓）时，按以下 4 步执行：

1. **自动探查候选并打通跨仓配置**：若用户未直接给出仓库路径或远端地址，先运行 `npm run workspace:discover`（支持 `-- --dir <上级目录>` 跨层级扫描，只读提取同级/周边 Git 仓的脱敏远端、最近提交日期及存量文档线索），按近期活跃度列出未关联候选仓供用户勾选确认；确认工程稳定 `id`、`name`、指向空间外部的可移植相对路径（如 `../<repo>`）、不含个人凭据的 `repo` 地址及可选的一句话 `note`（技术栈或改前必读提示）后，写入 `code/projects.example.json` 并运行 `npm run workspace:clone -- --projects <id>`（自动克隆或复用本机目录、刷新 `AGENTS.md` 首屏受管块，并同步本机 `code/projects.local.json`、`.claude/settings.local.json`、`.codex/config.toml` 与 `workspace.code-workspace`）。
2. **只读扫描与 4 桶分类审批**：只读扫描目标业务仓是否已有历史文档、`AGENTS.md`/`CLAUDE.md` 或技能目录（**严格跳过 `.env`、私钥等敏感文件，不主动读取**）。若为全新空仓，核对根 `AGENTS.md`/`CLAUDE.md` 回指入口就绪后直接执行 `npm run workspace:check` 收尾；若含存量资产，按以下 **4 桶**列成清单表交用户确认，**未获批准前不得写入或删改业务仓库**：
   - `shared`（跨仓通用文档 / PRD / 架构设计 / 接口契约 / 共享规范）→ 迁入本知识空间 `src/content/` 或 `harness/rules/` 对应目录，补齐标准元数据；
   - `duplicate`（多仓重复拷贝的规则或技能）→ 比对差异，取最新最全的一份迁入本知识空间，原业务仓标记清理旧重复副本；
   - `repo-specific`（仅属单个仓库的目录说明、启动/测试命令或单仓领域规范，如某服务独有的制作细则）→ **保留在原业务仓不动**，仅按 [业务工程 Agent 入口模板](../../../harness/templates/agent-entry.md) 在其根 `AGENTS.md` 顶部前置指向本空间的回指链接（并可补一行 `@AGENTS.md` 的 `CLAUDE.md`）；
   - `installed`（用户本机全局安装的外部公共技能）→ 保持原样不搬运。
3. **分支保护执行**：用户批准清单后，先在本知识空间落盘迁入资料并运行 `npm run knowledge:catalog && npm run check:content`；涉及移除业务仓重复副本或改写其已有 `AGENTS.md` 时，**必须在对应业务仓新建本地分支（如 `chore/workspace-onboard`）提交**，绝不直接脏改业务仓默认主分支，未经用户要求不自动 `git push`。
4. **输出纳管报告**：完成后运行 `npm run workspace:check`，汇总新增工程 `id`、清单每项资产最终去向、各业务仓新建的本地分支名及检查结果。
