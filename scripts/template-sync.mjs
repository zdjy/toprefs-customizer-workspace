import { spawnSync } from 'node:child_process'
import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { readdir, readFile, writeFile, mkdir, cp, lstat } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const root = fileURLToPath(new URL('../', import.meta.url))
export const VERSION_FILE = '.template-version.json'

export const BUILTIN_SKILLS = [
  'code-review',
  'cover',
  'create-verify-skill',
  'frontend-design',
  'grill',
  'knowledge-lint',
  'learn-rule',
  'mermaid-diagrams',
  'repo-onboard',
  'shadcn',
  'spec-dev',
  'task-intake',
  'verify-workspace',
  'visual-explainer',
  'workspace-fe',
  'workspace-op',
  'workspace-pm',
  'workspace-pm-prototype',
  'workspace-pom',
  'workspace-qa',
  'workspace-rd',
  'workspace-uiue',
]

// 模板拥有路径：镜像同步与漂移检测只作用于这些位置；项目空间自留层（src/content、
// public/media、harness/tasks、harness/rules/project-*.md、.agents/skills/<项目自有技能>、
// tools/ 项目定制脚本、code/、README/AGENTS、site.config.ts、index.html、public/brand、favicon）不在此列。
const TEMPLATE_SPEC = {
  include: [
    'src',
    'scripts',
    ...BUILTIN_SKILLS.map(skill => `.agents/skills/${skill}`),
    '.claude/settings.json',
    'CLAUDE.md',
    'code/projects.schema.json',
    'harness/config.mjs',
    'harness/config.d.mts',
    'harness/templates',
    'harness/roles.json',
    'harness/rules/data-security.md',
    'harness/rules/knowledge-governance.md',
    'harness/rules/coding-standards.md',
    'harness/rules/spec-development.md',
    '.github/workflows/workspace-check.yml',
    'public',
    'package.json',
    'package-lock.json',
    'tsconfig.json',
    'vite.config.ts',
    'components.json',
    '.gitignore',
  ],
  exclude: ['index.html', 'src/site.config.ts', 'src/content', 'src/generated', 'public/media', 'public/brand', 'public/favicon.svg', '.claude/skills', '.claude/worktrees', '.claude/settings.local.json', '.codex/config.toml', 'workspace.code-workspace'],
}

function normalize(relative) { return relative.split(path.sep).join('/') }

function matches(entry, list) {
  return list.some(pattern => entry === pattern || entry.startsWith(pattern + '/'))
}

export function isTemplateOwned(relative, spec = TEMPLATE_SPEC) {
  const entry = normalize(relative)
  if (matches(entry, spec.exclude)) return false
  return matches(entry, spec.include)
}

async function collectFiles(base, spec, extraExclude = []) {
  const out = []
  async function walk(dir) {
    for (const item of await readdir(dir, { withFileTypes: true })) {
      if (item.name === '.DS_Store' || item.name === '.git') continue
      const full = path.join(dir, item.name)
      const relative = normalize(path.relative(base, full))
      if (item.isDirectory()) {
        if (matches(relative, spec.exclude) || matches(relative, extraExclude)) continue
        if (matches(relative, spec.include)) { await walkInto(full, relative); continue }
        await walk(full)
      } else if (isTemplateOwned(relative, spec) && !matches(relative, extraExclude)) out.push(relative)
    }
  }
  async function walkInto(full, relative) {
    for (const item of await readdir(full, { withFileTypes: true })) {
      if (item.name === '.DS_Store') continue
      const child = path.join(full, item.name)
      const childRelative = relative + '/' + item.name
      if (matches(childRelative, spec.exclude) || matches(childRelative, extraExclude)) continue
      if (item.isDirectory()) await walkInto(child, childRelative)
      else out.push(childRelative)
    }
  }
  await walk(base)
  return out.sort()
}

async function readVersionFile(workspaceRoot = root) {
  const file = path.join(workspaceRoot, VERSION_FILE)
  if (!existsSync(file)) return null
  const parsed = JSON.parse(readFileSync(file, 'utf8'))
  if (!parsed.repo || !parsed.base) throw new Error(`${VERSION_FILE} 需包含 repo 与 base 字段，请重新运行 template:init`)
  parsed.exclude = Array.isArray(parsed.exclude) ? parsed.exclude : []
  return parsed
}

export async function writeVersionFile(config, workspaceRoot = root) {
  await writeFile(path.join(workspaceRoot, VERSION_FILE), JSON.stringify(config, null, 2) + '\n')
}

function runGit(args, options = {}) {
  const result = spawnSync('git', args, { encoding: 'utf8', ...options })
  if (result.status !== 0) throw new Error(`git ${args[0]} 失败：${(result.stderr || result.stdout || '').trim()}`)
  return result.stdout
}

async function fetchSnapshot(repo, ref) {
  const dir = mkdtempSync(path.join(tmpdir(), 'template-sync-'))
  try {
    runGit(['clone', '--quiet', '--depth', '1', '--branch', ref, '--single-branch', repo, dir])
  } catch (error) {
    rmSync(dir, { recursive: true, force: true })
    throw new Error(`无法从 ${repo} 获取版本 ${ref}（远端需以 tag 发布）：${error.message}`)
  }
  return dir
}

const BASELINE_JSON_FILES = new Set(['.claude/settings.json'])

function isPlainObject(value) {
  return Boolean(value) && typeof value === 'object' && !Array.isArray(value)
}

function canonicalizeJson(value) {
  if (Array.isArray(value)) return value.map(canonicalizeJson)
  if (isPlainObject(value)) {
    return Object.fromEntries(Object.keys(value).sort().map(key => [key, canonicalizeJson(value[key])]))
  }
  return value
}

function jsonItemKey(item) {
  return JSON.stringify(canonicalizeJson(item))
}

export function hasBaselineJson(localVal, baseVal) {
  if (Array.isArray(baseVal)) {
    if (!Array.isArray(localVal)) return false
    const localKeys = new Set(localVal.map(jsonItemKey))
    return baseVal.every(item => localKeys.has(jsonItemKey(item)))
  }
  if (isPlainObject(baseVal)) {
    if (!isPlainObject(localVal)) return false
    return Object.entries(baseVal).every(([key, val]) => Object.hasOwn(localVal, key) && hasBaselineJson(localVal[key], val))
  }
  return Object.is(localVal, baseVal)
}

export function mergeBaselineJson(localVal, baseVal) {
  if (Array.isArray(baseVal)) {
    if (!Array.isArray(localVal)) return structuredClone(baseVal)
    const out = structuredClone(localVal)
    const seen = new Set(out.map(jsonItemKey))
    for (const item of baseVal) {
      const key = jsonItemKey(item)
      if (!seen.has(key)) {
        seen.add(key)
        out.push(structuredClone(item))
      }
    }
    return out
  }
  if (isPlainObject(baseVal)) {
    if (!isPlainObject(localVal)) return structuredClone(baseVal)
    const out = structuredClone(localVal)
    for (const [key, val] of Object.entries(baseVal)) {
      out[key] = Object.hasOwn(localVal, key) ? mergeBaselineJson(localVal[key], val) : structuredClone(val)
    }
    return out
  }
  return baseVal
}

async function readPlainJsonObject(filePath) {
  const info = await lstat(filePath).catch(error => { if (error.code === 'ENOENT') return null; throw error })
  if (!info || !info.isFile()) return null
  try {
    const parsed = JSON.parse(await readFile(filePath, 'utf8'))
    return isPlainObject(parsed) ? parsed : null
  } catch {
    return null
  }
}

const BUILTIN_SKILL_SET = new Set(BUILTIN_SKILLS)

async function listSnapshotSkills(snapshotDir) {
  const snapshotSkills = await readdir(path.join(snapshotDir, '.agents/skills'), { withFileTypes: true }).catch(() => [])
  return snapshotSkills
    .filter(item => item.isDirectory() && item.name !== '.DS_Store')
    .map(item => item.name)
    .sort()
}

async function buildEffectiveSpec(snapshotDir) {
  const dynamicSkillPaths = (await listSnapshotSkills(snapshotDir)).map(name => `.agents/skills/${name}`)
  const include = [...new Set([...TEMPLATE_SPEC.include, ...dynamicSkillPaths])]
  return { ...TEMPLATE_SPEC, include }
}

async function assertNoNewSkillCollisions(workspaceRoot, snapshotDir, plan, extraExclude = []) {
  const addedSkills = (await listSnapshotSkills(snapshotDir)).filter(name => !BUILTIN_SKILL_SET.has(name))
  const conflicts = []
  for (const name of addedSkills) {
    const prefix = `.agents/skills/${name}`
    if (matches(prefix, TEMPLATE_SPEC.exclude) || matches(prefix, extraExclude)) continue
    const info = await lstat(path.join(workspaceRoot, prefix)).catch(error => { if (error.code === 'ENOENT') return null; throw error })
    if (!info) continue
    if (!info.isDirectory()) {
      conflicts.push(`${prefix}（本地存在同名非目录条目）`)
      continue
    }
    const conflictingFiles = [...plan.modified, ...plan.extra].filter(file => file === prefix || file.startsWith(prefix + '/'))
    if (conflictingFiles.length > 0) {
      conflicts.push(`${prefix}（冲突文件：${conflictingFiles.join(', ')}）`)
    }
  }
  if (conflicts.length > 0) {
    throw new Error(
      `新模板内置技能与项目已有目录撞名且内容不同，已中止拉取（未修改任何文件）：\n  ${conflicts.join('\n  ')}\n请先将项目自建技能改名迁移，或在 ${VERSION_FILE} 的 exclude 中加入对应路径后重试。`
    )
  }
}

async function diffSnapshot(workspaceRoot, snapshotDir, extraExclude) {
  const effectiveSpec = await buildEffectiveSpec(snapshotDir)
  const current = await collectFiles(workspaceRoot, effectiveSpec, extraExclude)
  const base = await collectFiles(snapshotDir, effectiveSpec, extraExclude)
  const baseSet = new Set(base)
  const modified = [], missing = [], extra = []
  for (const file of new Set([...base, ...current])) {
    const local = path.join(workspaceRoot, file)
    const snapshot = path.join(snapshotDir, file)
    const localInfo = await lstat(local).catch(error => { if (error.code === 'ENOENT') return null; throw error })
    if (baseSet.has(file) && !localInfo) missing.push(file)
    else if (baseSet.has(file) && localInfo) {
      if (!localInfo.isFile()) {
        modified.push(file)
      } else if (BASELINE_JSON_FILES.has(file)) {
        const [localObj, snapObj] = await Promise.all([readPlainJsonObject(local), readPlainJsonObject(snapshot)])
        if (!localObj || !snapObj || !hasBaselineJson(localObj, snapObj)) modified.push(file)
      } else {
        const [a, b] = await Promise.all([readFile(local), readFile(snapshot)])
        if (!a.equals(b)) modified.push(file)
      }
    } else if (!baseSet.has(file) && localInfo) extra.push(file)
  }
  return { modified, missing, extra }
}

async function ensureCleanMirror(workspaceRoot, extraExclude = []) {
  const paths = [...TEMPLATE_SPEC.include, ...[...TEMPLATE_SPEC.exclude, ...extraExclude].map(entry => `:(exclude)${entry}`)]
  const status = runGit(['status', '--porcelain', '--', ...paths], { cwd: workspaceRoot })
  if (status.trim()) throw new Error(`模板拥有路径存在未提交变更，请先提交或暂存后再拉取：\n${status.trim()}`)
}

async function applySnapshot(workspaceRoot, snapshotDir, plan) {
  for (const file of plan.missing) {
    const target = path.join(workspaceRoot, file)
    await mkdir(path.dirname(target), { recursive: true })
    await cp(path.join(snapshotDir, file), target)
  }
  for (const file of plan.modified) {
    const target = path.join(workspaceRoot, file)
    const targetInfo = await lstat(target).catch(error => { if (error.code === 'ENOENT') return null; throw error })
    if (targetInfo?.isSymbolicLink()) throw new Error(`拒绝覆盖符号链接：${file}`)
    await mkdir(path.dirname(target), { recursive: true })
    if (BASELINE_JSON_FILES.has(file)) {
      const [localObj, snapObj] = await Promise.all([readPlainJsonObject(target), readPlainJsonObject(path.join(snapshotDir, file))])
      if (!localObj) throw new Error(`本地 ${file} 不是有效的 JSON 对象，请修复格式后再运行 template:pull`)
      if (!snapObj) throw new Error(`模板 ${file} 不是有效的 JSON 对象`)
      const merged = mergeBaselineJson(localObj, snapObj)
      await writeFile(target, JSON.stringify(merged, null, 2) + '\n')
    } else {
      await cp(path.join(snapshotDir, file), target)
    }
  }
  return plan.modified.length + plan.missing.length
}

function report(plan) {
  const lines = []
  if (plan.modified.length) lines.push(`已修改 ${plan.modified.length} 个模板文件：\n  ${plan.modified.join('\n  ')}`)
  if (plan.missing.length) lines.push(`缺失 ${plan.missing.length} 个模板文件：\n  ${plan.missing.join('\n  ')}`)
  if (plan.extra.length) lines.push(`项目侧多出 ${plan.extra.length} 个文件（模板此版本没有，不会被删除，请确认是否应回流模板）：\n  ${plan.extra.join('\n  ')}`)
  return lines
}

export async function initCommand(workspaceRoot, repo, base) {
  if (!repo || !base) throw new Error('缺少 --repo 或 --base 参数')
  if (existsSync(path.join(workspaceRoot, VERSION_FILE))) return `${VERSION_FILE} 已存在，保留原内容。`
  await writeVersionFile({ version: 1, repo, base, exclude: [] }, workspaceRoot)
  return `已创建 ${VERSION_FILE}（基于 ${base}）。此后用 npm run template:pull 升级、npm run template:check 检测本地漂移。`
}

export async function checkCommand(workspaceRoot, options = {}) {
  const config = await readVersionFile(workspaceRoot)
  if (!config) return { skipped: true }
  const sourceRepo = options.repo || config.repo
  const snapshot = await fetchSnapshot(sourceRepo, config.base)
  try {
    return { config, plan: await diffSnapshot(workspaceRoot, snapshot, config.exclude.map(normalize)) }
  } finally { rmSync(snapshot, { recursive: true, force: true }) }
}

export async function pullCommand(workspaceRoot, target, options = {}) {
  if (!target) throw new Error('缺少 --to <tag> 参数')
  const config = await readVersionFile(workspaceRoot)
  if (!config) throw new Error(`缺少 ${VERSION_FILE}，请先运行 template:init`)
  const extraExclude = config.exclude.map(normalize)
  await ensureCleanMirror(workspaceRoot, extraExclude)
  const sourceRepo = options.repo || config.repo
  const snapshot = await fetchSnapshot(sourceRepo, target)
  try {
    const plan = await diffSnapshot(workspaceRoot, snapshot, extraExclude)
    await assertNoNewSkillCollisions(workspaceRoot, snapshot, plan, extraExclude)
    const applied = await applySnapshot(workspaceRoot, snapshot, plan)
    await writeVersionFile({ ...config, base: target }, workspaceRoot)
    return { config, plan, applied, target }
  } finally { rmSync(snapshot, { recursive: true, force: true }) }
}

async function main(command) {
  const args = process.argv.slice(3)
  const flag = name => { const i = args.indexOf(`--${name}`); return i === -1 ? null : (args[i + 1] && !args[i + 1].startsWith('--') ? args[i + 1] : true) }

  if (command === 'init') {
    const repo = flag('repo'), base = flag('base')
    if (!repo || !base || base === true) throw new Error('用法：node scripts/template-sync.mjs init --repo <模板仓库地址> --base <tag>')
    console.log(await initCommand(root, repo, base))
    return
  }

  if (command === 'check') {
    const repoOverride = flag('repo') || process.env.AI_WORKSPACE_TEMPLATE_REPO
    const result = await checkCommand(root, { repo: typeof repoOverride === 'string' ? repoOverride : undefined })
    if (result.skipped) { console.log(`未配置 ${VERSION_FILE}，跳过模板同步检查（模板仓库自身或未登记基础版本的空间）。`); return }
    const lines = report(result.plan)
    if (result.plan.modified.length || result.plan.missing.length) {
      console.error(`检测到模板拥有路径与基础版本 ${result.config.base} 存在漂移，请回流模板或登记技术债：\n${lines.join('\n\n')}`)
      process.exitCode = 1
    } else {
      console.log(`模板拥有路径与基础版本 ${result.config.base} 一致。${lines.length ? '\n' + lines.join('\n\n') : ''}`)
    }
    return
  }

  if (command === 'pull') {
    const target = flag('to') || flag('version')
    const repoOverride = flag('repo') || process.env.AI_WORKSPACE_TEMPLATE_REPO
    if (target === true || !target) throw new Error('用法：node scripts/template-sync.mjs pull --to <tag> [--repo <地址或本地路径>]')
    const result = await pullCommand(root, target, { repo: typeof repoOverride === 'string' ? repoOverride : undefined })
    console.log(`已从 ${target} 同步 ${result.applied} 个模板文件，${VERSION_FILE} 更新为 ${target}。`)
    const extra = report({ ...result.plan, modified: [], missing: [] })
    if (extra.length) console.log(extra.join('\n\n'))
    console.log('请运行 npm run check 验证，再提交并在提交信息注明取自模板版本 ' + target + '。')
    return
  }

  throw new Error('用法：node scripts/template-sync.mjs init --repo <地址> --base <tag> | check | pull --to <tag>')
}

export { TEMPLATE_SPEC, diffSnapshot, collectFiles, fetchSnapshot, report }

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main(process.argv[2]).catch(error => { console.error(error.message); process.exitCode = 1 })
}
