import { parse } from 'yaml'
import registry from '../../harness/roles.json' with { type: 'json' }
import agents from '../../AGENTS.md?raw'
import guide from '../../harness/README.md?raw'
import knowledgeRules from '../../harness/rules/knowledge-governance.md?raw'
import codingStandardsRules from '../../harness/rules/coding-standards.md?raw'
import dataSecurityRules from '../../harness/rules/data-security.md?raw'
import specDevelopmentRules from '../../harness/rules/spec-development.md?raw'
import verifyWorkspace from '../../.agents/skills/verify-workspace/SKILL.md?raw'
import createVerifySkill from '../../.agents/skills/create-verify-skill/SKILL.md?raw'
import codeReviewSkill from '../../.agents/skills/code-review/SKILL.md?raw'
import grillSkill from '../../.agents/skills/grill/SKILL.md?raw'
import learnRuleSkill from '../../.agents/skills/learn-rule/SKILL.md?raw'
import knowledgeLintSkill from '../../.agents/skills/knowledge-lint/SKILL.md?raw'
import productGraph from '../../.agents/skills/visual-explainer/SKILL.md?raw'
import pmPrototype from '../../.agents/skills/workspace-pm-prototype/SKILL.md?raw'
import shadcnRules from '../../.agents/skills/shadcn/SKILL.md?raw'
import productFlow from '../../.agents/skills/mermaid-diagrams/SKILL.md?raw'
import productPrototype from '../../.agents/skills/frontend-design/SKILL.md?raw'
import coverSkill from '../../.agents/skills/cover/SKILL.md?raw'
import productVisualStandard from '../../.agents/skills/workspace-pm/references/visual-standard.md?raw'
import rdBenchmarkChecklist from '../../.agents/skills/workspace-rd/references/benchmark-checklist.md?raw'
import { roleDefinitions } from '../../harness/config.mjs'
export type RoleDefinition = (typeof roleDefinitions)[string]
export interface RoleRegistry { version: number; roles: Record<string, RoleDefinition> }
const skills = import.meta.glob('../../.agents/skills/workspace-*/SKILL.md', { eager: true, query: '?raw', import: 'default' }) as Record<string, string>
export const harnessFiles = [
  { path: 'AGENTS.md', label: 'Agent 工作规则', kind: 'markdown', template: agents },
  { path: 'harness/roles.json', label: '角色职责与目录约束', kind: 'roles', template: JSON.stringify(registry, null, 2) + '\n' },
  { path: 'harness/README.md', label: 'Harness 协作说明', kind: 'markdown', template: guide },
  { path: 'harness/rules/knowledge-governance.md', label: '知识治理 · 全角色通用规则', kind: 'markdown', template: knowledgeRules },
  { path: 'harness/rules/coding-standards.md', label: '编码规范 · 全工程通用规则', kind: 'markdown', template: codingStandardsRules },
  { path: 'harness/rules/data-security.md', label: '数据安全 · 全工程通用规则', kind: 'markdown', template: dataSecurityRules },
  { path: 'harness/rules/spec-development.md', label: 'Spec 开发 · 分阶段确认流程', kind: 'markdown', template: specDevelopmentRules },
  ...Object.entries(roleDefinitions).map(([id, role]) => ({ path: `.agents/skills/${role.skill}/SKILL.md`, label: `${id} · ${role.name}技能`, kind: 'skill', template: skills[`../../.agents/skills/${role.skill}/SKILL.md`] || '' })),
  { path: '.agents/skills/verify-workspace/SKILL.md', label: 'QA · 本地编辑保存冲突验收', kind: 'skill', template: verifyWorkspace },
  { path: '.agents/skills/create-verify-skill/SKILL.md', label: 'QA · 业务仓复验技能生成器', kind: 'skill', template: createVerifySkill },
  { path: '.agents/skills/code-review/SKILL.md', label: '通用 · 跨仓爆炸半径与独立对抗评审', kind: 'skill', template: codeReviewSkill },
  { path: '.agents/skills/grill/SKILL.md', label: '通用 · 决策树澄清与术语对齐', kind: 'skill', template: grillSkill },
  { path: '.agents/skills/learn-rule/SKILL.md', label: '通用 · 纠偏沉淀与经验固化', kind: 'skill', template: learnRuleSkill },
  { path: '.agents/skills/knowledge-lint/SKILL.md', label: '通用 · 知识级联编译与健康巡检', kind: 'skill', template: knowledgeLintSkill },
  { path: '.agents/skills/visual-explainer/SKILL.md', label: 'PM · 图表构图（Visual Explainer）', kind: 'skill', template: productGraph },
  { path: '.agents/skills/mermaid-diagrams/SKILL.md', label: 'PM · 流程技能', kind: 'skill', template: productFlow },
  { path: '.agents/skills/workspace-pm-prototype/SKILL.md', label: 'PM · 手绘原型（shadcn + Tailwind）', kind: 'skill', template: pmPrototype },
  { path: '.agents/skills/shadcn/SKILL.md', label: 'PM · shadcn 组件规范', kind: 'skill', template: shadcnRules },
  { path: '.agents/skills/frontend-design/SKILL.md', label: 'PM · 视觉构图参考', kind: 'skill', template: productPrototype },
  { path: '.agents/skills/cover/SKILL.md', label: '封面 · 自动构图与配色', kind: 'skill', template: coverSkill },
  { path: '.agents/skills/workspace-pm/references/visual-standard.md', label: 'PM · 视觉与交付规范', kind: 'markdown', template: productVisualStandard },
  { path: '.agents/skills/workspace-rd/references/benchmark-checklist.md', label: 'RD · 性能数字核查清单', kind: 'markdown', template: rdBenchmarkChecklist },
]
export function harnessFile(path: string) {
  const file = harnessFiles.find(file => file.path === path)
  if (!file) throw new Error('此页面只管理已登记的 workspace 工作规则、角色目录和产品设计技能。')
  return file
}
// Resolve only registered relative Markdown links. This does not grant directory access.
export function resolveHarnessLink(currentPath: string, href: string): string | null {
  if (!harnessFiles.some(file => file.path === currentPath)) return null
  let path: string
  try { path = decodeURIComponent(href.split(/[?#]/, 1)[0] || '') }
  catch { return null }
  if (!path || /^(?:[a-z][a-z0-9+.-]*:|\/)/i.test(path) || /[\\\x00-\x1f]/.test(path)) return null
  const parts = currentPath.split('/').slice(0, -1)
  for (const part of path.split('/')) {
    if (!part || part === '.') continue
    if (part === '..') {
      if (!parts.length) return null
      parts.pop()
    } else parts.push(part)
  }
  const resolved = parts.join('/')
  return harnessFiles.some(file => file.path === resolved) ? resolved : null
}
export function validateRoles(value: unknown): RoleRegistry {
  const data = value as RoleRegistry
  if (!data || data.version !== 1 || !data.roles || Array.isArray(data.roles)) throw new Error('角色配置结构无效。')
  const ids = Object.keys(roleDefinitions)
  if (Object.keys(data).some(key => !['version', 'roles'].includes(key)) || Object.keys(data.roles).length !== ids.length) throw new Error('请保留现有七个角色。')
  for (const id of ids) {
    const role = data.roles[id]
    if (!role || typeof role !== 'object' || Object.keys(role).some(key => !['name', 'skill', 'directories', 'outputs'].includes(key))) throw new Error(`${id} 角色字段无效。`)
    if (typeof role.name !== 'string' || !role.name.trim() || typeof role.outputs !== 'string' || !role.outputs.trim()) throw new Error(`${id} 的名称和职责说明不能为空。`)
    if (role.skill !== roleDefinitions[id]!.skill) throw new Error(`${id} 的技能标识不能改变。`)
    if (!Array.isArray(role.directories) || !role.directories.length || new Set(role.directories).size !== role.directories.length) throw new Error(`${id} 至少需要一个不重复的资源目录。`)
    for (const directory of role.directories) {
      if (typeof directory !== 'string' || !/^(src\/content|public\/media)\/.+/.test(directory) || directory.split('/').some(part => !part || part === '.' || part === '..' || /[\\\x00-\x1f]/.test(part))) throw new Error(`${id} 的目录必须位于 src/content/ 或 public/media/ 下，且不能包含路径跳转。`)
    }
  }
  return data
}
export function validateHarnessFile(path: string, raw: string) {
  const file = harnessFile(path)
  if (!raw.trim()) throw new Error('规则内容不能为空。')
  if (raw.length > 500_000) throw new Error('文件过大，请将详细资料拆分为项目文档。')
  if (file.kind === 'roles') validateRoles(JSON.parse(raw))
  if (file.kind === 'skill') {
    const match = raw.match(/^---\r?\n([\s\S]*?)\r?\n---(?:\r?\n|$)/)
    if (!match) throw new Error('技能缺少 YAML 信息。')
    const meta = parse(match[1]!)
    if (meta?.name !== path.split('/')[2] || typeof meta.description !== 'string' || !meta.description.trim()) throw new Error('技能名称与文件目录必须一致，并保留描述。')
    if (!raw.slice(match[0].length).trim()) throw new Error('技能工作规则不能为空。')
  }
}
