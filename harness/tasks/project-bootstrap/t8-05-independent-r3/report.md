# T8-05 第三轮 · B3 回归及隔离自动化验收

**本机自动化验收通过，建议关闭 B3。** 完整 T08 保持未签收。原套件 20/20 命令成功，扩展 161/161 断言通过。此轮由修复会话使用独立副本、独立数据库和独立于业务用例的验收脚本执行，未另由新会话评审。[第二轮报告](../t8-05-independent-r2/report.md)保留原始失败证据。

## B3 复现及修复

MVP 范围第 91 行、交互第 159 行、平台第 250 行及[任务 T8-03](../task.md#t8-本机平面效果图任务)要求获知下架即只读。EffectDialog.vue:74–89 核对保存修订与上下文后，在询问是否使用保存版本之前设置只读及下架提示。沿用现有恢复入口，不重置画布。

- 修复前⑤：[red.json](red.json) 与第二轮仅差 tests/e2e/effect-export.spec.ts。相同 Chrome 场景退出 1，2 failed、2 passed；两端断言预期“已下架”，实际“黑色 / 默认已保存”。
- 修复后⑤：[suite.json](suite.json) 中 effect-export 浏览器结果：["4 passed","场景 e2e/effect-export 通过"]。业务测试第 101–174 行检查取消、接受后的下架标识、禁用保存、隐藏编辑、检查上架入口，以及先修改再下架、重新上架后两层和未保存标识。
- 扩展⑤：[extra.json](extra.json) 搜 B3，18/18。桌面 1280 和 390 触摸，各测刚发现与已知下架、首导与复用、取消与确认。刚发现组在取消后先恢复上架再重新下架，独立验证接受分支。直接复现另两次见[桌面](1280-light-after-cancel.png)、[窄屏](390-dark-after-cancel.png)。恢复后持久化逐层比对通过 2 次，见 [桌面未保存](1280-light-known.png)、[窄屏未保存](390-dark-known.png)。
- 扩展失败清单：[]。测试进程异常：null。

## 联合回归

独立脚本保留第二轮断言，新增 16 次确认结果的只读状态核验。以下为通过的观测数（⑤），原始值在 extra.json 的 checks：

| 范围 | 实测 |
| --- | --- |
| A1 与登录保存 | 首次轮询中断后只查原任务 2，连续重试 2，关闭后迟到响应 2，保存结果核实后只接续一次 2 |
| B1、B2、C1 | 下架确认后实际下载与已保存清单匹配 8，恢复上架保留修改 4，DOM 与无障碍树 10 |
| V05 | 4 种尺寸、浅深偏好布局 8，PNG 全量解码 24，位置采样 8，背景/辅助线/总览 1。见[像素图](layers.png) |
| V06 | 换号拒绝 2，失败确认后重建 2，中断重启 1。原集成还覆盖换版、显式空规格、到期和退出 |

## 快照、命令与清理

业务 wt/t8-effect-export，c05fdd1；316 个文件摘要 4b755720448269782531b99ceee62c3ff0c96a37a8463c57417348fd0d5c3170。对照第二轮逐项替回原摘要后验证整体映射相同，仅 apps/web/src/views/editor/components/EffectDialog.vue、tests/e2e/effect-export.spec.ts 变化。对 T8 初始 306 项仍为 19 处差异。Node v22.23.3，Chrome 158.0.8127.109，依赖核对 300 项。本机脚本的初次换行语法错误在运行前已纠正，不计作产品失败。

空间根运行下列命令。保留本轮证据时先把两个 cjs 复制到新目录并替换路径；--red 仅适用修复前测试快照。脚本校验版本后使用独立临时目录、模拟账号、PostgreSQL 及 Compose 网络；未使用原预览或生产环境。原套件与扩展进程实取退出码 0、0。两者及红测剩余容器/网络/卷：[0,0,0]、[0,0,0]、[0,0,0]；临时副本已移除：true、true、true。

~~~sh
node harness/tasks/project-bootstrap/t8-05-independent-r3/run.cjs
node harness/tasks/project-bootstrap/t8-05-independent-r3/run.cjs --extra
~~~

| 命令 | 退出码 | 摘要（Vitest 文件数、用例数分列） |
| --- | --- | --- |
| `npm run check` | 0 | # pass 2 · # fail 0 · 6 passed · 18 passed |
| `npm run test:integration -- effect-export` | 0 | 1 passed · 1 passed · 场景 integration/effect-export 通过 |
| `npm run test:e2e -- effect-export` | 0 | 4 passed · 场景 e2e/effect-export 通过 |
| `npm run test:integration -- design-save` | 0 | 1 passed · 1 passed · 场景 integration/design-save 通过 |
| `npm run test:e2e -- design-save` | 0 | 7 passed · 场景 e2e/design-save 通过 |
| `npm run test:integration -- design-reopen` | 0 | 1 passed · 1 passed · 场景 integration/design-reopen 通过 |
| `npm run test:e2e -- design-reopen` | 0 | 1 passed · 场景 e2e/design-reopen 通过 |
| `npm run test:integration -- design-tmart` | 0 | 1 passed · 1 passed · 场景 integration/design-tmart 通过 |
| `npm run test:e2e -- design-tmart` | 0 | 3 passed · 场景 e2e/design-tmart 通过 |
| `npm run test:integration -- mall-session` | 0 | 1 passed · 1 passed · 场景 integration/mall-session 通过 |
| `npm run test:e2e -- mall-session` | 0 | 3 passed · 场景 e2e/mall-session 通过 |
| `npm run test:integration -- product-context` | 0 | 1 passed · 1 passed · 场景 integration/product-context 通过 |
| `npm run test:e2e -- product-context` | 0 | 1 passed · 场景 e2e/product-context 通过 |
| `npm run test:integration -- product-catalog` | 0 | 1 passed · 1 passed · 场景 integration/product-catalog 通过 |
| `npm run test:e2e -- product-catalog` | 0 | 2 passed · 场景 e2e/product-catalog 通过 |
| `npm run test:integration -- text-output` | 0 | 1 passed · 8 passed · 场景 integration/text-output 通过 |
| `npm run test:e2e -- text-output` | 0 | 6 passed · 场景 e2e/text-output 通过 |
| `npm run test:integration -- app-health` | 0 | 1 passed · 3 passed · 场景 integration/app-health 通过 |
| `npm run test:e2e -- app-health` | 0 | 4 passed · 场景 e2e/app-health 通过 |
| `npm run test:e2e -- mall-login` | 0 | 3 passed · 场景 e2e/mall-login 通过 |
| `node tools/drizzle.mjs migrate --test` | 0 |  |
| `npm run build --workspace @toprefs-customizer/design-core` | 0 |  |
| `npm run build --workspace @toprefs-customizer/contracts` | 0 |  |
| `npm run build --workspace @toprefs-customizer/worker` | 0 |  |
| `npm run build --workspace @toprefs-customizer/api` | 0 |  |
| `npm run build --workspace @toprefs-customizer/web` | 0 |  |
| `node tools/import-catalog.cjs --test --product-template=6` | 0 |  |

真机、系统读屏、真实商城跨设备归属、正式商品质量、三维和制版均未验证。未回写业务主目录或提交。任务卡与测试正文由父会话维护。
