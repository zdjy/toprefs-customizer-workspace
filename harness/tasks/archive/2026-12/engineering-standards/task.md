# 任务：编写后端、前端与 API 工程规范

## 目标与边界

- 预期结果：在知识空间技术空间沉淀三份现行规范——后端规范（`backend-standards`）、API 规范（`api-standards`）、前端规范（`frontend-standards`），把参考的通用规范按本项目实际技术栈、目录、信封、依赖与资料门槛改写，并从前端/后端目录说明链接。
- 任务类型：项目资料。
- 关联工程 ID：`toprefs-customizer-app`（只读对照，不改业务代码）。
- 完成标准：三份文档含完整元数据与「影响摘要」，内容与本机运行基线、D1、交互方案和实际代码一致；`npm run knowledge:catalog`、`npm run check:content`、`npm run check:harness` 通过。

## 上下文

- 需求、设计、测试资料链接：`src/content/03-技术空间/01-架构设计/02-商品设计平台方案.md`、`03-本机运行基线.md`、`04-文字与尺寸技术闭环.md`、`src/content/02-设计空间/02-商品设计交互方案.md`、`src/content/00-开始阅读/05-项目术语表.md`。
- 已确认决策与待验证假设：D1/T1 已确认；业务视觉、商城登录、真实商品与制版资料仍受门槛约束，规范中如实标注，不把待确认项写成已定稿。
- 起始提交与已有未提交改动：知识空间 HEAD `22d3538`，已有 T02 未提交改动（`04-文字与尺寸技术闭环.md`、目录说明、任务卡等）保留不动；业务工程 HEAD `e7a287a`，已有 T02 未提交改动，仅只读对照未修改。
- 已读取的 Agent 入口、集中规则与当前权威主题：根 `AGENTS.md`、`harness/README.md`、`harness/rules/coding-standards.md`、`data-security.md`、`knowledge-governance.md`、`project-workflow.md`、`spec-development.md`、术语表、D1、交互方案、运行基线、文字与尺寸技术闭环。

## 知识影响与跨仓爆炸半径

| 实现或决定的变化 | 当前权威正文 | 波及的上下游工程 / `verify-<id>` 路径 | 完成状态 |
| --- | --- | --- | --- |
| 新增后端规范（目录分层、配置、校验、事务幂等、worker、文件、日志、数据库、测试） | `src/content/03-技术空间/03-后端设计/02-后端规范.md` | 后续 `toprefs-customizer-app` 后端切片按此执行；不修改业务代码 | 已完成 |
| 新增 API 规范（路径版本、信封、状态码、错误码、幂等、鉴权、接口登记） | `src/content/03-技术空间/03-后端设计/03-API规范.md` | 前端请求层与后端接口切片共同遵守 | 已完成 |
| 新增前端规范（目录组件、状态、请求层、样式令牌、界面与无障碍、画布适配、性能、测试） | `src/content/03-技术空间/02-前端设计/02-前端规范.md` | 后续 `apps/web` 业务页面按此执行 | 已完成 |
| 目录说明增加规范入口 | `src/content/03-技术空间/02-前端设计/01-目录说明.md`、`03-后端设计/01-目录说明.md` | 知识站导航 | 已完成 |

## 执行计划与进度

- [x] 明确目标、爆炸半径与验收条件
- [x] 完成修改
- [x] 同步权威知识、相关图表与工程契约
- [x] 执行测试、复验与独立评审（本次为文档规范，未改业务代码，未启用 code-review）
- [x] 更新交接

## 验证记录

| 检查 | 环境/版本 | 实际结果 | 证据 |
| --- | --- | --- | --- |
| `npm run knowledge:catalog` | 本机，2026-12-15 | 通过：生成 31 篇文档知识目录 | 命令输出 |
| `npm run check:content` | 本机，2026-12-15 | 通过：31 篇文档元数据、链接、锚点与安全渲染校验通过 | 命令输出 |
| `npm run knowledge:lint` | 本机，2026-12-15 | 0 孤儿、0 超期、0 套话；仅 8 条代码标识符的术语表缺口提示，非领域术语不补词条 | 命令输出 |
| `npm run check:harness` | 本机，2026-12-15 | 通过 | 命令输出 |

## 交接

- 已完成和成果位置：三份规范文档与两个目录说明入口，见上表。
- 刻意未做 / 未实测项 / 已知风险：未修改业务工程代码；未新增 ESLint/Prettier/OpenAPI 等工具依赖，规范按现有 `tools/static-check.mjs`、`npm run check` 与 Vitest/Playwright 约定编写；业务视觉、商城登录等未确认项在文中标注为待确认。
- 未完成与阻塞：无。
- 下一步：后续业务切片按规范执行，发现规范与实现不一致时在同一次任务中修订正文。
- 涉及业务工程的相对文件路径与提交引用：只读对照 `toprefs-customizer-app` 的 `apps/api`、`apps/web`、`packages/contracts`、`tools/static-check.mjs`、`README.md`，未改动。
- 结案归档：运行 `npm run task:archive -- engineering-standards` 收归 `harness/tasks/archive/2026-12/`。
