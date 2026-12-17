# Spec 任务：商品设计页第二轮 UI 评审优化

## 目标、上下文与阶段

任务标识：editor-ui-polish-r2
当前阶段：Verify（T01–T04 已实施）
状态：待人工验收
工程与范围：`toprefs-customizer-app`，`apps/web/src/views/editor/`、`apps/web/src/views/mall/MallAccount.vue`、相关 e2e 用例；角色 FE/UIUE
权威需求、设计与验收：[商品设计交互方案](../../../src/content/02-设计空间/02-商品设计交互方案.md)、[商城品牌视觉与工作台基调](../../../src/content/02-设计空间/03-商城品牌视觉与工作台基调.md)
起始提交与保留范围：空间 `3075c95`（工作区有未提交改动）、业务 `c05fdd1`（工作区有大量未提交改动，含 `App.vue`、`styles.css`、`router`）。本任务只在其上增量修改，不回退、不整理。
前序任务：[editor-ui-polish](../editor-ui-polish/task.md)（T01–T05 已实施，待人工验收）。本卡处理其未覆盖的下一层问题。

来源：2026-12-15 本会话对 `/editor/1002?variant=21`（模拟服装 红色 M）与 `/editor/synthetic-plane` 的实测评审，Chrome 1440×900 与 390×844，配合 DOM 尺寸读取。评审结论已向用户展示。

## Doc 方案评审

方案修订：D1

### 评审结论与实测证据

| 编号 | 问题 | 实测证据 |
| --- | --- | --- |
| P1-1 | 顶栏主标题是泛化产品名，用户最需要确认的「哪个商品、是否已保存」被压成 12px 灰字 | `h1` 为「鼎裁平面设计」；副行「模拟服装 · 1002 · 红色 M · 未保存更改」在 390px 显示为「模拟服装 · 1002 · 红…」 |
| P1-2 | 画布上方堆叠多条整宽横条 | 1440×900：顶栏 69 + 模拟商城条 53 + 设计面/区域行 65 + 画布标签 48 = 234px，画布 605px；390×844：199 + 39 = 238px，画布仅 239px（占视口 28%） |
| P1-3 | 触屏设备显示桌面键盘提示 | 390px 画布标签行「实线内为可设计区域 · 方向键微调位置，Shift 更精细」占一整行 |
| P2-1 | 「添加文字」用主色红实心按钮，与「保存设计」争主操作；「添加图片」是原生文件控件 | 计算样式 `rgb(199, 0, 11)`；文件输入渲染为浏览器默认「选择文件 未选择任何文件」 |
| P2-2 | 「文字颜色」渲染成 44px 高的纯黑长条 | 全宽 `input[type=color]`，读起来像黑色输入框而非取色控件 |
| P2-3 | 右面板内容超出可视区，对齐与提示被挤出首屏 | 实测内容高 938px、可视 714px；「对齐区域」及其说明在折叠线以下 |
| P2-4 | 平面效果页签多一条说明横条，与画布标签重复 | 「当前区域的图文叠加在模拟商品上…」与「商品示意图 · 当前区域效果」同时出现，预览态共 4 条横条 |

### 取舍（Design It Twice）

| 决策 | 推荐 | 备选及代价 |
| --- | --- | --- |
| 桌面横条 | 方案 A：设计面/区域并入顶栏，「编辑 / 平面效果」移到画布标签行右侧（贴近它控制的画布），去掉独立工具横条；桌面 chrome 234 → 约 150px | 方案 B：不改结构只压高度（顶栏 56、商城条 40、工具行 48、标签行 36，合计约 180px）；改动小，但四条横条仍在，手机仍拥挤。方案 C：顶栏一行塞下面/区域/编辑效果，1024px 下 6 个控件挤一行，风险高 |
| 手机横条 | 保持「设计面 / 区域 / 编辑-效果」同排（与交互方案一致）；模拟商城条单行不换行，窄屏隐藏长提示；画布标签行窄屏单行、不显示键盘提示 | 把编辑/效果也并进顶栏：再省一行，但与已确认的交互方案冲突 |
| 主色红的使用 | 全页只保留「保存设计」一个主色实心按钮；「添加文字 / 添加图片」统一为描边次级入口，图片入口用样式化按钮包住隐藏的 `input[type=file]` | 保留红色「添加文字」当引导：与主操作争焦点，且图片入口仍不匹配 |
| 属性面板确认 | 「应用属性」固定在面板底部（sticky），同时压缩字段间距与标签层级 | 只压缩间距：仍可能在 900px 下把对齐区挤出首屏 |

### 影响面与边界

- 代码：`EditorView.vue`、`components/ToolPanel.vue`、`components/PropertyPanel.vue`、`components/RegionCanvas.vue`、`views/mall/MallAccount.vue`；`button/index.ts` 仅在需要新增尺寸/样式变体时改动。
- 不涉及 API、数据库、契约、`packages/design-core`。
- e2e 依赖点（必须保留或同步更新）：`getByLabel('设计面' | '设计区域')`、`getByRole('button', { name: '平面效果' })`、`getByTestId('add-text' | 'image-file' | 'apply-properties' | 'undo' | 'redo' | 'layer-count' | 'history-count' | 'editor-canvas')`、`getByText('模拟登录', { exact: true })`、`getByText('当前区域平面效果，仅展示同一图文与底板配色')`、`getByRole('radio', { name: '底板配色N' })`。
- 知识：界面结构有变，回写[商品设计交互方案](../../../src/content/02-设计空间/02-商品设计交互方案.md)「编辑器布局」的顶栏与手机段；纯样式微调不新增文档。
- 非目标（沿用前序并新增）：配色名称、图层类型图标、图层列表方向键导航、画板 mm 标注、`/api/v1/session` 耦合、桌面右面板空态设计、默认文字「鼎裁 08」的取值。

### 验收

1. 1440×900 与 390×844 实测：画布上方 chrome 明显减少，画布高度占视口比例提升（桌面 605px 起，手机 239px 起）。
2. 顶栏在桌面与手机都能完整显示商品名与保存状态，不截断关键信息。
3. 全页只有一个主色实心按钮（「保存设计」）。
4. 「添加文字」与「添加图片」视觉一致，文件选择仍可用。
5. 属性面板在 900px 高度下「应用属性」始终可见，对齐操作可在合理滚动内到达。
6. 触屏视口不出现键盘快捷键提示。
7. 业务仓 `npm run check` 通过；`editor-guest`、`mall-login`、`mall-session`、`mall-session-errors`、`mall-variants` e2e 通过；浏览器目视桌面与 390px。

## 确认记录

| 类型 | 对应修订 | 用户原话及会话依据 | 结果与覆盖范围 |
| --- | --- | --- | --- |
| 方案 | D1 | 结构化问答：“确认 T01–T04 全部实施（推荐）”“方案 A：合并横条（推荐）”“改成描边次级入口（推荐）” | 已确认；采用方案 A（合并横条）、手机保持同排、添加文字改描边次级入口 |
| 任务 | D1 / T1 | 同上第一条选项“确认 T01–T04 全部实施” | 已确认；覆盖 T01–T04，不含提交、推送、部署 |

## Tasks 计划与进度

任务修订：T1，基于方案 D1。

- [x] T01 `[AFK]`（Blocked by: 无）：顶栏层级与桌面横条合并
  - `EditorView.vue`：`h1` 改为商品名（游客为「游客练习」），副行显示规格与保存状态；桌面把设计面/区域下拉并入顶栏，`编辑 / 平面效果` 移到 `RegionCanvas.vue` 画布标签行（slot）；`lg` 以下保持现有单行工具条。
  - 验收：`npm run typecheck`、`npm run static:check`；1440×900 截图核对 chrome 与画布高度；390×844 商品名与状态不截断。
- [x] T02 `[AFK]`（Blocked by: T01）：手机端压缩
  - `MallAccount.vue`：模拟商城条单行不换行，窄屏隐藏长提示（完整提示保留在登录对话框）；`RegionCanvas.vue`：窄屏隐藏键盘提示、标签行单行。
  - 验收：390×844 实测画布起始位置与高度；`mall-session`、`mall-session-errors` 通过。
- [x] T03 `[AFK]`（Blocked by: T02）：控件质量
  - `ToolPanel.vue`：添加入口统一为描边次级样式，图片入口用样式化按钮包住隐藏 `input[type=file]`（保留 `data-testid="image-file"`）。
  - `PropertyPanel.vue`：文字颜色改紧凑色块控件；压缩字段间距与标签层级；「应用属性」固定在面板底部。
  - `EditorView.vue`：平面效果说明合并为一处（保留 e2e 断言文案）。
  - 验收：`npm run check`；`editor-guest`、`mall-login`、`mall-variants` 通过；浏览器目视三处改动。
- [x] T04 `[HITL]`（Blocked by: T01–T03）：知识回写与收口
  - 回写交互方案「编辑器布局」顶栏与手机段；`npm run knowledge:catalog && npm run check:content`。
  - 业务仓 `npm run check` 与相关 e2e；依 [code-review](../../../.agents/skills/code-review/SKILL.md) 做独立评审。不提交、不推送。

## Changes 与知识同步

| 任务 ID | 实际实现或决定 | 权威正文及关联资料 | 完成状态与证据 |
| --- | --- | --- | --- |
| T01 | `EditorView.vue`：`h1` 改为商品名（游客为「游客练习」），副行只留规格与保存状态；桌面把设计面/区域下拉并入顶栏，新增 `ViewTabs.vue` 分段控件，桌面经 `RegionCanvas.vue` 的 `tabs` 插槽放在画布标签行右侧，窄屏保持单行工具条（`v-if` 切换，不重复渲染控件，避免同名控件双匹配） | 交互方案「编辑器布局」 | 已完成；1440×900 画布上方 234→182px，画布 605→658px |
| T02 | `MallAccount.vue` 模拟商城条不换行、窄屏隐藏长提示、状态消息窄屏独占一行；`RegionCanvas.vue` 标签行窄屏单行，方向键提示移到 `PropertyPanel.vue` 空态且仅桌面显示；宽度断点用 `resize` 重新求值，不依赖 `MediaQueryList` 的 `change` | 交互方案手机段 | 已完成；390×844 画布上方 238→198px（登录后带提示行 216px），画布 239→279px |
| T03 | `ToolPanel.vue` 添加文字/添加图片统一描边按钮，图片入口改用按钮触发隐藏的 `input[type=file]`（保留 `data-testid="image-file"`）；`PropertyPanel.vue` 文字颜色改色块、间距压缩、「应用属性」固定面板底部；平面效果说明并入画布标签行；错误提示改画布浮层 | 交互方案「编辑器布局」 | 已完成；桌面 900px 高度下右面板内容不再被对齐区挤出首屏 |
| T04 | 回写交互方案「编辑器布局」（桌面/手机线框与说明）；`npm run knowledge:catalog`、`npm run check:content` 通过 | 02-商品设计交互方案 | 已完成 |
| 验证中发现并修复 | 错误提示条在流内时，输入框失焦提交会清掉提示使整页上移约 60px，mousedown 与 mouseup 落在不同按钮上而吞掉点击（`editor-guest` R08 必现）。改为画布内浮层后不再挤动布局，并在 `RegionCanvas` 的 `pointerDown` 里跳过带 `data-editor-overlay` 的目标 | 交互方案「编辑器布局」 | 已修复；R08 通过 |

## Preview 与 Verify

| 检查或预览 | 环境与被测版本 | 实际结果 | 证据或未执行原因 |
| --- | --- | --- | --- |
| 评审实测（改前） | 业务仓工作区，Chrome 1440×900 与 390×844，`/editor/1002?variant=21` | 完成 | 画布 605px / 239px；chrome 234px / 238px；右面板 938px 内容 / 714px 可视 |
| 业务仓 `npm run check` | 业务仓工作区 | 通过 | 类型检查、静态规则（157 文件）、单测（5 文件 17 项）、构建 |
| e2e：editor-guest 25、mall-login 3、mall-session、mall-session-errors、mall-variants、mall-mode、mall-catalog、mall-product-errors、operation-status | Playwright + 本机 Chrome，端口 3410/5483/3411/5484 | 全部通过 | `npm run test:e2e -- <场景>` |
| e2e：app-health | 同上 | 1 项失败：Tab 顺序第二项为「游客设计」 | 工作区已有未提交的 `App.vue` 增加了该链接，与本任务无关，未修改 |
| 浏览器目视：1440×900、1024×768、390×844 | Chrome 预览（模拟商城 1002 红色 M） | 通过 | 顶栏层级、画布占比、描边入口、色块控件、底栏应用属性、错误浮层 |
| 知识检查 | workspace | 通过 | `npm run knowledge:catalog`、`npm run check:content` |
| 明暗主题、真机软键盘 | — | 未实测 | 项目当前只有明亮工作台；真机属 G-DEVICE |
| code-review 独立评审 | — | 未执行 | 本会话无隔离子代理；已按技能兵底逐条自审 diff（契约、幂等、测试真伪、代码去水、敏感信息/私有路径），未发现待核风险 |

## Summary 与续接

完成内容与产物位置：T01–T04 已在 `toprefs-customizer-app/apps/web/src/views/editor/`（含新增 `components/ViewTabs.vue`）、`apps/web/src/views/mall/MallAccount.vue` 与 `tests/e2e/{editor-guest,mall-variants,mall-mode}.spec.ts` 落地；未提交。
权威正文及关联资料更新：[商品设计交互方案](../../../src/content/02-设计空间/02-商品设计交互方案.md)「编辑器布局」的桌面/手机线框与说明。
实际验证与遗留事项：见 Preview 与 Verify。遗留：`app-health` 因已有 `App.vue` 改动失败，需该改动的作者更新用例；独立评审、明暗主题、真机未做。
刻意未做 / 未实测项 / 已知风险：配色名称、图层类型图标、列表方向键导航、画板 mm 标注、右面板空态设计、默认文字取值（沿用前序非目标）。宽度断点依赖 `resize` 事件；在 CDP 设备模拟下该事件不触发，真实浏览器窗口缩放正常，e2e 每个用例独立上下文不受影响。
下一步及所需确认：用户验收界面观感；是否提交由用户另行授权。
