# Spec 任务：平台通用 Header

## 目标、上下文与阶段

任务标识：platform-header
当前阶段：Verify
状态：待人工验收
工程与范围：`toprefs-customizer-app`，`apps/web/src/App.vue`、`apps/web/src/layouts/`、`apps/web/src/views/mall/`、`apps/web/src/views/ProductsView.vue`、`apps/web/src/stores/`、`apps/web/src/styles.css`、`tests/e2e/`；角色 FE/UIUE
权威需求、设计与验收：[商品设计交互方案](../../../src/content/02-设计空间/02-商品设计交互方案.md)、[商城品牌视觉与工作台基调](../../../src/content/02-设计空间/03-商城品牌视觉与工作台基调.md)、[前端规范](../../../src/content/03-技术空间/02-前端设计/02-前端规范.md)
起始提交与保留范围：空间 `3075c95`（工作区有未提交改动）、业务 `c05fdd1`（工作区有大量未提交改动）。本任务只在其上增量修改，不回退、不整理。
前序相关任务：[login-ui](../login-ui/task.md)、[mall-mock](../mall-mock/task.md)、[editor-ui-polish-r3](../editor-ui-polish-r3/task.md)。

来源：2026-12-17 用户提出“现在为平台创建一个通用header，与我核对具体需求”，并逐项回答需求核对问题。

## Doc 方案评审

方案修订：D1

### 需求核对记录（用户已确认）

| 问题 | 用户选择 |
| --- | --- |
| 覆盖范围 | “除了登录页”；追问后确认编辑器页保留自有商品顶栏，不渲染通用 header |
| 组成 | 品牌字标 + 主导航 + 账号区 + 搜索框 |
| 导航预留 | 按交互方案预留全部；后台三个页面合并为一个“后台”入口，未实现前整体标未开放 |
| 视觉与响应 | 商城样式 + 吸顶；移动端导航收进菜单按钮 |

### 现状

- `App.vue` 顶栏是 T01 占位：“鼎裁商品设计平台 / 业务工程运行台” + “游客设计”链接 + “运行状态”导航，渲染在所有 `meta.workbench` 以外的页面。
- `/login` 与 `/editor/:productId` 标记 `meta.workbench`，不渲染该顶栏。
- 账号区写死在 `Catalog.vue` 顶部：模拟商城提示、昵称、会员信息、模拟登录/退出；`MallAccount.vue` 另有一条独立横条与登录弹窗。
- 搜索框与分类筛选在 `Catalog.vue` 页内。
- `useMallSession` 每次调用各建一份状态（不是共享 store）；`ProductsView`、`Catalog`、`MallAccount`、`EditorView` 各自实例化。

### 目标与非目标

目标：一个产品化的平台通用 header，承载品牌字标、主导航、账号区与搜索，覆盖除登录页与编辑器外的全部页面，视觉与商城一致并吸顶。

非目标：不改编辑器自有顶栏；不改登录页布局与动效；不新增接口、契约或数据库变更；不实现我的设计、回收站、后台页面本身（只预留导航项）；不改动 `Catalog` 的商品卡片、规格选择与分类筛选逻辑。

### 页面矩阵

| 页面 | 通用 header | 说明 |
| --- | --- | --- |
| `/products` 选品 | 显示 | 移除页内账号条与页内搜索表单；分类筛选留在页内 |
| `/` 运行状态 | 显示 | 保留页内状态内容与 footer 说明 |
| `/technical/*` | 显示 | 技术检查页 |
| 404 | 显示 | |
| `/login` | 不显示 | 保留现有独立登录页与字标布局 |
| `/editor/:productId` | 不显示 | 保留商品顶栏（商品名 + 规格 + 保存状态 + 下载/保存） |

### Header 结构与内容

桌面（高 `--header-h 64px`，白底 `--card`，底边 1px `--border`，吸顶 `top-0`）：

1. **品牌字标**：`/tmart-logo.svg`，链接到 `/products`，`data-testid="brand"` 保留供现有测试定位。
2. **主导航**（`<nav aria-label="主导航">`）：
   - 全部商品 → `/products`（可用，当前路由加 `aria-current="page"`，浅底 + 字重高亮）
   - 我的设计、我的回收站、后台 → 预留项，渲染为不可点文字 + “未开放”小标签（`aria-disabled="true"`，不用 `<a>`），颜色用 `--muted-foreground`，不使用 `--muted-2` 或禁用透明度冒充可用控件
3. **搜索框**（`<form role="search">`）：输入框（`aria-label="商品名称或编号"`，`maxlength 60`）+ 提交图标按钮（`aria-label="搜索商品"`，`title`）。数字输入跳 `/products?id=<数字>`，其余跳 `/products?q=<文本>`；空提交跳 `/products`。输入值随 `route.query` 同步。
4. **账号区**：
   - 游客且可登录：`模拟登录` 按钮 → 打开现有 `LoginForm` 弹窗（原页登录，不跳 `/login`；`/login` 仍可直达）
   - 已登录：昵称 + 会员标签（等级、状态、到期日，沿用现有文案）+ `退出登录` 按钮
   - 会话检查中/失败/不可用：沿用 `useMallSession` 的 `busy`、`message` 与 `重新检查` 分支，不阻塞页面
   - 模拟模式开启时显示 `本机模拟商城` 小徽标；完整“请勿输入真实账号密码”提示保留在登录弹窗与登录页
   - 原 `MallAccount.vue` 顶部横条移除，登录弹窗组件保留并挂到 header

移动端（< 640px）：品牌字标 + 搜索图标（点击展开整行搜索）+ 账号入口 + 菜单按钮（`aria-label="打开菜单"`）。菜单展开显示主导航全部项与账号操作，Esc 与点击外部关闭，关闭后焦点返回触发按钮。无整页横向滚动。

无障碍：`<header role="banner">`；顺带补“跳到主内容”skip link（前端规范要求后台页面提供）；Tab 顺序与视觉顺序一致；触控目标 ≥ 44×44。

### 取舍（Design It Twice）

| 决策 | 推荐 | 备选及代价 |
| --- | --- | --- |
| 布局归属 | 在 `App.vue` 用现有 `route.meta.workbench` 判断：非工作台路由包一层 `layouts/AppShell.vue`（含 `AppHeader` + `<main id="main">` + 页脚插槽） | 每个页面各自 import `AppHeader`：需要逐页改模板，后续新页面容易漏，且无法统一 `<main>` 与 skip link |
| 会话状态共享 | 把 `useMallSession` 的状态与动作提升为 Pinia store `stores/session.ts`（前端规范目录已规划），header、选品、登录页、编辑器共用同一实例；保留现有取消/核对/迟到响应逻辑不变 | 保持 composable 每处实例化，header 独立维护一份会话：登录或退出后页面内状态滞后，需靠重新挂载或事件同步，两处会打架 |
| 导航预留呈现 | 不可点文字 + “未开放”标签 | 渲染可点链接跳 404/占位页：产生死链与错误提示 |
| 搜索位置 | 全局搜索框放 header，提交后统一跳 `/products?q=` 或 `?id=`；`Catalog.vue` 移除页内搜索表单，只读路由查询 | 保留页内搜索、header 再加一份：同一动作两个入口，输入不同步 |

### 接口与数据流

- 无新增接口、契约或数据库变更。搜索只改前端路由参数，沿用 `GET /api/v1/mall/products`；账号沿用 `GET/POST/DELETE /api/v1/session` 与现有 `useMallSession` 的取消、核对、超时处理。
- 数据流：`AppHeader` → `stores/session.ts`（原 `useMallSession` 逻辑）→ `src/api/mall`；搜索表单 → `router.push` → `Catalog.vue` 按 `route.query` 加载。
- 新增令牌：`--header-h: 64px`（写入 `styles.css`，与视觉基线 `--appbar-h 64px` 同值，不新增颜色）。

### 边界与异常

- 模拟商城关闭：账号区不显示登录入口与模拟徽标；`state.status === 'unavailable'` 时与现状一致。
- 会话接口失败/超时：显示现有安全文案与“重新检查”，不显示堆栈、端口或原始错误。
- 搜索框在 `/products` 内提交：只更新查询参数并重新加载，不整页跳转。
- 预留导航项：不可聚焦、不可点击，屏幕阅读器可读到“未开放”。
- 键盘：搜索输入框聚焦时方向键不触发其他快捷键（现有全局快捷键只在编辑器内，无冲突）。
- 吸顶与移动端菜单展开时不遮挡焦点；`prefers-reduced-motion` 下无过渡动画。

### 跨仓爆炸半径

| 范围 | 内容 |
| --- | --- |
| 权威正文（拟修改） | [商品设计交互方案](../../../src/content/02-设计空间/02-商品设计交互方案.md)「页面与导航」新增“平台通用 header”小节，并在“选品与会籍（D8）”“本机模拟商城入口（M2）”标注账号区/搜索入口迁入 header；[前端规范](../../../src/content/03-技术空间/02-前端设计/02-前端规范.md)目录补 `layouts/`、`stores/session.ts` 与组件约定；[商城品牌视觉与工作台基调](../../../src/content/02-设计空间/03-商城品牌视觉与工作台基调.md)记录 header 令牌与取值来源 |
| 业务工程 `toprefs-customizer-app` | `apps/web/src/App.vue`、新增 `layouts/AppShell.vue`、`layouts/AppHeader.vue`（或拆 `AppHeaderNav.vue`/`AppHeaderAccount.vue`）、`stores/session.ts`、`views/mall/{Catalog,MallAccount,useMallSession}.vue/.ts`、`views/ProductsView.vue`、`views/LoginView.vue`、`styles.css`、`tests/e2e/` |
| 复验路径 | 当前无 `.agents/skills/verify-toprefs-customizer-app/`；以 `tests/e2e/` 的 `app-health`、`mall-catalog`、`mall-session`、`mall-session-errors`、`mall-mode`、`mall-variants`、`mall-login`、`design-reopen`、`design-tmart`、`product-catalog`、`text-output` 场景与浏览器实测为准 |
| 受影响测试 | `app-health.spec.ts` 的 Tab 顺序断言（brand → 游客设计 → 运行状态 → refresh）需按新 header 更新；各 `mall-*` 场景中“模拟登录/退出登录/全部商品/商品名称或编号”定位需核对是否仍可见 |

### 验收标准

1. `/products`、`/`、`/technical/*`、404 显示通用 header；`/login` 与 `/editor/:productId` 不显示，编辑器顶栏与登录页布局无变化。
2. header 含品牌字标、主导航、账号区、搜索框；预留三项不可点并标注“未开放”；当前页导航高亮。
3. 搜索：名称 → `/products?q=`，数字 → `/products?id=`，空提交 → `/products`；页内原搜索表单已移除，分类筛选仍在。
4. 账号：游客可在 header 打开登录弹窗并在原页完成登录，登录后显示昵称/会员/退出，退出后页面状态同步；模拟关闭时不出现登录入口与模拟徽标。
5. 桌面 1440/1378 与 390 宽度：无整页横向滚动，吸顶生效，移动端菜单可键盘操作且焦点返回，触控目标 ≥ 44×44。
6. 对比度：`--foreground`、`--muted-foreground` 在白底与浅底满足规范；无十六进制色、无内联样式。
7. `npm run check` 通过；受影响 e2e 场景在真实浏览器实跑并记录证据；知识正文同步且 `npm run knowledge:catalog && npm run check:content` 通过。

### 待决问题（请确认）

1. 搜索框提交后统一跳 `/products`（含非选品页），页内原搜索表单移除、分类筛选保留页内 —— 是否认可。
2. header 的“模拟登录”打开现有登录弹窗（原页登录），不跳 `/login` —— 是否认可。
3. 会话状态提升为共享 Pinia store `stores/session.ts`，同时改 `ProductsView`/`Catalog`/`MallAccount`/`LoginView`/`EditorView` 的引用 —— 影响面比纯加 header 大，是否接受。
4. 原 `MallAccount.vue` 顶部“本机模拟商城 · 请勿输入真实账号密码”横条移除，header 只留“本机模拟商城”徽标，完整提示留在登录弹窗与登录页 —— 是否认可。
5. 顺带补“跳到主内容”skip link —— 是否纳入本任务。

## 确认记录

| 类型 | 对应修订 | 用户原话及会话依据 | 结果与覆盖范围 |
| --- | --- | --- | --- |
| 需求澄清 | D1 | 2026-12-17 用户答：“除了登录页”；组成选“品牌字标, 主导航, 账号区, 搜索框”；导航选“按交互方案预留全部”；视觉选“商城样式 + 吸顶 (Recommended)”；追问答“编辑器保留自有顶栏 (Recommended)”“合并为一个‘后台’入口 (Recommended)” | 需求范围已明确，不等于方案确认 |
| 方案 | D1 | 2026-12-17 用户回复“确认” | D1 方案及 5 项待决问题全部确认，仅授权拆任务 |
| 任务 | D1 / T1 | 2026-12-17 用户回复“确认 T1，开始执行。” | T1（T01–T05）确认，授权按顺序实施 |

## Tasks 计划与进度

任务修订：T1，基于方案 D1（已确认）。

- [x] T01 `[AFK]`（Blocked by: 无）：把会话状态提升为共享 Pinia store，行为不变
  - 新增 `apps/web/src/stores/session.ts`，迁入 `views/mall/useMallSession.ts` 现有的 `state/name/canLogin/busy/message`、`apply/revoke/cancel/run/refresh/logout/login` 与模块级 `cancelling` 守卫；`refresh()` 增加防重复（`busy` 或已加载时直接返回）。
  - `views/mall/useMallSession.ts` 保留为薄封装：返回 store 的响应式字段与动作，保留 `onMounted(refresh)` 与 `onBeforeUnmount(cancel)` 生命周期；`ProductsView`、`Catalog`、`MallAccount`、`LoginView`、`EditorView` 引用路径不变或仅改指向，行为与文案不变。
  - 验收：`npm run check` 通过；`npm run test:e2e -- mall-session mall-session-errors mall-mode mall-login` 通过（登录、取消、超时、退出、换号提示与现状一致）；不新增界面变化。
- [x] T02 `[AFK]`（Blocked by: T01）：AppShell + AppHeader 基础骨架替换 T01 占位顶栏
  - 新增 `apps/web/src/layouts/AppShell.vue`（header + `<main id="main">` + 页脚插槽）与 `layouts/AppHeader.vue`（品牌字标 `/tmart-logo.svg` 回 `/products`，保留 `data-testid="brand"`；主导航“全部商品 / 我的设计 / 我的回收站 / 后台”，后三项不可点并标“未开放”；当前路由 `aria-current="page"` 高亮）；导航表单独成文件便于后续接页面。
  - `App.vue` 用现有 `route.meta.workbench` 判断：非工作台路由渲染 `AppShell`，`/login` 与 `/editor/:productId` 保持原样；移除 T01 占位顶栏与“游客设计/运行状态”导航；补 skip link“跳到主内容”。
  - `styles.css` 新增 `--header-h: 64px`；header 白底 `--card`、底边 `--border`、吸顶、无十六进制色与内联样式；390px 下品牌 + 菜单按钮，菜单含全部导航项，Esc/点击外部关闭、焦点返回，触控目标 ≥ 44×44。
  - 更新 `tests/e2e/app-health.spec.ts` 的 Tab 顺序与导航断言（brand → 导航 → 跳到主内容/页内按钮，按实际顺序写）。
  - 验收：`npm run check` 通过；`npm run test:e2e -- app-health` 通过；浏览器实测 1440/1378/390 无横向滚动、吸顶、高亮、未开放项不可聚焦。
- [x] T03 `[AFK]`（Blocked by: T02）：header 搜索框接入，选品页移除页内搜索表单
  - `AppHeader.vue` 增加 `<form role="search">`：输入框 `aria-label="商品名称或编号"` `maxlength 60` + 提交图标按钮（`aria-label="搜索商品"`）；数字跳 `/products?id=`，其余跳 `/products?q=`，空提交跳 `/products`；输入值随 `route.query` 同步；390px 下折叠为搜索图标展开整行。
  - `views/mall/Catalog.vue` 移除页内搜索表单与“全部商品”链接，保留分类筛选与按 `route.query.q/id` 加载的逻辑。
  - 验收：`npm run check` 通过；`npm run test:e2e -- mall-catalog mall-variants product-catalog` 通过；浏览器核对名称搜索、编号直达、空提交与在非选品页提交后的跳转结果。
- [x] T04 `[AFK]`（Blocked by: T02）：header 账号区接入，移除 MallAccount 顶部横条
  - 账号区放进 `AppHeader.vue`（可拆 `AppHeaderAccount.vue`）：游客显示“模拟登录”打开现有 `LoginForm` 弹窗（原页登录）；已登录显示昵称、会员标签与“退出登录”；会话检查中/失败/不可用沿用 `重新检查` 与现有安全文案；模拟模式开启时显示“本机模拟商城”徽标。
  - `views/mall/MallAccount.vue` 顶部横条移除，保留登录弹窗组件并挂到 header；`views/mall/Catalog.vue` 中重复的昵称/会员/登录/退出区域移除；`LoginForm.vue` 的弹窗样式与焦点返回逻辑不变。
  - 验收：`npm run check` 通过；`npm run test:e2e -- mall-session mall-session-errors mall-mode mall-login design-reopen design-tmart` 通过；浏览器核对登录成功留在原页、退出后页面状态同步、模拟关闭时不显示登录入口与徽标。
- [x] T05 `[HITL]`（Blocked by: T03, T04）：知识同步、全量复验与独立评审
  - 更新权威正文：`src/content/02-设计空间/02-商品设计交互方案.md`「页面与导航」新增“平台通用 header”小节，并在“选品与会籍（D8）”“本机模拟商城入口（M2）”标注账号区与搜索入口迁入 header；`src/content/03-技术空间/02-前端设计/02-前端规范.md` 目录补 `layouts/`、`stores/session.ts` 与组件约定；`src/content/02-设计空间/03-商城品牌视觉与工作台基调.md` 记录 `--header-h` 取值来源。
  - 验证：`npm run check`；`npm run test:e2e -- app-health mall-catalog mall-session mall-session-errors mall-mode mall-variants mall-login design-reopen design-tmart product-catalog text-output`；浏览器实测 1440/1378/390；`npm run knowledge:catalog && npm run check:content`；`npm run workspace:check`。
  - 按 `code-review` 技能做爆炸半径核对与独立评审，记录证据与未实测项；不提交、不推送。


## Changes 与知识同步

| 任务 ID | 实际实现或决定 | 权威正文及关联资料 | 完成状态与证据 |
| --- | --- | --- | --- |
| T01 | 新增 `apps/web/src/stores/session.ts`（Pinia setup store，汇总会话状态与取消/核对逻辑，GET 受 `busy` 防重复）；`views/mall/useMallSession.ts` 改为 `storeToRefs` 薄封装，保留挂载核对与卸载取消；调用方引用与文案不变 | [前端规范](../../../src/content/03-技术空间/02-前端设计/02-前端规范.md) 目录与状态说明 | 完成；web 类型检查通过，e2e `mall-session`、`mall-login`、`mall-session-errors` 通过 |
| T02 | 新增 `layouts/AppShell.vue`（skip link、header、`<main id="main">`、页脚插槽）与 `layouts/{AppHeader,AppHeaderNav,AppHeaderSearch,AppHeaderAccount}.vue`、`layouts/navigation.ts`；`App.vue` 按 `route.meta.workbench` 切换；`styles.css` 新增 `--header-h: 64px`；顶栏吸顶、1280px 以上展开、以下收进菜单面板；`app-health` Tab 顺序断言更新 | [商品设计交互方案](../../../src/content/02-设计空间/02-商品设计交互方案.md) 新增“平台通用 header”小节；[商城品牌视觉与工作台基调](../../../src/content/02-设计空间/03-商城品牌视觉与工作台基调.md) 令牌映射补充 `--header-h` | 完成；`npm run check` 通过；e2e `app-health` 通过；浏览器实测 1440/1280/1024/390 |
| T03 | 顶栏搜索提交跳 `/products?q=` 或 `?id=`，空提交回 `/products`，390px 折叠为搜索按钮展开整行并自动聚焦；`views/mall/Catalog.vue` 移除页内搜索表单、账号行与“全部商品”链接，保留分类筛选；`views/ProductsView.vue` 不再传 `account` prop | 同上交互方案“平台通用 header” | 完成；e2e `mall-catalog`、`product-catalog`、`mall-variants` 通过 |
| T04 | 顶栏账号区：模拟登录在原页打开 `LoginForm` 弹窗，已登录显示昵称、会籍与退出登录，模拟开启时显示“本机模拟商城”徽标；会话不可用（模拟关闭）时不显示登录入口与徽标 | 同上交互方案“平台通用 header”与“本机模拟商城入口（M2）” | 完成；e2e `mall-mode`、`design-tmart`、`design-reopen` 通过 |
| 实施说明 | D1 提到“移除 `MallAccount.vue` 顶部横条”，核对后发现该横条是**编辑器页**的账号条（`EditorView` 内使用），不是选品页的；按“编辑器保留自有顶栏”保留 `MallAccount.vue` 不动，选品页原账号行在 `Catalog.vue` 中移除 | 无 | 已记录，与已确认范围一致 |
| T05 | 知识正文已同步；`npm run check`、11 个 e2e 场景、浏览器实测与独立自审完成 | 交互方案、前端规范、视觉基线；`npm run knowledge:catalog` / `check:content` / `workspace:check` 通过 | 完成；证据见 Preview 与 Verify |

评审（code-review 单会话兑底，对照 diff 与 4 份规则材料自审）：无 Blocker。发现并当场处理的项：① `ProductsView` / `MallAccount` 直接写 store 的 `message`，改为 store 新增 `notice()` 动作；② `GET` 重新核对身份时会先清空会话导致每次导航顶栏昵称闪烁，改为仅 `DELETE` 时先清空；③ 顶栏账号区登录后换行溢出（1440 实测），收紧导航间距与搜索弹性宽度、名称截断、到期日仅在 2xl 显示。无新增依赖、无契约或接口变更、新增 diff 无密钥与本机绝对路径。

## Preview 与 Verify

| 检查或预览 | 环境与被测版本 | 实际结果 | 证据或未执行原因 |
| --- | --- | --- | --- |
| `npm run check`（业务仓） | 最终工作区代码 | 通过 | typecheck、static:check、单测 18 项、构建均通过 |
| `npm run test:e2e`：app-health / mall-catalog / mall-session / mall-session-errors / mall-mode / mall-variants / mall-login / product-catalog / design-tmart / design-reopen / text-output | 隔离端口 3220/3221/5193/5194、隔离测试库 55443、`PLAYWRIGHT_CHANNEL=chrome`，最终工作区代码 | 11 个场景全部通过 | 日志：`.local-preview/header-e2e/final.log` 与 `final-*.log` |
| 浏览器实测（本机 dev，Chrome） | 1440×900、1280×800、1024×768、390×844；开发库 + 本机模拟开启 | 通过 | 顶栏单行无溢出、吸顶（scrollY 700 时 top=0）、当前页高亮、预留项不可点、搜索提交 `/products?id=14` 并关闭面板、移动端菜单/登录弹窗/登录后昵称与会籍/退出、`/login` 与 `/editor/:id` 不渲染通用顶栏、404 与技术页显示顶栏；截图见本会话记录 |
| 机械设计检测 | `impeccable detect --json` 扫描 `layouts`、`App.vue`、`Catalog.vue`、`ProductsView.vue` | 无发现 | 输出 `[]` |
| 知识检查 | 空间工作区 | 通过 | `npm run knowledge:catalog`、`npm run check:content`、`npm run workspace:check` |
| 未实测 | 真机手机浏览器、真实商城接入、深色主题（本项目只交付明亮主题） | 未执行 | 不在本任务范围 |

## Summary 与续接

完成内容与产物位置：通用 header 已实现并替换 T01 占位顶栏；业务改动位于 `toprefs-customizer-app` 的 `apps/web/src/layouts/`（AppShell、AppHeader、AppHeaderNav、AppHeaderSearch、AppHeaderAccount、navigation.ts）、`stores/session.ts`、`App.vue`、`styles.css`、`views/mall/{Catalog,MallAccount,useMallSession}`、`views/ProductsView.vue` 与 5 个 e2e 场景。
权威正文及关联资料更新：[商品设计交互方案](../../../src/content/02-设计空间/02-商品设计交互方案.md) 新增“平台通用 header”并更新 M2 提示位置；[前端规范](../../../src/content/03-技术空间/02-前端设计/02-前端规范.md) 目录与状态说明；[商城品牌视觉与工作台基调](../../../src/content/02-设计空间/03-商城品牌视觉与工作台基调.md) 令牌映射。
实际验证与遗留事项：`npm run check` 通过；11 个 e2e 场景通过；浏览器 1440/1280/1024/390 实测通过；知识检查通过；无 Blocker。
刻意未做 / 未实测项 / 已知风险：真机手机与深色主题未验；未实现“我的设计/我的回收站/后台”页面（只预留导航项）；未提交、未推送。
下一步及所需确认：等待人工验收；确认后再按授权决定是否提交与归档。
