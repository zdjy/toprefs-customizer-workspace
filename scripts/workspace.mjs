import { spawnSync } from 'node:child_process'
import { constants } from 'node:fs'
import { copyFile, lstat, mkdir, readFile, realpath, rmdir, stat, symlink, unlink, writeFile } from 'node:fs/promises'
import { homedir } from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const root = fileURLToPath(new URL('../', import.meta.url))
import { roleDefinitions as roles, validateConfig } from '../harness/config.mjs'
export { validateConfig } from '../harness/config.mjs'

const CODEX_MANAGED_BEGIN = '# BEGIN ai-workspace managed writable_roots'
const CODEX_MANAGED_END = '# END ai-workspace managed writable_roots'
const AGENTS_PROJECTS_BEGIN = '<!-- BEGIN ai-workspace managed projects -->'
const AGENTS_PROJECTS_END = '<!-- END ai-workspace managed projects -->'

export function resolveProjectPath(value, workspaceRoot = root, userHome = homedir()) {
  if (value === '~') return userHome
  if (/^~[\\/]/.test(value)) return path.resolve(userHome, value.slice(2))
  return path.resolve(workspaceRoot, value)
}

async function canonicalizeTarget(targetPath) {
  const parts = []
  let current = path.resolve(targetPath)
  while (true) {
    try { return path.join(await realpath(current), ...parts.reverse()) }
    catch (error) {
      if (error.code !== 'ENOENT') throw error
      const parent = path.dirname(current)
      if (parent === current) return path.resolve(targetPath)
      parts.push(path.basename(current))
      current = parent
    }
  }
}

function isOutsideWorkspace(canonicalRoot, canonicalTarget) {
  const relative = path.relative(canonicalRoot, canonicalTarget)
  return Boolean(relative && (relative.startsWith(`..${path.sep}`) || relative === '..' || path.isAbsolute(relative)))
}

function assertOutsideWorkspace(canonicalRoot, canonicalTarget, id) {
  if (!isOutsideWorkspace(canonicalRoot, canonicalTarget)) {
    throw new Error(`项目 ${id} 位于 workspace 内部，请引用独立的业务工程目录`)
  }
}

export async function checkPaths(config, workspaceRoot = root) {
  validateConfig(config)
  const canonicalRoot = await realpath(workspaceRoot)
  const seen = new Set()
  for (const project of config.projects) {
    let target
    try {
      target = await realpath(resolveProjectPath(project.path, workspaceRoot))
      if (!(await stat(target)).isDirectory()) throw new Error('不是目录')
    } catch { throw new Error(`项目 ${project.id} 的路径不存在、不可访问或不是目录，请检查本地配置`) }
    assertOutsideWorkspace(canonicalRoot, target, project.id)
    if (seen.has(target)) throw new Error(`项目 ${project.id} 与其他项目指向同一目录`)
    seen.add(target)
  }
}

export async function ensureAgentLinks(workspaceRoot = root) {
  const skillsSource = path.join(workspaceRoot, '.agents/skills')
  try {
    if (!(await stat(skillsSource)).isDirectory()) return false
  } catch (error) {
    if (error.code === 'ENOENT') return false
    throw error
  }
  const linkPath = path.join(workspaceRoot, '.claude/skills')
  try {
    await lstat(linkPath)
    return false
  } catch (error) {
    if (error.code !== 'ENOENT') throw error
  }
  await mkdir(path.join(workspaceRoot, '.claude'), { recursive: true })
  if (process.platform === 'win32') await symlink(path.resolve(skillsSource), linkPath, 'junction')
  else await symlink('../.agents/skills', linkPath, 'dir')
  return true
}

export async function findMainWorktree(workspaceRoot = root) {
  const result = spawnSync('git', ['worktree', 'list', '--porcelain'], { cwd: workspaceRoot, encoding: 'utf8' })
  if (result.status !== 0) return null
  const first = (result.stdout || '').split('\n').find(line => line.startsWith('worktree '))
  if (!first) return null
  const mainDir = first.slice('worktree '.length).trim()
  try {
    const [canonicalMain, canonicalCurrent] = await Promise.all([realpath(mainDir), realpath(workspaceRoot)])
    return canonicalMain !== canonicalCurrent ? canonicalMain : null
  } catch { return null }
}

export async function loadInheritedConfig(workspaceRoot = root) {
  const mainWorktree = await findMainWorktree(workspaceRoot)
  if (!mainWorktree) return null
  try {
    const parsed = validateConfig(JSON.parse(await readFile(path.join(mainWorktree, 'code/projects.local.json'), 'utf8')))
    return {
      mainWorktree,
      config: {
        ...parsed,
        projects: parsed.projects.map(project => ({ ...project, path: resolveProjectPath(project.path, mainWorktree) })),
      },
    }
  } catch (error) {
    if (error.code === 'ENOENT') return null
    throw error
  }
}

async function ensureGitLocalExclude(repoDir, pattern) {
  const res = spawnSync('git', ['rev-parse', '--git-common-dir'], { cwd: repoDir, encoding: 'utf8' })
  if (res.status !== 0) return
  const commonDir = path.resolve(repoDir, res.stdout.trim())
  const excludeFile = path.join(commonDir, 'info/exclude')
  await mkdir(path.dirname(excludeFile), { recursive: true })
  const existing = await readFile(excludeFile, 'utf8').catch(() => '')
  if (!existing.split(/\r?\n/).includes(pattern)) {
    await writeFile(excludeFile, existing + (existing && !existing.endsWith('\n') ? '\n' : '') + pattern + '\n')
  }
}

async function loadEffectiveExternalProjects(workspaceRoot = root) {
  let config
  try {
    config = validateConfig(JSON.parse(await readFile(path.join(workspaceRoot, 'code/projects.local.json'), 'utf8')))
  } catch (error) {
    if (error.code === 'ENOENT') {
      const inherited = await loadInheritedConfig(workspaceRoot).catch(() => null)
      if (!inherited) return null
      config = inherited.config
    } else return null
  }
  const canonicalRoot = await realpath(workspaceRoot).catch(() => path.resolve(workspaceRoot))
  const externalProjects = []
  const seen = new Set()
  for (const project of config.projects) {
    const canonicalPath = await canonicalizeTarget(resolveProjectPath(project.path, workspaceRoot))
    if (!isOutsideWorkspace(canonicalRoot, canonicalPath) || seen.has(canonicalPath)) continue
    seen.add(canonicalPath)
    externalProjects.push({ id: project.id, name: project.name, canonicalPath })
  }
  return { config, canonicalRoot, externalProjects, dirs: externalProjects.map(item => item.canonicalPath) }
}

export async function syncClaudeLocalSettings(workspaceRoot = root) {
  const loaded = await loadEffectiveExternalProjects(workspaceRoot)
  if (!loaded) return false
  const { dirs } = loaded
  const claudeDir = path.join(workspaceRoot, '.claude')
  const settingsPath = path.join(claudeDir, 'settings.local.json')
  const dirInfo = await lstat(claudeDir).catch(err => { if (err.code === 'ENOENT') return null; throw err })
  if (dirInfo?.isSymbolicLink()) return false
  const fileInfo = await lstat(settingsPath).catch(err => { if (err.code === 'ENOENT') return null; throw err })
  if (fileInfo?.isSymbolicLink()) return false

  let existingRaw = null
  let existingObj = {}
  if (fileInfo) {
    existingRaw = await readFile(settingsPath, 'utf8')
    try {
      const parsed = JSON.parse(existingRaw)
      if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return false
      existingObj = parsed
    } catch { return false }
  } else if (!dirs.length) {
    return false
  }

  const nextPermissions = (existingObj.permissions && typeof existingObj.permissions === 'object' && !Array.isArray(existingObj.permissions))
    ? { ...existingObj.permissions }
    : {}
  if (dirs.length) nextPermissions.additionalDirectories = dirs
  else delete nextPermissions.additionalDirectories

  const nextObj = { ...existingObj }
  if (Object.keys(nextPermissions).length) nextObj.permissions = nextPermissions
  else delete nextObj.permissions

  if (!Object.keys(nextObj).length) {
    if (fileInfo) await unlink(settingsPath).catch(err => { if (err.code !== 'ENOENT') throw err })
    return false
  }
  const serialized = JSON.stringify(nextObj, null, 2) + '\n'
  if (serialized === existingRaw) return false
  await mkdir(claudeDir, { recursive: true })
  await ensureGitLocalExclude(workspaceRoot, '/.claude/settings.local.json')
  await writeFile(settingsPath, serialized)
  return true
}

export async function syncCodexLocalConfig(workspaceRoot = root) {
  const loaded = await loadEffectiveExternalProjects(workspaceRoot)
  if (!loaded) return false
  const { dirs } = loaded
  const codexDir = path.join(workspaceRoot, '.codex')
  const configPath = path.join(codexDir, 'config.toml')
  const dirInfo = await lstat(codexDir).catch(err => { if (err.code === 'ENOENT') return null; throw err })
  if (dirInfo?.isSymbolicLink()) return false
  const fileInfo = await lstat(configPath).catch(err => { if (err.code === 'ENOENT') return null; throw err })
  if (fileInfo?.isSymbolicLink()) return false

  const block = dirs.length
    ? [
      CODEX_MANAGED_BEGIN,
      '[sandbox_workspace_write]',
      'writable_roots = [',
      ...dirs.map((dir, index) => `  ${JSON.stringify(dir)}${index + 1 < dirs.length ? ',' : ''}`),
      ']',
      CODEX_MANAGED_END,
    ].join('\n')
    : ''

  if (!fileInfo) {
    if (!dirs.length) return false
    await mkdir(codexDir, { recursive: true })
    await ensureGitLocalExclude(workspaceRoot, '/.codex/config.toml')
    await writeFile(configPath, block + '\n')
    return true
  }

  const existingRaw = await readFile(configPath, 'utf8')
  const startIdx = existingRaw.indexOf(CODEX_MANAGED_BEGIN)
  const endIdx = startIdx === -1 ? -1 : existingRaw.indexOf(CODEX_MANAGED_END, startIdx + CODEX_MANAGED_BEGIN.length)

  let nextRaw
  if (startIdx !== -1 && endIdx !== -1) {
    const prefix = existingRaw.slice(0, startIdx)
    const suffix = existingRaw.slice(endIdx + CODEX_MANAGED_END.length)
    if (dirs.length) {
      nextRaw = prefix + block + (suffix || '\n')
      if (!nextRaw.endsWith('\n')) nextRaw += '\n'
    } else {
      const combined = [prefix.replace(/\s+$/, ''), suffix.replace(/^\s+/, '')].filter(Boolean).join('\n\n')
      if (!combined) {
        await unlink(configPath).catch(err => { if (err.code !== 'ENOENT') throw err })
        await rmdir(codexDir).catch(() => {})
        return false
      }
      nextRaw = combined + '\n'
    }
  } else {
    if (/^\s*\[sandbox_workspace_write(?:\.|\])/m.test(existingRaw)) return false
    if (!dirs.length) return false
    const trimmed = existingRaw.replace(/\s+$/, '')
    nextRaw = (trimmed ? trimmed + '\n\n' : '') + block + '\n'
  }

  if (nextRaw === existingRaw) return false
  await mkdir(codexDir, { recursive: true })
  await ensureGitLocalExclude(workspaceRoot, '/.codex/config.toml')
  await writeFile(configPath, nextRaw)
  return true
}

export async function syncCodeWorkspaceFile(workspaceRoot = root) {
  const loaded = await loadEffectiveExternalProjects(workspaceRoot)
  if (!loaded) return false
  const { config, canonicalRoot, externalProjects } = loaded
  const wsPath = path.join(workspaceRoot, 'workspace.code-workspace')
  const fileInfo = await lstat(wsPath).catch(err => { if (err.code === 'ENOENT') return null; throw err })
  if (fileInfo?.isSymbolicLink()) return false

  let existingRaw = null
  let existingObj = {}
  if (fileInfo) {
    existingRaw = await readFile(wsPath, 'utf8')
    try {
      const parsed = JSON.parse(existingRaw)
      if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return false
      existingObj = parsed
    } catch { return false }
  } else if (!externalProjects.length) {
    return false
  }

  const wsLabel = `${config.workspace?.name || path.basename(canonicalRoot)}（知识空间）`
  const { folders: _prevFolders, ...rest } = existingObj
  if (!externalProjects.length) {
    if (!Object.keys(rest).length) {
      if (fileInfo) await unlink(wsPath).catch(err => { if (err.code !== 'ENOENT') throw err })
      return false
    }
    const serializedOnlyWs = JSON.stringify({ folders: [{ name: wsLabel, path: '.' }], ...rest }, null, 2) + '\n'
    if (serializedOnlyWs === existingRaw) return false
    await ensureGitLocalExclude(workspaceRoot, '/workspace.code-workspace')
    await writeFile(wsPath, serializedOnlyWs)
    return true
  }

  const folders = [
    { name: wsLabel, path: '.' },
    ...externalProjects.map(project => ({
      name: project.name === project.id ? project.name : `${project.name} (${project.id})`,
      path: project.canonicalPath,
    })),
  ]
  const serialized = JSON.stringify({ folders, ...rest }, null, 2) + '\n'
  if (serialized === existingRaw) return false
  await ensureGitLocalExclude(workspaceRoot, '/workspace.code-workspace')
  await writeFile(wsPath, serialized)
  return true
}

export async function syncLocalWorkspaceFiles(workspaceRoot = root) {
  const claude = await syncClaudeLocalSettings(workspaceRoot)
  const codex = await syncCodexLocalConfig(workspaceRoot)
  const codeWorkspace = await syncCodeWorkspaceFile(workspaceRoot)
  return { claude, codex, codeWorkspace }
}

function computeChildEntryLink(workspaceRoot, exampleProject, canonicalRoot, canonicalTarget) {
  let rel
  if (exampleProject?.path && !path.isAbsolute(exampleProject.path) && !/^~(?:[\\/]|$)/.test(exampleProject.path)) {
    const standardTarget = resolveProjectPath(exampleProject.path, workspaceRoot)
    rel = path.relative(standardTarget, path.join(workspaceRoot, 'AGENTS.md')).split(path.sep).join('/')
  } else {
    rel = path.relative(canonicalTarget, path.join(canonicalRoot, 'AGENTS.md')).split(path.sep).join('/')
  }
  return rel.startsWith('.') ? rel : `./${rel}`
}

export async function ensureChildAgentEntry(targetDir, workspaceRoot = root, project = {}, exampleProject = null, io = console) {
  const canonicalRoot = await realpath(workspaceRoot).catch(() => path.resolve(workspaceRoot))
  const canonicalTarget = await canonicalizeTarget(targetDir)
  if (!isOutsideWorkspace(canonicalRoot, canonicalTarget)) return false
  const entryLink = computeChildEntryLink(workspaceRoot, exampleProject, canonicalRoot, canonicalTarget)
  const agentsPath = path.join(targetDir, 'AGENTS.md')
  const existingInfo = await lstat(agentsPath).catch(err => { if (err.code === 'ENOENT') return null; throw err })
  if (existingInfo) {
    if (existingInfo.isFile() && !existingInfo.isSymbolicLink()) {
      const content = await readFile(agentsPath, 'utf8').catch(() => '')
      if (!/AGENTS\.md/.test(content)) {
        io.log(`提示：业务工程 ${project.id || path.basename(targetDir)} 已有根 AGENTS.md（未覆盖），请确认顶部包含指向 ${entryLink} 的回指链接。`)
      }
    }
    return false
  }
  const body = [
    '# 项目 Agent 入口',
    '',
    `开始任何 AI 任务前，先读取 [workspace 工作规则](${entryLink})，再按其中指引读取集中工程规则和当前权威知识。`,
    '',
    '设计、架构和工程契约变更必须在同一次任务中同步沉淀到知识空间并完成验证；只改源码或 README 不算完成。默认路径失效时先只读定位正确空间，不跳过集中规则。',
    '',
    '## 本仓速查（按需保留）',
    '',
    '- 目录分工、启动命令、类型检查与单测命令等**仅属本仓**的说明可写在此处；若本仓已有独立的单仓领域规范（如特定制作/生成细则），保留在本节下方即可，不复制跨仓通用规范或技术设计副本。',
    '',
  ].join('\n')
  await writeFile(agentsPath, body, { flag: 'wx' })
  const claudePath = path.join(targetDir, 'CLAUDE.md')
  await writeFile(claudePath, '@AGENTS.md\n', { flag: 'wx' }).catch(err => { if (err.code !== 'EEXIST') throw err })
  io.log(`已为业务工程 ${project.id || path.basename(targetDir)} 自动生成根 AGENTS.md 与 CLAUDE.md 回指入口（请核对后在业务仓提交）。`)
  return true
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
      '- 共享业务工程速览（真源为 `code/projects.example.json`，勿手改本块；新增工程写该文件后跑 `npm run workspace:clone` 同步，仅改备注跑 `npm run workspace:init`；本机覆盖见 `code/projects.local.json`）：暂未登记共享业务工程。',
      AGENTS_PROJECTS_END,
    ].join('\n')
  }
  return [
    AGENTS_PROJECTS_BEGIN,
    '- 共享业务工程速览（真源为 `code/projects.example.json`，勿手改本块；新增工程或本机缺失目录跑 `npm run workspace:clone` 同步，仅改备注跑 `npm run workspace:init`；本机覆盖见 `code/projects.local.json`）：',
    ...validated.projects.map(formatManagedProjectLine),
    AGENTS_PROJECTS_END,
  ].join('\n')
}

export async function syncAgentsProjectsBlock(workspaceRoot = root) {
  const examplePath = path.join(workspaceRoot, 'code/projects.example.json')
  const agentsPath = path.join(workspaceRoot, 'AGENTS.md')
  let exampleRaw
  try { exampleRaw = await readFile(examplePath, 'utf8') }
  catch (error) { if (error.code === 'ENOENT') return false; throw error }
  const agentsInfo = await lstat(agentsPath).catch(error => { if (error.code === 'ENOENT') return null; throw error })
  if (!agentsInfo || !agentsInfo.isFile() || agentsInfo.isSymbolicLink()) return false
  const raw = await readFile(agentsPath, 'utf8')
  const startIdx = raw.indexOf(AGENTS_PROJECTS_BEGIN)
  if (startIdx === -1) return false
  const endIdx = raw.indexOf(AGENTS_PROJECTS_END, startIdx + AGENTS_PROJECTS_BEGIN.length)
  if (endIdx === -1) return false
  const exampleConfig = validateConfig(JSON.parse(exampleRaw))
  const block = renderAgentsProjectsBlock(exampleConfig)
  const nextRaw = raw.slice(0, startIdx) + block + raw.slice(endIdx + AGENTS_PROJECTS_END.length)
  if (nextRaw === raw) return false
  await writeFile(agentsPath, nextRaw)
  return true
}

export async function checkAgentsProjectsBlock(workspaceRoot = root, preloadedConfig = null) {
  const agentsPath = path.join(workspaceRoot, 'AGENTS.md')
  const agentsInfo = await lstat(agentsPath).catch(error => { if (error.code === 'ENOENT') return null; throw error })
  if (!agentsInfo || !agentsInfo.isFile() || agentsInfo.isSymbolicLink()) return false
  const raw = await readFile(agentsPath, 'utf8')
  const hasBegin = raw.includes(AGENTS_PROJECTS_BEGIN)
  const hasEnd = raw.includes(AGENTS_PROJECTS_END)
  if (!hasBegin && !hasEnd) return false
  const startIdx = raw.indexOf(AGENTS_PROJECTS_BEGIN)
  const endIdx = startIdx === -1 ? -1 : raw.indexOf(AGENTS_PROJECTS_END, startIdx + AGENTS_PROJECTS_BEGIN.length)
  if (startIdx === -1 || endIdx === -1) {
    throw new Error('AGENTS.md 中的 managed projects 受管标记不完整或顺序错误')
  }
  const exampleConfig = preloadedConfig ?? validateConfig(JSON.parse(await readFile(path.join(workspaceRoot, 'code/projects.example.json'), 'utf8')))
  const actual = raw.slice(startIdx, endIdx + AGENTS_PROJECTS_END.length)
  const expected = renderAgentsProjectsBlock(exampleConfig)
  if (actual !== expected) {
    throw new Error('AGENTS.md 中的共享业务工程速览与 code/projects.example.json 不一致，请运行 npm run workspace:init 同步')
  }
  return true
}

export async function initConfig(workspaceRoot = root) {
  await ensureAgentLinks(workspaceRoot)
  await syncAgentsProjectsBlock(workspaceRoot)
  const localPath = path.join(workspaceRoot, 'code/projects.local.json')
  const inherited = await loadInheritedConfig(workspaceRoot)
  let created = false
  if (inherited) {
    try {
      await writeFile(localPath, JSON.stringify(inherited.config, null, 2) + '\n', { flag: 'wx' })
      created = true
    } catch (error) { if (error.code !== 'EEXIST') throw error }
  } else {
    try {
      await copyFile(path.join(workspaceRoot, 'code/projects.example.json'), localPath, constants.COPYFILE_EXCL)
      created = true
    } catch (error) { if (error.code !== 'EEXIST') throw error }
  }
  await syncLocalWorkspaceFiles(workspaceRoot)
  return created
}

function parseProjectFilter(filterRaw, knownIds) {
  if (filterRaw == null || filterRaw === '') return null
  const list = Array.isArray(filterRaw) ? filterRaw : String(filterRaw).split(',')
  const requested = [...new Set(list.map(item => String(item).trim()).filter(Boolean))]
  if (!requested.length) throw new Error('请指定至少一个工程 id（例如 --projects web,api）')
  for (const id of requested) {
    if (!knownIds.has(id)) throw new Error(`未知工程 id：${id}（可选：${[...knownIds].join(', ') || '无'}）`)
  }
  return new Set(requested)
}

export async function cloneProjects(workspaceRoot = root, io = console, options = {}) {
  await initConfig(workspaceRoot)
  const exampleConfig = validateConfig(JSON.parse(await readFile(path.join(workspaceRoot, 'code/projects.example.json'), 'utf8')))
  const localPath = path.join(workspaceRoot, 'code/projects.local.json')
  const localConfig = validateConfig(JSON.parse(await readFile(localPath, 'utf8')))
  const knownIds = new Set([...exampleConfig.projects.map(p => p.id), ...localConfig.projects.map(p => p.id)])
  const selected = parseProjectFilter(options.projects, knownIds)
  const exampleById = new Map(exampleConfig.projects.map(project => [project.id, project]))
  const existingIds = new Set(localConfig.projects.map(project => project.id))
  const existingPaths = new Set(localConfig.projects.map(project => resolveProjectPath(project.path, workspaceRoot)))
  const added = []
  for (const project of exampleConfig.projects) {
    if (selected && !selected.has(project.id)) continue
    if (existingIds.has(project.id)) continue
    const resolved = resolveProjectPath(project.path, workspaceRoot)
    if (existingPaths.has(resolved)) throw new Error(`项目 ${project.id} 的默认路径与本地已有项目冲突：${project.path}`)
    localConfig.projects.push({ ...project })
    existingIds.add(project.id)
    existingPaths.add(resolved)
    added.push(project.id)
  }
  if (added.length) {
    validateConfig(localConfig)
    await writeFile(localPath, JSON.stringify(localConfig, null, 2) + '\n')
    io.log(`已从 projects.example.json 增量同步新工程：${added.join('、')}`)
  }
  const canonicalRoot = await realpath(workspaceRoot)
  let cloned = 0, skipped = 0
  for (const project of localConfig.projects) {
    if (selected && !selected.has(project.id)) continue
    const target = resolveProjectPath(project.path, workspaceRoot)
    const canonicalTarget = await canonicalizeTarget(target)
    assertOutsideWorkspace(canonicalRoot, canonicalTarget, project.id)
    const exampleProject = exampleById.get(project.id) ?? null
    let exists = false
    try {
      if (!(await stat(target)).isDirectory()) throw new Error(`项目 ${project.id} 的目标路径已存在且不是目录：${target}`)
      exists = true
    } catch (error) {
      if (error.code !== 'ENOENT') throw error
    }
    if (exists) {
      skipped++
      io.log(`已存在，跳过克隆：${project.id} (${target})`)
    } else {
      const repo = project.repo ?? exampleProject?.repo
      const branch = project.defaultBranch ?? exampleProject?.defaultBranch
      if (!repo) {
        skipped++
        io.log(`跳过 ${project.id}：本地目录不存在且未配置 repo 地址`)
        continue
      }
      const args = ['clone', ...(branch ? ['--branch', branch] : []), '--', repo, target]
      const res = spawnSync('git', args, { encoding: 'utf8' })
      if (res.status !== 0) throw new Error(`克隆项目 ${project.id} 失败：${(res.stderr || res.stdout || '').trim()}`)
      cloned++
      io.log(`已克隆 ${project.id} -> ${target}`)
      const note = project.note ?? exampleProject?.note
      if (note) io.log(`  备注：${note}`)
    }
    await ensureChildAgentEntry(target, workspaceRoot, project, exampleProject, io)
  }
  await syncLocalWorkspaceFiles(workspaceRoot)
  return { added, cloned, skipped }
}

export async function selectRole(value, workspaceRoot = root) {
  const selected = [...new Set((Array.isArray(value) ? value : [value]).flatMap(item => (item || '').toUpperCase().split(',')).filter(Boolean))]
  if (!selected.length || selected.some(role => !Object.hasOwn(roles, role))) throw new Error('请选择一个或多个角色：' + Object.keys(roles).join(', '))
  await initConfig(workspaceRoot)
  const configPath = path.join(workspaceRoot, 'code/projects.local.json')
  const config = validateConfig(JSON.parse(await readFile(configPath, 'utf8')))
  config.roles = selected
  await writeFile(configPath, JSON.stringify(config, null, 2) + '\n')
  return selected
}

export async function startCommand(workspaceRoot = root, io = console) {
  const mainWorktree = await findMainWorktree(workspaceRoot)
  if (mainWorktree) {
    io.log(`当前为独立 Git Worktree（主工作树：${mainWorktree}），跳过 git pull --ff-only。`)
  } else {
    const pull = spawnSync('git', ['pull', '--ff-only'], { cwd: workspaceRoot, encoding: 'utf8' })
    if (pull.status === 0) io.log(`已同步远端：${(pull.stdout || '').trim() || '已是最新。'}`)
    else io.log(`提示：git pull --ff-only 未完成（${((pull.stderr || pull.stdout || '').trim().split('\n')[0])}）；离线或有本地提交时先处理再开工。`)
  }
  const status = spawnSync('git', ['status', '--porcelain'], { cwd: workspaceRoot, encoding: 'utf8' })
  const pending = ((status.stdout || '').trim().split('\n').filter(Boolean))
  if (status.status !== 0) io.log('提示：无法读取 git 状态（目录可能不是 Git 仓库）。')
  else if (pending.length) {
    io.log(`本地有 ${pending.length} 个未提交改动，先按主题提交或处理再开工（并发任务请使用独立 git worktree）：`)
    for (const line of pending) io.log(`  ${line}`)
  } else io.log('工作区干净，可以开工。')
  let name = '未配置', selectedRoles = '未选择'
  try {
    let config
    try { config = JSON.parse(await readFile(path.join(workspaceRoot, 'code/projects.local.json'), 'utf8')) }
    catch (error) {
      if (error.code === 'ENOENT') config = (await loadInheritedConfig(workspaceRoot))?.config
      else throw error
    }
    if (config) {
      name = config.workspace?.name || name
      const selected = Array.isArray(config.roles) ? config.roles : (config.role ? [config.role] : [])
      selectedRoles = selected.length ? selected.join('、') : selectedRoles
    }
  } catch { /* 未初始化时保留默认提示 */ }
  io.log(`空间：${name}；角色：${selectedRoles}。多人协作开工先同步（本命令）；Agent 先读 AGENTS.md 再动手。`)
}

function parseCliArgs(argv) {
  const flags = new Set()
  let projects = null
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i]
    if (arg === '--projects' || arg === '-p') { projects = argv[++i] ?? ''; continue }
    if (arg.startsWith('--projects=')) { projects = arg.slice('--projects='.length); continue }
    flags.add(arg)
  }
  return { flags, projects }
}

async function main(command) {
  const { flags, projects } = parseCliArgs(process.argv.slice(3))
  if (command === 'start') {
    await startCommand()
    return
  }
  if (command === 'role') {
    const selected = await selectRole(process.argv.slice(3))
    console.log(`已选择 ${selected.join('、')}，可维护各角色目录的并集。`)
    return
  }
  if (command === 'clone' || (command === 'init' && flags.has('--clone'))) {
    const result = await cloneProjects(root, console, { projects })
    console.log(`仓库同步完成：新增克隆 ${result.cloned} 个，跳过 ${result.skipped} 个。`)
    return
  }
  if (command === 'init') {
    console.log(await initConfig() ? '已创建 code/projects.local.json，请填写本地业务项目路径（或运行 npm run workspace:clone 拉取已登记工程）。' : '本地配置已存在，保留原内容（已检查并补齐本地 Agent 技能链接与多端跨仓配置）。')
    return
  }
  if (!['check', 'check-template'].includes(command)) throw new Error('用法：node scripts/workspace.mjs init [--clone [--projects id1,id2]]|clone [--projects id1,id2]|start|check|check-template|role <角色...>')
  const template = command === 'check-template'
  let config, inheritedFrom = null
  try { config = JSON.parse(await readFile(path.join(root, `code/projects.${template ? 'example' : 'local'}.json`), 'utf8')) }
  catch (error) {
    if (error.code === 'ENOENT' && !template) {
      const inherited = await loadInheritedConfig(root)
      if (inherited) { config = inherited.config; inheritedFrom = inherited.mainWorktree }
      else throw new Error('缺少本地配置，请先运行 npm run workspace:init')
    } else throw new Error('配置文件无法读取或 JSON 格式无效')
  }
  validateConfig(config)
  if (template) {
    await checkAgentsProjectsBlock(root, config)
  } else {
    await checkPaths(config)
    await syncLocalWorkspaceFiles(root)
  }
  console.log(`${template ? '模板结构' : '本地项目配置'}检查通过${inheritedFrom ? '（继承自主工作树配置）' : ''}，共 ${config.projects.length} 个代码引用。${!config.projects.length ? '尚未关联业务工程。' : ''}`)
}
if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main(process.argv[2]).catch(error => { console.error(error.message); process.exitCode = 1 })
}
