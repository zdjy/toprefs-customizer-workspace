# Spec 任务：全站前端回归 shadcn-vue 默认组件

## 目标、上下文与阶段

任务标识：`shadcn-vue-ui-reset`
当前阶段：Verify
状态：进行中
工程与范围：`toprefs-customizer-app`，`apps/web` 全部页面、布局、弹层和页面内交互控件。
权威需求、设计与验收：
- [前端规范](../../../src/content/03-技术空间/02-前端设计/02-前端规范.md)
- [商城品牌视觉与工作台基调](../../../src/content/02-设计空间/03-商城品牌视觉与工作台基调.md)
- 本任务方案确认后将由用户当前要求取代其中除配色外的旧视觉规则。
起始提交与保留范围：
- 知识空间 HEAD：`285dd8069ba32c2ae200ef354015d29fee5300aa`；工作区已有内容修改与未跟踪任务归档，不得覆盖。
- 业务仓 HEAD：`c92ecada8e3d3f412cf3a2fad092b70209698626`；主工作区已有大量未提交源码、迁移和测试改动，且包含当前后台等页面，必须作为现状基线保留。

## Doc 方案评审

方案修订：D1

### 场景、目标与非目标

- 目标：所有页面的可复用交互控件统一使用官方 shadcn-vue 源码组件；组件内部沿用 `reka-nova` 默认样式，只允许通过主题变量修改颜色。
- 目标：删除旧视觉规范中的自定义排版、尺寸、圆角、阴影、渐变、装饰背景、动效和面板外观规则；颜色保留为唯一视觉主题输入。
- 目标：保留现有路由、业务状态、权限、接口、中文操作文案、键盘可达性、响应式可操作性和错误反馈能力。
- 非目标：不修改 `/api`、数据库、共享契约、权限和业务流程；不改变商品、设计内容或导出的真实颜色；不改 Konva 画布及其设计对象渲染；不新增深色主题；不做提交、推送或部署。

### 现状证据

- 当前仅落地 `alert`、`badge`、`button`、`card`、`dropdown-menu`、`separator` 六类官方组件，另有 `feedback` 下的自定义壳层。
- `apps/web/src/views` 与 `layouts` 中仍有约 209 个原生 `button`、38 个 `input`、10 个 `select`、2 个 `textarea`、15 个 `dialog`、2 个 `table` 和 1 个 `progress`。
- 27 个页面或布局文件给 `Button` 额外传入 `class` 覆盖；`button/index.ts` 还移除了 shadcn 自带焦点环。
- `styles.css` 同时包含颜色和非颜色视觉规则，包括登录球场、作品展厅、后台工作带、点阵、渐变、阴影和自定义动画。

### 方案对比（Design It Twice）

| 方案 | 做法 | 结论 |
| --- | --- | --- |
| A：组件库即视觉规范 | 直接用官方 shadcn-vue 组合页面；补齐缺失官方组件；组件源码只保留路径别名和主题颜色差异；调用方只选官方变体与尺寸，由布局容器负责占位。 | 采用。完整满足“全量使用组件库、只改配色”。 |
| B：保留业务包装层 | 保留 `ConfirmDialog`、`ActionPicker`、`NoticeHost`、`LoadingBlock` 等包装层，只在内部替换或套用 shadcn 基元。 | 不采用。迁移快，但仍保留自定义外观和交互策略，无法确保只改配色。 |

### D1 规则

1. 页面中的按钮、表单、选择器、标签页、表格、进度、骨架屏、提示和弹层使用官方 shadcn-vue 组件；隐藏文件输入、Canvas 和普通导航链接属于必要的原生语义节点。
2. `src/components/ui` 中官方组件保持上游 `reka-nova` 的变体、尺寸、圆角、间距、字体、阴影、焦点和动效；只允许因仓库路径别名和主题颜色而产生的差异。已存在的非颜色改动恢复为上游默认。
3. 页面不通过 `class` 覆盖组件内部尺寸、间距、圆角、字体、阴影或状态样式；仅外层布局容器负责宽度、网格和位置。需要不同体量时使用官方 `size`/`variant`。
4. 保留当前 `styles.css` 的品牌色和语义色数值，并映射到官方主题令牌；删除与这些颜色绑定的旧装饰应用。状态仍同时用文字和形状表达，不为状态私造 shadcn 组件变体。
5. 补齐的候选官方组件按实际控件清单确认：`Dialog`、`Sheet`、`Input`、`Textarea`、`Select`、`Checkbox`、`RadioGroup`、`Label`、`Tabs`、`Table`、`Tooltip`、`Skeleton`、`Progress`、`Collapsible`。临时提示若采用官方 `Sonner`，需要额外授权新增其运行时依赖；否则在方案确认时明确替代方式。
6. `ConfirmDialog`、`ActionPicker`、`LoadingBlock`、`NoticeHost` 的职责迁入官方组件；保留必要的异步状态、焦点返回和业务回调，不再复制组件外观。

### 页面覆盖

- 公共：`AppShell`、顶栏、导航、搜索、账号菜单、全局提示。
- 客户端：运行状态、登录、商品选择、我的设计、回收站、404、游客与已保存设计编辑器。
- 编辑器周边：工具面板、属性面板、历史面板、商品切换、设计库、效果弹窗、页签；中间 Konva 画布不在重写范围。
- 管理后台：设计、商品草稿、编辑策略、管理员、限额、操作记录及详情、发布、可用性面板。
- 技术检查：操作状态、文字与尺寸检查。

### 跨仓爆炸半径

- 业务仓：`apps/web/src/views/**`、`layouts/**`、`components/ui/**`、`styles.css`、`components.json`、`package.json` 与锁文件（仅授权新增依赖时）、相关端到端测试定位与验证。
- 知识空间：前端规范、目录说明、视觉基线中的旧 UI 规则与配色映射；保留交互方案中的业务流程，删除或改写与其冲突的纯视觉约束。
- 复验资料：当前不存在 `verify-toprefs-customizer-app/features/`，确认实施后随交付补建或说明无需补建的依据。

### 接口、数据与异常

- 不改前后端接口、共享类型、数据库字段、权限和导出数据。
- 视觉迁移不得改变表单校验、异步禁用、焦点返回、移动端入口、弹层关闭和错误恢复行为。
- 若官方组件默认结构无法承载既有业务流程，应回到方案层说明冲突，不在调用方私自补回旧样式。

### 验收标准

- 页面交互控件不存在绕过组件库的原生实现（Canvas、隐藏文件输入、链接除外）。
- 官方组件源码除导入别名和主题颜色外无本地样式改动；调用方无改变组件内部值的 `class` 覆盖。
- `styles.css` 不保留旧视觉规范独有的渐变、装饰背景、阴影、动效和自定义组件配方。
- 品牌色与语义色保留且通过颜色令牌消费；浅色主题完成桌面和窄屏浏览器核对。
- 关闭旧视觉规则后，键盘操作、焦点、表单错误、保存、导出、权限和回收站等行为不变。
- 相关类型检查、静态检查、构建与受影响端到端场景通过；知识空间权威正文同步并通过内容检查。

### 待确认问题

1. 是否授权通过 shadcn-vue 官方 CLI 补齐缺失组件；若官方便携提示 `Sonner` 需要新增 `vue-sonner` 依赖和联网安装，是否一并授权？
2. “抛弃现有 UI 规范，仅保留配色”是否按 D1 解释为：只抛弃旧视觉外观与装饰规则，保留页面信息结构、业务流程、文案、无障碍与响应式能力？
3. 业务仓当前未提交改动就是本次重构的业务基线。实施前请由你先提交这些改动，或明确授权我以当前已跟踪和未跟踪改动创建基线提交；之后才能按项目规则隔离工作树，避免与主工作区混改。

## 确认记录

| 类型 | 对应修订 | 用户原话及会话依据 | 结果与覆盖范围 |
| --- | --- | --- | --- |
| 方案 | D1 | 2026-12-21 用户确认“都确认” | 采用方案 A；授权使用官方 CLI 补齐组件、联网及新增 `Sonner` 必要依赖；确认只重置视觉外观，保留业务结构、交互、无障碍与响应式能力；授权以业务仓当前已跟踪和未跟踪改动创建基线提交。 |
| 任务 | D1 / T1 | 2026-12-21 用户确认“确认，新开一个同级会话，用这个会话的一样的agent和模型” | 确认 T1 全部任务；要求在 Codex、`workbuddy/deepseek-v4.1-flash` 的新会话中执行，从 T01 开始。 |

## Tasks 计划与进度

任务修订：T1，基于已确认方案 D1。下列任务按可独立验收的页面纵切拆分；T01 是已获授权的基线保护步骤，T02 是共享前置铺垫，其余按业务旅程实施。任务清单已获确认，可从 T01 开始执行。

- [x] T01 `[AFK]`（Blocked by: 无）：固化业务仓基线并建立隔离工作树。
  - 先核对业务仓状态和全部未跟踪文件，确认不含凭据、个人配置或本机私有路径；以现有 Git 身份提交当前已跟踪和未跟踪业务改动，提交说明使用 `chore: 建立全站组件重构基线`，不混入知识空间改动。
  - 在 workspace 执行 `npm run workspace:worktree -- isolate shadcn-vue-ui-reset --projects toprefs-customizer-app --base main`；核对隔离工作树 HEAD 等于基线提交且工作区干净。
  - 验收：主工作区原有改动已安全固化，后续实现仅发生在 `toprefs-customizer-app/.worktrees/shadcn-vue-ui-reset`。
- [x] T02 `[AFK]`（Blocked by: T01）：建立官方 shadcn-vue 组件基线，并将样式收敛为仅配色主题。
  - 在隔离工作树通过官方 CLI 补齐页面所需组件（按实码确认 `Dialog`、`Sheet`、`Input`、`Textarea`、`Select`、`Checkbox`、`RadioGroup`、`Label`、`Tabs`、`Table`、`Tooltip`、`Skeleton`、`Progress`、`Collapsible`，提示使用 `Sonner` 时加入已授权的必要依赖）。
  - 恢复现有官方组件被改掉的非颜色值，包括 `Button` 默认焦点环；组件源码仅保留本仓路径别名和主题颜色差异。
  - 将 `styles.css` 收敛为官方主题基础与当前品牌色、语义色的令牌映射，删除旧登录、作品展厅、后台、点阵、渐变、阴影和动效等非颜色规则。
  - 验收：组件源码差异审计只存在别名与颜色；`npm run build --workspace @toprefs-customizer/web` 通过。
- [x] T03 `[AFK]`（Blocked by: T02）：迁移公共壳层与全局反馈。
  - 覆盖 `layouts/AppShell.vue`、`AppHeader*.vue`、导航、搜索、账号菜单，以及 `components/ui/feedback` 的确认框、操作选择器、加载占位和全局提示；包装层只保留异步状态与业务回调，外观全部来自官方 `Dialog`、`DropdownMenu`、`Sheet`、`Skeleton`、`Sonner` 等组件。
  - 移除调用处对组件内部尺寸、间距、圆角、字体、阴影和状态的 `class` 覆盖。
  - 验收：公共壳层无原生按钮、输入框和弹窗；账号菜单、确认、加载和提示的键盘、焦点返回与窄屏入口不变；Web 构建通过。
- [x] T04 `[AFK]`（Blocked by: T03）：迁移登录、商品选择与我的设计旅程。
  - 覆盖 `LoginView.vue`、`views/mall/**`、`ProductsView.vue`、`MyDesignsView.vue`、`my-designs/**`、`TrashPanel.vue`；使用官方 `Card`、`Button`、`Dialog`、`Input`、`Select`、`RadioGroup`、`Progress`、`Skeleton` 等完整替代自定义控件和装饰组件。
  - 删除登录球场、作品展厅横幅及卡片自定义表现；保留登录、选品、作品浏览、筛选、恢复、删除、导出和错误恢复行为。
  - 验收：这些页面无绕过组件库的交互控件，无旧装饰性样式；Web 构建通过，受影响场景留待 T08 做真实浏览器复验。
- [x] T05 `[AFK]`（Blocked by: T03）：迁移运行状态、技术检查与 404 页面。
  - 覆盖 `StatusView.vue`、`OperationStatusView.vue`、`TextOutputView.vue`、`NotFoundView.vue`；使用官方 `Alert`、`Badge`、`Card`、`Input`、`Checkbox`、`Textarea`、`Button` 等替代原生实现。
  - 保留接口探活、操作号查询、文字尺寸技术检查和返回入口；不改变技术检查启用条件或输出内容。
  - 验收：上述页面无自定义组件外观和原生表单控件，Web 构建通过。
- [x] T06 `[AFK]`（Blocked by: T03）：迁移编辑器周边页面，不改画布与设计对象。
  - 覆盖 `views/editor/EditorView.vue`、`components/**`、`ViewTabs.vue` 和 `RegionCanvas.vue` 的页面控件；使用官方 `Dialog`、`Sheet`、`Input`、`Textarea`、`Select`、`Tabs`、`DropdownMenu`、`Tooltip`、`Alert`、`Badge` 等替代原生表单、弹窗与页签。
  - 保留 Konva 画布、设计对象、颜色、布局、快捷键、撤销重做、保存冲突、图片导入、导出流程和无障碍替代操作；不改 `canvas-adapter.ts` 的业务映射。
  - 验收：编辑器页面周边无绕过组件库的交互控件；Web 构建通过，`editor-guest`、`design-reopen`、`effect-export`、`product-switch` 纳入 T08 真实浏览器复验。
- [x] T07 `[AFK]`（Blocked by: T03）：迁移管理后台全部页面。
  - 覆盖 `views/admin/**` 全部面板和详情；使用官方 `Table`、`Tabs`、`Dialog`、`Input`、`Textarea`、`Select`、`Checkbox`、`Alert`、`Progress`、`Skeleton`、`Button` 等完整替代原生控件、裸表格和旧后台工作带。
  - 保留权限、草稿版本、几何编辑、发布确认、限额、策略、管理员操作和操作记录行为；窄屏列表与桌面表格的信息必须一致。
  - 验收：后台无绕过组件库的交互控件，无旧 `.admin-*` 视觉规则依赖；Web 构建通过。
- [ ] T08 `[HITL]`（Blocked by: T02, T04, T05, T06, T07）：清理遗留包装、同步知识并完成全站验证。2026-12-21 全面复测发现两个 UI 规则偏差和两个集成断言失败，待修复并复测。
  - 删除已无调用方的旧反馈包装、装饰组件和旧视觉类；全局扫描原生交互控件、组件 `class` 覆盖、十六进制颜色和非颜色上游改动，处理剩余偏差。
  - 同步更新前端规范、目录说明与视觉基线，将旧 UI 规范替换为“官方 shadcn-vue 默认 + 配色令牌”规则，并保留业务流程与配色映射；执行 `npm run knowledge:catalog && npm run check:content`。
  - 执行业务仓 `npm run check`、受影响端到端场景，启动本地应用后用真实浏览器核对桌面与 390px 窄屏；按 Impeccable 要求运行 `detect --json`。
  - 交付独立只读审查结论，修复发现的问题后更新本任务 Changes、Preview、Verify 和 Summary；未经用户另行授权不提交、推送或部署。
  - 验收：静态检查、类型检查、单元测试、构建、受影响端到端和知识检查均有真实结果；未实测项与剩余风险如实记录。

## Changes 与知识同步

| 任务 ID | 实际实现或决策 | 权威正文及关联资料 | 完成状态与证据 |
| --- | --- | --- | --- |
| T01 | 固化业务仓 142 个已跟踪与未跟踪文件为基线提交 `5df729a`，并在 `toprefs-customizer-app/.worktrees/shadcn-vue-ui-reset` 建立干净隔离工作树 | 本任务记录 | 完成：未跟踪文件与改动 diff 已扫描，未发现凭据、私钥、个人目录或私有配置；隔离工作树 HEAD 与 `main` 均为 `5df729a59d39236b1b0815d4b0b4b1ce080912ee`，工作区干净 |
| T02 | 通过官方 `shadcn-vue@2.9.0` CLI 补齐 14 类组件并接入 `Sonner`/`vue-sonner`；恢复 Button 默认焦点环与官方尺寸，仅保留 `@/lib/utils` 别名及 `primary-hover`、控件边界颜色差异；`styles.css` 收敛为官方主题基线与品牌/语义色令牌 | 前端规范与视觉基线将在 T08 同步 | 完成：`from 'cn'` 残留为 0；`npm run build --workspace @toprefs-customizer/web` 通过（4946 modules，4.72s） |
| T03 | 公共壳层改用官方 `Sheet`、`Input`、`Button`、`Dialog`、`DropdownMenu`；确认框、操作选择器、加载占位、忙碌按钮和全局提示分别收敛到 `Dialog`、`DropdownMenu`/`Sheet`、`Skeleton`、`Button`、`Sonner`，保留原回调和 Promise 接口 | 本任务记录；知识正文待 T08 同步 | 完成：公共壳层原生控件扫描无剩余；Web 类型检查通过；Web 构建通过（4996 modules，2.55s） |
| T04 | 登录、商品、作品卡片与回收站使用官方组件，移除展厅装饰。按作品校验恢复权限，回收站长列表使用 DialogScrollContent | 商品设计交互方案、前端规范 | 完成。my-designs 9 项、trash-restore 1 项、mall-session 3 项、商城相关场景 13 项、product-catalog 与 product-context 3 项通过 |
| T05 | 运行、操作查询、文字输出与 404 页迁移，按同一操作号更新 Sonner 回执，核实动作可重复使用 | 前端规范 | 完成。app-health 与 operation-status 6 项、text-output 场景通过，数据库降级和操作回执均有实测 |
| T06 | 工作台周边迁移，区分表单控件与图层列表快捷键。滑杆名称和值由属性面板设置，保留画布与对象映射 | 商品设计交互方案、前端规范 | 完成。editor-guest 49 项、design-reopen 2 项、effect-export 4 项、product-switch 1 项通过。补回图层列表快捷键和历史弹层重开回归 |
| T07 | 管理后台使用官方表格、标签页、表单与弹窗，修正搜索焦点、区域尺寸提交时机和空轮廓坐标处理 | 前端规范、商城品牌色与官方组件基线 | 完成。admin-access 2 项、product-draft 1 项、product-publish 1 项、production-download 4 项、design-management 1 项、design-tmart 3 项通过 |
| T08 | 同步前端规范、目录说明、视觉基线与交互方案。核对官方组件与调用方，保留仍承担业务状态的反馈组件 | 见下方验证与总结 | 进行中。知识检查与全量 E2E 通过，两个 UI 规则偏差及两个集成断言失败未关闭 |

## Preview 与 Verify

| 检查或预览 | 环境与被测版本 | 实际结果 | 证据或未执行原因 |
| --- | --- | --- | --- |
| 方案调研 | 本地只读检查，2026-12-21 | 完成 | 路由、页面清单、组件目录、样式和 Git 状态已核对 |
| 实现与视觉验证 | 隔离工作树，Kettu 浏览器，明亮主题 | 商品页实测通过 | 1378×900 与 390×844，文档宽分别为 1363、390 像素，页面无横向溢出 |
| 组件来源与使用 | 2026-12-21 官方 reka-nova 注册表与 Vue 模板语法树 | 通过 | 22 类 110 个组件源文件逐行比对，仅导入路径与颜色令牌差异。46 个应用模板仅有两处隐藏文件输入，组件调用无 class 或 style 覆盖 |
| 业务工程综合检查 | 隔离工作树，npm run check | 通过 | 类型检查、静态规则检查（523 个文件）、单元测试 6 个文件 25 项、Web 构建 5073 modules 通过。构建仍输出单个大 chunk 警告 |
| 受影响浏览器场景 | 隔离工作树，PLAYWRIGHT_CHANNEL=chrome | 通过 | editor-guest 49 项、mall-session 3 项，以及上表记录的商品、商城、编辑器、后台、保存、导出、回收站场景均通过。默认 Chromium 首次运行因本机未安装对应 headless shell 未覆盖，改用已安装 Chrome 后通过 |
| 本轮全面复测 | 隔离工作树 `5df729a` 后的当前 T01–T08 工作区，2026-12-21 | 部分通过 | `npm run check` 退出码 0，含严格类型、静态规则 523 文件、单元测试 25 项与构建 5073 modules。构建仍有大 chunk 警告 |
| 集成场景 | 隔离测试库，实际存在的 26 个 `*.integration.test.ts` 入口 | 24 通过、2 失败 | 失败为 `admin-authorization` 和 `product-draft` 的 `design-usage` 精确对象断言未包含响应字段 `trashEnabled: true`，位置分别为对应测试第 70、175 行。`production-download` 无集成测试文件，未计入，同名 E2E 已执行 |
| 端到端场景 | 隔离端口，`PLAYWRIGHT_CHANNEL=chrome`，2026-12-21 | 24 个入口，111/111 项通过 | 覆盖编辑器、商城、保存、后台、产品发布、效果图与回收站。默认 Chromium headless shell 不存在；Chrome 通道实跑通过。异常中止遗留的隔离测试容器已清理 |
| 组件与可访问性审查 | Vue 源码及已安装 Reka UI 实现；独立 Codex 只读审查 | 2 项中等级问题 | `views/editor/components/ViewTabs.vue:15-24` 只有 TabsList/Trigger，没有 TabsContent；`TabsTrigger.vue` 按 Reka 实现生成指向内容面板的 `aria-controls`，当前没有对应 tabpanel。`components/ui/dialog/DialogFooter.vue:18` 含 `-mx-4 -mb-4 rounded-b-xl border-t p-4` 等布局类，超出 D1 允许的主题颜色差异 |
| 组件扫描与 Impeccable | 46 个应用模板、Impeccable detector | 部分通过 | 两处原生 input 均为隐藏文件输入；未见页面传入组件 class/style 覆盖。`impeccable detect --json` 退出码 0、无发现。此次未重新获取 reka-nova 注册表，不能复现历史 22 类逐行对比结论 |
| 知识检查 | workspace | 通过 | `npm run knowledge:catalog` 与 `npm run check:content` 退出码均为 0，验证 34 篇文档及知识目录 |

## Summary 与后续

业务仓隔离工作树 `.worktrees/shadcn-vue-ui-reset` 已完成 T01–T07 页面迁移。T08 全站验证未签收，原因是上方记录的两个 UI 规范问题和两个集成断言失败尚未修复。业务源码、测试、依赖锁文件和本空间权威正文均保留在各自仓库工作区，未执行提交、推送或部署。

验证边界：当前只实测明亮主题。隔离端口的 Chrome E2E 全数通过；Kettu 浏览器中的 5183 地址属于已存在的开发实例，未作为本次重构版本证据。默认 Playwright Chromium headless shell 未安装。未实测真实商城、真实设备读屏、深色主题与正式商品质量。构建的大 chunk 提示仍存在。
