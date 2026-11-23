---
name: workspace-pm-prototype
description: 为项目产品设计 PC Web 与移动 WAP 可交互原型及截图。默认使用彩色手绘评审外观、shadcn/ui 组件语义和 Tailwind CSS，覆盖页面结构、组件状态、响应式布局与关键操作；适用于 PRD 中的产品原型，不承担业务后端实现。
---

# PM 原型设计 · shadcn + Tailwind CSS

这是本 workspace 的默认原型技能。先读关联 PRD 和 [PM 入口](../workspace-pm/SKILL.md)，保留需求与商业规则；原型只呈现经确认的行为，示例数据与模拟动作明确标识。

## 固定设计系统

- 默认**彩色手绘评审风格**：暖白纸面、淡蓝/浅绿/奶黄/粉紫分组、轻微不规则墨线、便签与数字标注。正文保持清晰无衬线，不对文字旋转/变形。shadcn 的按钮 variants、表单、Dialog、Tabs 与权限状态语义不变，Tailwind 仍在本地编译。颜色可区分章节与角色，但状态必须同时写文字，不只靠颜色。
- 使用 Tailwind CSS 与 shadcn 语义 token：`background`、`foreground`、`card`、`primary`、`secondary`、`muted`、`border`、`input`、`ring`。明暗主题改变 token，不逐组件堆叠颜色覆盖。
- 本技能的 [tokens.css](assets/tokens.css) 是独立评审原型的默认 token 起点。当前原型用本地 Tailwind v4 编译，无运行时 CDN。新的独立主题可在用户明确要求时调整；不借此改 workspace 整站主题。
- 正文以 14–16px 为起点，辅助标签不小于 11–12px；图中模拟产品缩略界面可以更小。8px 间距基准、控件高度 36–40px、手机关键触点至少 44px。中文标题按完整词意换行，避免末行只剩一字。

## 按工程适配组件

1. 先读项目 `components.json`、依赖和已有 `components/ui`，优先复用已有组件。
2. React 工程使用 [官方 shadcn 技能](../shadcn/SKILL.md) 与对应组件文档。当前 workspace 是 Vue + shadcn-vue + Reka UI；应沿用 Vue 组件，不执行 React 初始化命令或为画原型迁移框架。
3. 只有独立、离线的结构评审 HTML 才可使用等价的语义 HTML + 编译后的 Tailwind 来表达 shadcn 风格；这种文件应标明“彩色手绘 · shadcn 语义原型”，不得声称使用了实际 React/Vue 组件。进入可交付前端工程后替换为该工程已有的 shadcn 组件。
4. Button 使用 variants；Card 有标题/说明/内容/操作区；Tabs 有 tablist 与选中状态；表单有可见 Label、帮助信息、校验及禁用态；Dialog 必须有标题、Esc、焦点圈定和返回；Avatar 有文字兜底；图标沿用 Lucide。
5. 页面构图需要进一步判断时读取 [Frontend Design](../frontend-design/SKILL.md)。本技能的 shadcn/Tailwind 约定和用户需求优先于通用的装饰建议。

## 原型工作流

- 从 PRD 提取任务、起点、主路径、异常、权限与跨端差异；形成页面/状态清单，不画只有按钮但没有反馈的静态壳。
- 用实际内容组织布局。发现页突出筛选与内容；详情页突出体验入口；教师端突出经营状态、资产、订单与结算。不同职责不套同一张卡片网格。
- 先完成 PC 与 390px WAP 的主路径，再补 loading、empty、error、disabled、pending 和恢复操作。没有实现的业务用说明反馈，不伪装支付、审核、上传或发布成功。
- 截图从最终可运行原型导出，拍摄前重置查询、筛选、表单和主题；防止把测试数据/空态当成默认页面。
- PRD 嵌入普通图片，点击在当前页蒙层预览；另设“打开可交互原型”文字链接。图片不可包链到 HTML 或独立图表查看器。

## 当前原型的编辑与构建

编辑 `public/media/pm/prototype/source.html` 和 `prototype.css`，不要直接改派生 `index.html`。公共 token 在本技能 `assets/tokens.css`。直接调用内置构建器生成离线 `index.html` 或校验未过期（不传目录时默认 `public/media/pm/prototype`，新原型可将目录参数传给同一脚本）：

```sh
node .agents/skills/workspace-pm-prototype/scripts/build-prototype.mjs
node .agents/skills/workspace-pm-prototype/scripts/build-prototype.mjs --check
```

新增图片或重新导出截图后运行 `npm run media:manifest`，同步图片固有宽高，避免懒加载时改变阅读位置；`npm run check:media` 检查清单是否过期。

[构建器](scripts/build-prototype.mjs) 用已安装的 Tailwind 编译 CSS，并内联到单文件 HTML；它不会启动外部服务、上传内容或改业务代码。

## 验证与交付

检查 PC / 390px WAP / 明暗主题，主路径、空态、表单校验、键盘焦点、无页面横向溢出与控制台错误。图表截图必须可读，长截图在蒙层中可缩放拖动、关闭后回到原阅读位置。返回源文件、原型入口、关键截图及实际验证结果；构建成功不等同于业务功能验收。
