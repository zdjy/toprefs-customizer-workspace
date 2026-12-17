# Spec 任务：商品设计页操作记录

## 目标、上下文与阶段

任务标识：editor-history  
当前阶段：Summary  
状态：已按用户要求收口，按部分交付归档。T01～T04 通过。T05 [首次浏览器验收](browser-acceptance/report.md)发现的 K1–K3 已修复并同步至业务主目录，[双端浏览器复验通过](browser-reacceptance/report.md)。完整知识检查在模板获取时超时，最后一轮修复仅做单会话代码复核，T05 保留未勾选。
工程与范围：知识空间本任务卡；拟涉及 `toprefs-customizer-app` 编辑器及设计历史。  
起始提交与保留范围：知识空间 `3075c95`、业务工程 `c05fdd1`，保留两仓全部在途修改。以下现状含工作区内容，实施前重新核对并隔离改动。

## Doc 方案评审

方案修订：D1（已确认）

用户在商品设计页改了文字、字号和位置后，希望看清每一步改了什么，判断下一次撤销或重做会影响哪项内容。沿用[当前编辑最近 50 步](<../../../../../src/content/01-产品空间/01-产品设计/02-MVP 范围.md#素材与编辑工具>)和[单次编辑的确认规则](../../../../../src/content/02-设计空间/02-商品设计交互方案.md#编辑与可访问性)。

### 展示和操作

在画布下方「撤销」「重做」旁加「操作记录」。电脑点击向上展开浮层；手机使用有可访问名称的图标，保持工具栏单行，点击打开底部面板。按操作先后排列，打开时定位到当前步骤。面板保留单步撤销和重做；关闭或按 Esc 后焦点返回入口。无记录显示「暂无操作记录」。

示例：依次改文字、改字号、移动文字，再撤销一次。

| 步骤 | 操作 | 修改前 → 修改后 | 状态 |
| --- | --- | --- | --- |
| 1 | 修改文字 | 「队员」→「队长」 | 已应用 |
| 2 | 修改文字大小「队长」 | 6 → 8 mm | 当前 |
| 3 | 修改文字位置「队长」 | (10, 12) → (16, 14) mm | 可重做 |

- 当前行表示画布已应用到这一步。再点撤销恢复到 6 mm；从示例状态点重做只恢复位置。全部撤销时在首行前标「当前：最早可恢复状态」，不占一步。状态用文字标明，不只靠颜色。没有可执行步骤时禁用对应按钮。
- 记录展示操作当时的对象和变化。长文本用短摘要，差异在末尾时优先显示变化处；同名对象附区域和图层标识。删除后仍能识别原对象。位置按属性面板的 X、Y 顺序，数值精度和单位跟随面板。
- 覆盖所有可撤销编辑，含新增、删除、复制、排序、文字颜色、图片尺寸、旋转、翻转、对齐及底板配色。每行对应一次撤销。一次缩放同时改变字号和坐标仍为一行，以「修改文字大小」为主，附带位置变化；一次确认多个独立属性时并列列出改动。
- 同一字段连续输入到确认或失焦只记一步，中文组词中间态不记；拖动到松手只记一步。打开记录时遵循现有失焦校验，无效草稿保留并提示修正，不丢弃输入。取消、无变化、选择、视口缩放及打开列表不计步。「平面效果」保持只读。
- 撤销、重做和快捷键只移动当前标记。撤销后提交新的有效修改，删除原可重做分支；失败或取消不清除分支。保存保留历史，撤销后的修改按原规则提示保存。关闭、重载或重开设计不带入旧记录。云端操作和下载不计步。

### 取舍和数据流

| 决策 | A（推荐） | B |
| --- | --- | --- |
| 列表交互 | 统一列表查看前后变化，按钮逐步恢复，浏览不会误改画布 | 点行跳到该步完成后的状态，跨多步更快，但需处理误触、未提交输入及跨步恢复 |
| 记录来源 | 有效提交时将动作类型、区域和对象标识随历史快照一起移动，能区分对齐与拖动，需覆盖各提交入口 | 打开时仅比较相邻快照，接入点少，但同样的坐标变化无法区分对齐、移动与缩放 |

`DesignHistory` 现有 `past`、`future` 存文档快照，`commit(next)` 限制最近 50 步并清空重做。拟由编辑动作在校验通过后将动作信息与新文档一同提交。历史模块按时间顺序提供只读步骤和当前位置，前端按相邻快照生成前后值。历史、按钮计数与列表共用同一来源，淘汰和重做分支清理同步进行。动作信息不进入保存文档、接口、日志或浏览器长期存储，不额外持有图片字节或文件链接。

### 影响范围与验收

- 确认后拟同步 [MVP 范围](<../../../../../src/content/01-产品空间/01-产品设计/02-MVP 范围.md#验收标准状态>)、[编辑器布局](../../../../../src/content/02-设计空间/02-商品设计交互方案.md#编辑器布局)、[游客平面编辑](../../../../../src/content/03-技术空间/01-架构设计/05-游客平面编辑.md#图片与内存生命周期) 和 [测试资料说明](../../../../../src/content/05-测试空间/01-测试资料说明.md#商品设计平台验证入口)。
- `toprefs-customizer-app`：`packages/design-core/src/editor.ts`、Web 编辑状态的提交与撤销入口、`apps/web/src/views/editor/components/RegionCanvas.vue` 及属性、图层工具。无新增依赖、后端接口、数据库、商城或导出格式变更。`.agents/skills/verify-toprefs-customizer-app/features/` 尚未建立，复验依据为上述测试资料。
- 电脑与手机复现表中三步，逐次核对画布、属性、列表与按钮；再验全部撤销、重做、快捷键、取消及撤销后改颜色。连续操作 51 步仅保留后 50 步，最早可恢复状态正确；检查已删除图片可恢复且淘汰后无额外引用。复验保存、重载、只读预览、窄屏滚动及键盘焦点。

已确认：D1 采用两项 A，首版查看列表并逐步撤销、重做，不含点行跨步跳转。

## 确认记录

| 类型 | 对应修订 | 用户原话及会话依据 | 结果与覆盖范围 |
| --- | --- | --- | --- |
| 需求 | 本轮 | “商品设计页的撤销和重做功能应当有每一步进行修改的操作记录列表” | 明确需逐步列出修改 |
| 方案 | D1 | “确认，按 D1 方案继续拆分开发任务。” | 已确认 D1，授权拆分任务 |
| 任务 | D1 / T1 | “确认”（答复是否授权实施全部 5 项） | 已授权 T01～T05 |
| 验收方式 | D1 / T1 · T05 | “由你新开一个会话进行浏览器自动化验收替代人工验收” | 仅替代本项人工核对，不再等人工签收。功能、质量、独立评审和知识检查要求不变。 |
| 修复与复验 | D1 / T1 · T05 | “由你新开一个会话修复这三个问题，修复完成后再进行浏览器自动化验收” | 按原范围修复 K1–K3 并复验。 |
| 收口 | D1 / T1 | “可以收口了” | 按已验证范围结案，保留未验项与历次证据。 |

## Tasks 计划与进度

任务修订：T1，基于已确认的 D1。按下列顺序实施。

开工条件：取得 T1 实施授权后，在知识空间执行 `npm run workspace:worktree -- isolate editor-history --projects toprefs-customizer-app`。当前业务仓的编辑器文件未全部进入 HEAD，先核对隔离目录与在途版本，记录必要的基线差异并独立验证；若无法安全还原所需版本，暂停并说明缺失项。保留主目录改动，不整仓覆盖。同步上列 MVP 与交互正文，标注已确认、待实现。

业务命令均在 `toprefs-customizer-app` 隔离目录根执行。T01～T04 每项针对下列验收点补充 `tests/e2e/editor-guest.spec.ts` 场景，执行 `npm run check` 和 `npm run test:e2e -- editor-guest`，对应场景与现有回归均通过才勾选。

- [x] T01 `[AFK]`（Blocked by: 无）：电脑端查看文字、字号和位置记录并逐步恢复。
  - 先在 `packages/design-core/src/editor.ts` 和 `apps/web/src/stores/editor.ts` 整理提交及历史移动入口，保持现有撤销行为；动作随快照移动，提供只读步骤与当前位置。接入文字新增、属性确认、拖动结束。在 `apps/web/src/views/editor/components/RegionCanvas.vue` 底栏提供入口和向上展开的浮层。
  - 从空列表开始，复现 D1 三步，核对前后值、当前行、可重做行及按钮禁用。按钮和快捷键逐步恢复相同画布及属性；全部撤销时最早状态不占行。连续输入、中文组词和一次拖动各只在确认后记一步。
- [x] T02 `[AFK]`（Blocked by: T01）：区分图层、图片、变换和配色操作。
  - 核对 `stores/editor.ts` 内全部提交路径，接入 `ToolPanel.vue`、`PropertyPanel.vue` 和画布操作，覆盖图片添加、尺寸、复制、删除、排序、对齐、旋转、翻转、文字颜色、底板配色及键盘微调。展示当时的对象和单位，区分同名对象，长文字保留差异处。
  - 比较拖动与对齐；缩放联动位置、一次确认多属性均只占一行，一次撤销恢复所有相关值。改名或删除不改写旧行；删除图片后撤销能恢复图片。
- [x] T03 `[AFK]`（Blocked by: T02）：手机查看与操作记录，覆盖输入和只读边界。
  - 复用列表与单步按钮，手机底栏单行图标打开底部面板。电脑和手机均支持定位当前行、滚动、可访问名称、关闭与焦点返回；点击记录行不改变画布。
  - 复验窄竖屏、矮横屏、触摸和键盘 Esc。打开前有效输入只提交一次，无效输入保留并提示；取消、无变化、选择、视口缩放和转屏不记步。平面效果中按钮及快捷键不能改动历史。
- [x] T04 `[AFK]`（Blocked by: T03）：验证撤销后的新分支、50 步上限和保存重开。
  - 在 `DesignHistory` 和编辑状态的 `travel`、`releaseUnused`、保存与重开路径核对列表、素材和保存状态。撤销后取消或失败仍可重做，有效新编辑才清除后续步骤；第 51 步淘汰首步，撤销到底仍保留第 1 步的结果。检查已无引用的素材及时释放。
  - 在 `tests/e2e/design-save.spec.ts`、`tests/e2e/design-reopen.spec.ts` 覆盖保存不清空、撤销后需再保存、刷新或重开无旧历史。检查历史信息不进入保存请求、长期存储或日志。另跑 `npm run test:e2e -- design-save`、`npm run test:e2e -- design-reopen`，均须通过。
- [ ] T05 `[AFK]`（Blocked by: T04）：双端验收与交付。
  - 提供同一组三步操作在电脑和手机上撤销一次、再重做的预览和结果，以独立会话浏览器自动化、截图与实测数据核对文案、状态辨识、布局与焦点。按 `code-review` 做独立复核，记录实测版本、命令、问题与未测项。
  - 知识空间按实际结果同步上列四处正文和本卡。执行 `npm run knowledge:catalog`、`npm run check:content`、`npm run workspace:check` 和 `npm run check`，检查失败或阻塞单列，未验收不标完成。

## Changes 与知识同步

已建立 `wt/editor-history`，从在途源码还原基线，排除环境文件，隔离安装锁定依赖。基线 `npm run check` 通过。

`DesignHistory` 统一提供操作和当前位置。编辑器提交动作时记录目标，`history-label.ts` 从操作前后的快照生成摘要，`HistoryPanel.vue` 提供桌面浮层和手机底部面板。保存沿用原文档格式。经比对主目录基线，定向同步 7 个已有文件和 2 个新文件，逐一核对内容一致。MVP、交互、游客平面编辑和测试资料正文均已更新。

## Preview 与 Verify

[双端撤销与重做对照图](history-review.png) 从左到右依次为电脑撤销、电脑重做、手机模拟撤销、手机模拟重做。撤销时「修改文字大小」为当前，横向位置恢复为 5 mm；重做时「修改文字位置」为当前，横向位置为 10 mm。

2026-12-17 本机验证：

- `toprefs-customizer-app` 隔离目录与主目录 `npm run check` 均通过，含类型、静态检查、18 项单元测试和构建。
- 隔离目录 `npm run test:integration -- editor-policy` 7/7；`npm run test:e2e -- editor-guest` 32/32、`design-save` 7/7、`design-reopen` 1/1。日志和原图在业务仓 `.worktrees/editor-history/.local-preview/`。面板实测使用 Chrome 1280 和 390 像素视口，未做手机真机验收。
- 单会话复核提交入口、历史上限、保存边界、测试断言和截图，未另做独立评审。
- 知识空间 `npm run knowledge:catalog`、`npm run check:content`、`npm run workspace:check` 通过。完整 `npm run check` 在 `template:check` 等待 55 秒后超时，后续串行步骤未执行。

## Summary 与续接

2026-12-17 [首次验收](browser-acceptance/report.md)发现重做到顶后快捷键失效、当前行辅助文字对比度不足、手机图标缺显式名称。`wt/eh-k123` 新增三例修前全部失败；修复后业务 `npm run check` 通过，editor-policy 7/7、editor-guest 42/42、design-save 7/7、design-reopen 1/1，见[回归摘录](browser-reacceptance/runs.txt)。主目录核对基线后只同步 HistoryPanel.vue、RegionCanvas.vue 和 editor-guest.spec.ts；[303 文件指纹](browser-reacceptance/source.sha256)与验收副本一致。未提交或部署。

[正式复验](browser-reacceptance/report.md) 13/13：Chrome 1280 桌面和 390 触控模拟均通过三步、双向键盘边界、对比度和图标标注。禁用时焦点转到操作步骤，反向快捷键立即生效，当前辅助文字 9.4354:1，手机三按钮显式名称、提示及 44×44 尺寸符合规范。未测真机。四处权威正文及前端规范已覆盖相关规则。知识目录、内容、工程引用检查通过；[完整知识检查](browser-reacceptance/knowledge.txt)在 template:check 获取 v0.2.81 时超时，待重跑。已按单会话兜底复核差异，未另开独立评审，仍需核对该交付门槛。


## 独立评审后修复复验（D1 / T1）

按用户要求处理[独立评审](independent-review.md)及连续靠左反馈。保留原报告及全部原始证据。业务 main c05fdd1 在途 303 个源码文件逐项核对，原评审 9 个哈希一致。分支 wt/editor-history-fix 使用独立依赖、回环端口和合成测试库；交付前复查主目录无基线漂移，只同步[五个目标文件](fix-evidence/versions.json)。未提交或部署。

- H1 高（⑤）：默认 6 mm 文字第二次靠左 X 从 0 变为 -4.440892098500626e-16，12 mm 时测得 -1.7763568394002505e-15，与反馈前缀一致，截图本身无法确定指数。采用局部原点计算目标，保留旋转贴边真实负值。双端撤销字号后连续六次靠左，DOM 和内部 X 均为正零；轮廓最小 X 约 4.44e-16 mm，桌面画布摘要仍为 6b9d31adc23f634c，重做恢复 8 mm。[修前](fix-evidence/before-1280-repeat.png) / [修后](fix-evidence/after-1280-repeat.png) / [手机](fix-evidence/after-390.json)。
- H2 中（⑤）：按属性实际数值显示，取消三位截断，不透明度按 0～1 显示。位置、宽高、角度、字号和不透明度均核对撤销与重做。[修前](fix-evidence/before-1280-small.png) / [修后](fix-evidence/after-1280-small.png)。
- R1（⑤）：横屏惯性滚动中关闭键收到 touchend 却没有 click，原弹窗仍遮挡入口。单触点在关闭键内释放时处理关闭，保留键盘和鼠标；忽略重开后的旧 close 事件。同页连续转屏八次快速关闭均返回入口；同帧重开另用程序事件验证。[修前事件](fix-evidence/before-320.json) / [修后事件](fix-evidence/after-320.json)。
- R2（⑤）：同名副本下移后复用原件第 1 层，历史身份有歧义。会话对象编号与层序并列，复制、重排、删除、跨区和撤销重做均验证。[修前](fix-evidence/before-1280-layers.png) / [修后](fix-evidence/after-1280-layers.png)。

[回归日志摘录](fix-evidence/gates.txt)：新增六例修前全失败，修后全通过。业务 npm run check 环境 2、单元 18；npm run test:integration -- 分别执行 editor-policy、design-save、design-reopen、text-output、design-tmart、product-context、session-isolation；npm run test:e2e -- 分别执行 editor-guest、design-save、design-reopen、text-output、mall-login、design-tmart、product-context。数据库场景初次被项目名前缀校验拦下，更正隔离项目名后重跑。完整输出在业务 .worktrees/editor-history-fix/.local-preview/。本轮隔离业务测试共 99 项通过（环境及单元 20、集成 20、端到端 59）。定向同步后在业务主目录重跑 `npm run check` 通过，`npx --no-install playwright test editor-guest -g 'history fix'` 6/6；详见隔离目录 `.local-preview/main-check.log`、`.local-preview/main-editor.log`。知识空间 `knowledge:catalog`、`check:content`、`workspace:check`、`check:harness` 和 `check:engine` 通过；`npm run check` 在 `template:check` 等待 55 秒后超时（退出 124），后续串行步骤未执行，另跑 `check:media` 仍报既有媒体清单过期，未改模板和媒体。知识日志在 `.local-preview/editor-history-fix/`。

按 code-review 单会话兜底核对差异、提交与保存路径、触控时序、断言和常见敏感路径；修后未另派独立评审。未验手机真机、系统软键盘、生产商城或长期内存压力，T05 不勾选。

## 第二轮独立评审与复测

用户要求「再做一轮独立评审，发现问题就修复并复测」。[只读结论](review-r2/readonly.md)冻结后，Chrome 复现保存状态误报、配色被拒后重试不生效两项，均已修复。业务隔离树 wt/eh-r2 和 main 工作目录分别通过 check、editor-policy 7 项、editor-guest 39 项、design-save 7 项和 design-reopen 1 项。证据和未验项见[报告](review-r2/report.md)。该轮未执行 T05，后续结果见[浏览器验收](browser-acceptance/report.md)。
