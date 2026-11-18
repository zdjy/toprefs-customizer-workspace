# 业务工程 Agent 入口模板

在业务工程根目录创建标准名称 `AGENTS.md`（建议同步放一行 `@AGENTS.md` 的 `CLAUDE.md`），将下面链接替换为实际 workspace 的相对路径。若该业务工程为多个项目共用的基础仓，可在 `parent-links` 受管块内按行追加多个空间的链接（运行 `npm run workspace:add` 或 `npm run workspace:clone` 时会自动去重追加，手写无受管块的文件不会被覆盖）。项目总目录也可放置仅含顶部回指链接的兜底入口；每个独立 Git 仓库仍需自己的入口，不能依赖父目录文件跨 Git 根自动加载。

```markdown
# 项目 Agent 入口

开始任何 AI 任务前，先按当前任务所属项目读取对应空间的 `AGENTS.md`（若直接在本仓启动且关联多个空间，先向用户确认本次所属项目），再按其中指引读取集中工程规则和当前权威知识：

<!-- BEGIN ai-workspace parent-links -->
- [示例项目 · workspace 工作规则](../your-workspace/AGENTS.md)
<!-- END ai-workspace parent-links -->

设计、架构和工程契约变更必须在同一次任务中同步沉淀到对应知识空间并完成验证；只改源码或 README 不算完成。默认路径失效时先只读定位正确空间，不跳过集中规则。

## 本仓速查（按需保留）

- 目录分工、启动命令、类型检查与单测命令等**仅属本仓**的说明可写在此处；若本仓已有独立的单仓领域规范（如特定制作/生成细则），保留在本节下方即可，不复制跨仓通用规范或技术设计副本。
```

入口使用实际 Markdown 链接，路径更换后运行 workspace 的 `npm run workspace:check`。不修改使用者的全局 Agent 配置，也不为其他工具虚构自动加载能力。
