# 代码项目引用

此目录登记 workspace 关联的业务工程。业务源码保留在各自独立仓库，一个空间可关联前端、后端等多个工程。

## 本地配置

1. **一键新增关联仓库**：直接运行 `npm run workspace:add -- <本地路径或Git远端地址> [--group <分组>] [--note "<一句话职责或必读提示>"]`（自动写入共享清单与本机配置、按需克隆、刷新 `AGENTS.md` 受管块及三端跨仓权限，无需手改 JSON）。也可在 `code/projects.example.json` 中维护标准工程 `id`、`name`、`path` 及可选 `repo`、`defaultBranch`、`group`（关联仓库超过 15 个时自动按 `group` 折叠生成 `code/groups/<分组>.md` 二级索引，15 个以内保持平铺）、`note`；周边候选 Git 仓可跑 `npm run workspace:discover`（只读盘点本机 `~/.agents/skills`、`~/.claude/skills` 中可迁入共享的自建技能跑 `npm run workspace:discover -- --skills`）。
2. 在 workspace 根目录运行 `npm run workspace:init` 创建 `code/projects.local.json`（同时自动按操作系统建立 `.claude/skills` 链接、将 `projects.example.json` 共享工程速览同步进 `AGENTS.md` 受管块、将同 ID 工程的最新共享元信息 `name`/`repo`/`defaultBranch`/`note` 同步进本机配置，并将关联工程真实路径与根 `.mcp.json` 外部连接器同步至本机 `.claude/settings.local.json`、`.codex/config.toml` 与 `workspace.code-workspace`），已有个人路径与角色绝不覆盖；若需按 `projects.example.json` 自动增量合并新工程并克隆本机缺失的业务仓库，可运行 `npm run workspace:clone`（按需挑仓拉取跑 `npm run workspace:clone -- --projects <id1,id2>`，全量等价于 `npm run workspace:init -- --clone`）。
3. 也可手动修改 `code/projects.local.json` 中的本机路径：

```json
{
  "$schema": "./projects.schema.json",
  "version": 1,
  "workspace": { "name": "Ai Workspace" },
  "roles": [],
  "projects": [
    { "id": "web", "name": "示例前端", "path": "../example-web", "repo": "https://example.com/org/example-web.git" },
    { "id": "api", "name": "示例服务端", "path": "../example-api", "repo": "https://example.com/org/example-api.git" }
  ]
}
```

4. 运行 `npm run workspace:check` 验证路径。在附加 `git worktree` 中运行时，若当前工作树尚未创建 `projects.local.json`，会自动继承主工作树配置并将相对路径解析为真实绝对路径；若需隔离待修改的业务代码仓（避免多窗口共改同一份源码或受未完成分支干扰），优先运行 `npm run workspace:worktree -- isolate <任务标识> --projects <id> [--base <分支>]`——直接在已授权业务仓内部的 `.worktrees/<任务标识>` 基于干净主干（优先 `origin/<默认分支>`）切出分身，当前对话无需重开即可直接读写（若已在外部工具切好的空间 Worktree 内，`isolate` 可省略 `<任务标识>` 自动对齐分支并更新该工作树本地配置）；需连同知识空间一起分身时运行 `npm run workspace:worktree -- create <任务标识> --projects <id>`，完工提交后先跑 `npm run workspace:worktree -- list` 核对合并态（已合入·可回收 / 未合提交）与未提交改动，再用 `npm run workspace:worktree -- remove <任务标识>` 回收。

支持当前操作系统的绝对路径、`~/`，以及相对 workspace 根目录的路径。路径必须指向 workspace 之外的目录，符号链接按真实位置判断。不同工程的 ID 和真实路径必须唯一；名称可以相同。空列表表示尚未关联工程，可以先做设计和资料管理。

团队提交 `projects.example.json` 和 schema，个人路径与角色保存在 `projects.local.json`，应只留在本机。新空间修改示例的空间名称后重新初始化，不将业务源码放入此仓库。

`projects.local.json` 已由 `.gitignore` 忽略并取消 Git 跟踪，本机文件保留。复用模板时排除旧的本地配置，用共享示例重新初始化。若配置曾被误提交，需执行 `git rm --cached code/projects.local.json` 后提交，仅修改 `.gitignore` 无法停止跟踪。

## 角色选择

网页右上角“空间配置”可添加代码仓库并多选角色；也可运行 `npm run workspace:role -- FE QA`。本地配置使用 roles 数组，例如 `"roles": ["FE", "QA"]`，初始为空数组。旧 role 单角色配置仍可读取，保存时自动转换。共享职责见 `harness/roles.json`，角色技能位于 `.agents/skills/`。

## 与网页编辑的关系

本配置供本地命令和 Agent 定位业务工程。静态网页不读取它，也不把本机路径发布到网站。网页编辑器记住的是 workspace 自身的文件夹授权，两者独立。这里的空间名称是本地协作元信息，网页品牌仍由模板页面维护。

运行 `npm run dev` 时，配置中心可授权绑定当前服务所在的 workspace。确认面板展示目标目录，授权后用于读取和保存 `code/projects.local.json`（本机未初始化时自动用 `code/projects.example.json` 预填草稿；保存时自动同步本机 `.claude/settings.local.json`、`.codex/config.toml` 与 `workspace.code-workspace` 跨仓配置；点击“保存并同步到团队共享清单”时还会自动将个人绝对路径脱敏为同级相对路径，写入 `code/projects.example.json` 并刷新 `AGENTS.md` 受管速览块）。无需浏览器提供文件夹选择接口，导入草稿也会在绑定后保留。保存检查原文件是否变化，遇到其他程序的修改会拒绝覆盖；可下载草稿，再重新读取并合并。

授权只在当前页面会话有效，可点击“解除绑定”撤销；刷新页面或重启服务后重新授权。需要配置其他 workspace 时，从该空间启动开发服务并打开其地址。此服务仅接受本机、同源请求，不接收任意文件路径；生产静态站点继续使用文件夹授权或导入、下载方式。

接入外部工具前，参阅[使用指南的「首次接入外部工具（MCP）」](../src/content/00-开始阅读/02-Workspace-AI新范式介绍.md)与[外部工具接入模板](../harness/templates/mcp-recipes.md)，确认凭据加载、桥接限制和只读验收步骤。

## 工程边界

`workspace:check` 与常规读写仅校验配置和目录（并同步本机 `.claude/settings.local.json`、`.codex/config.toml` 与 `workspace.code-workspace`），不静默触发 clone、安装依赖、执行脚本或修改业务仓库；仅在运行 `npm run workspace:clone`（含 Agent 执行跨仓任务发现目标工程缺失时按需调用）时克隆已声明 `repo` 的缺失工程（已存在目录自动跳过），并在目标仓库缺少根 `AGENTS.md` 时自动补建指向本空间的最小 `AGENTS.md` 与 `CLAUDE.md` 回指入口（多个空间共用同一仓库时会在 `parent-links` 受管块内自动追加新空间入口；手写无受管块的已有文件绝不覆盖，纳管含历史文档或规则的存量老仓时按 [repo-onboard 技能](../.agents/skills/repo-onboard/SKILL.md) 做 4 桶盘点收拢）。开始业务任务时先读取目标仓库自己的 Agent 约定，具体实现、构建、测试和提交均在目标仓库完成。

如需在本机 `git push` 前自动校验配置同步与文档断链，可运行 `npm run workspace:hooks` 启用轻量 `pre-push` 门禁（卸载运行 `npm run workspace:hooks -- --remove`）；远端仓库亦自带 `.github/workflows/workspace-check.yml` CI 检查。
