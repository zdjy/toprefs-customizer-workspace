# 鼎裁商品设计平台

本仓为商品自定义设计项目的知识空间，集中维护需求、设计、技术方案、开发规则和任务进度。业务源码放独立工程，本仓前端仅服务于资料展示与编辑。

先读 [项目介绍](src/content/00-开始阅读/01-项目介绍.md)。在本目录启动 Agent，可说：**“我刚加入鼎裁商品设计平台，带我开始。”**

## 当前状态

- 项目标识：`toprefs-customizer`，单人维护。
- 知识分类：开始阅读、产品、设计、技术、运维、测试、空间配置。
- 阶段一知识空间已完成验收，通用业务流程已完成二十六轮澄清；[商品设计平台方案D1](src/content/03-技术空间/01-架构设计/02-商品设计平台方案.md)及关联[交互结构](src/content/02-设计空间/02-商品设计交互方案.md)已确认，现已形成T1任务清单，等待第二次确认并授权实施。首版同时覆盖裁判哨与服装，以保存导出为使用终点；[首版交付计划](src/content/01-产品空间/02-项目管理/02-首版交付计划.md)说明23项任务的交付顺序和资料门槛，完整任务真源在harness/tasks/project-bootstrap/task.md。
- 业务工程引用为空，预留同级 `toprefs-customizer-app`，尚未创建。
- 项目要求网页端适配移动端，先本机运行；D1采用Vue、TypeScript、NestJS、PostgreSQL，Konva平面编辑、Three.js三维预览。精确依赖版本随T1评审；商品、三维、商城登录、正式字体和制版资料及备份设备费用条件仍待核实。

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

构建成功不代表业务功能通过验收。业务源码尚未创建，业务运行、测试命令在工程初始化后登记。

完整检查已在隔离 Linux 环境通过（Node.js 22.23.4、Git、Bash，197项自动化测试全部通过）。当前模板在 Windows 原生执行完整测试仍有符号链接、POSIX权限、路径与换行兼容限制；Windows 可运行知识站及内容/本机配置检查，完整门禁使用 Linux 环境。具体步骤与边界见 [知识空间运行与发布](src/content/04-运维空间/02-知识空间发布手册.md)。

## 模板来源与维护

官方上游为 <https://gitee.com/panda-ai/ai-workspace-v2>，基础版本 `v0.2.81`，提交 `30a0b58c00c0043e4702eee40e35364c43150e41`。本次官方远端返回 403，经用户确认从本机模板 Git 副本克隆已提交版本，未带入其未提交内容。

`.template-version.json` 登记官方上游与实际基础 tag。远端不可访问时，漂移检查可在本次进程环境中设置 `AI_WORKSPACE_TEMPLATE_REPO` 为可信本地模板 Git 路径；不改全局配置，也不把个人路径写入共享配置。

项目资料在 `src/content/`，项目规范在 `harness/rules/project-*.md`，任务卡在 `harness/tasks/`，项目技能在 `.agents/skills/`，轻量工具在 `tools/`。不直接修改模板受管组件、脚本或依赖清单；升级前先使用模板预览命令检查影响。

空间出身档案见官方模板仓库。获用户确认的模板参考及历史卡已移入本机 `.workspace-trash/`，不属于本项目知识或验证记录。

**首次推送前必须配置并确认本项目自有知识空间远端。** 当前 origin 保留本次本地克隆来源，未改绑；不要向模板副本推送。本轮不自动提交、推送、创建远程仓库或部署。业务工程引用说明见 [code/README.md](code/README.md)。
