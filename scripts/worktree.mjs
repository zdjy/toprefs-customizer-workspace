import { spawnSync } from 'node:child_process'
import { lstat, mkdir, readdir, readFile, realpath, rmdir, stat, symlink, unlink, writeFile } from 'node:fs/promises'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { isCliEntrypoint, parseStrictCliArgs } from './cli-args.mjs'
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

async function readOptionalExampleMap(mainRoot) {
  try {
    const parsed = validateConfig(JSON.parse(await readFile(path.join(mainRoot, 'code/projects.example.json'), 'utf8')))
    return new Map(parsed.projects.map(project => [project.id, project]))
  } catch {
    return new Map()
  }
}

function selectProjectIds(projects, filterRaw) {
  if (filterRaw == null) return new Set(projects.map(p => p.id))
  const requested = [...new Set(String(filterRaw).split(',').map(s => s.trim()).filter(Boolean))]
  if (!requested.length) throw new Error('请指定至少一个工程 id（例如 --projects web,api）')
  const known = new Set(projects.map(p => p.id))
  for (const id of requested) {
    if (!known.has(id)) throw new Error(`未知工程 id：${id}（可选：${[...known].join(', ') || '无'}）`)
  }
  return new Set(requested)
}

function commitExists(repoRoot, ref) {
  return spawnSync('git', ['rev-parse', '--verify', '--quiet', `${ref}^{commit}`], { cwd: repoRoot, encoding: 'utf8' }).status === 0
}

function readPrimaryRemote(repoRoot) {
  const res = spawnSync('git', ['remote'], { cwd: repoRoot, encoding: 'utf8' })
  if (res.status !== 0) return null
  const remotes = (res.stdout || '').split(/\r?\n/).map(s => s.trim()).filter(Boolean)
  if (!remotes.length) return null
  return remotes.includes('origin') ? 'origin' : remotes[0]
}

export function resolveWorktreeBaseRef(repoRoot, { explicitBase = null, defaultBranch = null } = {}) {
  if (explicitBase !== null && explicitBase !== undefined && String(explicitBase).trim() !== '') {
    const trimmed = String(explicitBase).trim()
    if (/[\s\0]|^-/.test(trimmed)) throw new Error(`基准分支或提交标识无效：${trimmed}`)
    if (!commitExists(repoRoot, trimmed)) {
      throw new Error(`无法在仓库中解析基准分支或提交：${trimmed}（${repoRoot}）`)
    }
    return trimmed
  }

  const remote = readPrimaryRemote(repoRoot)
  if (defaultBranch) {
    if (remote && commitExists(repoRoot, `${remote}/${defaultBranch}`)) return `${remote}/${defaultBranch}`
    if (commitExists(repoRoot, `refs/heads/${defaultBranch}`)) return defaultBranch
    throw new Error(`未找到工程配置的默认分支 ${defaultBranch}（${repoRoot}）`)
  }

  if (remote) {
    const sym = spawnSync('git', ['symbolic-ref', '--quiet', '--short', `refs/remotes/${remote}/HEAD`], { cwd: repoRoot, encoding: 'utf8' })
    const symRef = sym.status === 0 ? (sym.stdout || '').trim() : ''
    if (symRef && commitExists(repoRoot, symRef)) return symRef
    for (const candidate of [`${remote}/main`, `${remote}/master`]) {
      if (commitExists(repoRoot, candidate)) return candidate
    }
  }
  for (const [ref, label] of [['refs/heads/main', 'main'], ['refs/heads/master', 'master']]) {
    if (commitExists(repoRoot, ref)) return label
  }
  if (commitExists(repoRoot, 'HEAD')) return 'HEAD'
  throw new Error(`仓库尚无可用提交，无法创建 Git worktree：${repoRoot}`)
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

async function addOrReuseWorktree(repoRoot, targetDir, branch, { explicitBase = null, defaultBranch = null } = {}) {
  const registered = await listRegisteredWorktrees(repoRoot)
  let exists = false
  try {
    await lstat(targetDir)
    exists = true
  } catch (error) { if (error.code !== 'ENOENT') throw error }
  if (exists) {
    const canonical = await realpath(targetDir)
    if (!registered.has(canonical)) throw new Error(`目标路径已存在且不属于该仓库的 Git worktree：${targetDir}`)
    return { worktreePath: canonical, baseRef: null, reused: true }
  }
  await mkdir(path.dirname(targetDir), { recursive: true })
  const hasBranch = spawnSync('git', ['show-ref', '--verify', '--quiet', `refs/heads/${branch}`], { cwd: repoRoot }).status === 0
  let baseRef = null
  let args
  if (hasBranch) {
    baseRef = branch
    args = ['worktree', 'add', '--', targetDir, branch]
  } else {
    baseRef = resolveWorktreeBaseRef(repoRoot, { explicitBase, defaultBranch })
    args = ['worktree', 'add', '-b', branch, '--', targetDir, baseRef]
  }
  const res = spawnSync('git', args, { cwd: repoRoot, encoding: 'utf8' })
  if (res.status !== 0) throw new Error(`创建 Git worktree 失败（${targetDir}）：${(res.stderr || res.stdout || '').trim()}`)
  return { worktreePath: await realpath(targetDir), baseRef, reused: hasBranch }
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

function getSuitesRoots(mainRoot, currentCanonical) {
  const out = [path.join(mainRoot, '.worktrees')]
  if (currentCanonical !== mainRoot) out.push(path.join(currentCanonical, '.worktrees'))
  out.push(path.join(path.dirname(mainRoot), '.worktrees'))
  return [...new Set(out)]
}

async function findExistingSuiteLocation(slug, mainRoot, currentCanonical) {
  for (const suitesRoot of getSuitesRoots(mainRoot, currentCanonical)) {
    const suiteDir = path.join(suitesRoot, slug)
    try {
      const raw = JSON.parse(await readFile(path.join(suiteDir, SUITE_FILE), 'utf8'))
      return { suiteDir, manifest: raw }
    } catch (error) {
      if (error.code !== 'ENOENT') throw error
    }
  }
  return null
}

export async function createSuite(slugInput, options = {}, workspaceRoot = root, io = console) {
  const slug = validateSlug(slugInput)
  const branch = `wt/${slug}`
  const mainRoot = (await findMainWorktree(workspaceRoot)) || (await realpath(workspaceRoot))
  const baseConfig = await readBaseConfig(mainRoot)
  const exampleById = await readOptionalExampleMap(mainRoot)
  const selected = selectProjectIds(baseConfig.projects, options.projects)
  const suiteDir = path.join(path.dirname(mainRoot), '.worktrees', slug)
  await mkdir(suiteDir, { recursive: true })

  const wsFolder = path.basename(mainRoot)
  const wsCreated = await addOrReuseWorktree(mainRoot, path.join(suiteDir, wsFolder), branch, {
    explicitBase: options.base || null,
  })
  const wsWtDir = wsCreated.worktreePath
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
    const defaultBranch = project.defaultBranch ?? exampleById.get(project.id)?.defaultBranch ?? null
    const projCreated = await addOrReuseWorktree(mainProjectPath, path.join(suiteDir, folderName), branch, {
      explicitBase: options.base || null,
      defaultBranch,
    })
    const projWtDir = projCreated.worktreePath
    await linkDepsAndWarnSensitive(mainProjectPath, projWtDir, project.id, io)
    suiteProjects.push({
      id: project.id,
      mainPath: mainProjectPath,
      worktreePath: projWtDir,
      ...(projCreated.baseRef ? { baseRef: projCreated.baseRef } : {}),
    })
    nextProjects.push({ ...project, path: projWtDir })
  }

  const wsLocalConfig = validateConfig({ ...baseConfig, projects: nextProjects })
  await writeFile(path.join(wsWtDir, 'code/projects.local.json'), JSON.stringify(wsLocalConfig, null, 2) + '\n')
  await syncLocalWorkspaceFiles(wsWtDir)
  const manifest = { version: 1, slug, branch, mainWorkspace: mainRoot, workspaceWorktree: wsWtDir, projects: suiteProjects }
  await writeFile(path.join(suiteDir, SUITE_FILE), JSON.stringify(manifest, null, 2) + '\n')
  io.log(`已创建并发 Worktree 套件 [${slug}]（分支 ${branch}）：\n  空间：${wsWtDir}` +
    (suiteProjects.length ? '\n  工程：' + suiteProjects.map(p => `${p.id} -> ${p.worktreePath}${p.baseRef ? `（基于 ${p.baseRef}）` : ''}`).join('\n        ') : ''))
  return manifest
}

export async function isolateProjects(slugInput, options = {}, workspaceRoot = root, io = console) {
  const currentCanonical = await realpath(workspaceRoot)
  const mainRoot = await findMainWorktree(workspaceRoot)
  const inMainWorkspace = !mainRoot
  if (inMainWorkspace && !slugInput) {
    throw new Error('在主空间原地隔离业务仓请指定任务标识：npm run workspace:worktree -- isolate <任务标识> [--projects id1,id2] [--base <分支>]')
  }
  const effectiveMain = mainRoot || currentCanonical
  const slug = slugInput ? validateSlug(slugInput) : deriveSlug(workspaceRoot)
  const branch = `wt/${slug}`

  if (!inMainWorkspace) {
    await initConfig(workspaceRoot)
    await linkDirectoryIfPresent(mainRoot, workspaceRoot, 'node_modules')
  }

  const mainConfig = await readBaseConfig(effectiveMain)
  const exampleById = await readOptionalExampleMap(effectiveMain)
  const localPath = path.join(workspaceRoot, 'code/projects.local.json')
  const currentConfig = inMainWorkspace
    ? mainConfig
    : validateConfig(JSON.parse(await readFile(localPath, 'utf8')))
  const selected = selectProjectIds(currentConfig.projects, options.projects)
  const mainById = new Map(mainConfig.projects.map(p => [p.id, resolveProjectPath(p.path, effectiveMain)]))

  const existingLoc = await findExistingSuiteLocation(slug, effectiveMain, currentCanonical)
  const suiteDir = existingLoc?.suiteDir || path.join(effectiveMain, '.worktrees', slug)
  await ensureLocalGitExclude(effectiveMain, '/.worktrees')
  await mkdir(suiteDir, { recursive: true })
  const existingSuite = existingLoc?.manifest || null
  const suiteMap = new Map((existingSuite?.projects || []).map(p => [p.id, p]))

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
    await ensureLocalGitExclude(mainProjectPath, '/.worktrees')
    const targetWtDir = suiteMap.get(project.id)?.worktreePath || path.join(mainProjectPath, '.worktrees', slug)
    const defaultBranch = project.defaultBranch ?? exampleById.get(project.id)?.defaultBranch ?? null
    const created = await addOrReuseWorktree(mainProjectPath, targetWtDir, branch, {
      explicitBase: options.base || null,
      defaultBranch,
    })
    const projWtDir = created.worktreePath
    await linkDepsAndWarnSensitive(mainProjectPath, projWtDir, project.id, io)
    suiteMap.set(project.id, {
      id: project.id,
      mainPath: mainProjectPath,
      worktreePath: projWtDir,
      ...(created.baseRef ? { baseRef: created.baseRef } : {}),
    })
    nextProjects.push({ ...project, path: projWtDir })
  }

  if (!inMainWorkspace) {
    const saved = validateConfig({ ...currentConfig, projects: nextProjects })
    await writeFile(localPath, JSON.stringify(saved, null, 2) + '\n')
    await syncLocalWorkspaceFiles(workspaceRoot)
  }

  const manifest = {
    version: 1,
    slug,
    branch,
    mainWorkspace: effectiveMain,
    workspaceWorktree: existingSuite?.workspaceWorktree || null,
    projects: [...suiteMap.values()],
  }
  await writeFile(path.join(suiteDir, SUITE_FILE), JSON.stringify(manifest, null, 2) + '\n')
  const modeHint = inMainWorkspace ? '（位于已授权业务仓内部，当前对话无需重开可直接读写）' : ''
  io.log(`已原地隔离业务工程 [${slug}]（分支 ${branch}）${modeHint}：` +
    (manifest.projects.length
      ? '\n  ' + manifest.projects.map(p => `${p.id} -> ${p.worktreePath}${p.baseRef ? `（基于 ${p.baseRef}）` : ''}`).join('\n  ')
      : '（无工程）'))
  return manifest
}

function worktreeDirtyLines(wtPath) {
  const res = spawnSync('git', ['status', '--porcelain'], { cwd: wtPath, encoding: 'utf8' })
  if (res.status !== 0) return ['<无法读取 git status>']
  return (res.stdout || '').trim().split('\n').filter(Boolean)
}

function inspectWorktreeMergeState(wtPath, mainRepo, branch, savedBaseRef) {
  const repoForBase = mainRepo || wtPath
  let compareRef = null
  if (savedBaseRef && savedBaseRef !== branch && commitExists(repoForBase, savedBaseRef)) {
    compareRef = savedBaseRef
  } else if (mainRepo) {
    try {
      const resolved = resolveWorktreeBaseRef(mainRepo)
      if (resolved && resolved !== branch && resolved !== 'HEAD') compareRef = resolved
      else if (resolved === 'HEAD') {
        const sym = spawnSync('git', ['symbolic-ref', '--quiet', '--short', 'HEAD'], { cwd: mainRepo, encoding: 'utf8' })
        const name = sym.status === 0 ? sym.stdout.trim() : ''
        if (name && name !== branch) compareRef = name
      }
    } catch { /* ignore */ }
  }
  if (!compareRef) return { compareRef: null, ahead: null, merged: null }
  const count = spawnSync('git', ['rev-list', '--count', `${compareRef}..HEAD`], { cwd: wtPath, encoding: 'utf8' })
  if (count.status !== 0) return { compareRef: null, ahead: null, merged: null }
  const ahead = Number.parseInt((count.stdout || '').trim(), 10)
  if (!Number.isFinite(ahead)) return { compareRef: null, ahead: null, merged: null }
  return { compareRef, ahead, merged: ahead === 0 }
}

function classifyWorktreeStatus({ exists, dirty, ahead, merged }) {
  if (!exists) return 'missing'
  if (dirty > 0) return 'dirty'
  if (merged === true) return 'removable'
  if (typeof ahead === 'number' && ahead > 0) return 'unmerged'
  return 'unknown'
}

function formatWorktreeStatus(item) {
  if (item.bucket === 'missing') return '已不存在'
  if (item.bucket === 'dirty') {
    const extra = item.ahead > 0 && item.compareRef ? `，另有 ${item.ahead} 个未合提交（相对 ${item.compareRef}）` : ''
    return `${item.dirty} 处未提交改动${extra}`
  }
  if (item.bucket === 'removable') return `干净，已合入 ${item.compareRef}·可回收`
  if (item.bucket === 'unmerged') return `干净，但相对 ${item.compareRef} 有 ${item.ahead} 个未合提交`
  return '干净'
}

export async function listSuites(workspaceRoot = root, io = console) {
  const currentCanonical = await realpath(workspaceRoot)
  const mainRoot = (await findMainWorktree(workspaceRoot)) || currentCanonical
  const suites = []
  const seenSlugs = new Set()

  for (const suitesRoot of getSuitesRoots(mainRoot, currentCanonical)) {
    const entries = await readdir(suitesRoot, { withFileTypes: true }).catch(() => [])
    for (const entry of entries) {
      if (!entry.isDirectory() || seenSlugs.has(entry.name)) continue
      try {
        const raw = JSON.parse(await readFile(path.join(suitesRoot, entry.name, SUITE_FILE), 'utf8'))
        seenSlugs.add(entry.name)
        const targets = [
          ...(raw.workspaceWorktree ? [{ label: 'workspace', path: raw.workspaceWorktree, mainPath: raw.mainWorkspace || mainRoot, baseRef: null }] : []),
          ...(raw.projects || []).map(p => ({ label: p.id, path: p.worktreePath, mainPath: p.mainPath || null, baseRef: p.baseRef || null })),
        ]
        const statuses = []
        for (const t of targets) {
          const exists = Boolean(await stat(t.path).catch(() => null))
          const dirty = exists ? worktreeDirtyLines(t.path).length : 0
          const mergeState = exists
            ? inspectWorktreeMergeState(t.path, t.mainPath, raw.branch, t.baseRef)
            : { compareRef: null, ahead: null, merged: null }
          const bucket = classifyWorktreeStatus({ exists, dirty, ...mergeState })
          statuses.push({ label: t.label, path: t.path, exists, dirty, ...mergeState, bucket })
        }
        suites.push({ slug: raw.slug || entry.name, branch: raw.branch, statuses })
      } catch { /* ignore incomplete directories */ }
    }
  }
  if (!suites.length) io.log('当前没有活跃的并发 Worktree 套件。')
  else {
    for (const suite of suites) {
      io.log(`[${suite.slug}] 分支 ${suite.branch}`)
      for (const item of suite.statuses) {
        io.log(`  - ${item.label}: ${item.path} (${formatWorktreeStatus(item)})`)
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
  const found = await findExistingSuiteLocation(slug, mainRoot, currentCanonical)
  if (!found) throw new Error(`未找到并发分身套件：${slug}`)
  const { suiteDir, manifest } = found

  const items = [
    ...(manifest.projects || []).map(p => ({ label: p.id, mainRepo: p.mainPath, wtPath: p.worktreePath, isWorkspace: false })),
    ...(manifest.workspaceWorktree ? [{ label: 'workspace', mainRepo: manifest.mainWorkspace || mainRoot, wtPath: manifest.workspaceWorktree, isWorkspace: true }] : []),
  ]
  for (const item of items) {
    const canonicalWt = await realpath(item.wtPath).catch(() => null)
    if (!canonicalWt) continue
    if (canonicalWt === currentCanonical || currentCanonical.startsWith(canonicalWt + path.sep)) {
      throw new Error(`当前终端正位于待移除的分身目录内（${canonicalWt}），请先切回主目录再移除。`)
    }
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
    if (path.basename(path.dirname(canonicalWt)) === '.worktrees') {
      await rmdir(path.dirname(canonicalWt)).catch(() => {})
    }
  }
  await unlink(path.join(suiteDir, SUITE_FILE)).catch(() => {})
  await rmdir(suiteDir).catch(() => {})
  await rmdir(path.dirname(suiteDir)).catch(() => {})
  io.log(`已安全移除并发分身套件 [${slug}]（Git 分支 ${manifest.branch} 已保留）。`)
}

const WORKTREE_USAGE = [
  '用法：',
  '  node scripts/worktree.mjs isolate [任务标识] [--projects id1,id2] [--base <分支>]',
  '  node scripts/worktree.mjs create <任务标识> [--projects id1,id2] [--base <分支>]',
  '  node scripts/worktree.mjs list',
  '  node scripts/worktree.mjs remove <任务标识>',
].join('\n')

export const WORKTREE_CLI_SPECS = {
  create: {
    label: 'worktree:create',
    usage: '用法：npm run workspace:worktree -- create <任务标识> [--projects id1,id2] [--base <分支>]',
    valueFlags: ['projects', 'base'],
    shortAliases: { p: 'projects', b: 'base' },
    positionals: 'optional',
  },
  isolate: {
    label: 'worktree:isolate',
    usage: '用法：npm run workspace:worktree -- isolate [任务标识] [--projects id1,id2] [--base <分支>]',
    valueFlags: ['projects', 'base'],
    shortAliases: { p: 'projects', b: 'base' },
    positionals: 'optional',
  },
  list: {
    label: 'worktree:list',
    usage: '用法：npm run workspace:worktree -- list',
    positionals: 'none',
  },
  remove: {
    label: 'worktree:remove',
    usage: '用法：npm run workspace:worktree -- remove <任务标识>',
    positionals: 'optional',
  },
}

export function validateWorktreeCliArgs(argv) {
  if (!Array.isArray(argv) || !argv.length) {
    throw new Error(WORKTREE_USAGE)
  }
  const [subcommand, ...rest] = argv.map(String)
  if (argv.length === 1 && (subcommand === '--help' || subcommand === '-h')) {
    return { help: true, usage: WORKTREE_USAGE }
  }
  const spec = WORKTREE_CLI_SPECS[subcommand]
  if (!spec) throw new Error(WORKTREE_USAGE)
  const parsed = parseStrictCliArgs(rest, spec)
  if (parsed.help) {
    return { help: true, subcommand, spec, usage: spec.usage }
  }
  if ((subcommand === 'create' || subcommand === 'remove') && !String(parsed.positionals[0] || '').trim()) {
    throw new Error(spec.usage)
  }
  return { help: false, subcommand, spec, ...parsed }
}

async function main() {
  const validated = validateWorktreeCliArgs(process.argv.slice(2))
  if (validated.help) {
    console.log(validated.usage)
    return
  }
  const { subcommand, values, positionals } = validated
  const projects = values.projects ?? null
  const base = values.base ?? null
  if (subcommand === 'create') {
    await createSuite(positionals[0], { projects, base })
    return
  }
  if (subcommand === 'isolate') {
    await isolateProjects(positionals[0] || null, { projects, base })
    return
  }
  if (subcommand === 'list') {
    await listSuites()
    return
  }
  await removeSuite(positionals[0])
}

if (isCliEntrypoint(import.meta.url)) {
  main().catch(error => { console.error(error.message); process.exitCode = 1 })
}
