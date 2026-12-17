# T8-05 独立评审与本机验收

**建议未通过。** 目标为 `wt/t8-effect-export` 的在途快照。原套件 20 条命令全部 0；额外验收 89 个观测断言中 83 通过，6 个失败集中在以下 3 种情况，每种在桌面键盘和 390px 触摸各出现一次。两项阻塞均待修复复验。未改业务源码或既有测试，未回写主目录、提交或部署。

## 发现台账

| 编号、严重度、证据、阻塞 | 位置（业务仓） | 复现与实际 | 期望与建议 |
| --- | --- | --- | --- |
| B1 高 ⑤ 是，开放 | `apps/web/src/views/editor/components/EffectDialog.vue:52-70`、`apps/web/src/stores/editor.ts:260-281`、`apps/api/src/effects/service.ts:68-78` | 页面保持打开，已生成第 3 版后关闭弹窗，在独立库将商品设为下架，不再改稿，再点下载效果图。`extra.json` 搜 `delist unseen`：两端均 `asked:0, posts:1, success:true`。此次复用原操作号，未产生新修订；证明未确认直接出现成功入口，未断言此次点击后又传输图片。 | D9 第825行、T8-03 第844行要求下架后明确选择已保存稿。导出前核实最新状态，复用任务也要确认；取消应保持原稿且不发导出请求。补测从未生成的已保存稿。 |
| A1 高 ⑤ 是，开放 | `apps/web/src/views/editor/components/EffectDialog.vue:29-49,68-71,102-105` | 修改后发起导出，仅让第一次状态 GET 断网，等库中首任务成功，点击重试。`extra.json` 搜 `poll retry`：首任务 succeeded，新增 2 个操作号、2 行任务，同一第 3 版，保存累计 POST、PUT、PUT 无额外修订。 | T8-02 第840–841行要求核实后只续接一次。未知状态应查原任务；明确失败后才新建。服务端相同操作号幂等有效，问题在前端重试清掉操作号。 |
| B2 中 ⑤ 否，待改进 | `apps/web/src/views/editor/EditorView.vue:162-164,318` | 接 B1 再改稿，保存得到下架提示，取消导出无请求，再明确接受可进第 3 版；`known delist accept` 失败的是状态栏不含“未保存”，只读标签覆盖了更改标签。 | 同时标明下架和本地修改。不能据此推断内容丢失；重新上架后逐层核对未做。 |
| C1 低 ⑤ 否，待改进 | `apps/web/src/views/editor/EditorView.vue:326,394-395` | 成功弹窗打开时，8 组 `layout.staleHelp` 都为 true，DOM 仍有“下载暂未开放”，工具栏通过 aria-describedby 引用。 | 辅助描述区分已开放的效果图与未开放的制版资料；未测读屏软件的实际播报。 |

`accept.cjs` 的 `journey` 复现以上问题。`layout` 只对焦点、横向溢出和偏好做布尔判定，旧提示另看 details。原浏览器场景只模拟保存 409，未制造轮询失联或在页面存续期间下架，故原套件绿与上述发现不矛盾。

## 复跑与证据

在空间根目录，以 Node 22、本机 Chrome、现有锁定依赖、Docker 本机已有 postgres:18-alpine 执行。脚本拒绝非目标分支或不同摘要；复验修订版需先审查变更并更新副本的快照断言、清单，另存证据避免覆盖本轮。运行会重写同目录同名 JSON、PNG。

```sh
node harness/tasks/project-bootstrap/t8-05-independent/run.cjs
node harness/tasks/project-bootstrap/t8-05-independent/run.cjs --extra
```

- [suite.json](suite.json)：所有子命令、退出码、摘要与移除标志。首条后台执行，未单独采集外层退出码。`npm run check` 退出 0，环境 2、业务单测 18，含类型、静态、构建。以下每行实际命令为 `npm run test:integration -- 场景` 和 `npm run test:e2e -- 场景`，列为通过用例数，均退出 0。Vitest 首个 passed 为文件数，不重复累计。

| 场景 | 集成 | Chrome |
| --- | ---: | ---: |
| effect-export | 1 | 2 |
| design-save | 1 | 7 |
| design-reopen | 1 | 1 |
| design-tmart | 1 | 3 |
| mall-session | 1 | 3 |
| product-context | 1 | 1 |
| product-catalog | 1 | 2 |
| text-output | 8 | 6 |
| app-health（非导出回归） | 3 | 4 |
| mall-login | — | 3 |

- [extra.json](extra.json)：第二条退出 1；迁移、五个构建、导入均 0，Chrome 158.0.8127.109，`step:done`。失败断言会设退出码 1；本轮 Windows 还在收尾时因当前进程占用 Sharp 的 libvips DLL 抛 EPERM。退出后定向删除该副本并确认不存在。前期脚本预检、临时目录及端口类型适配失败均未计入业务结果。两轮分别用 24351–24357、24451–24457，独立 Compose 项目、/28 网络、测试库和临时目录，五个工作区链接重建到副本，核对 300 个依赖版本。两份结果 `unchanged`、`networkRemoved` 为真，按项目标签再查容器、网络均为零。未操作原预览 15280/13280。

## 验收矩阵与限制

- ⑤ 页面：1280×900 键盘 Enter、390×844 / 320×640 / 844×390 触摸模拟，各测系统浅色及深色偏好，应用仍为明亮主题。取消登录无写入，焦点返回，登录接续首次保存，弹窗内焦点、Escape、原操作号复用均通过。下载按钮 50×44，返回 78×44，无横向溢出；横屏内部纵向滚动 24px。截图同目录 `{宽度}-{light或dark}.png`，例 [390](390-dark.png)、[横屏](844-light.png)。桌面和 390 另测 PUT 实际 200 后丢失响应且第一次核实也失败，未导出旧版；再次核实只续接一次。未做全程只按 Tab 遍历、系统读屏或真实软键盘。
- ⑤ V05：24 次实际浏览器下载全量解码，三种文件在八组环境中各自 SHA256 一致。另以本机 API 下载两面及总览，规格 1 原图 591×581 → 2048×2013 ×2，4096×2013 全览；Sharp 解码 sRGB、有 ICC，摘要见 `aspect + icc`。生成中保存空白新版、旧预期修订写入实际 409，同操作并发创建同一任务。旧版背面指定区 1206 个洋红文字像素；新版背景与独立缩放商品图逐通道差值超 3 的计数 0。正面设计范围外与空白版差异 0，总览与两面逐通道差异 0。[图层截图](layers.png) 及 8 个坐标采样验证 2×2 低清位图、旋转 90°、水平翻转、同区域图层顺序、居中双区遮挡与 50% 不透明度。仅排除所测范围外辅助线，未证明所有字形、透明通道和颜色管理链路。
- ⑤ V06 与恢复：原集成 `apps/api/test/integration/effect-export.integration.test.ts:55-84,97-138` 本轮实跑，含异号查询下载 404、损坏整套拒发、显式空规格 6 换版并下架仍用原模板、到期拒绝、重启重试不增修订、退出 401。独立用例删除总览后状态仍为 succeeded，下载正面才返回 503 并清目录、状态 failed、清单空；这是按下载校验，不能称查询时实时验件。输入落盘后强停独立 API，重启后失败且目录消失，原修订重试成功；未单杀 worker 或实测页面中断恢复。成功下载检查 no-store。
- ② 待核实：F 传输截断、真实时钟过期物理清理、生成中撤权、同页换号、原素材缺失、全量响应字段及缓存、全量日志去敏未验全。18 文件常见私有路径及硬编码凭据模式扫描无命中；`extra.json.logFlags=3` 为子进程输出块粗筛，正则也匹配 HTTP 地址片段，未留原文，无法判断命中性质，不宣称日志零泄漏。真机、真实商城、跨设备、正式商品、制版与三维另计。空间目录生成、内容及 harness 检查归父会话，完整 T08 不签收。

## 运行前独立清单（②，均待核实，不作阻塞定性）

- A：`apps/web/src/views/editor/components/EffectDialog.vue:29-49,102-105`。任务已创建、轮询响应丢失时，重试因已有 job 清掉操作号。应继续核实同一任务；查是否新建第二个任务或收到 409。
- B：同文件 52-78、`apps/web/src/stores/editor.ts:260-281`。下架确认由客户端 readOnly 决定，检查点击前刚下架且页面仍显示上架的情况；未确认不得导出。另测已知下架取消与接受。
- C：`apps/web/src/views/editor/EditorView.vue:190-195,345-362,395`、弹窗 111-125。核对焦点返回、操作高度、下载提示与真实结果及横屏滚动。文案仍出现“下载暂未开放”，待查实际可见性。
- D：`apps/worker/src/effect.ts:17-19,28-58`。区域按模板顺序居中叠加属已说明限制；验证非对称图案、文字和遮挡以及总览。`apps/api/test/integration/effect-export.integration.test.ts:69-83` 仅查两串颜色字节，不能确定空间位置、图层、旋转或有无辅助线。
- E：`apps/api/src/effects/service.ts:44-60,103-126,169-201`。运行中断恢复、丢失单件后查询与逐图下载、过期物理清理分开检查；仅启动与定时清理，不能推断过期立即删除。
- F：`apps/web/src/api/effects/index.ts:34-37` 只校验 PNG 开头四字节，`EffectDialog.vue:80-100` 未解码；核对传输不完整时的表现，区别于服务器文件损坏。

快照：空间 master 30a0b58..3075c95（原卡第110行，79文件 +5887/-1995）；接续 3075c95..HEAD 空。业务 wt/t8-effect-export，c05fdd1..HEAD 空。两仓暂存差异空；空间原有 17 项已跟踪修改及多组并行未跟踪内容，未作为本次实现。业务按 git ls-files -co --exclude-standard -z 去空排序的路径→文件 SHA256 映射 JSON 摘要 `a05348099a5457b8a12ef577665953d773691c0d43b47b7b8e660ba0ce71c4e3`，316 文件；t8-base.json 306 项，未丢失，差异与 t8-diff.json 18 项一致。仅登记一个业务工程，无该工程 verify features 手册；使用 tools/scenario.mjs 及独立脚本。任务卡 199–202、815–850，MVP、术语、交互、交付计划、平台方案、前后端及 API（265–282）、测试正文为核对依据。原卡和正文由父会话负责。
