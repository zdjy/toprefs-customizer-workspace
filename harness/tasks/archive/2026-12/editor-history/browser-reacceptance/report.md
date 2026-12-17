# 商品设计页操作记录 · T05 修复与浏览器复验

2026-12-17 · **Chrome 浏览器自动化验收通过，T05 整体交付仍有阻塞。** 依[任务卡](../task.md)的 D1/T1 授权，浏览器自动化替代人工验收。保留[首次验收](../browser-acceptance/report.md)。本次先补失败用例，再修复、回归、定向同步，最后在与主目录源码一致的隔离副本中重新采集 13 组浏览器结果。完整知识检查在模板获取阶段超时；本轮按单会话方式复核，未另开零上下文独立评审。

## K1–K3 复现与判定

修前 `npx --no-install playwright test editor-guest -g 'history accessibility'` 新增三例全部失败；修后三例均通过，见[红绿输出](runs.txt)。证据等级均为⑤（实际运行应用）。对照[前端规范第 236–238 行](../../../../../../src/content/03-技术空间/02-前端设计/02-前端规范.md#验收清单)。

| 项目 | 修前 | 本轮结果 |
|---|---|---|
| K1 高 | 重做按钮禁用后焦点掉到 BODY。新增用例可见焦点 0 个，Ctrl+Z 后仍是 2/2。 | 两端均用 A1、字号 7→8、X=10 准备四步。Esc 回入口，Enter、Tab 两次、Enter 撤销、Tab、Enter 重做到顶。焦点落在「操作步骤」，`:focus-visible` 为真，实测 2px 实线；不用再按 Tab，Ctrl+Z 立即 4→3，属性和画布与首次撤销相同。Enter 撤销到底后 Ctrl+Y、Ctrl+Shift+Z 分别 0→1，恢复同一层和相同像素。Esc 回入口，禁用状态不变。 |
| K2 中 | 当前行序号及对象说明 12px，#6f6f6f / #f2f2f2 = 4.488511531879665:1。 | 仅当前行这两处改用 `text-secondary-foreground`，#3d3f42 / #f2f2f2 = **9.435408724284837:1**。当前标题和详情 16.014224597151873，红色「当前」5.463754196816235；白底正文 17.9278402530276，辅助文字 5.024865064757633。启用按钮边界 3.2339802043350576。双端逐文本读取计算色，逐层合成背景，按 sRGB 相对亮度计算，断言前未舍入。 |
| K3 低 | 三个手机入口有隐藏文字和 title，显式 aria-label 均为 null。 | 分别实测 `aria-label` 和可访问名称为撤销、重做、操作记录；title 为「撤销（Ctrl+Z）」「重做（Ctrl+Y）」「操作记录」。三者均可见键盘焦点，390 宽下各 44×44，位于同一行；实际点击或轻触均可用。 |

原始数据：[1280](keys-1280.json) / [390](keys-390.json)，含 disabled、ctrlz、contrast、earliest、icon 及可访问树快照。焦点截图：[桌面到顶](keys-1280-redo.png)、[到底](keys-1280-earliest.png)、[入口](keys-1280-focus.png)；[手机到顶](keys-390-redo.png)、[到底](keys-390-earliest.png)、[入口](keys-390-focus.png)。

首轮 keys-390 在 0→1 的像素比较失败：把选中时的 390×284 和未选中时的 390×588 作了全图比较。`stores/editor.ts` 的 `travel` 在撤销至空时清除无效选择，重做图层后属性区仍收起。校正采集脚本后重跑两端：检查当前行为添加文字、1/20 层、空与恢复画布不同、两种快捷键同尺寸全哈希相等；尺寸相同时还对照首次选中状态。手机两次 390×588 均为 `5980a18b57e0…`。业务文件未再变动。

## D1 三步和双端预览

添加文字后设「队员」、X=10、Y=12。第 5 步改「队长」，第 6 步连续输入字号 7、8，第 7 步先保留无效 X=-1，填 Y=14 后修正 X=16，一次确认位置。每步只增一行。撤销后当前为字号行，位置行可重做；重做后位置为当前，重做禁用。每次等待三帧，对编辑画布 RGBA 做 SHA-256；表中列前缀，比较使用完整值。

| 视口 | 第 7 步 (16,14) | 撤销 (10,12) | 重做 (16,14) | 关闭面板看画布 |
|---|---|---|---|---|
| [1280×844](exact-1280.json) | [997183911fb](exact-1280-before.png) | [3ae94efe6dc](exact-1280-undo.png) | [997183911fb](exact-1280-redo.png) | [撤销](exact-1280-canvas-undo.png) / [重做](exact-1280-canvas-redo.png) |
| [390×844 触控模拟](exact-390.json) | [ed81eba3cfe](exact-390-before.png) | [dc451010173](exact-390-undo.png) | [ed81eba3cfe](exact-390-redo.png) | [撤销](exact-390-canvas-undo.png) / [重做](exact-390-canvas-redo.png) |

## 其余验收矩阵

| 范围 | 本轮依据和结果 |
|---|---|
| T01 空态、输入、逐步恢复 | 两份 exact 记录空态双禁用，点行不跳步；撤销字号及文字分别回到 6 mm 和「队员」，反向快捷键恢复。IME 组合输入、拖动取消及预览等见 [editor-guest](runs.txt)。 |
| T02 图文变换 | [文字](text.json)和[合成 PNG](image.json)各 13 个动作：移动、缩放各 7 次指针移动，松手前不新增，结束加一步；90°、双向翻转、六向对齐、方向键和 Shift 微调逐次对照撤销重做前后属性与像素。 |
| T02 重复靠左、精度和身份 | [桌面](left-1280.json)和[手机](left-390.json)分别对 6、12 mm 撤销字号后各靠左六次，24 次 X 均为 0，步数、像素和重做分支不变，恢复 8 mm。[同名副本](objects.json)复制、下移、删除保持对象 2，换区新建为 3；长串末尾 X、Y 可辨，[5→5.0001](objects-precision.png) 可见。六类数值、重复六向对齐与真实越界拒绝另见正式用例。 |
| T03 滚动、触控和焦点 | [转屏记录](rotation-320.json)：15 步同页在 320、360、568、667 宽间连转八次。单指滑动后关闭再开 69–80 ms；均实际滚动，回焦、重开定位当前，仍 15 行，无页面或列表横溢。示例：[窄竖屏](rotation-320-w320.png) / [矮横屏](rotation-320-w568.png)。 |
| T03 只读和 T04 分支 | 两份 exact：字号 0 不开面板，保留并报错；Esc、原值确认不清重做。平面效果无入口，Ctrl+Z/Y、删除、方向键后回编辑不变。改颜色替换未来。双指缩放与选择见正式用例。 |
| T04 配色 | [配色](palette.json)：字号 99 时点配色 3 [被拒](palette-reject.png)，原勾选、像素、重做保留；Esc 后[重试](palette-retry.png)新增配色行且清重做。 |
| T04 历史上下限及素材 | [上限](cap.json)：添加文字再连续改 X=6…55，50 行，撤销、重做各按 51 次止于 X=5/55，[最早状态](cap-earliest.png)不占行。观察 ImageBitmap.close：撤销加图后新分支 1→2，删图撤销恢复像素，重做删除后第 49→50 个新动作 3→4。另有 editor-policy 引用集合断言，不推断全部堆回收。 |
| T04 保存和重开 | [模拟保存](save.json)：成功后重复靠左、取消、改回原值均保持已保存；撤销提示未保存，重做已保存。覆盖保存后仍能撤销。实际 reload 0 层，重开 2 层，历史均为空。保存中编辑、重试和图片字节由正式用例覆盖。 |
| T04 数据边界抽测 | POST、PUT 请求未命中历史字段、对象编号和被替换标记；local/session storage、IndexedDB、Cache Storage 计数均 0，控制台与补测服务日志未命中标记。游客点击下载效果图仍为 3 步且可重做。 |

## 版本、命令与交付边界

知识基线 `3075c95`、业务 `main c05fdd1`，`npm run task:start -- --no-pull` 入场 42/101 处改动。`wt/eh-k123` 对照[旧清单](../browser-acceptance/source.sha256)还原 303 个在途文件，排除私有环境，清单摘要 `dcb9f26bfa8d5380d832caccd3831a6a6ad89d543db89c3bd9418195f39520cd`。仅移除分身的共享依赖链接后 `npm ci --offline --no-audit --no-fund`。回归全绿后复核主目录基线，只同步 `apps/web/src/views/editor/components/HistoryPanel.vue`、同目录 `RegionCanvas.vue` 和 `tests/e2e/editor-guest.spec.ts`。复验前后两份源码逐项一致，[最终清单](source.sha256)摘要 `49ca8ebbb707e24707e7c4e518c916f70ab4f322b22b8a8532dd668eca34b528`。未提交、推送或部署。

Windows、Node 22.23.3、Chrome 158.0.8127.109、Playwright 1.66.0、Docker 28.3.3、隔离 PostgreSQL 18。设置 `PLAYWRIGHT_CHANNEL=chrome`，API、降级 API、Web、降级 Web、测试库、关闭库端口依次 47651–47656，项目 `toprefs-customizer-ehk123`。Docker 默认地址池耗尽，初次保存和重开启动失败；为本次项目和补测项目分别创建专用临时网络，复跑通过，已清理本次网络与容器。只用回环、合成数据及独立临时目录。

- `npm run check` 通过（环境 2、单元 18、类型、静态规则和构建）；`npm run test:integration -- editor-policy` 7/7；`npm run test:e2e -- editor-guest` 42/42、`npm run test:e2e -- design-save` 7/7、`npm run test:e2e -- design-reopen` 1/1。合计 77 项，[摘录](runs.txt)。
- 正式补测从本机知识空间 `.local-preview/eh-k123/` 执行 `node formal.cjs keys-1280 keys-390 exact-1280 exact-390 left-1280 left-390 rotation-320 cap objects palette text image`，`node formal.cjs save`，校正尺寸比较后 `node boundaries.cjs keys-390 keys-1280`。端口 API 47661、Vite preview 47663，保存使用项目后缀 `-extra`、库端口 47665。按场景去重 13/13，未并入 77 项。临时脚本依赖本机隔离目录及独立网络，正式回归用例在业务仓。
- 单会话复核：对照实际在途文件差异及调用链，禁用前只处理面板底部已聚焦且即将禁用的按钮，更新后仍定位当前行；未改全局键盘处理、输入、保存、历史状态机、接口或全局令牌。未发现本次差异引入的业务阻塞项。受不另开会话约束，不能宣称新的零上下文独立评审通过。
- 核对 [MVP](<../../../../../../src/content/01-产品空间/01-产品设计/02-MVP 范围.md>)、[交互](../../../../../../src/content/02-设计空间/02-商品设计交互方案.md#编辑与可访问性)、[游客编辑](../../../../../../src/content/03-技术空间/01-架构设计/05-游客平面编辑.md#图片与内存生命周期)、[测试资料](../../../../../../src/content/05-测试空间/01-测试资料说明.md#商品设计页操作记录)和前端规范。三项均为落实既有规则，未改变设计、契约或验收范围，正文无需修订。
- [知识检查](knowledge.txt)：`npm run knowledge:catalog`、`npm run check:content`（33 篇）、`npm run workspace:check`（1 引用）通过，目录生成前后摘要未变。**完整 `npm run check` 未通过**：check:workspace 通过，template:check 获取 v0.2.81 超时（50 秒、退出 124），后续串行步骤未执行。保留 T05 未勾选，待模板可用后重跑并核对独立评审门槛。

未测：手机真机、系统输入法和软键盘、安全区、读屏器、深色主题（当前仅亮色）、真实商城、生产下载及云端删除、长时内存压力、全部日志出口与并发时序。
