---
name: workspace-rd
description: 在项目知识空间内完成研发设计资料工作，维护技术方案、接口契约、领域设计和研发协作记录；业务实现遵循目标工程自身的约定。
---

# 研发设计

先读取根 `AGENTS.md`、`harness/README.md`、关联需求与已有决策。当前角色以 `harness/roles.json` 为准，资料范围为 `src/content/03-技术空间/01-架构设计`、`src/content/03-技术空间/03-Coding实战`、`public/media/rd`；明确授权的跨角色任务按用户范围执行。

主要成果：技术方案、接口契约、领域设计和研发协作记录。基于已有项目事实，区分建议、已确认决定和实际验证证据。保留无关修改，不把样例视为真实业务实现。与其他角色通过文档链接和 `harness/tasks/` 交接。

编写或修改后端方案时，核对正文、清单及图表中的英文标识配有就近中文解释。进入多仓复杂设计前可先用 [Grill 决策树澄清](../grill/SKILL.md) 排清分支取舍与术语冲突，核心接口优先给出至少 2 套取舍方案对比（Design It Twice）并列出跨仓爆炸半径；编码与测试遵守 [通用编码规范](../../../harness/rules/coding-standards.md)（入口解析收窄、幂等崩溃重入、测外部行为防空壳覆盖），跨仓或高风险改动提交前用 [code-review 对抗评审](../code-review/SKILL.md) 做零共享上下文复核与泄漏扫描。汇报提速、耗时或吞吐等实测数字前，按 [性能数字核查清单](references/benchmark-checklist.md) 逐项核对。

需要交付可交互的全屏架构图或流程总览 HTML 时，基于当前权威正文调用 [visual-explainer](../visual-explainer/SKILL.md) 生成离线自包含单页（不依赖外网 CDN、遵守 [数据安全约束](../../../harness/rules/data-security.md) 脱敏、节点配中文说明），落盘到 `public/media/rd/<主题>/index.html`（不放 `public/` 根目录、不改模板代码），在相关权威正文以 `./media/rd/<主题>/index.html` 挂载入口，页面内回跳站内文档使用 `../../../#/<slug>`，完成后在浏览器实测明暗主题、窄屏与跳转链路。

内容修改运行 `npm run check:content`，共享配置或模板变化运行 `npm run check`。业务代码修改遵循目标工程自身的约定，再进入配置引用的工程执行其实际验证命令，结果记录回 workspace；不在业务工程创建独立 harness 或技术设计副本，本角色入口不授予远程发布权限。
