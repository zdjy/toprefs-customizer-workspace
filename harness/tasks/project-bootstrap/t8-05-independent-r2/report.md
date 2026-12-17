# T8-05 第二轮独立评审与自动化验收

**本机不建议签收，完整 T08 不签收。** 首轮 A1、B1、B2、C1 的原复现均通过。新增 1 项已证实阻塞 B3：应用查到商品已下架，取消下载确认后仍可继续改稿。扩展验收 143/145 通过，两次失败分别来自桌面和触摸模拟的同一行为。[原套件输出](suite.json)和[扩展原始观测](extra.json)只对应本轮，首轮见[原报告](../t8-05-independent/report.md)。

## [Blocker] B3 高，未通过，⑤，开放

依据：MVP 范围第 91 行、交互方案第 49、159、171 行、商品设计平台方案第 250 行、[任务卡 D9 与 T8-03](../task.md#d9-本机平面效果图方案)。编辑器**已经获知**下架就应停止编辑和保存。本条不要求主动推送下架事件。

1. 用合成账号在商品 1 规格 1 保存三层，生成第 3 版，关弹窗。页面不刷新，在独立库把此商品 listed 设为 false，再点下载效果图。
2. 等到明确提示“商品已下架。仅下载已保存的第 3 版，当前未保存的修改不会包含在内。”后取消；等弹窗关闭、渲染及网络结算。两端均确认一次，导出 HTTP 空，未写设计，这部分符合 B1。
3. 查看状态、保存按钮、添加文字入口并实际添加文字。两端均显示“已保存”，保存启用、添加文字可见，实际变为“未保存更改”，图层 4 / 20。下次导出尝试保存被拒后才进入只读。未发现下架保存落库或原内容丢失。直接证据：extra.json 搜 B3、delist unseen；[桌面](1280-light-after-cancel.png)、[390 触摸](390-dark-after-cancel.png)，对比[桌面只读](1280-light-known.png)、[390 只读](390-dark-known.png)。

定位：业务 apps/web/src/views/editor/components/EffectDialog.vue:58–85 读取 current.listed 后只决定是否确认，未同步编辑器；stores/editor.ts:153,254,284 在重开或保存 410 后才限制提交。EditorView.vue:354,359,417 依据 readOnly 控制编辑入口。tests/e2e/effect-export.spec.ts:126–149 在取消后反而依赖仍可添加文字，故原用例通过无法证明只读。

修复建议：核实账号、设计、上下文、修订仍匹配后，在弹出确认前同步只读，不清空本地内容。重测取消和接受返回后均禁编辑、禁保存，可检查重新上架。另起下架前已有本地修改的用例验证保留；复跑本脚本时如只读正确，journey 会先重新上架再加第四层。matrix 的 fresh 组也要检查确认后的只读状态。本轮没有改实现或原有测试。

## 首轮台账及联合验收

运行应用证据⑤见 extra.json 的 checks，代码和规范引用为②，原套件自动检查为④；未测项不据静态推演判通过。以下已通过项均无独立阻塞。

| 编号 | 结论 | 复现与实测 |
| --- | --- | --- |
| A1 / T8-02 | 通过⑤，原高阻塞关闭 | 1280 浅色与 390 深色：第 3 次保存后中断第一次状态 GET，等 SQL 首任务 succeeded，点重试。poll retry 各 1 POST、1 操作号、1 新任务，两次 GET 标识摘要相同；重试前后全设计 jobs/ops/revisions/latest 均 3/3/3/3。保存序列 POST、PUT、PUT。连续中断两次另测 repeat，1 POST、3 GET，始终原任务。 |
| A1 失败重建、迟到响应 | 通过⑤ | faults late 暂扣真实 200，Escape 后才放行，等 requestfinished，弹窗未重开。删除总览再下载正面得 503，入口隐藏；首次重试查到 failed，仅显示失败，仍 1 POST；再点重试恢复成功，2 操作、2 任务、1 修订。此处为缺件导致的失败；另测 API 中断恢复。 |
| B1 / T8-03 | 通过⑤，原高阻塞关闭；只读另见 B3 | 桌面与 390 × fresh 刚下架 / known 已知下架 × first 首导 / reuse 复用共 8 组。各先取消再确认，逐次等待原生确认和弹窗状态。取消均无导出请求；接受仅第 1 版，另 8 次浏览器正面下载逐一匹配库中清单，且均等于单层基准图。每组 1 任务、1 操作号、1 修订。复用组取消后接受可再次 POST 同操作号，累计 2 POST，未新增任务；这不是 A1 的直接状态重试。已知下架由带修改 PUT 实际 410 触发。 |
| B2 | 通过⑤，原中非阻塞关闭 | 两端已知下架取消、接受后均见“已下架 · 有未保存更改”。重新上架检查后仍 4 / 20、未保存；手动保存后 SQL 逐版图层 1、2、3、4，第 4 版前三层与第 3 版逐字段一致。见 relist、persisted after relist。 |
| C1 | 通过⑤，原低非阻塞关闭 | 8 组普通状态和两端只读共 10 次：实际 #unavailable-help、唯一 aria-describedby 引用和 Chrome Accessibility.getFullAXTree 一致，generic、StaticText、InlineTextBox 可查；普通提示允许保存并下载效果图，只读注明已保存版本，均说明制版资料暂未开放。8 组成功弹窗 staleHelp=false。未测系统读屏播报。 |
| 登录、保存、换号 | 通过⑤ | 取消登录无保存/导出，登录后接续。两端 PUT 实际 200 后丢响应且首次回执核实失败，未导旧版，再核实只续接一次。原 Chrome 用例模拟保存 409 不导出；overlap 实际旧修订写入 409。同页换号后点击下载，两端 403、no-store、0 下载，重试提示重新登录原账号。 |
| T8-01 / V05 | 通过⑤，限练习图 | 1280×900 Enter 与 Escape，390×844、320×640、844×390 触摸模拟，各浅深偏好，应用保持明亮。8 组各 3 次真实浏览器下载共 24 次，Sharp 全量解码，三类 SHA256 各自一致，sRGB 带 ICC。另 8 次 B1 只核摘要。无横向溢出，按钮 50×44、78×44，横屏内部纵向 24px，Escape 归焦。[390](390-dark.png)、[横屏](844-light.png)。 |
| T8-03 / V05 固定版本 | 通过⑤，限样例 | 并发相同操作返回同任务，running 时保存空白新版。API 取图：591×581 原图对应 2048×2013 双面及 4096×2013 总览。8 点检查低清 2×2 图、翻转、90°、遮挡和 50% 透明度；旧背面字色 1206 像素，正面范围外差、总览拼合差、空白版与参考背景差均 0（背景容差 3）。[局部图](layers.png)。原集成 effect-export.integration.test.ts:104–125 验证显式空规格 6 换版下架后取原模板。未证明真实工艺定位。 |
| T8-04 / V06 | 通过⑤，限所测分支 | 原集成 :55–84,97–138 异号查取 404、损坏整套拒发、调整到期后查取 404、退出 401。独立删除总览，查询仍 succeeded，下载时校验才 503、failed、空清单、清目录；成功下载检查 no-store。input.json 已落盘强停独立 API，重启后失败、清目录，原修订手工重试成功。 |

## 版本、复跑和命令结果

空间 master 3075c95，原有 17 项已跟踪修改、337 个未跟踪文件，暂存空。业务目标 ../toprefs-customizer-app/.worktrees/t8-effect-export，wt/t8-effect-export，c05fdd1..HEAD 空，暂存空；git diff HEAD 有内容差异 29 文件，另 219 未跟踪，不能把历史在途改动全算给 T8。按 git ls-files -co --exclude-standard -z 去空排序，逐文件字节 SHA256 映射 JSON 再哈希，316 文件复核为 **a09bb9ed86182a5fa674cfaa10ada09d1b33daebfe3d8690213ddfe092838984**。与指定值及两份执行记录一致。306 项 t8-base.json 无缺失，19 项增改恰为 t8-diff.json 的 18 项加 tests/e2e/design-tmart.spec.ts。逐项值见 deltaHashes。按简报重点审查 EffectDialog.vue、EditorView.vue、design-tmart.spec.ts、effect-export.spec.ts；首轮结果只有整体摘要，不能独立反推两轮恰仅四文件变化。

知识依据：任务卡 815–850、首版交付计划第 25 行、MVP 第 64–65、91、123 行、交互第 159–171 行、平台第 250、279–285、387–388 行、前后端规范末尾清单、API 第 265–282 行、测试资料第 110 行起。workspace:check 显示一个业务引用，无业务 verify features 目录。知识正文、任务卡及其门禁由父会话维护。

从空间根运行，先把 [run.cjs](run.cjs) 和 [accept.cjs](accept.cjs) 复制到新证据目录以免覆盖；只适用于指定在途快照。Windows Node v22.23.3，本机 Chrome 158.0.8127.109，Docker 本地 postgres:18-alpine；复制非共享依赖并重建工作区链接，按锁文件核对 300 个已装版本，未拉取依赖。两份随机独立 Compose 项目、测试库和私有目录，端口 26351–26357、26451–26457，网络 10.238.192.0/28、10.238.193.0/28。未使用 15280/13280、真实商城或生产数据。

~~~sh
node harness/tasks/project-bootstrap/t8-05-independent-r2/run.cjs
node harness/tasks/project-bootstrap/t8-05-independent-r2/run.cjs --extra
~~~

原套件记录 20 条，脚本退出标记 0。各命令如下，Vitest 两个 passed 分别为文件和用例。扩展迁移、五个工作区构建、导入均 0，accept 子进程与外层退出标记均 1，step=done，失败仅上述两条 B3，无测试异常。初次脚本组装的语法、命令截断和扫描正则错误已纠正，均不计业务失败。后台启动，外层值取脚本清理末尾记录，未另取 shell wait 状态。

| 命令 | 退出码 | 提取结果 |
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

原套件及扩展的副本摘要复核 true/true，临时副本移除 true/true，按项目标签核对剩余容器、网络、卷分别 [0,0,0] 和 [0,0,0]。仅清理本次资源。扩展日志敏感模式命中 0，19 个增量文件常见硬编码凭证与个人路径模式扫描无命中；不等同全量日志证明。

**未验证（②或以下，不作已证实缺陷）：** 原素材缺失替代、真实时钟物理过期回收、生成途中撤权、单杀 worker、传输截断、全响应字段和全链路缓存日志审计、完整键盘遍历、真机与软键盘。真实商城、跨设备归属、正式素材和制版/三维不在本机结论内。建议先处理 B3，按新快照复验，再决定本机签收。
