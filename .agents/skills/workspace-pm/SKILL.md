---
name: workspace-pm
description: 在项目 workspace 中维护产品需求与可视化设计。适用于 PRD、用户旅程、业务流程与状态图、功能脑图、PC/WAP 交互原型、阶段依赖和排期图；按现有需求生成可维护、可评审的产品成果。
---

# 产品设计

先读根 `AGENTS.md` 和关联 PRD。产品正文位于 `src/content/01-产品空间/01-产品设计/`，可视化资产位于 `public/media/pm/`；角色职责以 `harness/roles.json` 为准。仅涉及业务实现时才确认目标仓，读该仓 `AGENTS.md`、[通用编码规范](../../../harness/rules/coding-standards.md)及本项目已有的适用规则，再执行目标仓的实际命令，验证证据回到 workspace；不在业务工程复制 harness 或设计文档，不把评审原型当生产功能。

## 按问题选择技能

| 需要表达什么 | 读取项目内技能 | 输出 |
| --- | --- | --- |
| 模糊需求、边界取舍、异常分支与术语对齐 | [Grill 决策树澄清](../grill/SKILL.md) | 逐分支拍板结论、术语冲突清单，衔接 PRD 或 Spec |
| 业务流程、状态、跨角色泳道、结构脑图 | [Visual Explainer](../visual-explainer/SKILL.md) | 先设计构图与层级；交付内嵌 SVG / HTML 源及 PNG |
| 经常迭代的状态、时序、关系与排期逻辑 | [Mermaid Diagrams](../mermaid-diagrams/SKILL.md) | `.mmd` 源文件；渲染为 SVG 后插入正文 |
| 页面结构、跨端操作、关键异常和交互评审 | [PM 原型设计 · shadcn + Tailwind](../workspace-pm-prototype/SKILL.md) | shadcn 风格交互原型、PC/WAP 预览图 |
| 需求项目、文章、课程与技术主题封面 | [封面](../cover/SKILL.md) | 自动确定场景、比例与配色，生成并检查个性化图片 |

默认绘图采用 Visual Explainer 构图与彩色手绘表现；旧 Fireworks 技能已移出自动发现目录。原型必须先读专用 PM 原型技能，保留 shadcn/ui 组件语义与 Tailwind CSS，外观采用彩色手绘评审风格。

按任务读取需要的技能即可。上游的在线编辑器、全局安装、品牌风格只是选项；本项目优先使用本地源文件和现有工具，视觉继承 workspace。默认不上传项目资料。安装外部依赖时按当前任务范围与环境权限执行，不能把技能样例视为额外授权。

## 先写人能读懂的详细需求

从具体用户任务出发，不用“支持管理”“完成闭环”代替设计。按模块扩展目录，每个专题依次给使用场景、正常/异常工作流、页面示意、字段/组件/枚举、动作与状态、边界、精确文案、PC/WAP差异、验收例子。表单写默认值、必填、上限、互斥、依赖与错误定位；重要操作写确认内容、成功与失败后的下一步。新增参数标建议，不伪造已批准规则。

先讲白话和例子，再给专业名称。例如“重复点击也只创建一单（幂等）”。一个主题只有一处最终业务规则，页面详设引用它。流程图必须有异常出口和返回条件；静态示意、交互原型、生产功能分别标明。

## 从正文到可视化

1. 定位对应小节，提取角色、入口、状态、转移条件、权限和异常。遇到缺失的业务事实标为待确认；不为画完整图而发明规则。
2. 选择最能解释问题的图。范围用脑图，跨角色交接用泳道，生命周期用状态图，顺序与异常用流程图，界面行为用原型，资源/日期未确定的计划用阶段依赖图。
3. 按 [视觉与交付规范](references/visual-standard.md) 制作，标出源小节、图义、示例与待确认参数。用户要求不改内容时，只在适当位置插入图和图注，保留原文。
4. 图内验证正常、拒绝/重试、超时和权限边界。业务检查项按项目在图的“依据”列维护，覆盖拒绝/重试、超时和权限边界。
5. 运行对应检查，查看真实渲染，核验 PC/WAP 及明暗主题；正文图表与原型截图使用普通 Markdown 图片，点击后页内蒙层预览，不将截图包链到新页面；交互原型保留独立文字入口。不能只留下图表源码代码块。

## 本项目的可复用工具

当前业务图的 `public/media/pm/<项目图源>/sources/diagrams.json` 与页面详设图的 `public/media/pm/<项目图源>/detail/sources/diagrams.json` 分别是对应图的唯一编辑源，同时保存布局、节点、关系和依据。直接调用内置脚本渲染或检查是否过期：

```sh
node .agents/skills/workspace-pm/scripts/render-visuals.mjs public/media/pm/<项目图源>/sources/diagrams.json public/media/pm/<项目图源>
node .agents/skills/workspace-pm/scripts/render-visuals.mjs public/media/pm/<项目图源>/sources/diagrams.json public/media/pm/<项目图源> --check
```

渲染器位于 [scripts/render-visuals.mjs](scripts/render-visuals.mjs)，使用 Node 标准库，无额外依赖，生成 SVG、HTML 和等价 Mermaid 关系源。现有 `.mmd` 是派生文件；编辑 JSON 后重新生成，避免双份事实不同步。新项目可使用独立 `.mmd` 为唯一源，并明确其本地渲染方法。

Visual Explainer 负责图形选择、构图、层级与视觉判断。当前渲染器是该设计规范的离线 SVG 适配，不是上游运行时；JSON 只保存事实与布局。SVG / HTML / Mermaid 同步校验后仍须浏览器检查节点、连线、标签与中文字形，不能把文件格式正确当成视觉质量通过。

上游默认的全局输出目录、在线字体、CDN 与独立浏览器查看器不适用于本 workspace；资产进入 `public/media/pm/`，使用本地字体兜底和页内蒙层。保留可编辑源，不上传 PRD。

当前原型源码是 `public/media/pm/<项目原型>/source.html` 与 `prototype.css`；直接调用内置构建器生成离线 `index.html` 或检查同步（不传目录时默认 `public/media/pm/prototype`）：

```sh
node .agents/skills/workspace-pm-prototype/scripts/build-prototype.mjs public/media/pm/<项目原型>
node .agents/skills/workspace-pm-prototype/scripts/build-prototype.mjs public/media/pm/<项目原型> --check
```

所有模拟动作有原型标记。不要接入真实支付、公开发布或发送通知来证明原型有效。

## 排期与交接

排期字段、里程碑门槛与资源缺失的处理见 [视觉与交付规范](references/visual-standard.md)。正文与媒体变更运行 `npm run check:content`；Harness 变更运行 `npm run check`。汇报实际完成与未验证部分，交付正文位置、图源和预览入口。
