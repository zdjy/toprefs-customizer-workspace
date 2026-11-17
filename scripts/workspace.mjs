import { spawnSync } from 'node:child_process'
import { constants } from 'node:fs'
import { copyFile, lstat, mkdir, readFile, realpath, stat, symlink, writeFile } from 'node:fs/promises'
import { homedir } from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const root = fileURLToPath(new URL('../', import.meta.url))
import { roleDefinitions as roles, validateConfig } from '../harness/config.mjs'
export { validateConfig } from '../harness/config.mjs'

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

function assertOutsideWorkspace(canonicalRoot, canonicalTarget, id) {
  const relative = path.relative(canonicalRoot, canonicalTarget)
  if (!relative || (!relative.startsWith(`..${path.sep}`) && relative !== '..' && !path.isAbsolute(relative))) {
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

export async function initConfig(workspaceRoot = root) {
  await ensureAgentLinks(workspaceRoot)
  const localPath = path.join(workspaceRoot, 'code/projects.local.json')
  const inherited = await loadInheritedConfig(workspaceRoot)
  if (inherited) {
    try {
      await writeFile(localPath, JSON.stringify(inherited.config, null, 2) + '\n', { flag: 'wx' })
      return true
    } catch (error) { if (error.code === 'EEXIST') return false; throw error }
  }
  try {
    await copyFile(path.join(workspaceRoot, 'code/projects.example.json'), localPath, constants.COPYFILE_EXCL)
    return true
  } catch (error) { if (error.code === 'EEXIST') return false; throw error }
}

export async function cloneProjects(workspaceRoot = root, io = console) {
  await initConfig(workspaceRoot)
  const exampleConfig = validateConfig(JSON.parse(await readFile(path.join(workspaceRoot, 'code/projects.example.json'), 'utf8')))
  const localPath = path.join(workspaceRoot, 'code/projects.local.json')
  const localConfig = validateConfig(JSON.parse(await readFile(localPath, 'utf8')))
  const exampleById = new Map(exampleConfig.projects.map(project => [project.id, project]))
  const existingIds = new Set(localConfig.projects.map(project => project.id))
  const existingPaths = new Set(localConfig.projects.map(project => resolveProjectPath(project.path, workspaceRoot)))
  const added = []
  for (const project of exampleConfig.projects) {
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
    const target = resolveProjectPath(project.path, workspaceRoot)
    const canonicalTarget = await canonicalizeTarget(target)
    assertOutsideWorkspace(canonicalRoot, canonicalTarget, project.id)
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
      const repo = project.repo ?? exampleById.get(project.id)?.repo
      const branch = project.defaultBranch ?? exampleById.get(project.id)?.defaultBranch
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
    }
    try { await stat(path.join(target, 'AGENTS.md')) }
    catch { io.log(`提示：业务工程 ${project.id} 缺少根 AGENTS.md，可参考 harness/templates/agent-entry.md 添加入口。`) }
  }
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

async function main(command) {
  const flags = new Set(process.argv.slice(3))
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
    const result = await cloneProjects()
    console.log(`仓库同步完成：新增克隆 ${result.cloned} 个，跳过 ${result.skipped} 个。`)
    return
  }
  if (command === 'init') {
    console.log(await initConfig() ? '已创建 code/projects.local.json，请填写本地业务项目路径（或运行 npm run workspace:clone 拉取已登记工程）。' : '本地配置已存在，保留原内容（已检查并补齐本地 Agent 技能链接）。')
    return
  }
  if (!['check', 'check-template'].includes(command)) throw new Error('用法：node scripts/workspace.mjs init [--clone]|clone|start|check|check-template|role <角色...>')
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
  if (!template) {
    await checkPaths(config)
  }
  console.log(`${template ? '模板结构' : '本地项目配置'}检查通过${inheritedFrom ? '（继承自主工作树配置）' : ''}，共 ${config.projects.length} 个代码引用。${!config.projects.length ? '尚未关联业务工程。' : ''}`)
}
if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main(process.argv[2]).catch(error => { console.error(error.message); process.exitCode = 1 })
}
