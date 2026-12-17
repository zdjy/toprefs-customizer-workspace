# 鼎裁商品设计平台

本仓为商品自定义设计项目的知识空间，集中维护需求、设计、技术方案、开发规则和任务进度。业务源码放独立工程，本仓前端仅服务于资料展示与编辑。

先读 [项目介绍](src/content/00-开始阅读/01-项目介绍.md)。在本目录启动 Agent，可说：**“我刚加入鼎裁商品设计平台，带我开始。”**

## 当前状态

- 项目标识：`toprefs-customizer`，单人维护。
- 知识分类：开始阅读、产品、设计、技术、运维、测试、空间配置。
- D1方案与T1任务清单已确认并授权实施，当前处于 Changes。T01 本机运行基线与T02文字排版、毫米尺寸 PNG/轮廓 PDF 技术闭环已完成，T03游客平面编辑已定向回写主目录并完成复验，保留并发mock改动，见[游客平面编辑](src/content/03-技术空间/01-架构设计/05-游客平面编辑.md)。T04 [控制操作技术检查](src/content/03-技术空间/03-后端设计/03-API规范.md)已完成主目录复验，独立存储条件仍待落实。首版同时覆盖裁判哨与服装，以保存导出为使用终点；[首版交付计划](src/content/01-产品空间/02-项目管理/02-首版交付计划.md)导航23项任务，完整进度见 [任务卡](harness/tasks/project-bootstrap/task.md)。
- 同级独立业务工程 `toprefs-customizer-app` 已创建并登记引用；知识站不承载商品设计业务。运行入口、依赖与健康接口见[本机运行基线](src/content/03-技术空间/01-架构设计/03-本机运行基线.md)。
- 当前采用 Vue、TypeScript、NestJS、Drizzle、PostgreSQL，前端使用 Router、Pinia、Tailwind 与 shadcn-vue；T03已按授权候选接入Konva 10.14.0，Three.js三维留到相应切片。D5 已确认原页平台代验，T05-A 已定向回写业务主目录并通过复验。T06-A1～A4 已通过本机主目录验证，含商品目录、按规格编辑、保存及重开，见[测试记录](src/content/05-测试空间/01-测试资料说明.md#商品与保存)。双方已同意代验，T05-B 待补授权细节、受保护的联调环境及实施授权；真实商品、三维、正式字体、制版软件和独立备份条件仍待补齐。技术样例通过不代表首版业务验收。

## 本地打开知识站

需要兼容 Vite 7 的 Node.js；本次运行环境为 Node.js 22.23.3、npm 10.9.9。

```sh
npm ci
npm run workspace:init
npm run dev
```

使用终端实际输出的回环地址。前台运行按 Ctrl+C 停止；当前预览的实际地址、PID与停止方式记录在本机 `.local-preview/service.json`，不会提交。验证日志在 `.local-preview/`；当前开发服务的输出位置以服务记录和启动终端为准。

只读资料不必启动网站或配置角色。配置中心保存需选择 workspace 文件夹，或使用本地服务“仅授权本次配置读写”；文档和媒体另需“本地编辑 → 授权连接当前空间”。刷新或重启后可能需重新授权。角色是协作声明，不是权限锁。

详见 [连接与授权说明](src/content/06-空间配置/02-连接与授权说明.md)、[本地编辑与媒体](src/content/00-开始阅读/03-Workspace指南/02-本地编辑与媒体.md)。

## 开发与验证入口

从 [AGENTS.md](AGENTS.md) 读取规则；项目授权边界见 [project-workflow.md](harness/rules/project-workflow.md)，能力路由见 [harness/README.md](harness/README.md)。方案确认仅允许拆任务，任务清单再次确认并授权才允许业务实施。

| 命令 | 用途 |
| --- | --- |
| `npm run knowledge:find -- 关键词` | 定位当前权威正文 |
| `npm run knowledge:catalog` | 内容更新后生成知识目录 |
| `npm run check:content` | 内容、链接与目录检查 |
| `npm run knowledge:lint` | 只读知识健康巡检 |
| `npm run workspace:check` | 本机配置及工程入口校验 |
| `npm run check` | 模板漂移、自动化测试、规则、内容、媒体与构建综合检查 |
| `npm run build` | 类型检查并输出静态站 dist/ |

构建成功不代表业务功能通过验收。业务运行方式见 `../toprefs-customizer-app/README.md`，检查入口为 `npm --prefix ../toprefs-customizer-app run check`；真实场景由该仓 `test:integration`、`test:e2e` 执行，知识站检查不能替代业务验证。

完整检查已在隔离 Linux 环境通过（Node.js 22.23.4、Git、Bash，197项自动化测试全部通过）。当前模板在 Windows 原生执行完整测试仍有符号链接、POSIX权限、路径与换行兼容限制；Windows 可运行知识站及内容/本机配置检查，完整门禁使用 Linux 环境。具体步骤与边界见 [知识空间运行与发布](src/content/04-运维空间/02-知识空间发布手册.md)。

## 模板来源与维护

官方上游为 <https://gitee.com/panda-ai/ai-workspace-v2>，基础版本 `v0.2.81`，提交 `30a0b58c00c0043e4702eee40e35364c43150e41`。本次官方远端返回 403，经用户确认从本机模板 Git 副本克隆已提交版本，未带入其未提交内容。

`.template-version.json` 登记官方上游与实际基础 tag。远端不可访问时，漂移检查可在本次进程环境中设置 `AI_WORKSPACE_TEMPLATE_REPO` 为可信本地模板 Git 路径；不改全局配置，也不把个人路径写入共享配置。

项目资料在 `src/content/`，项目规范在 `harness/rules/project-*.md`，任务卡在 `harness/tasks/`，项目技能在 `.agents/skills/`，轻量工具在 `tools/`。不直接修改模板受管组件、脚本或依赖清单；升级前先使用模板预览命令检查影响。

空间出身档案见官方模板仓库。获用户确认的模板参考及历史卡已移入本机 `.workspace-trash/`，不属于本项目知识或验证记录。

知识空间与业务工程目前均已配置本项目 GitHub origin；每次推送前仍须核对目标并取得用户授权。本任务不自动提交、推送、创建远程仓库或部署。业务工程引用说明见 [code/README.md](code/README.md)。
