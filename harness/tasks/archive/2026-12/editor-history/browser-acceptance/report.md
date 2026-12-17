# 商品设计页操作记录 · T05 浏览器自动化验收

2026-12-17 · **已替代人工验收，未通过。** 用户原话：“由你新开一个会话进行浏览器自动化验收替代人工验收”。本次只调整[任务卡](../task.md)的验收方式，无需再签字。D1 三步和此前六项修复复验通过，但双端重做到顶后键盘快捷键失效，且存在两项前端规范偏差。修复后按同一标准复验。本轮未改业务代码、永久用例、共享配置或权威正文，未提交、推送或部署。

依据：[MVP](<../../../../../../src/content/01-产品空间/01-产品设计/02-MVP 范围.md>)、[交互](../../../../../../src/content/02-设计空间/02-商品设计交互方案.md)、[技术边界](../../../../../../src/content/03-技术空间/01-架构设计/05-游客平面编辑.md)、[前端规范·验收清单](../../../../../../src/content/03-技术空间/02-前端设计/02-前端规范.md#验收清单)、[测试资料](../../../../../../src/content/05-测试空间/01-测试资料说明.md#商品设计页操作记录)、[独立评审](../independent-review.md)及[第二轮评审](../review-r2/report.md)。下述截图与实测值均为本轮新采集。

## 待修复及复现

1. **K1 高，T01/T03/T05，失败。** 游客练习添加文字，改 A1，字号连续 7、8，X 改 10，均失焦确认。打开记录再 Esc 回入口，Enter 打开，Tab 两次到撤销、Enter，再 Tab 到重做、Enter。应保持可见焦点，立即 Ctrl+Z 应回第 3 步。两端重做禁用后，面板仍开，焦点变成 BODY，按 Ctrl+Z 仍为 4 步；再 Tab 才回面板。Esc 返回入口正常。见[电脑](keys-1280.json)、[触控模拟](keys-390.json)的 disabled、shortcut、ctrlz、next、exit；[电脑撤销](keys-1280-undo.png) / [重做](keys-1280-redo.png)，[手机撤销](keys-390-undo.png) / [重做](keys-390-redo.png)。建议在面板按钮变为禁用时把焦点移至相反操作或列表；补测两端点及立即按反向快捷键。定位 HistoryPanel.vue:67、90–92。日志 probeExecution 仅代表采集成功，result 为验收判定。
2. **K2 中，T05，失败。** 上述任一当前行，检查序号和对象说明的计算样式。12px #6f6f6f 在 #f2f2f2 上按 sRGB 相对亮度比为 4.4885115:1，低于 4.5:1，不向上取整。白底同色 5.02:1；当前红字 5.46:1、当前标题 16.01:1。见两份 keys 日志 contrast 与 HistoryPanel.vue:78–85。建议采用满足浅灰底要求的文字令牌。
3. **K3 低，T03/T05，规范失败。** 手机单行图标的撤销、重做、记录有 title 和隐藏文本，按可访问名称能定位，名称功能通过；显式 aria-label 为 null，未达到前端规范第 237 行。见[入口数据](exact-390.json) entry.buttons，HistoryPanel.vue:63–64 与 RegionCanvas.vue 底栏。关闭键两项齐全。建议补齐同名标注。

## D1 双端对照

从合成模板进入空白页，添加默认文字，改「队员」，分别确认 X=10、Y=12，得到 4 行准备记录。第 5 步改「队长」，第 6 步字号连续 7→8，打开记录触发确认。第 7 步临时填无效 X=-1 保留草稿，填 Y=14 后修正 X=16，再打开记录，一次确认两轴。各步读取文字、字号、X、Y，等待三帧后对第一个编辑画布原始 RGBA 作 SHA-256。仅在同一视口比较全哈希；下表截取前缀。

| 实测 | 电脑 Chrome 1280×844 | 手机触控模拟 390×844 |
|---|---|---|
| 第 7 步，8 mm，(16,14) | [位置当前](exact-1280-before.png) 997183911fb | [位置当前](exact-390-before.png) ed81eba3cfe |
| 撤销，8 mm，(10,12) | [字号当前、位置可重做](exact-1280-undo.png) 3ae94efe6dc | [同状态](exact-390-undo.png) dc451010173 |
| 重做，8 mm，(16,14) | [位置当前、重做禁用](exact-1280-redo.png) 997183911fb | [同状态](exact-390-redo.png) ed81eba3cfe |
| 关闭浮层看画布 | [撤销](exact-1280-canvas-undo.png) / [重做](exact-1280-canvas-redo.png) / [数值](exact-1280.json) | [撤销](exact-390-canvas-undo.png) / [重做](exact-390-canvas-redo.png) / [数值](exact-390.json) |

逐图核对：电脑浮层向上展开，遮住示例左上文字，右侧属性仍可核对；手机底部面板上方能看到「队长」右下移。行号、标题、单位、对象和状态分开显示，已应用、当前、可重做有文字。第 6、7 行可同时读到，按钮禁用与列表对应。关闭后入口可见焦点见[电脑](keys-1280-focus.png)、[手机](keys-390-focus.png)。可辨认不豁免 K2。

## 证据矩阵

| 范围 | 判定 | 本轮事实与取证 |
|---|---|---|
| T01 空态、顺序、按钮、逐步恢复 | 通过 | exact 两份日志：暂无操作记录时双禁用；5→6→7 各加一行；点可重做行仍为第 6 步。继续撤销回 6 mm 再回队员，各次属性和像素等于对应历史值。面板内有焦点时 Ctrl+Z、Ctrl+Shift+Z、Ctrl+Y 逐步移动。边界例外见 K1。 |
| T01 连续输入、组词、拖动 | 通过 | [场景摘录](runs.txt) editor-guest 的 IME、R04、R07、拖动及取消；合成 composition 事件，中间不记步。补测移动、缩放各 7 次指针移动，松手前不加步，松手后只加 1。 |
| T02 文本、图片和变换 | 通过 | [文字](text.json)、[图片](image.json)：合成红色 PNG 120×60；中心拖动、左上角缩放、90°、水平及垂直翻转、六向对齐、方向键与 Shift 微调。每次均比对撤销/重做前后属性与像素。缩放主项同时列位置，旋转后合法负 X 约 -8.003、-5.723 mm 被保留。 |
| T02 H1 与 H2 | 通过 | [电脑](left-1280.json)、[手机](left-390.json)：6 和 12 mm 各靠左、改 8、撤销、再靠左六次；24 次 DOM X 均为 0，步数、画布、原可重做行不变，均能恢复 8。正式场景另测六向重复、实际越界拒绝及六类数值精度。[5→5.0001](objects-precision.png) 与面板一致。 |
| T02 R2 同名与摘要 | 通过 | [图层](objects-objects.png) / [实测](objects.json)：复制、下移、删除仍标对象 2，第 1 层未与对象 1 混淆，换小区新增为 3，长串末尾 X→Y 可见；正式场景另测重排后双向恢复。 |
| T03 布局、触摸、返回焦点、R1 | 通过 | 同页 15 步，按 [320](rotation-320-w320.png)→[360](rotation-320-w360.png)→[568](rotation-320-w568.png)→[667](rotation-320-w667.png)→320→568→360→667 连转。CDP 单指滑动后立即关闭再开，8 次均实际滚动、入口回焦、重开 15 行且定位当前；从滑动结束到重开 62–76 ms。底栏 44×44 单行，页与列表均无横溢。[尺寸及滚动记录](rotation-320.json)。 |
| T03 取消、只读与 T04 分支 | 通过 | exact：字号 0 保留并报错，Esc、原值确认不清重做；平面效果无入口，Ctrl+Z/Y、删除、方向键后回编辑不变。改文字色才替换未来。正式场景另测选择、视口双指缩放、取消手势。 |
| T04 R2-2 配色 | 通过 | 撤销字号后填 99，点配色 3，[拒绝](palette-reject.png)保持原勾选、像素、重做；Esc 后同色[重试](palette-retry.png)新增配色行、清重做。[数据](palette.json)。 |
| T04 上限与素材 | 通过 | [数据](cap.json) / [最早状态](cap-earliest.png)：添加文字后连续 50 次 X=6…55，首行 5→6、末行 54→55；各按 51 次撤销/重做，止于 X=5/55，最早标记不占行。观察 ImageBitmap.close：撤销加图后新分支 1→2，删图撤销像素恢复，重做删除后第 49→50 个新动作 3→4。另有 editor-policy 引用集合断言，未推断全部堆回收。 |
| T04 R2-1 保存与重开 | 通过 | [数据](save.json)：模拟登录保存，重复靠左、9 后取消、7 改回 6、撤销、重做依次已保存、已保存、已保存、未保存、已保存。覆盖保存仍可撤销；实际 reload 0 层，重开 2 层，均无历史。正式场景另验保存中编辑、重试、图片字节与原规格。 |
| T04 数据隔离、云端边界 | 抽测通过 | POST/PUT 键与原文未命中历史字段、对象编号及被替换的合成标记。local/session storage、IndexedDB、Cache Storage 计数均 0；浏览器控制台与本次补测服务日志抽查无命中。游客点击下载效果图后仍 3 步且可重做；未执行生产下载及云端删除。 |
| T05 键盘边界、对比度、显式名称 | 失败 | K1、K2、K3 见上。不能以正式用例全绿替代验收。 |
| 未覆盖 | 未测 | iOS/Android 真机、系统输入法和软键盘、安全区、读屏器、真实商城、生产、长时内存压力、全部日志出口及所有并发时序。 |

## 版本、复跑及其余交付门槛

知识 3075c95d56fe79ce660d7a84f246ea8106d995fc，业务 main c05fdd10b9fa51da778b84c1c9fa79403608195c。`npm run task:start -- --no-pull` 入场 42/101 处工作区改动。业务 `git ls-files -co --exclude-standard -z` 含未跟踪文件，排除 .env.development、.env.production、.env.test，按路径排序逐字节复制 303 文件到独立副本。运行前后主目录和副本 [SHA-256 清单](source.sha256) 摘要均为 `dcb9f26bfa8d5380d832caccd3831a6a6ad89d543db89c3bd9418195f39520cd`。只用测试默认值和回环覆盖，不复制本机配置。

Windows、Node 22.23.3、Playwright 1.66.0、Chrome 158.0.8127.109、Docker 28.3.3，独立 PostgreSQL 18 测试库。副本 `npm ci --offline --no-audit --no-fund`，设置 PLAYWRIGHT_CHANNEL=chrome，API_PORT/API_DEGRADED_PORT/WEB_PORT/WEB_DEGRADED_PORT/TEST_DB_PORT/CLOSED_DB_PORT 依次 47351–47356，COMPOSE_PROJECT_NAME=toprefs-customizer-ba05。依次执行 `npm run test:e2e -- editor-guest` 39/39、`npm run test:e2e -- design-save` 7/7、`npm run test:e2e -- design-reopen` 1/1、`npm run test:integration -- editor-policy` 7/7，[去敏输出](runs.txt)。补测使用编译 API 和 Vite preview 47361/47363，保存场景独立项目后缀 -extra、47365，首次目录校验拒绝后改用系统 catalog-test-* 临时目录，迁移、导入后运行；本轮测试容器已退出。补测不并入上述计数。

[知识检查](knowledge.txt)：knowledge:catalog、check:content（33 篇）、workspace:check（1 引用）通过，目录生成前后哈希相同。**完整 npm run check 阻塞**：check:workspace 通过，template:check 48 秒超时，后续串行步骤未确认。已有两轮独立评审原样保留，本轮仅验收，不替代修复后的独立复核。未改变需求和契约，四处正文已载明对应规则；按限定只回写任务记录，T05 不勾选。
