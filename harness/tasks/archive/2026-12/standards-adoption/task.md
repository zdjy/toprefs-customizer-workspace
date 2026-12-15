# 任务：补齐规范入口、机械检查与前端 api 业务目录

## 目标与边界

- 预期结果：前端规范把 `src/api/` 改为按业务分目录（`<业务>/index.ts` 请求函数、`<业务>/parse.ts` 响应解析），并把现有 `health.ts` 迁到 `api/health/`；根 `AGENTS.md` 与业务仓 `AGENTS.md` 增加三份规范的入口与交付自检要求；业务仓 `tools/static-check.mjs` 增加可机械判断的规则。
- 任务类型：项目资料 + 关联业务工程（`toprefs-customizer-app`）。
- 完成标准：两仓检查通过；新增静态规则经反向探针确认会失败；未触碰 T02 未提交改动。

## 上下文

- 规范正文：`src/content/03-技术空间/02-前端设计/02-前端规范.md`、`03-后端设计/02-后端规范.md`、`03-后端设计/03-API规范.md`。
- 起始状态：知识空间与业务仓均有 T02 未提交改动，保留不动；本次只改入口文档、静态检查与 `apps/web/src/api/health` 拆分。

## 知识影响与跨仓爆炸半径

| 变化 | 当前权威正文 | 波及范围 | 完成状态 |
| --- | --- | --- | --- |
| 前端 `api/` 按业务目录命名 | `src/content/03-技术空间/02-前端设计/02-前端规范.md` | `apps/web/src/api/health/` 与 store 导入保持 `@/api/health` | 已完成 |
| 规范入口与交付自检 | 根 `AGENTS.md`、业务仓 `AGENTS.md` | 后续会话读取路径 | 已完成 |
| 机械检查扩展 | 前后端规范中的静态检查说明 | `tools/static-check.mjs` | 已完成 |

## 验证记录

| 检查 | 实际结果 | 证据 |
| --- | --- | --- |
| 业务仓 `npm run static:check` | 通过（95 个文件） | 命令输出 |
| 业务仓 `npm run check` | 通过：类型、静态规则、单元测试与构建 | 命令输出 |
| 新增规则反向探针 | 临时探针触发 console、v-html、内联 style、十六进制色、直引 ofetch、错误码未登记、v4 主键生成器全部报错，清理后恢复通过 | 命令输出 |
| 知识空间 `npm run check:content` / `check:harness` | 通过（32 篇文档） | 命令输出 |

## 交接

- 已完成：前端规范与 `apps/web/src/api/health/{index,parse}.ts`、两处 `AGENTS.md` 入口、`tools/static-check.mjs` 新增 7 类规则。
- 刻意未做 / 已知风险：`apps/web/src/views/TextOutputView.vue` 仍直接 `fetch` 字体二进制，属 T02 未提交文件，未修改，故未启用“禁止组件直调 fetch”的规则；T02 收口后应迁入 `src/api/` 并补规则。
- 未完成与阻塞：无。
- 下一步：T02 收口后处理上述 `fetch` 例外，并按规范验收清单自检。
- 结案归档：运行 `npm run task:archive -- standards-adoption`。
