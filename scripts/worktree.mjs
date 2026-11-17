import { spawnSync } from 'node:child_process'
import { lstat, mkdir, readdir, readFile, realpath, rmdir, stat, symlink, unlink, writeFile } from 'node:fs/promises'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { ensureAgentLinks, findMainWorktree, initConfig, resolveProjectPath, syncLocalWorkspaceFiles, validateConfig } from './workspace.mjs'

const root = fileURLToPath(new URL('../', import.meta.url))
const SUITE_FILE = '.worktree-suite.json'

export function validateSlug(slug) {
  if (typeof slug !== 'string' || !/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(slug)) {
    throw new Error('任务标识必须为小写字母、数字和连字符（例如 export-modal）')
  }
  return slug
}

function deriveSlug(workspaceRoot) {
  const head = spawnSync('git', ['rev-parse', '--abbrev-ref', 'HEAD'], { cwd: workspaceRoot, encoding: 'utf8' })
  const branch = head.status === 0 ? head.stdout.trim() : ''
  const raw = (branch && branch !== 'HEAD' ? branch.replace(/^wt\//, '') : path.basename(workspaceRoot))
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
  return validateSlug(raw || 'wt-' + path.basename(path.dirname(workspaceRoot)).toLowerCase().replace(/[^a-z0-9]+/g, '-'))
}

async function readBaseConfig(mainRoot) {
  for (const name of ['code/projects.local.json', 'code/projects.example.json']) {
    try { return validateConfig(JSON.parse(await readFile(path.join(mainRoot, name), 'utf8'))) }
    catch (error) { if (error.code !== 'ENOENT') throw error }
  }
  throw new Error('未找到 code/projects.local.json 或 projects.example.json')
}

function selectProjectIds(projects, filterRaw) {
  if (!filterRaw) return new Set(projects.map(p => p.id))
  const requested = [...new Set(String(filterRaw).split(',').map(s => s.trim()).filter(Boolean))]
  const known = new Set(projects.map(p => p.id))
  for (const id of requested) {
    if (!known.has(id)) throw new Error(`未知工程 id：${id}（可选：${[...known].join(', ') || '无'}）`)
  }
  return new Set(requested)
}

async function listRegisteredWorktrees(repoRoot) {
  const res = spawnSync('git', ['worktree', 'list', '--porcelain'], { cwd: repoRoot, encoding: 'utf8' })
  if (res.status !== 0) throw new Error(`无法读取 Git worktree 列表：${repoRoot}`)
  const set = new Set()
  for (const line of (res.stdout || '').split('\n')) {
    if (!line.startsWith('worktree ')) continue
    try { set.add(await realpath(line.slice('worktree '.length).trim())) } catch { /* ignore */ }
  }
  return set
}

async function addOrReuseWorktree(repoRoot, targetDir, branch) {
  const registered = await listRegisteredWorktrees(repoRoot)
  let exists = false
  try {
    await lstat(targetDir)
    exists = true
  } catch (error) { if (error.code !== 'ENOENT') throw error }
  if (exists) {
    const canonical = await realpath(targetDir)
    if (!registered.has(canonical)) throw new Error(`目标路径已存在且不属于该仓库的 Git worktree：${targetDir}`)
    return canonical
  }
  await mkdir(path.dirname(targetDir), { recursive: true })
  const hasBranch = spawnSync('git', ['show-ref', '--verify', '--quiet', `refs/heads/${branch}`], { cwd: repoRoot }).status === 0
  const args = hasBranch ? ['worktree', 'add', '--', targetDir, branch] : ['worktree', 'add', '-b', branch, '--', targetDir]
  const res = spawnSync('git', args, { cwd: repoRoot, encoding: 'utf8' })
  if (res.status !== 0) throw new Error(`创建 Git worktree 失败（${targetDir}）：${(res.stderr || res.stdout || '').trim()}`)
  return realpath(targetDir)
}

async function ensureLocalGitExclude(repoDir, pattern) {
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

async function linkDirectoryIfPresent(sourceRoot, targetRoot, dirName) {
  const src = path.join(sourceRoot, dirName)
  try { if (!(await stat(src)).isDirectory()) return false }
  catch (error) { if (error.code === 'ENOENT') return false; throw error }
  const dst = path.join(targetRoot, dirName)
  try { await lstat(dst); return false }
  catch (error) { if (error.code !== 'ENOENT') throw error }
  if (process.platform === 'win32') await symlink(path.resolve(src), dst, 'junction')
  else await symlink(path.relative(path.dirname(dst), src), dst, 'dir')
  await ensureLocalGitExclude(targetRoot, `/${dirName}`)
  return true
}

async function linkDepsAndWarnSensitive(sourceRepo, wtDir, label, io) {
  for (const depDir of ['node_modules', '.venv']) {
    await linkDirectoryIfPresent(sourceRepo, wtDir, depDir)
  }
  const entries = await readdir(sourceRepo).catch(() => [])
  const sensitive = entries.filter(name => name === 'runtime' || (/^\.env(?:\..+)?$/.test(name) && !/\.(?:example|sample|template)$/.test(name)))
  if (sensitive.length) {
    io.log(`提示：${label} 原目录存在私有环境或运行态（${sensitive.join('、')}），为防凭据泄露或会话冲突未自动复制，请按需独立配置。`)
  }
}

export async function createSuite(slugInput, options = {}, workspaceRoot = root, io = console) {
  const slug = validateSlug(slugInput)
  const branch = `wt/${slug}`
  const mainRoot = (await findMainWorktree(workspaceRoot)) || (await realpath(workspaceRoot))
  const baseConfig = await readBaseConfig(mainRoot)
  const selected = selectProjectIds(baseConfig.projects, options.projects)
  const suiteDir = path.join(path.dirname(mainRoot), '.worktrees', slug)
  await mkdir(suiteDir, { recursive: true })

  const wsFolder = path.basename(mainRoot)
  const wsWtDir = await addOrReuseWorktree(mainRoot, path.join(suiteDir, wsFolder), branch)
  await linkDirectoryIfPresent(mainRoot, wsWtDir, 'node_modules')
  await ensureAgentLinks(wsWtDir)

  const usedNames = new Set([wsFolder])
  const suiteProjects = []
  const nextProjects = []
  for (const project of baseConfig.projects) {
    const mainProjectPath = await realpath(resolveProjectPath(project.path, mainRoot)).catch(() => resolveProjectPath(project.path, mainRoot))
    if (!selected.has(project.id)) {
      nextProjects.push({ ...project, path: mainProjectPath })
      continue
    }
    if (!(await stat(mainProjectPath).catch(() => null))?.isDirectory()) {
      throw new Error(`业务工程 ${project.id} 主目录不存在，请先运行 npm run workspace:clone：${mainProjectPath}`)
    }
    let folderName = path.basename(mainProjectPath)
    if (usedNames.has(folderName)) folderName = project.id
    usedNames.add(folderName)
    const projWtDir = await addOrReuseWorktree(mainProjectPath, path.join(suiteDir, folderName), branch)
    await linkDepsAndWarnSensitive(mainProjectPath, projWtDir, project.id, io)
    suiteProjects.push({ id: project.id, mainPath: mainProjectPath, worktreePath: projWtDir })
    nextProjects.push({ ...project, path: projWtDir })
  }

  const wsLocalConfig = validateConfig({ ...baseConfig, projects: nextProjects })
  await writeFile(path.join(wsWtDir, 'code/projects.local.json'), JSON.stringify(wsLocalConfig, null, 2) + '\n')
  await syncLocalWorkspaceFiles(wsWtDir)
  const manifest = { version: 1, slug, branch, mainWorkspace: mainRoot, workspaceWorktree: wsWtDir, projects: suiteProjects }
  await writeFile(path.join(suiteDir, SUITE_FILE), JSON.stringify(manifest, null, 2) + '\n')
  io.log(`已创建并发 Worktree 套件 [${slug}]（分支 ${branch}）：\n  空间：${wsWtDir}` +
    (suiteProjects.length ? '\n  工程：' + suiteProjects.map(p => `${p.id} -> ${p.worktreePath}`).join('\n        ') : ''))
  return manifest
}

export async function isolateProjects(slugInput, options = {}, workspaceRoot = root, io = console) {
  const mainRoot = await findMainWorktree(workspaceRoot)
  if (!mainRoot) {
    throw new Error('当前位于主工作树，不直接改写主空间的 projects.local.json；请使用 workspace:worktree create <标识> 创建成套分身，或在工具已切好的独立 Worktree 中运行 isolate。')
  }
  const slug = slugInput ? validateSlug(slugInput) : deriveSlug(workspaceRoot)
  const branch = `wt/${slug}`
  await initConfig(workspaceRoot)
  await linkDirectoryIfPresent(mainRoot, workspaceRoot, 'node_modules')

  const mainConfig = await readBaseConfig(mainRoot)
  const localPath = path.join(workspaceRoot, 'code/projects.local.json')
  const currentConfig = validateConfig(JSON.parse(await readFile(localPath, 'utf8')))
  const selected = selectProjectIds(currentConfig.projects, options.projects)
  const mainById = new Map(mainConfig.projects.map(p => [p.id, resolveProjectPath(p.path, mainRoot)]))

  const suiteDir = path.join(path.dirname(mainRoot), '.worktrees', slug)
  await mkdir(suiteDir, { recursive: true })
  let existingSuite = null
  try { existingSuite = JSON.parse(await readFile(path.join(suiteDir, SUITE_FILE), 'utf8')) } catch { /* ignore */ }
  const suiteMap = new Map((existingSuite?.projects || []).map(p => [p.id, p]))
  const usedNames = new Set([path.basename(mainRoot)])

  const nextProjects = []
  for (const project of currentConfig.projects) {
    if (!selected.has(project.id)) {
      nextProjects.push({ ...project })
      continue
    }
    const rawMain = suiteMap.get(project.id)?.mainPath || mainById.get(project.id) || resolveProjectPath(project.path, workspaceRoot)
    const mainProjectPath = await realpath(rawMain).catch(() => rawMain)
    if (!(await stat(mainProjectPath).catch(() => null))?.isDirectory()) {
      throw new Error(`业务工程 ${project.id} 主目录不存在：${mainProjectPath}`)
    }
    let folderName = path.basename(mainProjectPath)
    if (usedNames.has(folderName)) folderName = project.id
    usedNames.add(folderName)
    const projWtDir = await addOrReuseWorktree(mainProjectPath, path.join(suiteDir, folderName), branch)
    await linkDepsAndWarnSensitive(mainProjectPath, projWtDir, project.id, io)
    suiteMap.set(project.id, { id: project.id, mainPath: mainProjectPath, worktreePath: projWtDir })
    nextProjects.push({ ...project, path: projWtDir })
  }

  const saved = validateConfig({ ...currentConfig, projects: nextProjects })
  await writeFile(localPath, JSON.stringify(saved, null, 2) + '\n')
  await syncLocalWorkspaceFiles(workspaceRoot)
  const manifest = {
    version: 1,
    slug,
    branch,
    mainWorkspace: mainRoot,
    workspaceWorktree: existingSuite?.workspaceWorktree || null,
    projects: [...suiteMap.values()],
  }
  await writeFile(path.join(suiteDir, SUITE_FILE), JSON.stringify(manifest, null, 2) + '\n')
  io.log(`已在当前 Worktree 隔离业务工程 [${slug}]（分支 ${branch}）：` +
    (manifest.projects.length ? '\n  ' + manifest.projects.map(p => `${p.id} -> ${p.worktreePath}`).join('\n  ') : '（无工程）'))
  return manifest
}

function worktreeDirtyLines(wtPath) {
  const res = spawnSync('git', ['status', '--porcelain'], { cwd: wtPath, encoding: 'utf8' })
  if (res.status !== 0) return ['<无法读取 git status>']
  return (res.stdout || '').trim().split('\n').filter(Boolean)
}

export async function listSuites(workspaceRoot = root, io = console) {
  const mainRoot = (await findMainWorktree(workspaceRoot)) || (await realpath(workspaceRoot))
  const suitesRoot = path.join(path.dirname(mainRoot), '.worktrees')
  const entries = await readdir(suitesRoot, { withFileTypes: true }).catch(() => [])
  const suites = []
  for (const entry of entries) {
    if (!entry.isDirectory()) continue
    try {
      const raw = JSON.parse(await readFile(path.join(suitesRoot, entry.name, SUITE_FILE), 'utf8'))
      const targets = [
        ...(raw.workspaceWorktree ? [{ label: 'workspace', path: raw.workspaceWorktree }] : []),
        ...(raw.projects || []).map(p => ({ label: p.id, path: p.worktreePath })),
      ]
      const statuses = []
      for (const item of targets) {
        const exists = (await stat(item.path).catch(() => null))?.isDirectory()
        const dirty = exists ? worktreeDirtyLines(item.path).length : 0
        statuses.push({ ...item, exists: Boolean(exists), dirty })
      }
      suites.push({ ...raw, statuses })
    } catch { /* ignore non-suite dir */ }
  }
  if (!suites.length) io.log('当前没有由 workspace:worktree 托管的并发分身套件。')
  else {
    for (const suite of suites) {
      io.log(`[${suite.slug}] 分支 ${suite.branch}`)
      for (const item of suite.statuses) {
        io.log(`  - ${item.label}: ${item.path} (${!item.exists ? '已不存在' : item.dirty ? `${item.dirty} 处未提交改动` : '干净'})`)
      }
    }
  }
  return suites
}

async function unlinkIfSymlink(targetPath) {
  try {
    if ((await lstat(targetPath)).isSymbolicLink()) await unlink(targetPath)
  } catch (error) { if (error.code !== 'ENOENT') throw error }
}

export async function removeSuite(slugInput, workspaceRoot = root, io = console) {
  const slug = validateSlug(slugInput)
  const currentCanonical = await realpath(workspaceRoot)
  const mainRoot = (await findMainWorktree(workspaceRoot)) || currentCanonical
  const suiteDir = path.join(path.dirname(mainRoot), '.worktrees', slug)
  let manifest
  try { manifest = JSON.parse(await readFile(path.join(suiteDir, SUITE_FILE), 'utf8')) }
  catch (error) {
    if (error.code === 'ENOENT') throw new Error(`未找到并发分身套件：${slug}`)
    throw error
  }
  const items = [
    ...(manifest.projects || []).map(p => ({ label: p.id, mainRepo: p.mainPath, wtPath: p.worktreePath, isWorkspace: false })),
    ...(manifest.workspaceWorktree ? [{ label: 'workspace', mainRepo: manifest.mainWorkspace || mainRoot, wtPath: manifest.workspaceWorktree, isWorkspace: true }] : []),
  ]
  for (const item of items) {
    const canonicalWt = await realpath(item.wtPath).catch(() => null)
    if (!canonicalWt) continue
    if (canonicalWt === currentCanonical) throw new Error(`当前终端正位于待移除的分身目录内（${canonicalWt}），请先切回主目录再移除。`)
    const dirty = worktreeDirtyLines(canonicalWt)
    if (dirty.length) {
      throw new Error(`拒绝移除 [${slug}]：${item.label}（${canonicalWt}）仍有 ${dirty.length} 处未提交改动：\n  ${dirty.join('\n  ')}`)
    }
  }
  for (const item of items) {
    const canonicalWt = await realpath(item.wtPath).catch(() => null)
    if (!canonicalWt) continue
    await unlinkIfSymlink(path.join(canonicalWt, 'node_modules'))
    await unlinkIfSymlink(path.join(canonicalWt, '.venv'))
    await unlinkIfSymlink(path.join(canonicalWt, '.claude/skills'))
    if (item.isWorkspace && canonicalWt !== mainRoot) {
      await unlink(path.join(canonicalWt, 'code/projects.local.json')).catch(error => { if (error.code !== 'ENOENT') throw error })
      await unlink(path.join(canonicalWt, '.claude/settings.local.json')).catch(error => { if (error.code !== 'ENOENT') throw error })
      await rmdir(path.join(canonicalWt, '.claude')).catch(() => {})
      await unlink(path.join(canonicalWt, '.codex/config.toml')).catch(error => { if (error.code !== 'ENOENT') throw error })
      await rmdir(path.join(canonicalWt, '.codex')).catch(() => {})
      await unlink(path.join(canonicalWt, 'workspace.code-workspace')).catch(error => { if (error.code !== 'ENOENT') throw error })
    }
    const res = spawnSync('git', ['worktree', 'remove', '--', canonicalWt], { cwd: item.mainRepo, encoding: 'utf8' })
    if (res.status !== 0) throw new Error(`卸载 ${item.label} 分身失败（如目录内含手动创建的私有忽略文件请先确认迁移）：${(res.stderr || res.stdout || '').trim()}`)
    spawnSync('git', ['worktree', 'prune'], { cwd: item.mainRepo })
  }
  await unlink(path.join(suiteDir, SUITE_FILE)).catch(() => {})
  await rmdir(suiteDir).catch(() => {})
  await rmdir(path.dirname(suiteDir)).catch(() => {})
  io.log(`已安全移除并发分身套件 [${slug}]（Git 分支 ${manifest.branch} 已保留）。`)
}

function parseArgs(argv) {
  const positional = []
  let projects = null
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i]
    if (arg === '--projects' || arg === '-p') { projects = argv[++i] || ''; continue }
    if (arg.startsWith('--projects=')) { projects = arg.slice('--projects='.length); continue }
    positional.push(arg)
  }
  return { positional, projects }
}

async function main() {
  const [subcommand, ...rest] = process.argv.slice(2)
  const { positional, projects } = parseArgs(rest)
  if (subcommand === 'create') {
    if (!positional[0]) throw new Error('用法：npm run workspace:worktree -- create <任务标识> [--projects id1,id2]')
    await createSuite(positional[0], { projects })
    return
  }
  if (subcommand === 'isolate') {
    await isolateProjects(positional[0] || null, { projects })
    return
  }
  if (subcommand === 'list') {
    await listSuites()
    return
  }
  if (subcommand === 'remove') {
    if (!positional[0]) throw new Error('用法：npm run workspace:worktree -- remove <任务标识>')
    await removeSuite(positional[0])
    return
  }
  throw new Error('用法：npm run workspace:worktree -- create <标识> [--projects id1,id2] | isolate [标识] [--projects id1,id2] | list | remove <标识>')
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main().catch(error => { console.error(error.message); process.exitCode = 1 })
}
