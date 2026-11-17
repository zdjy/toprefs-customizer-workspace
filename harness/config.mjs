import registry from './roles.json' with { type: 'json' }
export const roleDefinitions = registry.roles
export const AGENTS_PROJECTS_BEGIN = '<!-- BEGIN ai-workspace managed projects -->'
export const AGENTS_PROJECTS_END = '<!-- END ai-workspace managed projects -->'

const nonempty = value => typeof value === 'string' && value.trim().length > 0
function fields(value, allowed, label) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw new Error(`${label} 必须为对象`)
  for (const key of Object.keys(value)) if (!allowed.includes(key)) throw new Error(`${label} 包含未知字段 ${key}`)
}
function validateRepo(repo, id) {
  if (!nonempty(repo) || /[\s\0]/.test(repo) || repo.startsWith('-')) throw new Error(`项目 ${id} 的 repo 地址无效`)
  if (/^https?:\/\/[^/]*@/i.test(repo) || /:\/\/[^/@]+:[^/@]+@/.test(repo)) throw new Error(`项目 ${id} 的 repo 地址不得包含个人凭据`)
}
function validateBranch(branch, id) {
  if (!nonempty(branch) || /[\s\0~^:?*[\\]|\.\.|^[-/.]|\/$/.test(branch)) throw new Error(`项目 ${id} 的 defaultBranch 分支名无效`)
}
function validateNote(note, id) {
  if (!nonempty(note) || /[\r\n\0]/.test(note) || note.length > 500) throw new Error(`项目 ${id} 的 note 备注无效（须为 500 字以内的单行非空文本）`)
}
export function validateConfig(config) {
  fields(config, ['$schema', 'version', 'workspace', 'projects', 'roles', 'role'], '配置')
  if (config.$schema !== undefined && typeof config.$schema !== 'string') throw new Error('$schema 必须为字符串')
  if (config.version !== 1) throw new Error('配置 version 必须为 1')
  fields(config.workspace, ['name'], 'workspace')
  if (!nonempty(config.workspace.name)) throw new Error('空间名称不能为空')
  if (!Array.isArray(config.projects)) throw new Error('projects 必须为数组')
  if (config.roles !== undefined && config.role !== undefined) throw new Error('请只保留 roles 字段，不要同时设置 role')
  const roles = config.roles !== undefined ? config.roles : (config.role == null ? [] : [config.role])
  if (!Array.isArray(roles) || roles.some(role => typeof role !== 'string' || !Object.hasOwn(roleDefinitions, role)) || new Set(roles).size !== roles.length) throw new Error('roles 必须为不重复的有效角色数组')
  const ids = new Set(), paths = new Set()
  for (const project of config.projects) {
    fields(project, ['id', 'name', 'path', 'repo', 'defaultBranch', 'note'], 'project')
    if (typeof project.id !== 'string' || !/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(project.id)) throw new Error('项目 id 必须为小写字母、数字和连字符')
    if (ids.has(project.id)) throw new Error(`项目 id 重复：${project.id}`)
    ids.add(project.id)
    if (!nonempty(project.name) || !nonempty(project.path) || project.path.includes('\0')) throw new Error(`项目 ${project.id} 的名称或路径无效`)
    if (project.repo !== undefined) validateRepo(project.repo, project.id)
    if (project.defaultBranch !== undefined) validateBranch(project.defaultBranch, project.id)
    if (project.note !== undefined) validateNote(project.note, project.id)
    if (paths.has(project.path)) throw new Error(`项目 ${project.id} 与其他项目路径重复`)
    paths.add(project.path)
  }
  return { ...(config.$schema ? { $schema: config.$schema } : {}), version: 1, workspace: { ...config.workspace }, roles: [...roles], projects: config.projects.map(project => ({ ...project })) }
}

export function normalizePortableExamplePath(rawPath) {
  if (typeof rawPath !== 'string') return null
  const trimmed = rawPath.trim()
  if (!trimmed || /[\0\r\n\\]/.test(trimmed) || trimmed.startsWith('/') || /^[a-zA-Z]:/.test(trimmed) || trimmed === '~' || trimmed.startsWith('~/')) {
    return null
  }
  const parts = trimmed.split('/')
  if (parts.some(part => !part)) return null
  const stack = []
  for (const part of parts) {
    if (part === '.') continue
    if (part === '..') {
      if (stack.length && stack[stack.length - 1] !== '..') stack.pop()
      else stack.push('..')
    } else {
      stack.push(part)
    }
  }
  if (stack[0] !== '..' || !stack.some(part => part !== '..')) return null
  return stack.join('/')
}

export function isPortableExamplePath(rawPath) {
  return normalizePortableExamplePath(rawPath) !== null
}

export function toPortableExamplePath(rawPath, id) {
  const already = normalizePortableExamplePath(rawPath)
  if (already) return already
  const cleaned = typeof rawPath === 'string' ? rawPath.trim().replace(/[/\\]+$/, '') : ''
  const segments = cleaned.split(/[/\\]+/).filter(seg => seg && seg !== '.' && seg !== '..' && seg !== '~' && !/^[a-zA-Z]:$/.test(seg))
  const dirName = segments[segments.length - 1] || id
  return normalizePortableExamplePath(`../${dirName}`) || `../${id}`
}

export function validateSharedExampleConfig(config) {
  if (config && typeof config === 'object' && !Array.isArray(config) && config.role !== undefined) {
    throw new Error('共享配置 code/projects.example.json 请使用 roles: []，不要设置个人 role')
  }
  const normalized = validateConfig(config)
  if (normalized.roles.length > 0) {
    throw new Error('共享配置 code/projects.example.json 的 roles 必须为空数组，个人角色请保存在 projects.local.json')
  }
  for (const project of normalized.projects) {
    if (!isPortableExamplePath(project.path)) {
      throw new Error(`共享配置项目 ${project.id} 的路径必须为指向空间外部的可移植相对路径（例如 ../${project.id}），不得包含本机绝对路径或 ~/`)
    }
  }
  return normalized
}

export function buildSharedExampleConfig(localConfig, existingExampleConfig = null) {
  const local = validateConfig(localConfig)
  const prev = existingExampleConfig ? validateConfig(existingExampleConfig) : null
  const prevById = new Map((prev?.projects || []).map(project => [project.id, project]))
  const usedPaths = new Set()
  const projects = local.projects.map(project => {
    const prevPath = prevById.get(project.id)?.path
    let sharedPath = normalizePortableExamplePath(project.path)
      || normalizePortableExamplePath(prevPath)
      || toPortableExamplePath(project.path, project.id)
    if (usedPaths.has(sharedPath)) sharedPath = `../${project.id}`
    usedPaths.add(sharedPath)
    return {
      id: project.id,
      name: project.name,
      path: sharedPath,
      ...(project.repo ? { repo: project.repo } : {}),
      ...(project.defaultBranch ? { defaultBranch: project.defaultBranch } : {}),
      ...(project.note ? { note: project.note } : {}),
    }
  })
  return validateSharedExampleConfig({
    $schema: prev?.$schema || local.$schema || './projects.schema.json',
    version: 1,
    workspace: { name: local.workspace.name },
    projects,
    roles: [],
  })
}

function sameOptionalField(a, b) {
  return (a ?? undefined) === (b ?? undefined)
}

export function mergeSharedMetadataIntoLocal(localConfig, exampleConfig, selectedIds = null) {
  const local = validateConfig(localConfig)
  const example = validateConfig(exampleConfig)
  const exampleById = new Map(example.projects.map(project => [project.id, project]))
  let changed = false
  const updatedIds = []
  const projects = local.projects.map(project => {
    if (selectedIds && !selectedIds.has(project.id)) return project
    const shared = exampleById.get(project.id)
    if (!shared) return project
    if (
      project.name === shared.name
      && sameOptionalField(project.repo, shared.repo)
      && sameOptionalField(project.defaultBranch, shared.defaultBranch)
      && sameOptionalField(project.note, shared.note)
    ) {
      return project
    }
    changed = true
    updatedIds.push(project.id)
    return {
      id: project.id,
      name: shared.name,
      path: project.path,
      ...(shared.repo ? { repo: shared.repo } : {}),
      ...(shared.defaultBranch ? { defaultBranch: shared.defaultBranch } : {}),
      ...(shared.note ? { note: shared.note } : {}),
    }
  })
  return {
    changed,
    updatedIds,
    config: changed ? validateConfig({ ...local, projects }) : local,
  }
}

function formatManagedProjectLine(project) {
  const clean = value => String(value).replace(/[\r\n]+/g, ' ').trim()
  const parts = [`\`${project.id}\`（${clean(project.name)}）：默认路径 \`${clean(project.path)}\``]
  if (project.repo) parts.push(`远端 \`${project.repo}\`${project.defaultBranch ? `（分支 \`${project.defaultBranch}\`）` : ''}`)
  else if (project.defaultBranch) parts.push(`分支 \`${project.defaultBranch}\``)
  const head = parts.join('｜')
  return `  - ${project.note ? `${head} — ${clean(project.note)}` : head}`
}

export function renderAgentsProjectsBlock(exampleConfig) {
  const validated = validateConfig(exampleConfig)
  if (!validated.projects.length) {
    return [
      AGENTS_PROJECTS_BEGIN,
      '- 共享业务工程速览（真源为 `code/projects.example.json`，勿手改本块；新增工程可在网页「空间配置」同步共享清单，或写该文件后跑 `npm run workspace:clone`，改共享备注/远端跑 `npm run workspace:init`；本机覆盖见 `code/projects.local.json`）：暂未登记共享业务工程。',
      AGENTS_PROJECTS_END,
    ].join('\n')
  }
  return [
    AGENTS_PROJECTS_BEGIN,
    '- 共享业务工程速览（真源为 `code/projects.example.json`，勿手改本块；新增工程或本机缺失目录跑 `npm run workspace:clone` 同步，也可在网页「空间配置」同步共享清单，改共享备注/远端跑 `npm run workspace:init`；本机覆盖见 `code/projects.local.json`）：',
    ...validated.projects.map(formatManagedProjectLine),
    AGENTS_PROJECTS_END,
  ].join('\n')
}

export function replaceAgentsProjectsBlock(agentsRaw, exampleConfig) {
  if (typeof agentsRaw !== 'string') return null
  const startIdx = agentsRaw.indexOf(AGENTS_PROJECTS_BEGIN)
  if (startIdx === -1) return null
  const endIdx = agentsRaw.indexOf(AGENTS_PROJECTS_END, startIdx + AGENTS_PROJECTS_BEGIN.length)
  if (endIdx === -1) return null
  const block = renderAgentsProjectsBlock(exampleConfig)
  return agentsRaw.slice(0, startIdx) + block + agentsRaw.slice(endIdx + AGENTS_PROJECTS_END.length)
}
