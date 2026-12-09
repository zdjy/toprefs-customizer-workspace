# Ai Workspace

**ai研发知识管理空间**

一个可复制的项目级 AI 研发知识管理模板：一个项目一个 workspace，统一管理需求、设计、技术方案、测试资料、工程引用和协作记录。复制基础工程后，替换项目介绍与资料，即可为新的项目建立独立空间。

业务源码保留在独立工程，本仓库中的前端代码用于展示和编辑 workspace 资料。`code/` 维护业务工程引用，每个人通过本地配置关联自己的工程路径和角色。共享配置示例与个人配置分开维护。

**刚加入？** 直接打开[项目介绍](src/content/00-开始阅读/01-项目介绍.md)，不必安装软件。也可以在仓库根目录打开 Agent，说「我刚加入，带我开始」，或直接交代具体任务。

## 空间目录与配置说明

详细的目录树、各知识空间职责、Harness 文件用途、关键配置及验证入口，见 [Workspace 目录与配置指南](src/content/00-开始阅读/02-Workspace-AI新范式介绍.md#目录怎么分工)。新成员先区分权威正文、团队规则、个人配置和派生产物，再按角色维护对应目录。

## 需要打开本地知识站时

```sh
npm ci                  # 仅在依赖尚未安装时
npm run workspace:init
npm run dev
```

打开终端显示的地址。只查资料不需要运行以上命令。处理业务代码时才按工程 ID 定位：优先复用本机仓，位置不明用 `npm run workspace:discover` 查找；确实缺仓时运行 `npm run workspace:clone -- --projects <工程ID>`。

一个空间可以引用多个业务工程，未关联时可保留空列表。初始化不会覆盖已有配置，也不会修改业务仓库。详见 [代码引用配置](code/README.md)。

复制为新项目时，排除个人配置、依赖、构建产物和旧任务执行记录，按 [模板复制说明](harness/README.md#为另一个项目复制模板) 更新品牌与项目资料；本地目录重命名为 `<项目标识>-workspace`（如 `ai2cc-workspace`），不沿用模板目录名，避免与模板仓库或其他项目空间混淆。品牌素材同步替换 `public/brand/`（logo 与首页横幅）、`public/favicon.svg` 并更新 `src/site.config.ts` 引用——生成字标须为深色单色透明底（深色主题靠 `filter:invert(1)` 自动反相），纵横比与模板原图一致（logo 约 2:1、横幅 1378×666），替换后运行 `npm run media:manifest`。`code/projects.local.json` 已由 `.gitignore` 忽略并取消 Git 跟踪，共享示例保留在 `code/projects.example.json`；若本地配置被误提交，需先 `git rm --cached` 取消跟踪，仅添加忽略规则不影响已跟踪文件。

## 页面配置入口

点击右上角“空间配置”，可管理代码引用、多选角色、查看目录约束和 harness。连接本地 workspace 后保存；不支持文件夹访问的浏览器可导入、下载 JSON。

只浏览知识站无需连接。配置中心与 Harness 管理共用工作目录：首次点“选择 workspace 文件夹”；同一浏览器重新打开同一站点时，权限仍有效且目录可读就自动连接。显示“已记住”时点“允许访问并连接”，无需重选；目录失效时按提示重新选择。

通过 `npm run dev` 打开的配置中心另有备用方式“仅授权本次配置读写”（与工作目录二选一）：确认目标目录后，即使浏览器没有文件夹访问接口，也可读取、保存 `code/projects.local.json`（本机未初始化时自动从 `code/projects.example.json` 预填工程列表；保存后自动同步本机 `.claude/settings.local.json`、`.codex/config.toml` 与 `workspace.code-workspace` 跨仓配置；点击“保存并同步到团队共享清单”时还会自动脱敏本机路径并更新 `code/projects.example.json` 与 `AGENTS.md` 首屏速览）。导入的草稿在绑定时保留，点击保存才写入；可随时解除绑定，刷新页面或重启服务后需要重新授权。“本地编辑”提供独立的文档与媒体授权；Harness 编辑继续使用浏览器文件夹授权。静态构建不包含这个本地服务。

在左侧 **空间配置 → Harness 管理** 可直接修改 Agent 工作规则、角色目录约束、协作说明和角色技能。规则默认随工程提供，页面保存写回工程文件，产品经理无需修改前端代码。

## Agent 协作与 harness

每次 AI 任务先读根目录 [AGENTS.md](AGENTS.md)（Claude Code 通过根目录 `CLAUDE.md`、跨平台 `.claude/skills` 链接、共享 `.claude/settings.json` 白名单与强推 / `reset --hard` / `clean -f` / `branch -D` 等危险 git 命令拦截及自动同步的 `.claude/settings.local.json` 跨仓授权；Codex 通过自动同步的本机 `.codex/config.toml`（`writable_roots` 与根 `.mcp.json` 外部连接器桥接）；Cursor / VS Code 通过自动生成的本机 `workspace.code-workspace` 多根工作区，共同获得一致跨仓体验）。日常跨仓研发推荐优先从本 workspace 启动会话；项目总目录和各业务仓库通过最小 `AGENTS.md` 兜底链接到这里，详细规则只在本 workspace 维护。多人协作或跨仓开工先运行 `npm run task:start`（同步空间远端并只读巡检关联业务子仓分支、脏状态与远端同步时效，联网刷新远端落后计数跑 `npm run task:start -- --fetch`）；多窗口并发修改业务代码时通过 `npm run workspace:worktree`（优先跑 `npm run workspace:worktree -- isolate <标识> --projects <id>` 在已授权业务仓内原地基于主干切分身、免重开会话；需连空间一起分身跑 `npm run workspace:worktree -- create <标识> --projects <id>`；`npm run workspace:worktree -- list` 查看 / `npm run workspace:worktree -- remove <标识>` 回收）隔离执行；`npm run workspace:debt` 汇总本空间与关联业务仓代码里的 `shortcut:` 临时捷径，标出未写升级条件的条目。工作流程、资料模板、验证和交接约定见 [workspace harness](harness/README.md)。设计、架构、服务与工程契约变化必须在同一次任务中回写知识空间，更新相关图表和入口，用户无需另行提醒；业务构建通过、更新 README 或写任务日志都不能替代知识沉淀。

- 产品、视觉与技术资料：`src/content/` 既有分类。
- 测试与验收：`src/content/05-测试空间/`。
- 关联工程和外部来源：在相关资料正文中注明工程 ID、版本或来源链接，不写个人路径；有实际资料时再建立索引。
- 本地代码引用：`code/projects.local.json`，不提交、不发布到网页。
- 任务记录与可复制模板：`harness/tasks/` 和 `harness/templates/`。
- 各业务工程的执行规则在 `harness/rules/` 由项目自行维护，模板内置数据安全、知识治理与 Spec 开发三条通用规则。

## 本地运行

需要 Node.js 22.12+（或满足 Vite 7 要求的版本）。

```sh
npm install
npm run dev
```

## 构建与部署

```sh
npm run build
npm run preview
```

将 `dist/` 整体部署到任意静态托管服务。使用 hash 路由，无需服务器路由回退；相对资源路径支持子目录托管。知识阅读不依赖后端或数据库。修改 Markdown 后需重新构建发布；发布由 OP（运维）角色统一执行：汇集各角色提交、运行 `npm run build` 并部署 `dist/`，配置了 CI 自动构建的项目以流水线为准。

## 知识管理

从站内“项目知识导航”找到当前范围和权威主题。导航默认只看当前资料，可切换后续规划、参考、历史或全部；审批状态独立展示。所有角色遵循 [知识治理规则](harness/rules/knowledge-governance.md)，修改同一主题的正文，不反复新增版本PRD。

AI检索：`npm run knowledge:find -- 关键词`；内容修改后运行 `npm run knowledge:catalog`，再执行 `npm run check:content`。机器目录 `harness/knowledge-catalog.json` 从正文元数据与引用生成。

## 内容维护

在 `src/content/` 添加 Markdown，文件夹自动成为多层分类；默认按数字前缀排序，显示时会去除前缀。可按住目录或文档行上下拖拽调整同级顺序，也可从“…”选择上移、下移、置顶或置底。手动顺序保存在 `src/content/.navigation.json`，刷新、重新连接和构建后继续生效；该文件可随项目提交。文档头部支持 `title`、唯一的 `slug`、`description`、字符串 `date` 和 `status`。移动文件时保留 slug 即可保持文章链接。

正文从 `##` 开始，二三级标题生成大纲。文档间使用相对 `.md` 链接。图片放在 `public/images/`，正文引用 `./images/文件名`，该路径相对于站点入口。正文支持 Mermaid 图表，预览与发布站点都会渲染。

详见站内「内容写作指南」。默认禁用 Markdown 原始 HTML。请勿把私人或敏感文档放进公开静态产物。

## 技术结构

- Vue 3 + TypeScript + Vite
- shadcn-vue（Reka UI）+ Tailwind CSS 4
- markdown-it + markdown-it-anchor + highlight.js + Mermaid
- YAML 文档元信息

`src/lib/content.ts` 负责内容解析、导航树和内部链接解析；`src/components/NavTree.vue` 提供递归目录；`src/App.vue` 提供文章导航、阅读及移动端交互。

## 当前范围

包含嵌套分类、Markdown 预览、代码高亮与复制、Mermaid 图表、图片放大、文章大纲、前后篇导航、文章链接、移动端目录、404 状态。文档随应用一起加载，适合初始知识规模。

初始内容说明模板自身的定位与使用方法，复制后应替换为新项目的真实需求、设计与验证记录。当前不包含团队账号、在线权限管理、实时多人协同和服务端资料存储；角色目录范围属于人和 Agent 的协作约定。

## 本地可视化维护

在左侧目录树悬停某一行，点击右侧“+”创建资料。目录下创建子项，文档旁创建同级项，顶部“文档”旁创建根目录项。选择文档或目录后，面板固定显示保存位置；创建后自动展开目标层级。触屏设备常显创建按钮。

通过 `npm run dev` 启动后，点击“本地编辑 → 授权连接当前空间”，核对目标路径并选择“允许并连接”。即使浏览器不支持文件夹选择，也可以编辑、新建 Markdown、创建目录和保存媒体。开发服务仅接受本机同源请求，文档授权可维护 `src/content`、`public/media`，并为删除操作写入专用的 `.workspace-trash` 恢复目录；个人配置与团队规则不包含在文档编辑授权中。

在支持 File System Access API 的桌面 Chrome/Edge 中，也可选择 workspace 根目录并授权直接读写。文档写入 `src/content`，媒体以 UUID 文件名写入 `public/media`，保存前的媒体仅作为内存草稿。本地服务模式限制单个媒体 20 MiB、单次媒体总量 40 MiB、单篇 Markdown 2 MiB。

本地服务授权在刷新页面或重启服务后需重新确认；编辑期间失效或主动解除连接时保留当前草稿，重新授权后可继续保存。静态部署不包含本地服务，不支持文件夹 API 的浏览器仍可阅读。视频粘贴取决于来源应用能否提供文件，也支持直接选择文件。尺寸仅影响显示，不重采样原始媒体。浏览器授权目录会保存在本机 IndexedDB，刷新时在权限仍有效的情况下自动连接，权限未保留时需手动允许访问已记住的目录。

保存前比较磁盘原文，避免覆盖外部编辑。文档提交成功和读取刷新失败会分别提示。开发模式下 Markdown 热更新保留编辑器与未保存草稿。修改本地文件后，线上站点需重新构建发布。

## 删除文档与目录

本地开发页面中，点击文档或目录行的“…” → “删除文档 / 删除目录”。确认框展示标题、路径及目录内的文档、子目录和其他文件数量（含隐藏文件）；只有点击“确认删除”才执行。默认焦点在“取消”，也可按 Esc 取消。确认期间文件发生变化时，需重新读取范围再确认。

删除沿用文档编辑授权。尚未连接本地服务或当前使用文件夹直连时，弹窗先展示开发服务的空间名称与路径，点击“连接并读取删除范围”后，再单独确认删除。根目录、配置中心、Harness 管理以及含这些管理页面的目录不提供删除；静态部署不显示删除入口。

原文件或整个目录会移动到 `.workspace-trash/<删除记录>/deleted-<原名称>`，同级 `deletion.json` 记录原路径和时间。该目录已加入 Git 忽略，不进入静态构建，开发服务器也禁止访问；共用图片与视频保留。恢复时先核对记录中的原路径仍为空，再在本地将副本移回原路径并刷新页面；原路径已被占用时先比较内容，不要覆盖。暂不提供网页恢复按钮，原手动排序需重新调整。

删除后自动刷新导航；删除正在阅读的文档或其父目录时跳转到可用首页。原有文档中指向被删资料的链接不会自动改写，可通过 `npm run check:content` 定位并修正。不要将 `.workspace-trash` 复制到新项目。

## 项目能力扩展说明

- **语音服务**：内置语音能让需要它的项目少一次接入，但也会把在线服务和密钥配置带进通用模板。因此模板不内置语音，由需要的项目自行接入。
- **服务发布流水线**：`scripts/workspace-pipeline.mjs` 与 `scripts/pipeline/` 提供本地演练与远程发布执行能力，配套页面组件已内置。项目创建 slug 为 `workspace-deployment-pipeline` 的文档后即可在站内使用发布管理页面，文档写法可参考实际项目的运维空间说明。
- **架构契约校验**（`project-architecture` / `engineering` / `database` / `visuals` 等）：模板未内置，属于各项目按自身工程契约扩展的检查，可在 `scripts/` 参照现有检查脚本自行添加。
- **只读原始源留档区（按需选配）**：若项目频繁需要留存外部长调研、会议逐字稿或 PDF/HTML 原稿作为溯源底座，可在项目空间约定独立只读归档目录（如 `raw/` 或标记为 `lifecycle: reference` 且排除常规检索的归档区），规定 Agent 只读禁改并注明来源与采集日期，再通过 `knowledge-lint` 的 Ingest 模式提炼编译进 `src/content/` 权威正文；仅靠 `task-intake` 与外部链接已够用时无需新增目录。
- **业务仓确定性代码门禁清单（按需选配）**：模板本身保持零外部二进制依赖；高风险业务仓如需把复杂度、代码重复率或测试有效性升级为自动化 CI 门禁，可按各自语言生态单独接入成熟工具——TypeScript / JS 生态可选 `eslint` `complexity` 规则、`jscpd`（结构重复度）、`stryker`（变异测试）；Python 生态可选 `radon`（圈复杂度）、`jscpd` 或 `pylint` 重复检测、`mutmut`（变异测试）。建议存量仓先只对新增/改动范围启用，不强塞进模板级 `npm run check`。

## 模板与项目空间的同步约定

2026-11-12 起，通用能力与业务资料按以下规则分工，避免模板与项目空间再次分叉：

1. **通用能力一律在模板仓库（本仓库）开发**：`src/` 前端代码、`scripts/` 脚本与检查、`.agents/skills/` 技能、`harness/rules/` 通用规则。变更须通过 `npm run check` 再提交。
2. **项目空间（如 ai2cc-workspace）维护本项目自有资料与工具**：`src/content/` 业务文档、`harness/tasks/` 任务记录、`code/` 仓库配置、`harness/rules/project-*.md` 项目专属规范、`.agents/skills/<项目技能>/` 业务自有技能及 `tools/` 项目定制轻量 CLI 脚本（直接以 `node tools/<脚本>.mjs` 调用），不直接修改模板代码层与 `package.json`。
3. **项目空间需要新能力时从模板拉取**：初始化后运行 `npm run template:init -- --repo <模板仓库地址> --base <tag>` 登记 `.template-version.json`，此后用 `npm run template:pull -- --to <tag>` 同步模板拥有路径（升级前可先跑 `npm run template:pull -- --to <tag> --dry-run` 只读预览将变更的文件清单；同步涵盖 `src` 代码层、`scripts`、点名列出的内置通用规则与内置技能；`.claude/settings.json` 采用保底合并，自动补齐模板基础白名单并保留项目追加的命令权限与 Hooks；项目特有的工程规范建 `harness/rules/project-*.md`、业务自有技能放 `.agents/skills/<项目技能>/`、定制 CLI 脚本放 `tools/`，与 `src/content`、`public/media`、`harness/tasks` 及项目品牌（`src/site.config.ts`、`index.html`、`public/brand/`、`public/favicon.svg`）一样均不覆盖、不报漂移，也不删除项目侧自有文件），提交信息注明取自模板版本。
   从 v0.2.12 或更早版本首次升级时，执行的是旧同步脚本。若品牌仍有定制，请先在 `.template-version.json` 的 `exclude` 中加入 `src/site.config.ts` 和 `index.html` 再拉取；若此前已被覆盖，升级后从项目 Git 历史恢复这两个文件。
4. **项目空间临时修改了通用代码（如紧急修复）**，须在两周内去掉业务字样回流模板；逾期未回流登记为技术债。`npm run template:check` 对比基础版本检测模板拥有路径的本地漂移，已纳入 `npm run check`，未通过即视为未回流。
5. 模板发版以 `package.json` 的 `version` 递增为准，发布时打同名 Git tag 供项目空间 `template:pull` 定位；各项目空间在 README 记录自己基于的模板版本。
