# Spec 任务：商品设计页第三轮 UI 评审优化

## 目标、上下文与阶段

任务标识：editor-ui-polish-r3
当前阶段：Verify（T01–T05 已实施）
状态：待人工验收
工程与范围：`toprefs-customizer-app`，`apps/web/src/views/editor/`、`apps/web/src/views/mall/MallAccount.vue`、`apps/web/src/components/ui/button/index.ts`、`tests/e2e/app-health.spec.ts`；角色 FE/UIUE
权威需求、设计与验收：[商品设计交互方案](../../../src/content/02-设计空间/02-商品设计交互方案.md)、[前端规范](../../../src/content/03-技术空间/02-前端设计/02-前端规范.md)、[商城品牌视觉与工作台基调](../../../src/content/02-设计空间/03-商城品牌视觉与工作台基调.md)
起始提交与保留范围：空间 `3075c95`（工作区有未提交改动）、业务 `c05fdd1`（工作区有大量未提交改动）。本任务只在其上增量修改，不回退、不整理。
前序任务：[editor-ui-polish-r2](../editor-ui-polish-r2/task.md)（T01–T04 已实施，待人工验收）。

来源：2026-12-15 用户提出“按钮全都是文字”，并要求用 impeccable 技能做进一步 UI 优化与评审。评审在 `/editor/synthetic-plane`（模拟商城关闭）与 `/editor/1002?variant=21`（模拟商城开启，隔离端口 3510/5583）实测，Chrome 1440×900、1378×900、1024×768、390×844。

## Doc 方案评审

方案修订：D1

### 评审结论与实测证据

| 编号 | 问题 | 实测证据 |
| --- | --- | --- |
| P1-1 | 全页 26 个可点控件只有「下载」带一个 chevron，其余全是纯文字 | DOM 遍历 + 截图 |
| P1-2 | 缩放按钮 32×44，低于 44×44 触控下限；`−`/`+` 是字符不是图标 | 计算宽度 `w:32 h:44` |
| P1-3 | 底板配色错行：系统原生 radio 13×13 在上、28×20 色块在下；选中态是系统圆点 | radio top=347、色块 top=364 |
| P1-4 | 焦点双重描边：按钮同时命中全局 2px outline 与 shadcn `ring-3` 阴影 | `outline 1.6px` + `box-shadow 3px` |
| P1-5 | 层级扁平：h1「游客练习」与面板小标题「添加图文 / 底板配色 / 当前区域图层 / 图层属性」同为 16px/600 | 计算样式 |
| P1-6 | 面板 12 个同款描边按钮（图层 4 + 翻转 2 + 对齐 6）与「添加文字 / 添加图片」主要入口同权重 | 截图 |
| P1-7 | 下拉仍是系统默认箭头，未按规范「原生 select 改外观」 | 截图 |
| P1-8 | 图层行无类型图标；画布标签毫米尺寸未用 `tabular-nums` | 模板核对 |
| P1-9 | 添加文字 / 添加图片两个全宽按钮纵向叠放占 96px | 44 + 8 + 44 |
| P1-10 | 右面板「应用属性」浮在内容末尾，下方留 66px 空白，与画布底栏不对齐 | aside 高 775 / 可视 831 |
| P1-11 | 390px 底栏与顶栏在加图标后溢出或截断标题 | 390×844 实测 |

### 取舍（Design It Twice）

| 决策 | 推荐 | 备选及代价 |
| --- | --- | --- |
| 面板工具按钮形态 | 幽灵图标按钮：去掉描边，与描边入口、主色按钮拉开三档权重；删除图层用警示色并单独靠右 | 描边图标按钮：保留 12 个描边框的噪音；图标加文字两列：面板再高约 50px |
| 六个对齐按钮 | 纯图标 3×2，`aria-label` 与 `title` 给出名称，按水平 / 垂直分行 | 图标加文字 2 列：仍是文字墙且更高；图标加文字 3 列：四字标签塞不下，「居中」有两种含义 |
| 窄屏取舍 | 返回只留箭头、页签与「适应区域」只留图标，宽度先让给商品名与保存状态 | 保留文字：390px 下商品名被截成「游客…」，与 r2 验收第 2 条冲突 |
| 图标体系 | lucide-vue-next，全页统一 16px 描边图标，图标一律 `aria-hidden` | 自绘 SVG：多一套需要维护的图标源 |

### 影响面与边界

- 代码：`EditorView.vue`、`components/{ToolPanel,PropertyPanel,RegionCanvas,ViewTabs}.vue`、`views/mall/MallAccount.vue`、`components/ui/button/index.ts`、`tests/e2e/app-health.spec.ts`。
- 不涉及 API、数据库、契约、`packages/design-core`、路由。
- e2e 依赖点：所有按钮的可访问名称保持不变（`靠左`、`水平居中`、`图层上移`、`复制图层`、`删除图层`、`水平翻转`、`撤销`、`重做`、`放大视口`、`适应区域`、`平面效果`、`编辑`、`属性面板`、`图文与图层`、`保存设计`、`下载`、`返回编辑` 等），`data-testid` 全部保留；`app-health` 的焦点断言从 `boxShadow` 改为 `outlineStyle`（焦点样式机制变了，断言跟着改）。
- 知识：界面结构与按钮形态有变，回写[商品设计交互方案](../../../src/content/02-设计空间/02-商品设计交互方案.md)「编辑器布局」与「编辑与可访问性」；[前端规范](../../../src/content/03-技术空间/02-前端设计/02-前端规范.md) 补一条“焦点样式只此一处，组件不再叠 ring”。
- 非目标（沿用前序并新增）：配色名称、图层列表方向键导航、画板 mm 标注、右面板空态插画、默认文字「鼎裁 08」的取值、深色主题、`/api/v1/session` 耦合。

### 验收

1. 桌面与窄屏每个操作入口都有图标，图标与动作名称一致，纯图标按钮带 `aria-label` 与 `title`。
2. 全部交互控件 ≥ 44 × 44（实测无例外，`sr-only` 与标签内的 input 除外）。
3. 焦点只有一层 2px 描边，无叠加阴影。
4. 底板配色选中态为双环，未选中不显示系统圆点。
5. 面板内工具按钮不再使用描边，全页仍只有「保存设计」一个主色实心按钮。
6. 1440×900、1378×900、1024×768、390×844 无整页横向滚动；390px 顶栏商品名与保存状态不截断，底栏单行；1024px 画布标签行与底栏单行。
7. 右面板「应用属性」固定在面板底部，内容不足时也贴底。
8. 业务仓 `npm run check` 通过；`editor-guest`、`mall-variants`、`mall-login`、`mall-session`、`mall-session-errors`、`mall-mode`、`mall-catalog`、`mall-product-errors` e2e 通过；浏览器目视四个断点。

## 确认记录

| 类型 | 对应修订 | 用户原话及会话依据 | 结果与覆盖范围 |
| --- | --- | --- | --- |
| 方案 | D1 | 结构化问答：“按推荐方案全部实施（推荐）” | 已确认；覆盖 T01–T05 |
| 方案 | D1 | 结构化问答：“幽灵图标按钮（推荐）”“纯图标 3×2（推荐）” | 已确认；面板工具按钮形态与对齐按钮形态 |
| 任务 | T1 | 同第一条选项 | 已确认；不含提交、推送、部署 |

## Tasks 计划与进度

任务修订：T1，基于方案 D1。

- [x] T01 `[AFK]`（Blocked by: 无）：顶栏与画布 chrome
  - `EditorView.vue`：返回链接加 `ArrowLeft`（窄屏只留图标，`aria-label` 给名称），保存 `Save`、下载 `Download` 与菜单项 `ImageDown`/`FileDown`，错误态 `RotateCw`，抽屉页签 `Layers`/`SlidersHorizontal`；设计面与区域下拉改 `appearance-none` 加自绘 `ChevronDown`；`h1` 提到 18px。
  - `RegionCanvas.vue`：区域名与毫米尺寸改 `font-medium text-foreground tabular-nums`，桌面标签行不换行并截断长说明。
  - `ViewTabs.vue`：`SquarePen` / `Eye` 图标，窄屏只留图标；容器补 `role="group"`。
  - 验收：1440 / 1024 / 390 目视；无横向滚动。
- [x] T02 `[AFK]`（Blocked by: T01）：左面板
  - `ToolPanel.vue`：添加文字与添加图片并排两列并带 `Type` / `ImagePlus`；底板配色改双环色块（44×44 触控、`opacity-0` 的 radio 保持语义与 `.check()` 可用）；图层行加类型图标；图层操作改幽灵图标按钮（`ChevronsUp`/`ChevronsDown`/`Copy`/`Trash2`），删除单独靠右用警示色；面板小标题降为 14px；图片限制说明压到两行；面板内容区独立滚动。
  - 验收：`npm run typecheck`、`npm run static:check`；目视左面板。
- [x] T03 `[AFK]`（Blocked by: T02）：右面板与焦点
  - `PropertyPanel.vue`：水平/垂直翻转改幽灵图标按钮（`FlipHorizontal2`/`FlipVertical2`）；六个对齐改 3×2 纯图标按钮（`AlignStartVertical` 等）带 `aria-label` 与 `title`；应用属性加 `Check`；图层类型行加图标；字段区独立滚动、「应用属性」固定底栏（去掉原来的负边距 sticky）。
  - `button/index.ts`：移除 `focus-visible:ring-3` 与 `border-ring`，焦点只由 `styles.css` 的 `:focus-visible` 描边承担。
  - `EditorView.vue`：左右面板容器在 `lg` 改为 flex 列并隐藏溢出，面板高度对齐画布区。
  - 验收：1440×900 与 1024×768 目视；`apply-properties` 始终可见。
- [x] T04 `[AFK]`（Blocked by: T03）：画布底栏与手机
  - `RegionCanvas.vue`：撤销/重做加 `Undo2`/`Redo2`；缩放改 `size="icon"` 的 44×44 图标按钮（`Minus`/`Plus`）；适应区域加 `Scan`，`xl` 以下只留图标（`aria-label` 保留名称）。
  - `MallAccount.vue`：模拟登录/查看账号 `LogIn`/`UserRound`、退出 `LogOut`、确认登录 `LogIn`、返回编辑 `ArrowLeft`。
  - 验收：390×844 顶栏不截断、底栏单行；`mall-login`、`mall-variants` 通过。
- [x] T05 `[HITL]`（Blocked by: T01–T04）：知识回写与收口
  - 回写交互方案「编辑器布局」与「编辑与可访问性」、前端规范焦点规则；`npm run knowledge:catalog && npm run check:content`。
  - 业务仓 `npm run check` 与相关 e2e；按 [code-review](../../../.agents/skills/code-review/SKILL.md) 做爆炸半径核对与 diff 自审。不提交、不推送。

## Changes 与知识同步

| 任务 ID | 实际实现或决定 | 权威正文及关联资料 | 完成状态与证据 |
| --- | --- | --- | --- |
| T01 | `EditorView.vue`：返回链接 `ArrowLeft`（`max-lg:sr-only` 文本 + `aria-label`）、`Save`/`Download`/`ImageDown`/`FileDown`/`RotateCw`/`Layers`/`SlidersHorizontal`；两个下拉 `appearance-none` + 自绘 `ChevronDown`；`h1` `text-lg`。`RegionCanvas.vue`：区域名 `font-medium text-foreground tabular-nums`，标签行 `lg:flex-nowrap` + 说明 `truncate`。`ViewTabs.vue`：`SquarePen`/`Eye`，窄屏只留图标，补 `role="group"` | 交互方案「编辑器布局」 | 已完成；1440 标签行 48px 单行，1024 说明截断不换行 |
| T02 | `ToolPanel.vue`：添加文字/图片并排两列带图标；底板配色改双环（选中外层 `border-foreground` 2px + 间隔 + 色块自身 `border-input`，44×44 label，radio `opacity-0` 覆盖整块）；图层行加 `Type`/`Image`；图层操作改幽灵图标按钮，删除靠右用 `text-destructive`；小标题 14px；说明压到两行；内容区独立滚动 | 交互方案「编辑器布局」 | 已完成；目视 1440/390 |
| T03 | `PropertyPanel.vue`：翻转改幽灵图标按钮，对齐改 3×2 纯图标（`aria-label` + `title`），应用属性加 `Check`；字段区独立滚动 + 固定底栏（去掉 `-mx-4 -mb-4` sticky）。`button/index.ts` 去掉 `focus-visible:ring-3`/`border-ring`。`EditorView.vue` 面板容器 `lg:flex lg:flex-col lg:overflow-hidden` | 交互方案「编辑器布局」；前端规范「无障碍与键盘」 | 已完成；焦点实测 2px 描边、`box-shadow: none`；应用属性贴底 |
| T04 | `RegionCanvas.vue`：撤销/重做图标、缩放 44×44 图标按钮、适应区域图标（`max-xl:sr-only` 文本）。`MallAccount.vue`：四个图标 | 交互方案「编辑器布局」手机段 | 已完成；390 顶栏商品名 74/74 不截断、底栏单行 |
| T05 | 回写交互方案（图标与纯图标按钮规则、双环配色、窄屏取舍、对齐名称由 `aria-label`/`title` 给出）、前端规范（焦点只此一处）；`npm run knowledge:catalog`、`npm run check:content` 通过 | 02-商品设计交互方案、02-前端规范 | 已完成 |
| 验证中发现并修复 | 加图标后 390px 顶栏把商品名挤成「游客…」：返回链接窄屏改纯图标后恢复；1024px 画布标签行换行、底栏缩放组换行：标签行不换行 + 说明截断，适应区域文本改为 `xl` 起显示 | 交互方案「编辑器布局」 | 已修复；390 / 1024 复测单行 |

## Preview 与 Verify

| 检查或预览 | 环境与被测版本 | 实际结果 | 证据或未执行原因 |
| --- | --- | --- | --- |
| 评审实测（改前） | 业务仓工作区，Chrome 1440×900 / 390×844 / 1024×768，`/editor/synthetic-plane` 与 `/editor/1002?variant=21` | 完成 | 26 个纯文字控件；缩放 32×44；配色错行；焦点双描边；h1 与 h2 同为 16px/600 |
| 业务仓 `npm run check` | 业务仓工作区 | 通过 | 类型检查、静态规则（158 文件）、单测（5 文件 17 项）、构建 |
| e2e：editor-guest 25、mall-variants、mall-login 3、mall-session、mall-session-errors、mall-mode、mall-catalog、mall-product-errors | Playwright + 本机 Chrome，端口 3410/5483/3411/5484 | 全部通过 | `npm run test:e2e -- <场景>` |
| e2e：app-health | 同上 | 1 项失败：Tab 第二项为「游客设计」，与第 2 轮同因（未提交的 `App.vue` 新增链接），未修改 `App.vue`；本任务把该用例的焦点断言从 `boxShadow` 改为 `outlineStyle`，已单独验证 `refresh` 焦点为 2px 实线描边、无阴影 | 独立脚本 Tab 遍历：brand → 游客设计 → 运行状态 → refresh |
| 浏览器目视：1440×900、1378×900、1024×768、390×844 | Chrome，开发服务 5183 / 隔离模拟商城 3510+5583 | 通过 | 图标、双环、层级、底栏单行、应用属性贴底、下载菜单、登录对话框、错误态 |
| impeccable 检测器 | `impeccable detect --json` 作用于 `src/views/editor`、`MallAccount.vue`、`button/index.ts` | 无发现 | 返回 `[]` |
| 知识检查 | workspace | 通过 | `npm run knowledge:catalog`、`npm run check:content` |
| 明暗主题、真机软键盘 | — | 未实测 | 项目当前只有明亮工作台；真机属 G-DEVICE |
| code-review 独立评审 | — | 未执行 | 本会话无隔离子代理；已按技能兵底逐条自审 diff（契约、幂等、测试真伪、代码去水、敏感信息/私有路径），未发现待核风险 |

## Summary 与续接

完成内容与产物位置：T01–T05 已在 `toprefs-customizer-app/apps/web/src/views/editor/`、`views/mall/MallAccount.vue`、`components/ui/button/index.ts` 与 `tests/e2e/app-health.spec.ts` 落地；未提交。
权威正文及关联资料更新：[商品设计交互方案](../../../src/content/02-设计空间/02-商品设计交互方案.md)「编辑器布局」「编辑与可访问性」，[前端规范](../../../src/content/03-技术空间/02-前端设计/02-前端规范.md)「无障碍与键盘」。
实际验证与遗留事项：见 Preview 与 Verify。遗留：`app-health` 因已有 `App.vue` 改动失败，需该改动的作者更新用例；独立评审、明暗主题、真机未做。
刻意未做 / 未实测项 / 已知风险：配色名称、图层列表方向键导航、画板 mm 标注、右面板空态插画、默认文字取值（沿用前序非目标）。`opacity-0` 的配色 radio 依赖 label 与覆盖层点击，若后续改成 `sr-only` 需重跑 `editor-guest` 的 `.check()` 断言。宽度断点仍依赖 `resize` 事件（CDP 设备模拟下不触发，真实窗口缩放正常）。
下一步及所需确认：用户验收界面观感；是否提交由用户另行授权。
