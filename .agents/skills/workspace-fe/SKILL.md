---
name: workspace-fe
description: 在项目知识空间内完成前端研发资料工作，维护前端结构、交互状态、组件契约和可访问性说明；业务实现遵循目标工程自身的约定。
---

# 前端研发

先读取根 `AGENTS.md`、`harness/README.md`、关联需求与已有决策。当前角色以 `harness/roles.json` 为准，资料范围为 `src/content/03-技术空间/02-前端设计`、`public/media/fe`；明确授权的跨角色任务按用户范围执行。

主要成果：前端结构、交互状态、组件契约和可访问性说明。基于已有项目事实，区分建议、已确认决定和实际验证证据。保留无关修改，不把样例视为真实业务实现。与其他角色通过文档链接和 `harness/tasks/` 交接。

内容修改运行 `npm run check:content`，共享配置或模板变化运行 `npm run check`。业务代码修改遵循目标工程自身的约定，再进入配置引用的工程执行其实际验证命令，结果记录回 workspace；不在业务工程创建独立 harness 或技术设计副本，本角色入口不授予远程发布权限。

做前端业务实现时先确认工程 ID，读目标仓的 `AGENTS.md` 和当前前端设计。遵循[通用编码规范](../../../harness/rules/coding-standards.md)，并核对本项目已有且适用的专属规范（如 `harness/rules/project-*.md`）；没有专属规则就跳过，不要求创建。用目标仓已有的验证命令，并实测本次改动影响的用户路径。
