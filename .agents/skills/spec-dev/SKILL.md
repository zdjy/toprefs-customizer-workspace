---
name: spec-dev
description: 在项目用户明确要求 Spec 模式或先确认方案、再确认任务后编码时，执行分阶段开发。普通开发、流程咨询及配置本技能本身不自动启用。
disable-model-invocation: true
---

# Spec 开发

先循当前工程的 AGENTS.md 读取 workspace 入口，再读取本技能所在 workspace 的 [Spec 集中规则](../../../harness/rules/spec-development.md)。从业务工程启动时也使用这份集中规则，不复制到业务仓库；如果启动环境未发现本技能，按 workspace AGENTS.md 中的入口显式读取。

按 [Spec 任务模板](../../../harness/templates/spec-task.md) 创建或继续任务记录。定位已有权威需求和设计，先产出方案修订并等待用户确认，再拆分任务并等待第二次确认，随后实现、预览、验证并交接。严格按集中规则处理用户授权、范围变化和跨会话恢复。

回复时说明当前阶段、产物位置和下一步；等待确认时指出待确认的具体修订，不以计划描述冒充已执行结果。
