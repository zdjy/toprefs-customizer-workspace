# 商品设计页操作记录：独立评审与验证

2026-12-17 · 仅评审当前主目录版本。**建议暂缓 T05 验收**。实测两处违反 D1 的行为：重复对齐会清空有效重做分支；有实际变化的数值会显示成相同的前后值。均未修复。以下路径除知识材料外相对业务工程，证据为本轮新采集；② 为源码定位，④ 为调用真实代码，⑤ 为运行中的应用。

## 已证实问题（按严重度）

### H1 高 · Blocker · 已对齐的文字再靠左，会丢失可重做的字号修改（⑤，2/2）

1. 从合成商品进入空编辑器，添加默认「鼎裁 08」，点「靠左」。把字号从 6 改为 8 mm，失焦确认，再撤销一次。
2. 查看操作记录，字号行应为「可重做」。关闭面板，再点「靠左」，重新打开记录。
3. **预期**：文字已靠左，无变化不记步，仍可重做至 8 mm。**实际**：字号行被「文字对齐 · 靠左 (0, 5) → (0, 5) mm」替换，重做禁用。属性 X 从 0 变成 -4.440892098500626e-16；前后画布摘要均为 6b9d31adc23f634c。用户无法通过重做找回被替换的编辑；未见云端数据被撤销。

定位：apps/web/src/stores/editor.ts:336–356 由轮廓极值计算位移，:251–263 提交；packages/design-core/src/editor.ts:184–190 以序列化结果严格比较，微小残差也进入 splice，替换整段未来记录。建议对对齐计算引入有几何依据的零位移判定，先判无变化再提交；不能按列表小数位粗暴舍入全部用户输入。回归需同时断言原未来行、可重做状态、画布和最终 8 mm，而非仅查总行数（前后都是 3 行）。

证据：[点击前](independent-evidence/align0-before.png) · [点击后](independent-evidence/align0-after.png) · [第一次](independent-evidence/align0.json) · [第二次](independent-evidence/align1.json)。对应 task.md:32–33、78。当前版本已证实；旧工作区只留有哈希，无法判断对齐误差是否本次引入。

### H2 中 · Blocker · 记录抹掉真实位置差异（⑤）

在默认文字属性中将 X 从 5 输入 5.0001，失焦后打开记录。属性保留 5.0001，新增一行却显示「(5, 5) → (5, 5) mm」。用户无法据此判断下一次撤销会恢复哪个值。与 H1 不同，此处是用户明确输入，不能直接忽略变化。D1 要求 X/Y 顺序、精度和单位跟随属性面板（task.md:30）。

定位：apps/web/src/views/editor/history-label.ts:21–26、72–74 固定三位，components/PropertyPanel.vue:111–112 直接绑定数值。建议统一两处显示策略；若常规精度导致两个不同值相同，增加必要有效位或明确标注微量差异。覆盖输入、拖动以及撤销、重做后对照属性。[实际画面](independent-evidence/multi-small.png) · [字段与列表](independent-evidence/multi.json)。

## 验收覆盖与断言有效性

| 本轮实测 | 结果及证据 |
| --- | --- |
| 双端三步，⑤ | 1280×844 和 390×844，从添加、改为队员、设 X/Y 共四步准备开始。组合输入队长、连续改字号 7→8、一次确认位置 (10,12)→(16,14)，各新增一行。最后一步用临时无效 X=-1 保留草稿，再填 Y=14、修正 X=16 合并确认；另跑单字段 X=16。撤销位置恢复 (10,12)，再撤销字号恢复 6；重做回 (16,14)。取首张 canvas 的数据 URL 做 SHA-256 前 16 位比对，撤销/重做分别等于对应历史画面。点击行未跳转。 [电脑数据](independent-evidence/exact1280.json) · [手机数据](independent-evidence/exact390.json) |
| 双端预览，⑤ | [电脑撤销](independent-evidence/exact1280-undo.png) · [电脑重做](independent-evidence/exact1280-redo.png) · [手机撤销](independent-evidence/exact390-undo.png) · [手机重做](independent-evidence/exact390-redo.png) |
| 输入与只读，⑤ | 合成 compositionstart/end 中途仍为 4 步；字号 0 阻止开面板，保留原值并提示。Esc 取消、再填相同值仍可重做；改文字颜色后替换旧分支。平面效果无历史入口，Ctrl+Z/Y、Delete、方向键后回编辑列表一致。面板内 Ctrl+Shift+Z、Ctrl+Y、Ctrl+Z 和 Esc 返回焦点均实测。见双端数据。 |
| 操作与手势，⑤ | [文字](independent-evidence/text.json)和[图片](independent-evidence/image.json)分别移动、左上角缩放、旋转，各手势 7 次指针移动，中途未记步，松手加 1，撤销后画布摘要复原；缩放主项附位置。另核对不透明度、双轴翻转、六向对齐、方向键及 Shift 微调、复制、上下移、删除恢复、底板配色。 [多属性确认](independent-evidence/multi.json)中 X/Y 同步撤销。 |
| 对象与截断，⑤ | [多区域记录](independent-evidence/layers.json)：正面矩形、小型标记区和背面凹区域按面、区域与层序显示；长串 24 个 A 后的 X→Y 可见，复制、下移、删除后保留旧行。[截图](independent-evidence/layers-layers.png) |
| 上限与释放，④⑤ | [浏览器记录](independent-evidence/cap.json)：先加图撤销，改加文字后 ImageBitmap.close 累计 1→2，再加图、删图、撤销恢复 2 层、重做删除。再加文字并连续改 X，临界点从 3→4，最早仍可恢复时不提前释放。计数包含解码原图的 close（image-preview.ts:24），仅把增量当证据。连续 51 次撤销/重做受限于 50 行，最早标记不占行，[截图](independent-evidence/cap-earliest.png)。editor-policy.integration.test.ts:84–111 验首快照、越界撤销、空提交、分支和引用集合。未用堆快照证明所有字节均被回收。 |
| 保存并发，⑤ | [去敏请求字段和状态](independent-evidence/save.json)：合成商品和模拟登录，首次保存后仍有 3 步。暂挂实际 PUT，继续加第 3 层再放行，显示已保存此前内容，当前 5 步；撤销仍提示未保存。实际刷新历史为 0，重开只恢复请求时 2 层，列表为空。POST/PUT 字段树无历史，未包含已替换的合成标记。localStorage、sessionStorage、IndexedDB、Cache Storage 计数均 0；本次浏览器控制台及 API 输出抽查关键词命中 0，不等于全链路日志审计。 |
| 布局与焦点，⑤ | [尺寸与命中数据](independent-evidence/screens.json)：320×568、360×640、568×320、667×375、844×390、1024×768、1100×720、1280×720 各自新页面 15 步。底栏宽度无横溢，记录入口中心可命中，已禁用的重做和缩小未命中；列表无横溢，当前行在可视区，滚动后撤销重新定位，关闭后焦点回入口。窄屏用触控模拟，桌面用鼠标点击，滚动以 CDP 触摸事件注入。 [窄屏](independent-evidence/screen320-open320.png) · [矮横屏](independent-evidence/screen568-open568.png) · [桌面](independent-evidence/screen1024-open1024.png) |

现有测试有效但有盲区（②，结合实跑⑤）：tests/e2e/editor-guest.spec.ts:870–924 确实检查文本、当前行、焦点、撤销后属性和分支禁用，未比较该流程画布像素，位置仅改 X，未测重复对齐。:253–275 主要查总数和离开；策略测试的无变化是精确克隆，挡不住浮点残差。tests/e2e/design-save.spec.ts:18–24、43–69 验列表和在途写入次数，未检查完整请求键；design-reopen.spec.ts:21–30 用 goto 变更规格，另补真实 reload。没有改源码做变异实验。

## 待核实风险和未测项

- R1 连续转屏（现象⑤，归因未证实）：同一页面 320→360→568→667，触摸惯性滚动后很快关面板，568 时焦点只记录为 BUTTON，667 点击入口等待 4.5 秒超时。[记录](independent-evidence/transition.json) · [现场](independent-evidence/transition.png)。独立视口等滚动稳定后均通过；不能排除触摸仍在滚动、面板尚未关。建议在 HistoryPanel.vue:20–39、54–61 配合转屏记录关闭事件、焦点和命中目标后再判断。
- R2 同名层重排（②）：history-label.ts:33–48 用当时层序，不是稳定身份。已能区分不同区域和同一时刻的序号；多个同名对象重排后历史序号复用是否足够，建议人工核对，未判为必现缺陷。
- 未验 iOS Safari、Android 真机、软键盘、安全区、系统中文输入法、读屏器、真实商城与生产。未验证内存长期压力、所有日志出口或所有竞态。平面效果实测不等于全部下架只读场景。T05 人工签收仍待进行。

## 版本、边界与依据

[版本及九文件哈希](independent-evidence/version.json)。知识空间 master 3075c95，业务 main c05fdd1；两仓 git diff 起始提交..HEAD 及暂存均空。入场分别有 17/28 个跟踪文件修改，展开未跟踪合计分别 175/237 个在途文件（含跟踪修改）。九个目标文件均未跟踪。以主目录为源复制 507/303 个文件到临时独立副本，哈希复核无差异；业务 worktree 的 base.json 230 项有 7 项不同，另新增 history-label.ts、HistoryPanel.vue，verified-files.json 九项均与主目录相同。其余在途业务和知识改动不归因于此次功能。对在途文本做常见个人路径、私钥和特定令牌格式筛查未命中，非全面秘密审计。

当前只登记一个业务仓，未建立专用 verify 功能目录。DesignHistory 由 stores/editor.ts:115、128 创建，:251–263 提交，:410–419 移动；HistoryPanel.vue:12–17 消费历史，RegionCanvas.vue:214–225 提供入口；保存只取当前文档。共享包的其他消费者以 worker 构建和 text-output 回归抽检。当前编辑记录与后台 OperationRecord 分开。依据：[任务 D1/T1](task.md) 第 19–48、68–82 行，[MVP](<../../../../../src/content/01-产品空间/01-产品设计/02-MVP 范围.md>) 第 56、211 行，[交互](../../../../../src/content/02-设计空间/02-商品设计交互方案.md) 第 92–124 行，[技术](../../../../../src/content/03-技术空间/01-架构设计/05-游客平面编辑.md) 第 40–52 行，[验收](../../../../../src/content/05-测试空间/01-测试资料说明.md) 第 31–41 行。按 coding-standards §4、data-security、project-workflow、code-review 和 workspace-qa 评审。

## 本轮命令与环境

Windows 10 19045、Node 22.23.3、npm 10.9.9、Playwright 1.66.0、Chrome 158.0.8127.109、Docker Desktop 本机引擎 28.3.3、PostgreSQL 18 Alpine。仅合成数据，独立副本 npm ci --offline --no-audit --no-fund；回环端口 46120–46125、46220–46221、46225–46228，独立 Compose 项目与临时目录。未使用已有开发库或服务。下列场景名分别执行，计数为通过/失败/跳过；补充探针按上述观察逐项记录，不混入自动化通过数。

| 业务命令 | 通过 / 失败 / 跳过 |
| --- | --- |
| npm run check（类型、静态、构建通过） | 环境 2/0/0，单元 18/0/0 |
| npm run test:integration -- editor-policy | 7/0/0 |
| npm run test:integration -- 分别接 design-save、design-reopen、text-output、design-tmart、product-context、session-isolation | 依次 1、1、8、1、1、1 项通过；失败 0，跳过 0 |
| npm run test:e2e -- 分别接 editor-guest、design-save、design-reopen | 依次 32、7、1 项通过；失败 0，跳过 0。保存含 retry、recovery |
| npm run test:e2e -- 分别接 text-output、mall-login、design-tmart、product-context | 依次 6、3、3、1 项通过；失败 0，跳过 0 |

合计业务自动化 93/0/0（④⑤），仍未覆盖上述 H1、H2。[去敏命令摘录](independent-evidence/gates.txt)。未把无关商城、运维和整仓所有场景列为本次已测。

### 知识空间门禁与阻塞（④）

- 主目录 npm run task:start -- --no-pull、npm run knowledge:find -- 操作记录、npm run workspace:check（1 个引用）、npm run check:content（33 篇及目录）通过。
- 临时副本 npm run check 退出 1。check:workspace 通过，template:check 取 v0.2.81 遇 HTTP 403，串行后续未执行。未更换模板源。后续分别执行：npm run check:harness、npm run check:engine、npm run build 通过；npm run check:media 报清单过期，主目录单独运行亦复现，未改清单。
- 首次副本漏带被忽略的媒体清单，导致多项检查失败；该轮 test:harness 为 163/33/1，不能据此判定主目录。复制主目录原有清单后复跑 npm run test:harness：截至取证时未见最终 TAP 汇总，已输出 106 条，其中 16 条 not ok，不能认定其余全部通过或无跳过。失败包含 Windows 符号链接权限、路径及模板同步相关用例；未逐项确定根因，建议在项目要求的 Linux 环境复验，不归因于操作记录。详细失败名见命令摘录。

**交接**：优先修复 H1 并补分支回归，其次统一 H2 显示精度，重跑双端及保存验证后再做 T05 人工验收。按授权只新增本报告和独立证据；未改业务源码、测试、原任务卡、知识正文或共享配置，未提交、推送、部署。
