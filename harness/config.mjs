import registry from './roles.json' with { type: 'json' }
export const roleDefinitions = registry.roles
export const AGENTS_PROJECTS_BEGIN = '<!-- BEGIN ai-workspace managed projects -->'
export const AGENTS_PROJECTS_END = '<!-- END ai-workspace managed projects -->'
export const PROJECTS_GROUP_THRESHOLD = 15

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
function validateGroup(group, id) {
  const trimmed = typeof group === 'string' ? group.trim() : ''
  if (!trimmed || /[\r\n\0/\\]|\.\.|^\./.test(trimmed) || trimmed.length > 64) {
    throw new Error(`项目 ${id} 的 group 分组名无效（须为 64 字以内的单行非空文本，且不含路径分隔符）`)
  }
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
    fields(project, ['id', 'name', 'path', 'repo', 'defaultBranch', 'note', 'group'], 'project')
    if (typeof project.id !== 'string' || !/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(project.id)) throw new Error('项目 id 必须为小写字母、数字和连字符')
    if (ids.has(project.id)) throw new Error(`项目 id 重复：${project.id}`)
    ids.add(project.id)
    if (!nonempty(project.name) || !nonempty(project.path) || project.path.includes('\0')) throw new Error(`项目 ${project.id} 的名称或路径无效`)
    if (project.repo !== undefined) validateRepo(project.repo, project.id)
    if (project.defaultBranch !== undefined) validateBranch(project.defaultBranch, project.id)
    if (project.note !== undefined) validateNote(project.note, project.id)
    if (project.group !== undefined) validateGroup(project.group, project.id)
    if (paths.has(project.path)) throw new Error(`项目 ${project.id} 与其他项目路径重复`)
    paths.add(project.path)
  }
  return { ...(config.$schema ? { $schema: config.$schema } : {}), version: 1, workspace: { ...config.workspace }, roles: [...roles], projects: config.projects.map(project => ({ ...project, ...(project.group !== undefined ? { group: project.group.trim() } : {}) })) }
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
      ...(project.group ? { group: project.group } : {}),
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
      && sameOptionalField(project.group, shared.group)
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
      ...(shared.group ? { group: shared.group } : {}),
    }
  })
  return {
    changed,
    updatedIds,
    config: changed ? validateConfig({ ...local, projects }) : local,
  }
}

export function toGroupFileSlug(groupLabel, usedSlugs = new Set()) {
  const raw = String(groupLabel || '未分组').trim()
  const base = raw
    .toLowerCase()
    .replace(/[:*?"<>|/\\\s.#%?\[\]()]+/g, '-')
    .replace(/^-+|-+$/g, '') || 'group'
  let slug = base
  let n = 2
  while (usedSlugs.has(slug)) slug = `${base}-${n++}`
  usedSlugs.add(slug)
  return slug
}

function groupProjectsForAgents(projects) {
  const clean = value => String(value).replace(/[\r\n]+/g, ' ').trim()
  const byLabel = new Map()
  for (const project of projects) {
    const label = project.group ? clean(project.group) : '未分组'
    if (!byLabel.has(label)) byLabel.set(label, [])
    byLabel.get(label).push(project)
  }
  const usedSlugs = new Set()
  const out = []
  for (const [label, items] of byLabel.entries()) {
    const slug = toGroupFileSlug(label, usedSlugs)
    out.push({ label, slug, filePath: `code/groups/${slug}.md`, projects: items })
  }
  return out
}

function formatManagedProjectLine(project, { showGroup = false } = {}) {
  const clean = value => String(value).replace(/[\r\n]+/g, ' ').trim()
  const title = showGroup && project.group ? `${clean(project.name)}，分组 \`${clean(project.group)}\`` : clean(project.name)
  const parts = [`\`${project.id}\`（${title}）：默认路径 \`${clean(project.path)}\``]
  if (project.repo) parts.push(`远端 \`${project.repo}\`${project.defaultBranch ? `（分支 \`${project.defaultBranch}\`）` : ''}`)
  else if (project.defaultBranch) parts.push(`分支 \`${project.defaultBranch}\``)
  const head = parts.join('｜')
  return `  - ${project.note ? `${head} — ${clean(project.note)}` : head}`
}

export function buildAgentsProjectsGroupFiles(exampleConfig) {
  const validated = validateConfig(exampleConfig)
  if (validated.projects.length <= PROJECTS_GROUP_THRESHOLD) return {}
  const groups = groupProjectsForAgents(validated.projects)
  const files = {}
  for (const group of groups) {
    files[group.filePath] = [
      `# ${group.label} — 共享业务工程清单`,
      '',
      '> 本文件由 `npm run workspace:init`（或 `workspace:add`）根据 `code/projects.example.json` 自动生成，请勿手改；本机路径覆盖见 `code/projects.local.json`。',
      '',
      `- 关联工程（共 ${group.projects.length} 个）：`,
      ...group.projects.map(project => formatManagedProjectLine(project, { showGroup: false })),
      '',
    ].join('\n')
  }
  return files
}

export function renderAgentsProjectsBlock(exampleConfig) {
  const validated = validateConfig(exampleConfig)
  if (!validated.projects.length) {
    return [
      AGENTS_PROJECTS_BEGIN,
      '- 共享业务工程速览（真源为 `code/projects.example.json`，勿手改本块；新增工程跑 `npm run workspace:add -- <路径或Git地址>` 或在网页「空间配置」同步共享清单；本机覆盖见 `code/projects.local.json`）：暂未登记共享业务工程。',
      AGENTS_PROJECTS_END,
    ].join('\n')
  }
  if (validated.projects.length > PROJECTS_GROUP_THRESHOLD) {
    const groups = groupProjectsForAgents(validated.projects)
    return [
      AGENTS_PROJECTS_BEGIN,
      `- 共享业务工程速览（共 ${validated.projects.length} 个仓库，已超 ${PROJECTS_GROUP_THRESHOLD} 个自动按组折叠；真源为 \`code/projects.example.json\`，勿手改本块与 \`code/groups/\`；按需读取对应分组清单，缺仓跑 \`npm run workspace:clone -- --projects <工程ID>\`；本机覆盖见 \`code/projects.local.json\`）：`,
      ...groups.map(group => {
        const preview = group.projects.slice(0, 3).map(project => `\`${project.id}\``).join('、')
        const suffix = group.projects.length > 3 ? ' 等' : ''
        return `  - **${group.label}**（${group.projects.length} 个：${preview}${suffix}）：见 [${group.filePath}](${group.filePath})`
      }),
      AGENTS_PROJECTS_END,
    ].join('\n')
  }
  return [
    AGENTS_PROJECTS_BEGIN,
    '- 共享业务工程速览（真源为 `code/projects.example.json`，勿手改本块；只在任务需要且本机没有目标仓时跑 `npm run workspace:clone -- --projects <工程ID>`，新增工程跑 `npm run workspace:add -- <路径或Git地址>`；本机覆盖见 `code/projects.local.json`）：',
    ...validated.projects.map(project => formatManagedProjectLine(project, { showGroup: true })),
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

export const CODEX_MCP_BEGIN = "# BEGIN ai-workspace managed mcp_servers"
export const CODEX_MCP_END = "# END ai-workspace managed mcp_servers"

const ENV_PLACEHOLDER_EXACT = /^\$\{([A-Za-z_][A-Za-z0-9_]*)\}$/
const ENV_PLACEHOLDER_BEARER = /^Bearer\s+\$\{([A-Za-z_][A-Za-z0-9_]*)\}$/i
const ENV_FALLBACK_SYNTAX = /\$\{[A-Za-z_][A-Za-z0-9_]*:[-=?+]/
const SENSITIVE_NAME_RE = /(?:^|[_-])(?:token|secret|password|passwd|pwd|api[_-]?key|access[_-]?key|private[_-]?key|client[_-]?secret|credential|credentials|auth|authorization|cookie|session|bearer|pat)(?:$|[_-]|[0-9])/i
const RAW_SECRET_VALUE_RE = /^(?:gh[pousr]_[A-Za-z0-9_]{16,}|github_pat_[A-Za-z0-9_]{16,}|glpat-[A-Za-z0-9_-]{12,}|sk-[A-Za-z0-9_-]{16,}|xox[baprs]-[A-Za-z0-9-]{12,}|eyJ[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{5,})/

function isSensitiveFieldName(name) {
  return SENSITIVE_NAME_RE.test(name) || /^(?:ak|sk)$/i.test(name)
}

function hasEmbeddedUrlCredentials(value) {
  return /^[a-z][a-z0-9+.-]*:\/\/[^/\s]*@/i.test(value)
}

function assertSafeMcpString(value, context, hint = "请使用纯 ${ENV_VAR} 占位符并在本机配置凭据") {
  if (/[\0\r\n]/.test(value)) throw new Error(`${context} 不得包含换行或空字符`)
  if (ENV_FALLBACK_SYNTAX.test(value)) {
    throw new Error(`${context} 不得在环境变量占位符中内联默认值；${hint}`)
  }
  if (RAW_SECRET_VALUE_RE.test(value.trim()) || /^Bearer\s+(?!\$\{[A-Za-z_][A-Za-z0-9_]*\}$)\S+/i.test(value.trim())) {
    throw new Error(`${context} 疑似硬编码明文凭据；${hint}`)
  }
  if (hasEmbeddedUrlCredentials(value.trim())) {
    throw new Error(`${context} 的 URL 不得内嵌用户名或凭据`)
  }
}

function validateMcpUrl(rawUrl, name) {
  const trimmed = typeof rawUrl === "string" ? rawUrl.trim() : ""
  if (!trimmed || /\s/.test(trimmed)) throw new Error(`MCP 服务 ${name} 的 url 无效`)
  assertSafeMcpString(trimmed, `MCP 服务 ${name} 的 url`)
  if (ENV_PLACEHOLDER_EXACT.test(trimmed)) return trimmed
  let parsed
  try {
    parsed = new URL(trimmed)
  } catch {
    throw new Error(`MCP 服务 ${name} 的 url 必须为有效的 http(s) 地址或 \${ENV_VAR} 占位符`)
  }
  if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
    throw new Error(`MCP 服务 ${name} 的 url 仅支持 http:// 或 https://`)
  }
  if (parsed.username || parsed.password) {
    throw new Error(`MCP 服务 ${name} 的 url 不得包含个人凭据`)
  }
  for (const [param, val] of parsed.searchParams.entries()) {
    if (isSensitiveFieldName(param) && !ENV_PLACEHOLDER_EXACT.test(val)) {
      throw new Error(`MCP 服务 ${name} 的 url 查询参数 ${param} 不得硬编码凭据，请改用请求头或 \${ENV_VAR}`)
    }
  }
  return trimmed
}

function validateMcpArgs(args, name) {
  if (!Array.isArray(args) || args.some(item => typeof item !== "string")) {
    throw new Error(`MCP 服务 ${name} 的 args 必须为字符串数组`)
  }
  const hint = "请通过连接器支持的 env 传入凭据，不要使用 args 传密钥"
  for (let i = 0; i < args.length; i++) {
    const arg = args[i]
    assertSafeMcpString(arg, `MCP 服务 ${name} 的 args[${i}]`, hint)
    const eqMatch = arg.match(/^--([A-Za-z0-9_-]+)=(.*)$/)
    if (eqMatch && isSensitiveFieldName(eqMatch[1]) && !ENV_PLACEHOLDER_EXACT.test(eqMatch[2])) {
      throw new Error(`MCP 服务 ${name} 的参数 --${eqMatch[1]} 不得硬编码凭据；${hint}`)
    }
    if ((arg === "-e" || arg === "--env") && typeof args[i + 1] === "string") {
      const envPair = args[i + 1].match(/^([A-Za-z_][A-Za-z0-9_]*)=(.*)$/)
      if (envPair && isSensitiveFieldName(envPair[1]) && !ENV_PLACEHOLDER_EXACT.test(envPair[2])) {
        throw new Error(`MCP 服务 ${name} 的环境变量参数 ${envPair[1]} 不得硬编码凭据；${hint}`)
      }
    }
    const flagMatch = arg.match(/^--([A-Za-z0-9_-]+)$/)
    if (flagMatch && isSensitiveFieldName(flagMatch[1]) && typeof args[i + 1] === "string" && !args[i + 1].startsWith("-") && !ENV_PLACEHOLDER_EXACT.test(args[i + 1])) {
      throw new Error(`MCP 服务 ${name} 的参数 ${arg} 不得硬编码凭据；${hint}`)
    }
  }
  return [...args]
}

export function validateMcpConfig(config) {
  fields(config, ["$schema", "mcpServers"], ".mcp.json")
  if (config.$schema !== undefined && typeof config.$schema !== "string") {
    throw new Error(".mcp.json 的 $schema 必须为字符串")
  }
  if (!config.mcpServers || typeof config.mcpServers !== "object" || Array.isArray(config.mcpServers)) {
    throw new Error(".mcp.json 的 mcpServers 必须为对象")
  }
  const normalizedServers = {}
  for (const [name, spec] of Object.entries(config.mcpServers)) {
    if (!/^[a-zA-Z0-9_-]+$/.test(name)) {
      throw new Error(`MCP 服务名称 "${name}" 无效（仅允许字母、数字、下划线与连字符）`)
    }
    fields(spec, ["type", "command", "args", "env", "cwd", "url", "headers", "disabled"], `MCP 服务 ${name}`)
    if (spec.type !== undefined && !["stdio", "http", "sse"].includes(spec.type)) {
      throw new Error(`MCP 服务 ${name} 的 type 仅支持 stdio、http 或 sse`)
    }
    if (spec.disabled !== undefined && typeof spec.disabled !== "boolean") {
      throw new Error(`MCP 服务 ${name} 的 disabled 必须为布尔值`)
    }
    const hasCommand = spec.command !== undefined
    const hasUrl = spec.url !== undefined
    if (hasCommand === hasUrl) {
      throw new Error(`MCP 服务 ${name} 必须且只能配置 command（stdio）或 url（http/sse）之一`)
    }
    const out = {}
    if (spec.type !== undefined) out.type = spec.type
    if (hasCommand) {
      if (spec.type && spec.type !== "stdio") throw new Error(`MCP 服务 ${name} 配置了 command，type 不能为 ${spec.type}`)
      if (spec.headers !== undefined) throw new Error(`MCP 服务 ${name} 为 stdio 模式，不支持 headers 字段`)
      if (!nonempty(spec.command)) throw new Error(`MCP 服务 ${name} 的 command 不能为空`)
      assertSafeMcpString(spec.command, `MCP 服务 ${name} 的 command`)
      out.command = spec.command.trim()
      if (spec.args !== undefined) out.args = validateMcpArgs(spec.args, name)
      if (spec.cwd !== undefined) {
        if (!nonempty(spec.cwd)) throw new Error(`MCP 服务 ${name} 的 cwd 不能为空字符串`)
        assertSafeMcpString(spec.cwd, `MCP 服务 ${name} 的 cwd`)
        out.cwd = spec.cwd.trim()
      }
      if (spec.env !== undefined) {
        if (!spec.env || typeof spec.env !== "object" || Array.isArray(spec.env)) {
          throw new Error(`MCP 服务 ${name} 的 env 必须为键值对象`)
        }
        const envOut = {}
        for (const [envKey, envVal] of Object.entries(spec.env)) {
          if (!/^[A-Za-z_][A-Za-z0-9_]*$/.test(envKey)) {
            throw new Error(`MCP 服务 ${name} 的环境变量名 "${envKey}" 无效`)
          }
          if (typeof envVal !== "string") {
            throw new Error(`MCP 服务 ${name} 的 env.${envKey} 必须为字符串`)
          }
          assertSafeMcpString(envVal, `MCP 服务 ${name} 的 env.${envKey}`)
          const placeholder = envVal.match(ENV_PLACEHOLDER_EXACT)
          if (placeholder) {
            if (placeholder[1] !== envKey) {
              throw new Error(`MCP 服务 ${name} 的 env.${envKey} 请使用同名环境变量占位符 "\${${envKey}}"，以便 Claude 与 Codex 多端零明文透传`)
            }
          } else if (isSensitiveFieldName(envKey) || /\$\{/.test(envVal)) {
            throw new Error(`MCP 服务 ${name} 的敏感环境变量 env.${envKey} 严禁硬编码明文，必须写成 "\${${envKey}}"`)
          }
          envOut[envKey] = envVal
        }
        out.env = envOut
      }
    } else {
      if (spec.type === "stdio") throw new Error(`MCP 服务 ${name} 配置了 url，type 不能为 stdio`)
      if (spec.args !== undefined || spec.env !== undefined || spec.cwd !== undefined) {
        throw new Error(`MCP 服务 ${name} 为远程 URL 模式，不支持 args / env / cwd 字段`)
      }
      out.url = validateMcpUrl(spec.url, name)
      if (spec.headers !== undefined) {
        if (!spec.headers || typeof spec.headers !== "object" || Array.isArray(spec.headers)) {
          throw new Error(`MCP 服务 ${name} 的 headers 必须为键值对象`)
        }
        const headersOut = {}
        for (const [hKey, hVal] of Object.entries(spec.headers)) {
          if (!nonempty(hKey) || /[\s\0:]/.test(hKey)) {
            throw new Error(`MCP 服务 ${name} 的请求头名称 "${hKey}" 无效`)
          }
          if (typeof hVal !== "string") {
            throw new Error(`MCP 服务 ${name} 的 headers.${hKey} 必须为字符串`)
          }
          assertSafeMcpString(hVal, `MCP 服务 ${name} 的 headers.${hKey}`)
          const trimmedVal = hVal.trim()
          if (/^authorization$/i.test(hKey)) {
            if (!ENV_PLACEHOLDER_BEARER.test(trimmedVal) && !ENV_PLACEHOLDER_EXACT.test(trimmedVal)) {
              throw new Error(`MCP 服务 ${name} 的 headers.${hKey} 必须使用 "Bearer \${ENV_VAR}" 或 "\${ENV_VAR}" 占位符`)
            }
          } else if (isSensitiveFieldName(hKey) || /\$\{/.test(trimmedVal)) {
            if (!ENV_PLACEHOLDER_EXACT.test(trimmedVal)) {
              throw new Error(`MCP 服务 ${name} 的 headers.${hKey} 必须使用纯 "\${ENV_VAR}" 环境变量占位符`)
            }
          }
          headersOut[hKey] = trimmedVal
        }
        out.headers = headersOut
      }
    }
    if (spec.disabled !== undefined) out.disabled = spec.disabled
    normalizedServers[name] = out
  }
  return {
    ...(config.$schema ? { $schema: config.$schema } : {}),
    mcpServers: normalizedServers,
  }
}

export function renderCodexMcpBlock(mcpConfig, options = {}) {
  const validated = validateMcpConfig(mcpConfig)
  const skipNames = options.skipNames instanceof Set ? options.skipNames : new Set()
  const resolveCwd = typeof options.resolveCwd === "function" ? options.resolveCwd : value => value
  const sections = []

  for (const [name, spec] of Object.entries(validated.mcpServers)) {
    if (spec.disabled || skipNames.has(name)) continue
    if (spec.type === "sse") {
      options.warn?.(`MCP 服务 ${name} 使用 SSE，未同步到 Codex；如需同步，请选择连接器支持的 HTTP 或 stdio 配置。`)
      continue
    }
    const lines = [`[mcp_servers.${name}]`]
    if (spec.command !== undefined) {
      lines.push(`command = ${JSON.stringify(spec.command)}`)
      if (spec.args?.length) {
        if (spec.args.some(arg => /\$\{[A-Za-z_][A-Za-z0-9_]*\}/.test(arg))) {
          options.warn?.(`MCP 服务 ${name} 的 args 含环境变量占位符，桥接会原样写入，不负责展开；请通过连接器支持的 env 传入凭据。`)
        }
        lines.push(`args = [${spec.args.map(arg => JSON.stringify(arg)).join(", ")}]`)
      }
      if (spec.cwd) {
        const resolved = spec.cwd.includes("${") ? spec.cwd : resolveCwd(spec.cwd)
        lines.push(`cwd = ${JSON.stringify(resolved)}`)
      }
      const passthroughVars = []
      const staticEnv = []
      for (const [envKey, envVal] of Object.entries(spec.env || {})) {
        const placeholder = envVal.match(ENV_PLACEHOLDER_EXACT)
        if (placeholder) passthroughVars.push(placeholder[1])
        else staticEnv.push([envKey, envVal])
      }
      if (passthroughVars.length) {
        lines.push(`env_vars = [${passthroughVars.map(v => JSON.stringify(v)).join(", ")}]`)
      }
      if (staticEnv.length) {
        lines.push("")
        lines.push(`[mcp_servers.${name}.env]`)
        for (const [envKey, envVal] of staticEnv) {
          lines.push(`${envKey} = ${JSON.stringify(envVal)}`)
        }
      }
    } else if (spec.url !== undefined) {
      if (ENV_PLACEHOLDER_EXACT.test(spec.url)) continue
      lines.push(`url = ${JSON.stringify(spec.url)}`)
      let bearerEnv = null
      const envHeaders = []
      const staticHeaders = []
      for (const [hKey, hVal] of Object.entries(spec.headers || {})) {
        const bearerMatch = /^authorization$/i.test(hKey) ? hVal.match(ENV_PLACEHOLDER_BEARER) : null
        if (bearerMatch) {
          bearerEnv = bearerMatch[1]
          continue
        }
        const exactMatch = hVal.match(ENV_PLACEHOLDER_EXACT)
        if (exactMatch) envHeaders.push([hKey, exactMatch[1]])
        else staticHeaders.push([hKey, hVal])
      }
      if (bearerEnv) lines.push(`bearer_token_env_var = ${JSON.stringify(bearerEnv)}`)
      if (staticHeaders.length) {
        lines.push(`http_headers = { ${staticHeaders.map(([k, v]) => `${JSON.stringify(k)} = ${JSON.stringify(v)}`).join(", ")} }`)
      }
      if (envHeaders.length) {
        lines.push(`env_http_headers = { ${envHeaders.map(([k, v]) => `${JSON.stringify(k)} = ${JSON.stringify(v)}`).join(", ")} }`)
      }
    }
    sections.push(lines.join("\n"))
  }

  if (!sections.length) return ""
  return [CODEX_MCP_BEGIN, sections.join("\n\n"), CODEX_MCP_END].join("\n")
}

export function sanitizeGitRemoteUrl(rawUrl) {
  if (typeof rawUrl !== "string") return null
  const trimmed = rawUrl.trim()
  if (!trimmed || /[\s\0]/.test(trimmed) || trimmed.startsWith("-")) return null
  if (/^(?:https?|ssh|git):\/\//i.test(trimmed)) {
    try {
      const parsed = new URL(trimmed)
      parsed.username = ""
      parsed.password = ""
      for (const key of [...parsed.searchParams.keys()]) {
        if (isSensitiveFieldName(key)) parsed.searchParams.delete(key)
      }
      return parsed.toString().replace(/\/+$/, "")
    } catch {
      return null
    }
  }
  const scpMatch = trimmed.match(/^([^@/:]+)(?::[^@/]*)?@([A-Za-z0-9._-]+):([A-Za-z0-9._/-]+)$/)
  if (scpMatch) {
    return `${scpMatch[1]}@${scpMatch[2]}:${scpMatch[3].replace(/\/+$/, "")}`
  }
  return null
}
