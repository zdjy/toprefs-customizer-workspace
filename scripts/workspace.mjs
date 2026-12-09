import { spawnSync } from 'node:child_process'
import { constants } from 'node:fs'
import { access, chmod, copyFile, lstat, mkdir, readdir, readFile, realpath, rename, rmdir, stat, symlink, unlink, writeFile } from 'node:fs/promises'
import { homedir } from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { isCliEntrypoint, isDocPlaceholderValue, parseStrictCliArgs } from './cli-args.mjs'

const root = fileURLToPath(new URL('../', import.meta.url))
import {
  roleDefinitions as roles,
  AGENTS_PROJECTS_BEGIN,
  AGENTS_PROJECTS_END,
  PROJECTS_GROUP_THRESHOLD,
  validateConfig,
  isPortableExamplePath,
  normalizePortableExamplePath,
  toPortableExamplePath,
  buildAgentsProjectsGroupFiles,
  validateSharedExampleConfig,
  buildSharedExampleConfig,
  mergeSharedMetadataIntoLocal,
  CODEX_MCP_BEGIN,
  CODEX_MCP_END,
  renderAgentsProjectsBlock,
  replaceAgentsProjectsBlock,
  validateMcpConfig,
  renderCodexMcpBlock,
  sanitizeGitRemoteUrl,
} from '../harness/config.mjs'
export {
  CODEX_MCP_BEGIN,
  CODEX_MCP_END,
  PROJECTS_GROUP_THRESHOLD,
  validateConfig,
  buildAgentsProjectsGroupFiles,
  validateSharedExampleConfig,
  buildSharedExampleConfig,
  mergeSharedMetadataIntoLocal,
  renderAgentsProjectsBlock,
  replaceAgentsProjectsBlock,
  validateMcpConfig,
  renderCodexMcpBlock,
  sanitizeGitRemoteUrl,
} from '../harness/config.mjs'

const CODEX_MANAGED_BEGIN = '# BEGIN ai-workspace managed writable_roots'
const CODEX_MANAGED_END = '# END ai-workspace managed writable_roots'
export const CHILD_PARENTS_BEGIN = '<!-- BEGIN ai-workspace parent-links -->'
export const CHILD_PARENTS_END = '<!-- END ai-workspace parent-links -->'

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

function stripMarkdownCodeFences(raw) {
  const lines = []
  let fence = null
  for (const line of String(raw || '').split(/\r?\n/)) {
    if (!fence) {
      const open = line.match(/^\s{0,3}(`{3,}|~{3,})/)
      if (open) { fence = { ch: open[1][0], len: open[1].length }; continue }
      lines.push(line)
    } else if (new RegExp(`^\\s{0,3}${fence.ch}{${fence.len},}\\s*$`).test(line)) {
      fence = null
    }
  }
  return lines.join('\n')
}

function extractMarkdownH2Sections(raw) {
  const sections = []
  let fence = null
  let current = null
  for (const line of String(raw || '').split(/\r?\n/)) {
    if (!fence) {
      const open = line.match(/^\s{0,3}(`{3,}|~{3,})/)
      if (open) {
        fence = { ch: open[1][0], len: open[1].length }
        if (current) current.lines.push({ text: line, inFence: true, isFenceBorder: true })
        continue
      }
      const match = line.match(/^\s{0,3}##\s+(.+?)(?:\s+#+)?\s*$/)
      if (match) {
        current = { heading: match[1].trim(), lines: [] }
        sections.push(current)
        continue
      }
      if (current) current.lines.push({ text: line, inFence: false, isFenceBorder: false })
    } else {
      const isClose = new RegExp(`^\\s{0,3}${fence.ch}{${fence.len},}\\s*$`).test(line)
      if (current) current.lines.push({ text: line, inFence: true, isFenceBorder: isClose })
      if (isClose) fence = null
    }
  }
  return sections
}

const PURE_PLACEHOLDER_RE = /^(?:(?:todo|tbd|fixme|wip|placeholder|待补充|待填写|待完善|待补|待定|占位)(?:[\s:：\-—]*?(?:todo|tbd|fixme|wip|placeholder|待补充|待填写|待完善|待补|待定|占位|后续补充|稍后补充|暂缺))?|<[^<>\r\n]+>|\[(?:todo|tbd|待补充|待填写|待完善|待补|待定|占位)\]|\.{2,}|…+|[-—–_]+)[。.!！?？:：;；]*$/i
const BARE_NONE_RE = /^(?:无|暂无|没有|none|n\/a|nil)[。.!！?？:：;；]*$/i

function findEmptySectionReason(lines, { allowNone = false } = {}) {
  const meaningful = []
  let inHtmlComment = false
  for (const entry of lines) {
    if (entry.isFenceBorder) continue
    let raw = entry.text
    if (!entry.inFence) {
      if (inHtmlComment) {
        const end = raw.indexOf('-->')
        if (end === -1) continue
        raw = raw.slice(end + 3)
        inHtmlComment = false
      }
      raw = raw.replace(/<!--[\s\S]*?-->/g, ' ')
      const start = raw.indexOf('<!--')
      if (start !== -1) {
        raw = raw.slice(0, start)
        inHtmlComment = true
      }
      if (/^\s*#{3,6}\s+/.test(raw) || /^\s*(?:[-*_]\s*){3,}$/.test(raw)) continue
      raw = raw.replace(/^\s*(?:>\s*)+/, '').replace(/^\s*(?:[-*+]|\d+[.)])\s*(?:\[[ xX]\]\s*)?/, '')
    } else {
      raw = raw.replace(/^\s*(?:#|\/\/|\/\*+)\s*/, '').replace(/\s*\*+\/\s*$/, '')
    }
    const cleaned = raw.trim()
    if (cleaned) meaningful.push(cleaned)
  }
  if (!meaningful.length) return '内容为空'
  const isPlaceholder = line => {
    const unwrapped = line.replace(/^[*_~`]+|[*_~`]+$/g, '').trim()
    return !unwrapped || PURE_PLACEHOLDER_RE.test(unwrapped) || (!allowNone && BARE_NONE_RE.test(unwrapped))
  }
  if (meaningful.every(isPlaceholder)) return '仅包含占位内容（如 TODO/待补充）'
  return null
}

function findPersonalHomePath(raw) {
  const unixMatch = String(raw || '').match(/(?:^|[^A-Za-z0-9_.-])(\/(?:Users|home)\/[A-Za-z0-9._-]+\/[^\s`'")>\]]*)/)
  if (unixMatch) return unixMatch[1]
  const winMatch = String(raw || '').match(/([A-Za-z]:\\Users\\[A-Za-z0-9._-]+\\[^\s`'")>\]]*)/)
  return winMatch ? winMatch[1] : null
}

function findPlaintextSecret(raw) {
  const text = String(raw || '')
  const patterns = [
    { label: '私钥头', re: /-----BEGIN [A-Z0-9 ]*PRIVATE KEY-----/ },
    { label: '明文 Token（ghp_/github_pat_/sk-/AIza）', re: /\b(?:ghp_[A-Za-z0-9]{20,}|github_pat_[A-Za-z0-9_]{20,}|sk-[A-Za-z0-9_-]{20,}|AIza[0-9A-Za-z_-]{20,})\b/ },
    { label: '明文 Bearer 凭据', re: /\bBearer\s+(?!\$|\{|\<)[A-Za-z0-9._-]{16,}\b/ },
  ]
  for (const item of patterns) {
    if (item.re.test(text)) return item.label
  }
  return null
}

const REQUIRED_VERIFY_SKILL_SECTIONS = [
  { label: '前置体检（Doctor）', re: /前置体检|\bDoctor\b/i },
  { label: '隔离启动与驱动方式（Launch/Drive）', re: /启动|驱动|\bLaunch\b|\bDrive\b/i },
  { label: '证据留存（Proof）', re: /证据留存|\bProof\b/i },
  { label: '安全清理（Cleanup）', re: /安全清理|\bCleanup\b/i },
]

const REQUIRED_VERIFY_FEATURE_HEADINGS = ['子功能', '用户视角入口', '驱动与验收步骤', 'Gotchas']

export async function checkVerifySkills(config, workspaceRoot = root) {
  const skillsRoot = path.join(workspaceRoot, '.agents/skills')
  const entries = await readdir(skillsRoot, { withFileTypes: true }).catch(err => {
    if (err.code === 'ENOENT') return []
    throw err
  })

  const knownIds = new Set((config?.projects || []).map(p => p.id))
  try {
    const exampleCfg = validateConfig(JSON.parse(await readFile(path.join(workspaceRoot, 'code/projects.example.json'), 'utf8')))
    for (const item of exampleCfg.projects) knownIds.add(item.id)
  } catch { /* ignore absent example config in isolated fixtures */ }

  const verifyDirs = entries
    .filter(entry => entry.name.startsWith('verify-') && entry.name !== 'verify-workspace')
    .sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0))

  const checkedSkills = []
  for (const entry of verifyDirs) {
    const skillName = entry.name
    const projectId = skillName.slice('verify-'.length)
    const skillDir = path.join(skillsRoot, skillName)
    if (entry.isSymbolicLink() || !entry.isDirectory()) {
      throw new Error(`复验技能 .agents/skills/${skillName} 必须为普通目录（不支持符号链接或单文件）`)
    }
    if (!projectId || !knownIds.has(projectId)) {
      throw new Error(`复验技能 ${skillName} 未对应已登记的业务工程 ID（当前已登记：${[...knownIds].join(', ') || '无'}）`)
    }

    const skillFile = path.join(skillDir, 'SKILL.md')
    const skillStat = await lstat(skillFile).catch(err => { if (err.code === 'ENOENT') return null; throw err })
    if (!skillStat || !skillStat.isFile() || skillStat.isSymbolicLink()) {
      throw new Error(`复验技能 ${skillName} 缺少有效的 SKILL.md 文件`)
    }
    const skillRaw = await readFile(skillFile, 'utf8')
    if (!/^---\r?\n[\s\S]*?\r?\n---(?:\r?\n|$)/.test(skillRaw)) {
      throw new Error(`复验技能 ${skillName}/SKILL.md 缺少 YAML frontmatter`)
    }
    const meta = parseSkillFrontmatterSummary(skillRaw, '')
    if (meta.name !== skillName || !meta.description) {
      throw new Error(`复验技能 ${skillName}/SKILL.md 的 frontmatter name 须为 ${skillName} 且包含非空 description`)
    }
    const leakedSkillPath = findPersonalHomePath(skillRaw)
    if (leakedSkillPath) {
      throw new Error(`复验技能 ${skillName}/SKILL.md 不得包含本机个人绝对路径（${leakedSkillPath}），请改用工程相对路径或 ~`)
    }

    const skillSections = extractMarkdownH2Sections(skillRaw)
    for (const section of REQUIRED_VERIFY_SKILL_SECTIONS) {
      const matched = skillSections.filter(item => section.re.test(item.heading))
      if (!matched.length) {
        throw new Error(`复验技能 ${skillName}/SKILL.md 缺少必备二级章节「${section.label}」`)
      }
      const reasons = matched.map(item => findEmptySectionReason(item.lines))
      if (reasons.every(Boolean)) {
        throw new Error(`复验技能 ${skillName}/SKILL.md 的必备二级章节「${section.label}」${reasons[0]}，请补充具体可执行说明或写明阻塞原因`)
      }
    }

    const featuresDir = path.join(skillDir, 'features')
    const featuresStat = await lstat(featuresDir).catch(err => { if (err.code === 'ENOENT') return null; throw err })
    if (!featuresStat || !featuresStat.isDirectory() || featuresStat.isSymbolicLink()) {
      throw new Error(`复验技能 ${skillName} 缺少 features/ 功能验收目录`)
    }

    const featureEntries = await readdir(featuresDir, { withFileTypes: true })
    const readmeInfo = await lstat(path.join(featuresDir, 'README.md')).catch(err => { if (err.code === 'ENOENT') return null; throw err })
    if (!readmeInfo || !readmeInfo.isFile() || readmeInfo.isSymbolicLink()) {
      throw new Error(`复验技能 ${skillName}/features/ 缺少索引文件 README.md`)
    }
    const readmeRaw = await readFile(path.join(featuresDir, 'README.md'), 'utf8')
    const leakedReadmePath = findPersonalHomePath(readmeRaw)
    if (leakedReadmePath) {
      throw new Error(`复验技能 ${skillName}/features/README.md 不得包含本机个人绝对路径（${leakedReadmePath}）`)
    }

    const featureDocs = featureEntries
      .filter(item => item.name.endsWith('.md') && item.name !== 'README.md')
      .sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0))
    if (!featureDocs.length) {
      throw new Error(`复验技能 ${skillName}/features/ 至少需包含 1 份核心路径验收文档（除 README.md 外）`)
    }

    const extractLocalLinks = raw => {
      const stripped = stripMarkdownCodeFences(raw).replace(/(`+)[\s\S]*?\1/g, m => ' '.repeat(m.length))
      const linkRe = /(?<!!)\[[^\]]+\]\(\s*(?:<([^>\r\n]+)>|([^)\s#?]+))(?:[?#][^)]*)?\s*\)/g
      const hrefs = []
      let match
      while ((match = linkRe.exec(stripped)) !== null) {
        const href = (match[1] || match[2] || '').trim()
        if (!href || href.startsWith('#') || /^(?:[a-z][a-z0-9+.-]*:|\/\/)/i.test(href)) continue
        hrefs.push(href)
      }
      return hrefs
    }
    const safeDecode = value => { try { return decodeURIComponent(value) } catch { return value } }

    const indexedFeatures = new Set()
    const brokenReadmeLinks = []
    for (const href of extractLocalLinks(readmeRaw)) {
      const targetPath = path.resolve(featuresDir, safeDecode(href))
      const relToSkill = path.relative(skillDir, targetPath).split(path.sep).join('/')
      if (relToSkill.startsWith('..') || path.isAbsolute(relToSkill)) continue
      const linkedStat = await lstat(targetPath).catch(() => null)
      if (!linkedStat || !linkedStat.isFile() || linkedStat.isSymbolicLink()) {
        brokenReadmeLinks.push(href)
        continue
      }
      if (path.dirname(targetPath) === featuresDir && path.basename(targetPath).endsWith('.md') && path.basename(targetPath) !== 'README.md') {
        indexedFeatures.add(path.basename(targetPath))
      }
    }
    const missingFromIndex = featureDocs.map(doc => doc.name).filter(name => !indexedFeatures.has(name))
    if (brokenReadmeLinks.length && missingFromIndex.length) {
      throw new Error(`复验技能 ${skillName}/features/README.md 索引与用例不一致：失效链接（${brokenReadmeLinks.join('、')}）；漏列用例（${missingFromIndex.join('、')}）`)
    }
    if (brokenReadmeLinks.length) {
      throw new Error(`复验技能 ${skillName}/features/README.md 存在失效链接：${brokenReadmeLinks.join('、')}`)
    }
    if (missingFromIndex.length) {
      throw new Error(`复验技能 ${skillName}/features/README.md 漏列了验收用例：${missingFromIndex.join('、')}`)
    }

    for (const docEntry of featureDocs) {
      if (docEntry.isSymbolicLink() || !docEntry.isFile()) {
        throw new Error(`复验技能 ${skillName}/features/${docEntry.name} 必须为普通文件`)
      }
      const docRaw = await readFile(path.join(featuresDir, docEntry.name), 'utf8')
      const leakedDocPath = findPersonalHomePath(docRaw)
      if (leakedDocPath) {
        throw new Error(`复验技能 ${skillName}/features/${docEntry.name} 不得包含本机个人绝对路径（${leakedDocPath}）`)
      }
      const docSections = extractMarkdownH2Sections(docRaw)
      for (const reqHeading of REQUIRED_VERIFY_FEATURE_HEADINGS) {
        const matched = docSections.filter(item => item.heading === reqHeading || item.heading.startsWith(`${reqHeading} `) || item.heading.startsWith(`${reqHeading}（`))
        if (!matched.length) {
          throw new Error(`复验技能 ${skillName}/features/${docEntry.name} 缺少固定二级标题「## ${reqHeading}」`)
        }
        const reasons = matched.map(item => findEmptySectionReason(item.lines, { allowNone: reqHeading === 'Gotchas' }))
        if (reasons.every(Boolean)) {
          throw new Error(`复验技能 ${skillName}/features/${docEntry.name} 的「## ${reqHeading}」${reasons[0]}，请补充具体步骤或写明阻塞原因`)
        }
      }
      const brokenDocLinks = []
      for (const href of extractLocalLinks(docRaw)) {
        const targetPath = path.resolve(featuresDir, safeDecode(href))
        const relToSkill = path.relative(skillDir, targetPath).split(path.sep).join('/')
        if (relToSkill.startsWith('..') || path.isAbsolute(relToSkill)) continue
        const linkedStat = await lstat(targetPath).catch(() => null)
        if (!linkedStat || !linkedStat.isFile() || linkedStat.isSymbolicLink()) {
          brokenDocLinks.push(href)
        }
      }
      if (brokenDocLinks.length) {
        throw new Error(`复验技能 ${skillName}/features/${docEntry.name} 存在失效链接：${brokenDocLinks.join('、')}`)
      }
    }

    const scriptModes = new Map()
    const scriptsDir = path.join(skillDir, 'scripts')
    const scriptsStat = await lstat(scriptsDir).catch(err => { if (err.code === 'ENOENT') return null; throw err })
    if (scriptsStat) {
      if (!scriptsStat.isDirectory() || scriptsStat.isSymbolicLink()) {
        throw new Error(`复验技能 ${skillName}/scripts 必须为普通目录（不支持符号链接或单文件）`)
      }
      const scriptEntries = (await readdir(scriptsDir, { withFileTypes: true }))
        .filter(item => !item.name.startsWith('.'))
        .sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0))
      for (const scriptEntry of scriptEntries) {
        if (scriptEntry.isSymbolicLink() || !scriptEntry.isFile()) {
          throw new Error(`复验技能 ${skillName}/scripts/${scriptEntry.name} 必须为普通文件`)
        }
        const scriptPath = path.join(scriptsDir, scriptEntry.name)
        const scriptFileStat = await stat(scriptPath)
        scriptModes.set(scriptEntry.name, scriptFileStat.mode)
        const scriptRaw = await readFile(scriptPath, 'utf8')
        const leakedScriptPath = findPersonalHomePath(scriptRaw)
        if (leakedScriptPath) {
          throw new Error(`复验技能 ${skillName}/scripts/${scriptEntry.name} 不得包含本机个人绝对路径（${leakedScriptPath}）`)
        }
        const leakedSecret = findPlaintextSecret(scriptRaw)
        if (leakedSecret) {
          throw new Error(`复验技能 ${skillName}/scripts/${scriptEntry.name} 疑似包含明文凭据（${leakedSecret}），请改用环境变量引用`)
        }
      }
    }

    const INTERPRETER_RE = /^(?:sh|bash|zsh|dash|ksh|fish|python(?:\d+(?:\.\d+)*)?|node|deno|bun|ruby|perl|pwsh|powershell|source|\.)$/i
    const escapedSkill = skillName.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
    const skillPrefixRe = new RegExp(`^(?:\\.\\/)?\\.agents\\/skills\\/${escapedSkill}\\/scripts\\/([^/\\s"'` + '`' + `]+)$`)
    const PLACEHOLDER_RE = /[<>$*?{}]/
    const matchSkillScriptToken = (token, { allowBare, allowParent }) => {
      if (!token || PLACEHOLDER_RE.test(token)) return null
      let m = token.match(/^\.\/scripts\/([^/\s"'`]+)$/)
      if (m) return { scriptName: m[1], invocation: token, explicit: true }
      if (allowParent) {
        m = token.match(/^\.\.\/scripts\/([^/\s"'`]+)$/)
        if (m) return { scriptName: m[1], invocation: token, explicit: true }
      }
      m = token.match(skillPrefixRe)
      if (m) return { scriptName: m[1], invocation: token, explicit: true }
      if (allowBare) {
        m = token.match(/^scripts\/([^/\s"'`]+)$/)
        if (m) return { scriptName: m[1], invocation: token, explicit: false }
      }
      return null
    }
    const parseScriptSegment = (segment, { allowBareDirect, allowBareInterpreter, allowParent }) => {
      let rest = segment.trim().replace(/^\$\s+/, '')
      if (!rest || rest.startsWith('#')) return null
      let hadEnv = false
      while (true) {
        const envMatch = rest.match(/^[A-Za-z_][A-Za-z0-9_]*=(?:"[^"]*"|'[^']*'|[^\s]*)\s+/)
        if (envMatch) { hadEnv = true; rest = rest.slice(envMatch[0].length); continue }
        const wrapMatch = rest.match(/^(?:exec|time|nohup|sudo|env)\s+(?:-[^\s]+\s+)*/)
        if (wrapMatch) { rest = rest.slice(wrapMatch[0].length); continue }
        break
      }
      const tokens = rest.split(/\s+/).map(t => t.replace(/^["']|["']$/g, '')).filter(Boolean)
      if (!tokens.length) return null
      const firstToken = tokens[0]
      if (INTERPRETER_RE.test(path.basename(firstToken))) {
        const isBareInterpreter = !/[\\/]/.test(firstToken)
        let argToken = null
        for (let i = 1; i < tokens.length; i++) {
          const tok = tokens[i]
          if (tok === '--') { argToken = tokens[i + 1] || null; break }
          if (/^-[cm]$/.test(tok)) return null
          if (tok.startsWith('-')) continue
          argToken = tok
          break
        }
        const hit = matchSkillScriptToken(argToken, { allowBare: allowBareInterpreter && isBareInterpreter, allowParent })
        if (!hit) return null
        return { ...hit, direct: false, checkMissing: hit.explicit || !allowParent }
      }
      const hit = matchSkillScriptToken(firstToken, { allowBare: allowBareDirect || hadEnv, allowParent })
      if (!hit) return null
      return { ...hit, direct: true, checkMissing: hit.explicit || !allowParent }
    }
    const collectScriptInvocations = (raw, allowParent) => {
      const found = []
      const lines = String(raw || '').split(/\r?\n/)
      let fence = null
      let fenceLang = ''
      const nonFenceLines = []
      for (const line of lines) {
        if (!fence) {
          const open = line.match(/^\s{0,3}(`{3,}|~{3,})\s*([^\s]*)/)
          if (open) { fence = { ch: open[1][0], len: open[1].length }; fenceLang = (open[2] || '').toLowerCase(); continue }
          nonFenceLines.push(line)
        } else if (new RegExp(`^\\s{0,3}${fence.ch}{${fence.len},}\\s*$`).test(line)) {
          fence = null
          fenceLang = ''
        } else if (!fenceLang || /^(?:sh|bash|zsh|shell|console)$/.test(fenceLang)) {
          for (const seg of line.split(/&&|\|\||[;|]/)) {
            const hit = parseScriptSegment(seg, { allowBareDirect: true, allowBareInterpreter: !allowParent, allowParent })
            if (hit) found.push(hit)
          }
        }
      }
      const prose = nonFenceLines.join('\n')
      const inlineCodeRe = /(`+)([^`\r\n]+)\1/g
      let codeMatch
      while ((codeMatch = inlineCodeRe.exec(prose)) !== null) {
        for (const seg of codeMatch[2].split(/&&|\|\||[;|]/)) {
          const hit = parseScriptSegment(seg, { allowBareDirect: false, allowBareInterpreter: !allowParent, allowParent })
          if (hit) found.push(hit)
        }
      }
      const plainProse = prose
        .replace(/(`+)[^`\r\n]+\1/g, ' ')
        .replace(/!?\[[^\]]*\]\([^)]*\)/g, ' ')
      const plainDirectRe = new RegExp(`(?:^|[\\s(\"'（【；;])((?:\\.\\/|\\.\\.\\/)?(?:\\.agents\\/skills\\/${escapedSkill}\\/)?scripts\\/[^/\\s\"'\\)\\]）】；;,。]+)`, 'g')
      let pm
      while ((pm = plainDirectRe.exec(plainProse)) !== null) {
        const token = pm[1]
        if (!token.startsWith('./') && !token.startsWith('../')) continue
        const before = plainProse.slice(0, pm.index).trimEnd().split(/\s+/).pop() || ''
        const hit = matchSkillScriptToken(token, { allowBare: false, allowParent })
        if (hit) found.push({ ...hit, direct: !INTERPRETER_RE.test(path.basename(before)), checkMissing: true })
      }
      return found
    }
    const docsToCheck = [
      { label: 'SKILL.md', raw: skillRaw, allowParent: false },
      ...await Promise.all(featureDocs.map(async docEntry => ({
        label: `features/${docEntry.name}`,
        raw: await readFile(path.join(featuresDir, docEntry.name), 'utf8'),
        allowParent: true,
      }))),
    ]
    for (const doc of docsToCheck) {
      for (const { scriptName, invocation, direct, checkMissing } of collectScriptInvocations(doc.raw, doc.allowParent)) {
        if (!scriptModes.has(scriptName)) {
          if (checkMissing) {
            throw new Error(`复验技能 ${skillName}/${doc.label} 调用了不存在的脚本 ${invocation}（缺少 scripts/${scriptName}）`)
          }
          continue
        }
        if (process.platform !== 'win32' && direct) {
          const mode = scriptModes.get(scriptName)
          if ((mode & 0o111) === 0) {
            throw new Error(`复验技能 ${skillName}/${doc.label} 以直接执行方式调用了 ${invocation}，但 scripts/${scriptName} 缺少可执行权限（请执行 chmod +x 或在手册中改为显式解释器调用如 sh scripts/${scriptName}）`)
          }
        }
      }
    }

    for (const href of extractLocalLinks(skillRaw)) {
      const targetPath = path.resolve(skillDir, safeDecode(href))
      const relToSkill = path.relative(skillDir, targetPath).split(path.sep).join('/')
      if (relToSkill.startsWith('features/') || relToSkill === 'features' || relToSkill.startsWith('scripts/') || relToSkill === 'scripts') {
        const linkedStat = await lstat(targetPath).catch(() => null)
        if (!linkedStat || !linkedStat.isFile() || linkedStat.isSymbolicLink()) {
          throw new Error(`复验技能 ${skillName}/SKILL.md 引用了不存在的验收文件：${href}`)
        }
      }
    }

    checkedSkills.push(skillName)
  }

  return { checked: checkedSkills.length, skills: checkedSkills }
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

export async function checkMcpConfig(workspaceRoot = root) {
  const mcpPath = path.join(workspaceRoot, '.mcp.json')
  const info = await lstat(mcpPath).catch(err => { if (err.code === 'ENOENT') return null; throw err })
  if (!info) return null
  if (info.isSymbolicLink() || !info.isFile()) {
    throw new Error('.mcp.json 必须为普通文件，不能使用符号链接')
  }
  let parsed
  try {
    parsed = JSON.parse(await readFile(mcpPath, 'utf8'))
  } catch {
    throw new Error('.mcp.json 无法读取或 JSON 格式无效')
  }
  return validateMcpConfig(parsed)
}

function extractManagedTomlBlock(raw, beginMarker, endMarker) {
  const startIdx = raw.indexOf(beginMarker)
  const endIdx = startIdx === -1 ? -1 : raw.indexOf(endMarker, startIdx + beginMarker.length)
  if (startIdx === -1 || endIdx === -1) {
    return { found: false, block: '', rest: raw }
  }
  const block = raw.slice(startIdx, endIdx + endMarker.length)
  const prefix = raw.slice(0, startIdx).replace(/\s+$/, '')
  const suffix = raw.slice(endIdx + endMarker.length).replace(/^\s+/, '')
  const rest = [prefix, suffix].filter(Boolean).join('\n\n')
  return { found: true, block, rest }
}

function findManualCodexMcpNames(unmanagedToml) {
  const names = new Set()
  const re = /^\s*\[mcp_servers\.(?:"([^"\r\n]+)"|'([^'\r\n]+)'|([A-Za-z0-9_-]+))(?:\.|\])/gm
  let match
  while ((match = re.exec(unmanagedToml)) !== null) {
    const name = match[1] || match[2] || match[3]
    if (name) names.add(name)
  }
  return names
}

export async function syncCodexLocalConfig(workspaceRoot = root) {
  const loaded = await loadEffectiveExternalProjects(workspaceRoot)
  let mcpState = { valid: true, config: null }
  try {
    mcpState = { valid: true, config: await checkMcpConfig(workspaceRoot) }
  } catch {
    mcpState = { valid: false, config: null }
  }
  if (!loaded && !mcpState.config) return false

  const codexDir = path.join(workspaceRoot, '.codex')
  const configPath = path.join(codexDir, 'config.toml')
  const dirInfo = await lstat(codexDir).catch(err => { if (err.code === 'ENOENT') return null; throw err })
  if (dirInfo?.isSymbolicLink()) return false
  const fileInfo = await lstat(configPath).catch(err => { if (err.code === 'ENOENT') return null; throw err })
  if (fileInfo?.isSymbolicLink()) return false

  const existingRaw = fileInfo ? await readFile(configPath, 'utf8') : ''
  const rootsExtracted = extractManagedTomlBlock(existingRaw, CODEX_MANAGED_BEGIN, CODEX_MANAGED_END)
  const mcpExtracted = extractManagedTomlBlock(rootsExtracted.rest, CODEX_MCP_BEGIN, CODEX_MCP_END)
  const unmanaged = mcpExtracted.rest.trim()

  const dirs = loaded ? loaded.dirs : []
  let nextRootsBlock = ''
  if (!loaded) {
    nextRootsBlock = rootsExtracted.block
  } else if (dirs.length && !/^\s*\[sandbox_workspace_write(?:\.|\])/m.test(unmanaged)) {
    nextRootsBlock = [
      CODEX_MANAGED_BEGIN,
      '[sandbox_workspace_write]',
      'writable_roots = [',
      ...dirs.map((dir, index) => `  ${JSON.stringify(dir)}${index + 1 < dirs.length ? ',' : ''}`),
      ']',
      CODEX_MANAGED_END,
    ].join('\n')
  }

  let nextMcpBlock = ''
  if (!mcpState.valid) {
    nextMcpBlock = mcpExtracted.block
  } else if (mcpState.config) {
    const skipNames = findManualCodexMcpNames(unmanaged)
    nextMcpBlock = renderCodexMcpBlock(mcpState.config, {
      skipNames,
      resolveCwd: cwd => resolveProjectPath(cwd, workspaceRoot),
      warn: console.warn,
    })
  }

  const parts = [unmanaged, nextRootsBlock, nextMcpBlock].filter(Boolean)
  if (!parts.length) {
    if (fileInfo) {
      await unlink(configPath).catch(err => { if (err.code !== 'ENOENT') throw err })
      await rmdir(codexDir).catch(() => {})
    }
    return false
  }

  const nextRaw = parts.join('\n\n') + '\n'
  if (fileInfo && nextRaw === existingRaw) return false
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

async function readWorkspaceLabel(workspaceRoot, canonicalRoot) {
  for (const rel of ['code/projects.example.json', 'code/projects.local.json']) {
    try {
      const parsed = JSON.parse(await readFile(path.join(workspaceRoot, rel), 'utf8'))
      const name = typeof parsed?.workspace?.name === 'string' ? parsed.workspace.name.trim() : ''
      if (name) return name.replace(/[\[\]\r\n]+/g, ' ').trim()
    } catch { /* ignore */ }
  }
  return path.basename(canonicalRoot).replace(/[\[\]\r\n]+/g, ' ').trim()
}

function contentHasWorkspaceBacklink(content, entryLink, canonicalTarget, canonicalRoot) {
  const normalizedEntry = entryLink.replace(/^\.\//, '')
  if (content.includes(entryLink) || (normalizedEntry && content.includes(normalizedEntry))) return true
  const targetAgentsAbs = path.join(canonicalRoot, 'AGENTS.md')
  const wsDirName = path.basename(canonicalRoot)
  const refPattern = /([A-Za-z0-9_.\u4e00-\u9fa5/-]+\/AGENTS\.md)/g
  let match
  while ((match = refPattern.exec(content)) !== null) {
    const ref = match[1]
    if (path.resolve(canonicalTarget, ref) === targetAgentsAbs) return true
    if (ref === `${wsDirName}/AGENTS.md` || ref.endsWith(`/${wsDirName}/AGENTS.md`)) return true
  }
  return false
}

function logLocalConfigUpdate(io, { agentLinksChanged = false, claude = false, codex = false } = {}) {
  if (!io || (!agentLinksChanged && !claude && !codex)) return false
  io.log('提示：本机 Agent 配置已更新，可以继续当前任务。')
  return true
}

export async function ensureChildAgentEntry(targetDir, workspaceRoot = root, project = {}, exampleProject = null, io = console) {
  const canonicalRoot = await realpath(workspaceRoot).catch(() => path.resolve(workspaceRoot))
  const canonicalTarget = await canonicalizeTarget(targetDir)
  if (!isOutsideWorkspace(canonicalRoot, canonicalTarget)) return false
  const entryLink = computeChildEntryLink(workspaceRoot, exampleProject, canonicalRoot, canonicalTarget)
  const wsLabel = await readWorkspaceLabel(workspaceRoot, canonicalRoot)
  const bullet = `- [${wsLabel} · workspace 工作规则](${entryLink})`
  const agentsPath = path.join(targetDir, 'AGENTS.md')
  const claudePath = path.join(targetDir, 'CLAUDE.md')
  const existingInfo = await lstat(agentsPath).catch(err => { if (err.code === 'ENOENT') return null; throw err })
  if (existingInfo) {
    if (existingInfo.isFile() && !existingInfo.isSymbolicLink()) {
      const content = await readFile(agentsPath, 'utf8').catch(() => '')
      const startIdx = content.indexOf(CHILD_PARENTS_BEGIN)
      const endIdx = startIdx === -1 ? -1 : content.indexOf(CHILD_PARENTS_END, startIdx + CHILD_PARENTS_BEGIN.length)
      if (startIdx !== -1 && endIdx !== -1) {
        const inner = content.slice(startIdx + CHILD_PARENTS_BEGIN.length, endIdx)
        if (contentHasWorkspaceBacklink(inner, entryLink, canonicalTarget, canonicalRoot)) return false
        const existingLines = inner.split(/\r?\n/).map(line => line.trim()).filter(Boolean)
        const nextBlock = [CHILD_PARENTS_BEGIN, ...existingLines, bullet, CHILD_PARENTS_END].join('\n')
        const nextContent = content.slice(0, startIdx) + nextBlock + content.slice(endIdx + CHILD_PARENTS_END.length)
        await writeFile(agentsPath, nextContent)
        await writeFile(claudePath, '@AGENTS.md\n', { flag: 'wx' }).catch(err => { if (err.code !== 'EEXIST') throw err })
        io.log(`已为共用业务工程 ${project.id || path.basename(targetDir)} 的根 AGENTS.md 追加本空间回指入口 ${entryLink}（请核对后在业务仓新分支提交）。`)
        return true
      }
      if (!contentHasWorkspaceBacklink(content, entryLink, canonicalTarget, canonicalRoot)) {
        io.log(`提示：业务工程 ${project.id || path.basename(targetDir)} 已有根 AGENTS.md（未覆盖），尚未包含指向 ${entryLink} 的回指链接；若为多项目共用仓请在其新分支补充本空间入口，若为首次纳管存量老仓可按 .agents/skills/repo-onboard/SKILL.md 做 4 桶资产盘点去重。`)
      }
    }
    return false
  }
  const body = [
    '# 项目 Agent 入口',
    '',
    '开始任何 AI 任务前，先按当前任务所属项目读取对应空间的 `AGENTS.md`（若直接在本仓启动且关联多个空间，先向用户确认本次所属项目），再按其中指引读取集中工程规则和当前权威知识：',
    '',
    CHILD_PARENTS_BEGIN,
    bullet,
    CHILD_PARENTS_END,
    '',
    '设计、架构和工程契约变更必须在同一次任务中同步沉淀到对应知识空间并完成验证；只改源码或 README 不算完成。默认路径失效时先只读定位正确空间，不跳过集中规则。',
    '',
    '## 本仓速查（按需保留）',
    '',
    '- 目录分工、启动命令、类型检查与单测命令等**仅属本仓**的说明可写在此处；若本仓已有独立的单仓领域规范（如特定制作/生成细则），保留在本节下方即可，不复制跨仓通用规范或技术设计副本。',
    '',
  ].join('\n')
  await writeFile(agentsPath, body, { flag: 'wx' })
  await writeFile(claudePath, '@AGENTS.md\n', { flag: 'wx' }).catch(err => { if (err.code !== 'EEXIST') throw err })
  io.log(`已为业务工程 ${project.id || path.basename(targetDir)} 自动生成根 AGENTS.md 与 CLAUDE.md 回指入口（请核对后在业务仓提交）。`)
  return true
}

async function syncAgentsGroupFiles(workspaceRoot, validatedExample) {
  const expected = buildAgentsProjectsGroupFiles(validatedExample)
  const expectedEntries = Object.entries(expected)
  const groupsDir = path.join(workspaceRoot, 'code/groups')
  const dirInfo = await lstat(groupsDir).catch(err => { if (err.code === 'ENOENT') return null; throw err })
  if (dirInfo && (dirInfo.isSymbolicLink() || !dirInfo.isDirectory())) {
    throw new Error('code/groups 必须为普通目录，不能使用符号链接')
  }
  let changed = false
  if (expectedEntries.length) {
    await mkdir(groupsDir, { recursive: true })
    for (const [relPath, content] of expectedEntries) {
      const target = path.join(workspaceRoot, relPath)
      const info = await lstat(target).catch(err => { if (err.code === 'ENOENT') return null; throw err })
      if (info && (info.isSymbolicLink() || !info.isFile())) {
        throw new Error(`${relPath} 必须为普通文件，不能使用符号链接`)
      }
      const prev = info ? await readFile(target, 'utf8') : null
      if (prev !== content) {
        await writeFile(target, content)
        changed = true
      }
    }
  }
  const afterDirInfo = expectedEntries.length ? { isDirectory: () => true } : dirInfo
  if (afterDirInfo) {
    const entries = await readdir(groupsDir, { withFileTypes: true }).catch(() => [])
    for (const entry of entries) {
      const rel = `code/groups/${entry.name}`
      if (entry.name.endsWith('.md') && !Object.hasOwn(expected, rel)) {
        await unlink(path.join(groupsDir, entry.name)).catch(err => { if (err.code !== 'ENOENT') throw err })
        changed = true
      }
    }
    if (!expectedEntries.length) {
      await rmdir(groupsDir).catch(() => {})
    }
  }
  return changed
}

async function checkAgentsGroupFiles(workspaceRoot, validatedExample) {
  const expected = buildAgentsProjectsGroupFiles(validatedExample)
  const groupsDir = path.join(workspaceRoot, 'code/groups')
  const dirInfo = await lstat(groupsDir).catch(err => { if (err.code === 'ENOENT') return null; throw err })
  if (dirInfo && (dirInfo.isSymbolicLink() || !dirInfo.isDirectory())) {
    throw new Error('code/groups 必须为普通目录，不能使用符号链接')
  }
  for (const [relPath, content] of Object.entries(expected)) {
    const target = path.join(workspaceRoot, relPath)
    const info = await lstat(target).catch(err => { if (err.code === 'ENOENT') return null; throw err })
    if (!info || info.isSymbolicLink() || !info.isFile()) {
      throw new Error(`缺少工程分组索引文件 ${relPath}，请运行 npm run workspace:init 同步`)
    }
    const actual = await readFile(target, 'utf8')
    if (actual !== content) {
      throw new Error(`工程分组索引 ${relPath} 与 code/projects.example.json 不一致，请运行 npm run workspace:init 同步`)
    }
  }
  if (dirInfo) {
    const entries = await readdir(groupsDir, { withFileTypes: true })
    for (const entry of entries) {
      if (entry.name.endsWith('.md') && !Object.hasOwn(expected, `code/groups/${entry.name}`)) {
        throw new Error(`存在过期的工程分组文件 code/groups/${entry.name}，请运行 npm run workspace:init 同步清理`)
      }
    }
  }
}

export async function syncAgentsProjectsBlock(workspaceRoot = root) {
  const examplePath = path.join(workspaceRoot, 'code/projects.example.json')
  const agentsPath = path.join(workspaceRoot, 'AGENTS.md')
  let exampleRaw
  try { exampleRaw = await readFile(examplePath, 'utf8') }
  catch (error) { if (error.code === 'ENOENT') return false; throw error }
  const validatedExample = validateConfig(JSON.parse(exampleRaw))
  let changed = await syncAgentsGroupFiles(workspaceRoot, validatedExample)
  const agentsInfo = await lstat(agentsPath).catch(error => { if (error.code === 'ENOENT') return null; throw error })
  if (!agentsInfo || !agentsInfo.isFile() || agentsInfo.isSymbolicLink()) return changed
  const raw = await readFile(agentsPath, 'utf8')
  const nextRaw = replaceAgentsProjectsBlock(raw, validatedExample)
  if (nextRaw !== null && nextRaw !== raw) {
    await writeFile(agentsPath, nextRaw)
    changed = true
  }
  return changed
}

export async function syncLocalMetadataFromExample(workspaceRoot = root, selectedIds = null) {
  const examplePath = path.join(workspaceRoot, 'code/projects.example.json')
  const localPath = path.join(workspaceRoot, 'code/projects.local.json')
  let exampleRaw, localRaw
  try {
    ;[exampleRaw, localRaw] = await Promise.all([readFile(examplePath, 'utf8'), readFile(localPath, 'utf8')])
  } catch (error) {
    if (error.code === 'ENOENT') return { changed: false, updatedIds: [] }
    throw error
  }
  const merged = mergeSharedMetadataIntoLocal(JSON.parse(localRaw), JSON.parse(exampleRaw), selectedIds)
  if (!merged.changed) return { changed: false, updatedIds: [] }
  await writeFile(localPath, JSON.stringify(merged.config, null, 2) + '\n')
  return { changed: true, updatedIds: merged.updatedIds }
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
    throw new Error('AGENTS.md 中的共享业务工程速览与 code/projects.example.json 不一致（勿直接手改受管块；新增工程请用 npm run workspace:add -- <路径或Git地址>，或运行 npm run workspace:init 重新同步）')
  }
  await checkAgentsGroupFiles(workspaceRoot, exampleConfig)
  return true
}

async function ensureMediaManifestIfMissing(workspaceRoot = root) {
  const mediaDir = path.join(workspaceRoot, 'public/media')
  const manifestPath = path.join(workspaceRoot, 'src/generated/media-dimensions.json')
  const mediaStat = await stat(mediaDir).catch(err => (err.code === 'ENOENT' ? null : Promise.reject(err)))
  if (!mediaStat || !mediaStat.isDirectory()) return false
  const existing = await lstat(manifestPath).catch(err => (err.code === 'ENOENT' ? null : Promise.reject(err)))
  if (existing) return false
  try {
    const { ensureMediaManifest } = await import('./media-dimensions.mjs')
    return await ensureMediaManifest(workspaceRoot)
  } catch (error) {
    if (error.code === 'ERR_MODULE_NOT_FOUND') return false
    throw error
  }
}

async function initConfigWithDetails(workspaceRoot = root) {
  const agentLinksChanged = await ensureAgentLinks(workspaceRoot)
  await syncAgentsProjectsBlock(workspaceRoot)
  await ensureMediaManifestIfMissing(workspaceRoot)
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
  if (!created || inherited) await syncLocalMetadataFromExample(workspaceRoot)
  const synced = await syncLocalWorkspaceFiles(workspaceRoot)
  return { created, agentLinksChanged, synced }
}

export async function initConfig(workspaceRoot = root, io = null) {
  const details = await initConfigWithDetails(workspaceRoot)
  logLocalConfigUpdate(io, {
    agentLinksChanged: details.agentLinksChanged,
    claude: details.synced.claude,
    codex: details.synced.codex,
  })
  return details.created
}

function parseProjectFilter(filterRaw, knownIds) {
  if (filterRaw == null) return null
  const list = Array.isArray(filterRaw) ? filterRaw : String(filterRaw).split(',')
  const requested = [...new Set(list.map(item => String(item).trim()).filter(Boolean))]
  if (!requested.length) throw new Error('请指定至少一个工程 id（例如 --projects web,api）')
  for (const id of requested) {
    if (!knownIds.has(id)) throw new Error(`未知工程 id：${id}（可选：${[...knownIds].join(', ') || '无'}）`)
  }
  return new Set(requested)
}

export async function cloneProjects(workspaceRoot = root, io = console, options = {}) {
  const initDetails = await initConfigWithDetails(workspaceRoot)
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
  const endSync = await syncLocalWorkspaceFiles(workspaceRoot)
  logLocalConfigUpdate(io, {
    agentLinksChanged: Boolean(options._preChanged) || initDetails.agentLinksChanged,
    claude: initDetails.synced.claude || endSync.claude,
    codex: initDetails.synced.codex || endSync.codex,
  })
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

function readPrimaryGitRemote(repoDir) {
  const res = spawnSync('git', ['remote'], { cwd: repoDir, encoding: 'utf8' })
  if (res.status !== 0) return null
  const remotes = (res.stdout || '').split(/\r?\n/).map(s => s.trim()).filter(Boolean)
  if (!remotes.length) return null
  return remotes.includes('origin') ? 'origin' : remotes[0]
}

async function inspectChildProjectStatus(project, exampleProject, context) {
  const target = resolveProjectPath(project.path, context.workspaceRoot)
  const canonicalTarget = await canonicalizeTarget(target)
  if (!isOutsideWorkspace(context.canonicalRoot, canonicalTarget)) {
    return { line: `  - ${project.id}：配置路径异常（指向 workspace 内部）`, configInvalid: true }
  }
  const targetStat = await stat(target).catch(() => null)
  if (!targetStat || !targetStat.isDirectory()) {
    return { line: `  - ${project.id}：未克隆（按需运行 npm run workspace:clone -- --projects ${project.id}）`, missing: true }
  }
  const gitMarker = await lstat(path.join(target, '.git')).catch(() => null)
  if (!gitMarker) {
    return { line: `  - ${project.id}：目录存在但非 Git 仓库（${target}）`, nonGit: true }
  }

  const remoteName = readPrimaryGitRemote(target)
  const hasRemote = Boolean(remoteName)
  let fetchStatus = null
  if (context.fetch && hasRemote) {
    const fetchRes = spawnSync('git', ['fetch', '--quiet', remoteName], {
      cwd: target,
      encoding: 'utf8',
      timeout: context.fetchTimeoutMs,
      env: {
        ...process.env,
        GIT_TERMINAL_PROMPT: '0',
        ...(process.env.GIT_SSH_COMMAND ? {} : { GIT_SSH_COMMAND: 'ssh -oBatchMode=yes -oConnectTimeout=5' }),
      },
    })
    if (fetchRes.error?.code === 'ETIMEDOUT' || fetchRes.signal === 'SIGTERM') fetchStatus = 'timeout'
    else if (fetchRes.status !== 0) fetchStatus = 'failed'
    else fetchStatus = 'ok'
  }

  const branch = readGitBranch(target)
  let expectedBranch = project.defaultBranch ?? exampleProject?.defaultBranch ?? null
  if (!expectedBranch && remoteName) {
    const symHead = spawnSync('git', ['symbolic-ref', '--quiet', '--short', `refs/remotes/${remoteName}/HEAD`], { cwd: target, encoding: 'utf8' })
    if (symHead.status === 0) {
      const rawHead = (symHead.stdout || '').trim()
      const prefix = `${remoteName}/`
      if (rawHead.startsWith(prefix) && rawHead.length > prefix.length) {
        expectedBranch = rawHead.slice(prefix.length)
      }
    }
  }

  const alignedWorktree = Boolean(context.isWorktree && context.workspaceBranch && branch === context.workspaceBranch)
  let branchMismatch = false
  let branchLabel
  if (!branch) {
    branchMismatch = true
    branchLabel = expectedBranch ? `HEAD 游离 ≠ ${expectedBranch}` : 'HEAD 游离'
  } else if (expectedBranch && branch !== expectedBranch && !alignedWorktree) {
    branchMismatch = true
    branchLabel = `${branch} ≠ ${expectedBranch}`
  } else {
    branchLabel = branch
  }

  const statusRes = spawnSync('git', ['status', '--porcelain'], { cwd: target, encoding: 'utf8' })
  const dirtyCount = statusRes.status === 0 ? (statusRes.stdout || '').trim().split('\n').filter(Boolean).length : 0
  const parts = [dirtyCount > 0 ? `⚠️ ${dirtyCount} 处未提交改动` : '干净']

  let ahead = 0, behind = 0
  let revRes = spawnSync('git', ['rev-list', '--left-right', '--count', 'HEAD...@{upstream}'], { cwd: target, encoding: 'utf8' })
  if (revRes.status !== 0 && remoteName && branch) {
    revRes = spawnSync('git', ['rev-list', '--left-right', '--count', `HEAD...refs/remotes/${remoteName}/${branch}`], { cwd: target, encoding: 'utf8' })
  }
  if (revRes.status === 0) {
    const [aheadRaw, behindRaw] = (revRes.stdout || '').trim().split(/\s+/)
    ahead = Number.parseInt(aheadRaw, 10) || 0
    behind = Number.parseInt(behindRaw, 10) || 0
    if (behind > 0) parts.push(`⬇️ 落后远端 ${behind} 个提交`)
    if (ahead > 0) parts.push(`⬆️ 领先远端 ${ahead} 个提交`)
  }

  let isStale = false
  if (!hasRemote) {
    parts.push('未配置远端')
  } else if (fetchStatus === 'ok') {
    parts.push('刚刚已 fetch')
  } else {
    const dirsRes = spawnSync('git', ['rev-parse', '--git-dir', '--git-common-dir'], { cwd: target, encoding: 'utf8' })
    const [gitDirRaw = '.git', commonDirRaw = gitDirRaw] = (dirsRes.status === 0 ? (dirsRes.stdout || '').trim().split(/\r?\n/) : [])
    const gitDir = path.resolve(target, gitDirRaw)
    const commonDir = path.resolve(target, commonDirRaw)
    const candidates = [
      path.join(gitDir, 'FETCH_HEAD'),
      path.join(commonDir, 'FETCH_HEAD'),
      ...(branch ? [path.join(commonDir, 'refs/remotes', remoteName, branch)] : []),
      ...(expectedBranch ? [path.join(commonDir, 'refs/remotes', remoteName, expectedBranch)] : []),
      path.join(commonDir, 'refs/remotes', remoteName, 'HEAD'),
      path.join(commonDir, 'packed-refs'),
    ]
    let lastSyncMs = null
    for (const candidate of candidates) {
      const fileStat = await stat(candidate).catch(() => null)
      if (fileStat?.isFile()) {
        lastSyncMs = lastSyncMs === null ? fileStat.mtimeMs : Math.max(lastSyncMs, fileStat.mtimeMs)
      }
    }
    if (lastSyncMs === null) {
      isStale = true
      parts.push('⏳ 尚未同步过远端')
    } else {
      const ageDays = Math.floor(Math.max(0, context.nowMs - lastSyncMs) / 86_400_000)
      if (ageDays >= context.staleDays) {
        isStale = true
        parts.push(`⏳ 已 ${ageDays} 天未同步远端`)
      } else if (ageDays === 0) {
        parts.push('今日已同步')
      } else {
        parts.push(`${ageDays} 天前已同步`)
      }
    }
    if (fetchStatus === 'timeout') parts.push('本次 fetch 超时')
    else if (fetchStatus === 'failed') parts.push('本次 fetch 未完成')
  }

  return {
    line: `  - ${project.id} [${branchLabel}]：${parts.join('｜')}`,
    dirty: dirtyCount > 0,
    branchMismatch,
    behind: behind > 0,
    stale: isStale,
  }
}

function readGitTopLevel(dir) {
  const res = spawnSync('git', ['rev-parse', '--show-toplevel'], { cwd: dir, encoding: 'utf8' })
  return res.status === 0 ? (res.stdout || '').trim() || null : null
}

async function resolvePathUpdatedMs(workspaceRoot, relPath, fallbackMs, gitTopLevel) {
  if (!gitTopLevel) return fallbackMs
  const log = spawnSync('git', ['log', '-1', '--format=%ct', '--', relPath], { cwd: workspaceRoot, encoding: 'utf8' })
  if (log.status !== 0) return fallbackMs
  const commitTs = Number.parseInt((log.stdout || '').trim(), 10)
  let latestMs = Number.isFinite(commitTs) && commitTs > 0 ? commitTs * 1000 : 0

  const status = spawnSync('git', ['status', '--porcelain', '-z', '--untracked-files=all', '--', relPath], { cwd: workspaceRoot, encoding: 'utf8' })
  if (status.status === 0 && status.stdout) {
    const entries = status.stdout.split('\0')
    for (let i = 0; i < entries.length; i++) {
      const entry = entries[i]
      if (!entry || entry.length < 4) continue
      const x = entry[0]
      const entryPath = entry.slice(3)
      if (x === 'R' || x === 'C') i++
      const fullPath = path.resolve(gitTopLevel, entryPath)
      const fStat = await stat(fullPath).catch(() => null)
      if (fStat) latestMs = Math.max(latestMs, fStat.mtimeMs)
      else if (latestMs > 0) latestMs = Math.max(latestMs, Date.now())
    }
  }

  return latestMs > 0 ? latestMs : fallbackMs
}

async function inspectChildRepoHygiene(project, workspaceRoot, verifyStaleDays = 14, gitTopLevel = readGitTopLevel(workspaceRoot)) {
  let target
  try {
    target = await realpath(resolveProjectPath(project.path, workspaceRoot))
    if (!(await stat(target)).isDirectory()) return { extraWorktrees: 0, staleVerifyDays: null }
  } catch {
    return { extraWorktrees: 0, staleVerifyDays: null }
  }

  let extraWorktrees = 0
  const wtRes = spawnSync('git', ['worktree', 'list', '--porcelain'], { cwd: target, encoding: 'utf8' })
  if (wtRes.status === 0) {
    const count = (wtRes.stdout || '').split(/\r?\n/).filter(line => line.startsWith('worktree ')).length
    extraWorktrees = Math.max(0, count - 1)
  }

  let staleVerifyDays = null
  const skillRel = `.agents/skills/verify-${project.id}`
  const skillDir = path.join(workspaceRoot, skillRel)
  const skillFileStat = await stat(path.join(skillDir, 'SKILL.md')).catch(() => null)
  if (skillFileStat?.isFile()) {
    let fallbackVerifyMs = skillFileStat.mtimeMs
    for (const sub of ['features', 'scripts']) {
      const subDir = path.join(skillDir, sub)
      const subFiles = await readdir(subDir, { withFileTypes: true }).catch(() => [])
      for (const entry of subFiles) {
        if (!entry.isFile() || entry.name.startsWith('.')) continue
        const fStat = await stat(path.join(subDir, entry.name)).catch(() => null)
        if (fStat) fallbackVerifyMs = Math.max(fallbackVerifyMs, fStat.mtimeMs)
      }
    }
    const latestVerifyMs = await resolvePathUpdatedMs(workspaceRoot, skillRel, fallbackVerifyMs, gitTopLevel)
    const { lastCommitTs } = readGitLastCommit(target)
    if (lastCommitTs > 0) {
      const lagDays = Math.floor((lastCommitTs * 1000 - latestVerifyMs) / 86_400_000)
      if (lagDays >= verifyStaleDays) staleVerifyDays = lagDays
    }
  }

  return { extraWorktrees, staleVerifyDays }
}

const LARGE_EVIDENCE_BYTES = 500 * 1024
const TASK_DONE_STATUS_RE = /^\s*(?:[-*]\s*)?(?:当前)?状态\s*[：:]\s*(?:已)?完成(?:[。，,；;（(].*)?$/m
const TASK_OPEN_BOX_RE = /^\s*-\s*\[\s\]\s+/m
const TASK_CHECKED_BOX_RE = /^\s*-\s*\[[xX]\]\s+/m
const ARCHIVE_MONTH_RE = /^\d{4}-(0[1-9]|1[0-2])$/
const TASK_NAME_MONTH_RE = /^(20\d{2}-(0[1-9]|1[0-2]))(?:-\d{2})?(?:-|$)/
const LINK_SCHEME_RE = /^(?:[a-zA-Z][a-zA-Z\d+.-]*:|\/\/)/
const FENCE_OPEN_RE = /^ {0,3}(`{3,}|~{3,})(.*)$/
const REF_DEF_RE = /^( {0,3}\[(?:\\.|[^\]])+\]:[ \t]*)(<[^>\r\n]+>|[^\s]+)(.*)$/

function splitHrefParts(rawHref) {
  const idx = rawHref.search(/[?#]/)
  return idx === -1 ? { rawPath: rawHref, suffix: '' } : { rawPath: rawHref.slice(0, idx), suffix: rawHref.slice(idx) }
}

function toPosixRelative(fromDirAbs, toPathAbs) {
  const rel = path.relative(fromDirAbs, toPathAbs).split(path.sep).join('/')
  return rel || '.'
}

function isSameOrInside(parentAbs, candidateAbs) {
  const rel = path.relative(parentAbs, candidateAbs)
  return rel === '' || (!rel.startsWith('..') && !path.isAbsolute(rel))
}

async function collectTaskMarkdownFiles(targetFull, srcRel, destRel, out = []) {
  const info = await lstat(targetFull)
  if (info.isSymbolicLink()) {
    throw new Error(`出于安全考虑，拒绝处理含符号链接的任务路径：${srcRel}`)
  }
  if (info.isFile()) {
    if (srcRel.endsWith('.md')) out.push({ srcRel, destRel, srcFull: targetFull })
    return out
  }
  if (info.isDirectory()) {
    const entries = await readdir(targetFull, { withFileTypes: true })
    entries.sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0))
    for (const entry of entries) {
      await collectTaskMarkdownFiles(
        path.join(targetFull, entry.name),
        `${srcRel}/${entry.name}`,
        `${destRel}/${entry.name}`,
        out,
      )
    }
  }
  return out
}

function findLinkCloseParen(line, startIdx, lineEnd = line.length) {
  let k = startIdx
  while (k < lineEnd && (line[k] === ' ' || line[k] === '\t')) k++
  if (k >= lineEnd) return -1
  if (line[k] === ')') return k
  const quote = line[k]
  if (quote !== '"' && quote !== '\'' && quote !== '(') return -1
  const closeChar = quote === '(' ? ')' : quote
  k++
  while (k < lineEnd) {
    if (line[k] === '\\' && k + 1 < lineEnd) { k += 2; continue }
    if (line[k] === closeChar) {
      k++
      while (k < lineEnd && (line[k] === ' ' || line[k] === '\t')) k++
      return k < lineEnd && line[k] === ')' ? k : -1
    }
    k++
  }
  return -1
}

async function rewriteMarkdownProseLinks(chunk, startLineNo, resolveToken) {
  const lineEndAt = pos => {
    const nl = chunk.indexOf('\n', pos)
    if (nl === -1) return chunk.length
    return nl > pos && chunk[nl - 1] === '\r' ? nl - 1 : nl
  }

  let out = ''
  let i = 0
  let lineNo = startLineNo
  let atLineStart = true
  let bracketDepth = 0
  while (i < chunk.length) {
    if (atLineStart) {
      const effEnd = lineEndAt(i)
      const refMatch = chunk.slice(i, effEnd).match(REF_DEF_RE)
      if (refMatch) {
        const res = await resolveToken(refMatch[2], lineNo)
        out += `${refMatch[1]}${res.token}${refMatch[3]}`
        i = effEnd
        atLineStart = false
        continue
      }
    }

    const ch = chunk[i]
    if (ch === '\n') {
      out += ch
      i++
      lineNo++
      atLineStart = true
      bracketDepth = 0
      continue
    }
    if (ch === '\r') {
      out += ch
      i++
      continue
    }
    atLineStart = false

    if (ch === '\\' && i + 1 < chunk.length && chunk[i + 1] !== '\n' && chunk[i + 1] !== '\r') {
      out += chunk.slice(i, i + 2)
      i += 2
      continue
    }
    if (ch === '`') {
      let tickEnd = i
      while (tickEnd < chunk.length && chunk[tickEnd] === '`') tickEnd++
      const tickLen = tickEnd - i
      let search = tickEnd
      let closeIdx = -1
      while (search < chunk.length) {
        if (chunk[search] === '`') {
          let runEnd = search
          while (runEnd < chunk.length && chunk[runEnd] === '`') runEnd++
          if (runEnd - search === tickLen) { closeIdx = search; break }
          search = runEnd
        } else search++
      }
      if (closeIdx !== -1) {
        const span = chunk.slice(i, closeIdx + tickLen)
        out += span
        for (let k = 0; k < span.length; k++) if (span[k] === '\n') lineNo++
        i = closeIdx + tickLen
      } else {
        out += chunk.slice(i, tickEnd)
        i = tickEnd
      }
      continue
    }
    if (ch === '[') {
      bracketDepth++
      out += ch
      i++
      continue
    }
    if (ch === ']' && bracketDepth > 0) {
      bracketDepth--
      if (chunk[i + 1] === '(') {
        const effEnd = lineEndAt(i)
        let destStart = i + 2
        while (destStart < effEnd && (chunk[destStart] === ' ' || chunk[destStart] === '\t')) destStart++
        let tokenEnd = -1
        if (destStart < effEnd && chunk[destStart] === '<') {
          let p = destStart + 1
          while (p < effEnd) {
            if (chunk[p] === '\\' && p + 1 < effEnd) { p += 2; continue }
            if (chunk[p] === '>') { tokenEnd = p + 1; break }
            p++
          }
        } else if (destStart < effEnd) {
          let p = destStart
          let parenDepth = 0
          while (p < effEnd) {
            if (chunk[p] === '\\' && p + 1 < effEnd) { p += 2; continue }
            if (chunk[p] === '(') { parenDepth++; p++; continue }
            if (chunk[p] === ')') {
              if (parenDepth === 0) break
              parenDepth--
              p++
              continue
            }
            if (chunk[p] === ' ' || chunk[p] === '\t') break
            p++
          }
          if (p > destStart && parenDepth === 0) tokenEnd = p
        }
        if (tokenEnd > destStart && findLinkCloseParen(chunk, tokenEnd, effEnd) !== -1) {
          const res = await resolveToken(chunk.slice(destStart, tokenEnd), lineNo)
          out += chunk.slice(i, destStart) + res.token
          i = tokenEnd
          continue
        }
      }
      out += ch
      i++
      continue
    }
    out += ch
    i++
  }
  return out
}

async function resolveArchivedHref(rawToken, ctx) {
  const angled = rawToken.startsWith('<') && rawToken.endsWith('>') && rawToken.length >= 2
  const rawHref = angled ? rawToken.slice(1, -1) : rawToken
  const { rawPath, suffix } = splitHrefParts(rawHref)
  if (!rawPath || rawPath.startsWith('/') || LINK_SCHEME_RE.test(rawPath)) {
    return { token: rawToken, changed: false, warning: null }
  }

  const srcDirAbs = path.dirname(ctx.srcFileAbs)
  let srcTargetAbs = path.resolve(srcDirAbs, rawPath)
  let exists = !isOutsideWorkspace(ctx.workspaceRootAbs, srcTargetAbs)
    && Boolean(await lstat(srcTargetAbs).catch(() => null))
  let usedUriDecoding = false
  if (!exists && /%[0-9a-fA-F]{2}/.test(rawPath)) {
    try {
      const candidateAbs = path.resolve(srcDirAbs, decodeURIComponent(rawPath))
      if (!isOutsideWorkspace(ctx.workspaceRootAbs, candidateAbs) && await lstat(candidateAbs).catch(() => null)) {
        srcTargetAbs = candidateAbs
        exists = true
        usedUriDecoding = true
      }
    } catch { /* malformed percent-encoding stays unresolved */ }
  }

  if (isOutsideWorkspace(ctx.workspaceRootAbs, srcTargetAbs)) {
    return {
      token: rawToken,
      changed: false,
      warning: { file: ctx.fileRel, line: ctx.lineNo, href: rawHref, reason: '指向空间根目录之外，已保持原样' },
    }
  }
  if (!exists) {
    return {
      token: rawToken,
      changed: false,
      warning: { file: ctx.fileRel, line: ctx.lineNo, href: rawHref, reason: '归档前未找到目标文件，已保持原样' },
    }
  }

  if (isSameOrInside(ctx.currentItem.srcFull, srcTargetAbs)) {
    return { token: rawToken, changed: false, warning: null }
  }

  let destTargetAbs = srcTargetAbs
  let movedWithBatch = false
  for (const other of ctx.plan) {
    if (isSameOrInside(other.srcFull, srcTargetAbs)) {
      const inner = path.relative(other.srcFull, srcTargetAbs)
      destTargetAbs = inner ? path.join(other.destFull, inner) : other.destFull
      movedWithBatch = true
      break
    }
  }

  let newRel = toPosixRelative(path.dirname(ctx.destFileAbs), destTargetAbs)
  if (rawPath.endsWith('/') && !newRel.endsWith('/')) newRel += '/'
  if (usedUriDecoding) {
    newRel = newRel.replace(/[\s()<>]/g, ch => encodeURIComponent(ch))
  }
  const needsAngles = angled || /[\s<>]/.test(newRel)
  const newHref = `${newRel}${suffix}`
  const newToken = needsAngles ? `<${newHref}>` : newHref

  let warning = null
  if (!movedWithBatch
    && isSameOrInside(ctx.tasksRootAbs, srcTargetAbs)
    && !isSameOrInside(ctx.archiveRootAbs, srcTargetAbs)
    && srcTargetAbs !== path.join(ctx.tasksRootAbs, 'README.md')) {
    const targetRel = toPosixRelative(ctx.workspaceRootAbs, srcTargetAbs)
    warning = {
      file: ctx.fileRel,
      line: ctx.lineNo,
      href: rawHref,
      reason: `指向未归档活跃任务路径（${targetRel}），已按当前位置修正；后续若归档目标请复核`,
    }
  }

  return { token: newToken, changed: newToken !== rawToken, warning }
}

async function planArchiveMarkdownRewrites(raw, fileCtx) {
  const parts = raw.split(/(\r?\n)/)
  let activeFence = null
  let rewrittenLinks = 0
  const linkWarnings = []
  let proseParts = []
  let proseStartLine = 1

  const resolveLink = async (rawToken, lineNo) => {
    const res = await resolveArchivedHref(rawToken, { ...fileCtx, lineNo })
    if (res.changed) rewrittenLinks++
    if (res.warning) linkWarnings.push(res.warning)
    return res
  }

  const out = []
  const flushProse = async () => {
    if (!proseParts.length) return
    out.push(await rewriteMarkdownProseLinks(proseParts.join(''), proseStartLine, resolveLink))
    proseParts = []
  }

  for (let idx = 0; idx < parts.length; idx += 2) {
    const line = parts[idx]
    const eol = parts[idx + 1] ?? ''
    const lineNo = (idx / 2) + 1
    if (activeFence) {
      out.push(line + eol)
      const closeRe = new RegExp(`^ {0,3}${activeFence.char}{${activeFence.len},}[ \\t]*$`)
      if (closeRe.test(line)) activeFence = null
      continue
    }
    const openMatch = line.match(FENCE_OPEN_RE)
    if (openMatch && (openMatch[1][0] === '~' || !openMatch[2].includes('`'))) {
      await flushProse()
      activeFence = { char: openMatch[1][0], len: openMatch[1].length }
      out.push(line + eol)
      continue
    }
    if (/^[ \t]*$/.test(line)) {
      await flushProse()
      out.push(line + eol)
      continue
    }
    if (!proseParts.length) proseStartLine = lineNo
    proseParts.push(line + eol)
  }
  await flushProse()

  return { updatedContent: out.join(''), rewrittenLinks, linkWarnings }
}

function classifyTaskMarkdown(raw) {
  const stripped = stripMarkdownCodeFences(raw)
  const hasOpenBox = TASK_OPEN_BOX_RE.test(stripped)
  const hasCheckedBox = TASK_CHECKED_BOX_RE.test(stripped)
  const hasDoneStatus = TASK_DONE_STATUS_RE.test(stripped)
  if (hasOpenBox && !hasDoneStatus) return 'open'
  if (!hasOpenBox && (hasCheckedBox || hasDoneStatus)) return 'ready'
  return 'review'
}

async function scanTaskLargeFiles(targetPath, baseRel, large = []) {
  const info = await lstat(targetPath)
  if (info.isSymbolicLink()) {
    throw new Error(`出于安全考虑，拒绝处理含符号链接的任务路径：${baseRel}`)
  }
  if (info.isFile()) {
    if (info.size >= LARGE_EVIDENCE_BYTES) large.push({ rel: baseRel, bytes: info.size })
    return large
  }
  if (info.isDirectory()) {
    const entries = await readdir(targetPath, { withFileTypes: true })
    for (const entry of entries) {
      await scanTaskLargeFiles(path.join(targetPath, entry.name), `${baseRel}/${entry.name}`, large)
    }
  }
  return large
}

function normalizeTaskArchiveTarget(rawTarget) {
  if (typeof rawTarget !== 'string' || !rawTarget.trim()) {
    throw new Error('请指定要归档的任务文件或目录名。')
  }
  const normalized = rawTarget.trim().replace(/^\.\//, '').replace(/^harness\/tasks\//, '').replace(/\/+$/, '')
  const trimmed = normalized.endsWith('/task.md') && normalized.indexOf('/') === normalized.lastIndexOf('/')
    ? normalized.slice(0, -'/task.md'.length)
    : normalized
  if (!trimmed || trimmed.includes('/') || trimmed.includes('\\') || trimmed === '.' || trimmed === '..' || trimmed.startsWith('.')) {
    throw new Error(`非法任务路径：${rawTarget}（仅支持归档 harness/tasks/ 根目录下的直接任务文件或目录）`)
  }
  if (trimmed === 'README.md' || trimmed === 'archive') {
    throw new Error(`不能归档保留项：harness/tasks/${trimmed}`)
  }
  return trimmed
}

function deriveArchiveMonth(entryName, updatedMs, explicitMonth) {
  if (explicitMonth !== undefined && explicitMonth !== '') {
    if (!ARCHIVE_MONTH_RE.test(explicitMonth)) {
      throw new Error(`无效的归档月份：${explicitMonth}（格式须为 YYYY-MM）`)
    }
    return explicitMonth
  }
  const match = entryName.match(TASK_NAME_MONTH_RE)
  if (match) return match[1]
  const date = new Date(updatedMs)
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}`
}

async function inspectTaskCards(workspaceRoot, nowMs, taskStaleDays = 14, gitTopLevel = readGitTopLevel(workspaceRoot)) {
  const tasksDir = path.join(workspaceRoot, 'harness/tasks')
  const entries = await readdir(tasksDir, { withFileTypes: true }).catch(err => {
    if (err.code === 'ENOENT') return []
    throw err
  })
  const candidates = []
  for (const entry of entries) {
    if (entry.isSymbolicLink() || entry.name.startsWith('.') || entry.name === 'archive') continue
    if (entry.isFile() && entry.name.endsWith('.md') && entry.name !== 'README.md') {
      candidates.push({
        name: entry.name,
        targetRel: `harness/tasks/${entry.name}`,
        rel: `harness/tasks/${entry.name}`,
        full: path.join(tasksDir, entry.name),
        targetFull: path.join(tasksDir, entry.name),
      })
    } else if (entry.isDirectory()) {
      const subTask = path.join(tasksDir, entry.name, 'task.md')
      const subStat = await lstat(subTask).catch(() => null)
      if (subStat?.isFile() && !subStat.isSymbolicLink()) {
        candidates.push({
          name: entry.name,
          targetRel: `harness/tasks/${entry.name}`,
          rel: `harness/tasks/${entry.name}/task.md`,
          full: subTask,
          targetFull: path.join(tasksDir, entry.name),
        })
      }
    }
  }

  const stale = []
  const staleReview = []
  const ready = []
  const open = []
  const review = []
  for (const item of candidates.sort((a, b) => (a.rel < b.rel ? -1 : a.rel > b.rel ? 1 : 0))) {
    const fileStat = await stat(item.full).catch(() => null)
    if (!fileStat) continue
    const raw = await readFile(item.full, 'utf8').catch(() => '')
    const state = classifyTaskMarkdown(raw)
    const updatedMs = await resolvePathUpdatedMs(workspaceRoot, item.rel, fileStat.mtimeMs, gitTopLevel)
    const ageDays = Math.floor(Math.max(0, nowMs - updatedMs) / 86_400_000)
    const record = { ...item, state, updatedMs, ageDays }
    if (state === 'open') {
      open.push(record)
      if (ageDays >= taskStaleDays) stale.push(`${item.rel}（${ageDays}天未更新）`)
    } else if (state === 'ready') {
      ready.push(record)
    } else {
      review.push(record)
      if (ageDays >= taskStaleDays) staleReview.push(`${item.rel}（${ageDays}天未更新）`)
    }
  }
  return { stale, staleReview, ready, open, review, activeCount: ready.length + open.length + review.length }
}

export async function archiveTaskCommand(workspaceRoot = root, targets = [], options = {}, io = console) {
  const gitTopLevel = readGitTopLevel(workspaceRoot)
  const nowMs = Number.isFinite(options.nowMs) ? options.nowMs : Date.now()

  if (options.list) {
    const state = await inspectTaskCards(workspaceRoot, nowMs, 14, gitTopLevel)
    if (state.activeCount === 0) {
      io.log('harness/tasks/ 根目录当前没有活跃任务卡。')
      return { listed: true, ready: [], open: [], review: [] }
    }
    io.log(`harness/tasks/ 根目录共有 ${state.activeCount} 张活跃任务卡：`)
    const formatGroup = async (title, list) => {
      if (!list.length) return
      io.log(`  ${title}（${list.length}）：`)
      for (const item of list) {
        const large = await scanTaskLargeFiles(item.targetFull, item.targetRel).catch(() => [])
        const largeNote = large.length
          ? ` [含 ${large.length} 个 ≥500KB 附件，共 ${(large.reduce((sum, f) => sum + f.bytes, 0) / 1024 / 1024).toFixed(2)} MB]`
          : ''
        io.log(`    - ${item.name}（${item.ageDays}天前更新）${largeNote}`)
      }
    }
    await formatGroup('可归档（已勾完或标为完成）', state.ready)
    await formatGroup('仍在办（含未勾项；部分交付/叫停验收可加 --partial 归档）', state.open)
    await formatGroup('需人工核对（无显式完成标记）', state.review)
    return { listed: true, ready: state.ready, open: state.open, review: state.review }
  }

  if (!Array.isArray(targets) || targets.length === 0) {
    throw new Error(WORKSPACE_CLI_SPECS.archive.usage)
  }

  const tasksDir = path.join(workspaceRoot, 'harness/tasks')
  const plan = []
  const seen = new Set()

  for (const rawTarget of targets) {
    const entryName = normalizeTaskArchiveTarget(rawTarget)
    if (seen.has(entryName)) continue
    seen.add(entryName)

    const srcRel = `harness/tasks/${entryName}`
    const srcFull = path.join(tasksDir, entryName)
    const info = await lstat(srcFull).catch(err => {
      if (err.code === 'ENOENT') throw new Error(`未找到任务卡：${srcRel}`)
      throw err
    })
    if (info.isSymbolicLink()) {
      throw new Error(`出于安全考虑，拒绝归档符号链接：${srcRel}`)
    }
    if (info.isFile() && !entryName.endsWith('.md')) {
      throw new Error(`仅支持归档 Markdown 任务文件或任务目录：${srcRel}`)
    }
    if (!info.isFile() && !info.isDirectory()) {
      throw new Error(`不支持的任务类型：${srcRel}`)
    }

    const largeFiles = await scanTaskLargeFiles(srcFull, srcRel)

    // Determine card markdown files to inspect for open checkboxes.
    const mdFiles = []
    if (info.isFile()) {
      mdFiles.push({ rel: srcRel, full: srcFull })
    } else {
      const subTask = path.join(srcFull, 'task.md')
      const subStat = await lstat(subTask).catch(() => null)
      if (subStat?.isFile()) {
        mdFiles.push({ rel: `${srcRel}/task.md`, full: subTask })
      } else {
        for (const child of await readdir(srcFull, { withFileTypes: true })) {
          if (child.isFile() && child.name.endsWith('.md')) {
            mdFiles.push({ rel: `${srcRel}/${child.name}`, full: path.join(srcFull, child.name) })
          }
        }
      }
    }

    let hasOpenUnfinished = false
    for (const md of mdFiles) {
      const raw = await readFile(md.full, 'utf8')
      if (classifyTaskMarkdown(raw) === 'open') {
        hasOpenUnfinished = true
        break
      }
    }

    if (hasOpenUnfinished && !options.partial) {
      throw new Error(`拒绝归档 ${srcRel}：仍有未勾选的「- [ ]」项。若已完成请先勾选或标明「状态：完成」；若属部分交付/叫停验收需保留未验记录，请加 --partial 显式确认归档。`)
    }

    const refRel = mdFiles[0]?.rel ?? srcRel
    const refStat = await stat(mdFiles[0]?.full ?? srcFull)
    const updatedMs = await resolvePathUpdatedMs(workspaceRoot, refRel, refStat.mtimeMs, gitTopLevel)
    const month = deriveArchiveMonth(entryName, updatedMs, options.month)
    const destRel = `harness/tasks/archive/${month}/${entryName}`
    const destDir = path.join(tasksDir, 'archive', month)
    const destFull = path.join(destDir, entryName)

    const existingDest = await lstat(destFull).catch(() => null)
    if (existingDest) {
      throw new Error(`目标归档路径已存在：${destRel}`)
    }

    plan.push({
      entryName,
      srcRel,
      srcFull: path.resolve(srcFull),
      destRel,
      destDir,
      destFull: path.resolve(destFull),
      month,
      partial: hasOpenUnfinished && Boolean(options.partial),
      largeFiles,
      rewrites: [],
      rewrittenLinks: 0,
      linkWarnings: [],
    })
  }

  // Plan relative link rewrites across all Markdown files before any file moves on disk.
  const workspaceRootAbs = path.resolve(workspaceRoot)
  const tasksRootAbs = path.join(workspaceRootAbs, 'harness/tasks')
  const archiveRootAbs = path.join(tasksRootAbs, 'archive')
  for (const item of plan) {
    const filesToScan = await collectTaskMarkdownFiles(item.srcFull, item.srcRel, item.destRel)
    for (const file of filesToScan) {
      const raw = await readFile(file.srcFull, 'utf8')
      const destFileAbs = path.join(workspaceRootAbs, file.destRel)
      const outcome = await planArchiveMarkdownRewrites(raw, {
        workspaceRootAbs,
        tasksRootAbs,
        archiveRootAbs,
        plan,
        currentItem: item,
        srcFileAbs: path.resolve(file.srcFull),
        destFileAbs,
        fileRel: file.srcRel,
      })
      item.rewrittenLinks += outcome.rewrittenLinks
      item.linkWarnings.push(...outcome.linkWarnings)
      if (outcome.updatedContent !== raw) {
        item.rewrites.push({
          srcRel: file.srcRel,
          srcFull: path.resolve(file.srcFull),
          destRel: file.destRel,
          destFull: destFileAbs,
          originalContent: raw,
          updatedContent: outcome.updatedContent,
        })
      }
    }
  }

  const toPublicItem = ({ srcRel, destRel, month, partial, rewrittenLinks, linkWarnings }) => ({
    srcRel,
    destRel,
    month,
    partial,
    rewrittenLinks,
    linkWarnings,
  })

  if (options.dryRun) {
    for (const item of plan) {
      io.log(`[dry-run] ${item.srcRel} -> ${item.destRel}${item.partial ? '（部分交付/保留未验项）' : ''}`)
      if (item.rewrittenLinks > 0) {
        io.log(`  将自动修正 ${item.rewrittenLinks} 条相对链接。`)
      }
      for (const warn of item.linkWarnings) {
        io.log(`  提示：${warn.file}:${warn.line} 链接（${warn.href}）${warn.reason}。`)
      }
      if (item.largeFiles.length) {
        const mb = (item.largeFiles.reduce((sum, f) => sum + f.bytes, 0) / 1024 / 1024).toFixed(2)
        io.log(`  提示：含 ${item.largeFiles.length} 个 ≥500KB 附件（共 ${mb} MB），长期留存建议优先保留文本摘要或压缩媒体。`)
      }
    }
    return { dryRun: true, moved: plan.map(toPublicItem) }
  }

  // Preflight writability before moving any file on disk so read-only targets never leave partial archives.
  for (const item of plan) {
    for (const rewrite of item.rewrites) {
      const st = await stat(rewrite.srcFull)
      if ((st.mode & 0o222) === 0) {
        throw new Error(`拒绝归档 ${item.srcRel}：待改写链接的文件为只读（${rewrite.srcRel}），未移动任何文件；恢复写权限后可重跑。`)
      }
      try {
        await access(rewrite.srcFull, constants.W_OK)
      } catch {
        throw new Error(`拒绝归档 ${item.srcRel}：待改写链接的文件不可写（${rewrite.srcRel}），未移动任何文件；恢复写权限后可重跑。`)
      }
    }
  }

  const archiveRootExisted = Boolean(await lstat(archiveRootAbs).catch(() => null))
  for (const item of plan) {
    const destDirExisted = Boolean(await lstat(item.destDir).catch(() => null))
    await mkdir(item.destDir, { recursive: true })
    let moved = false
    let movedByGit = false
    const cleanTrackedBeforeMove = new Set()
    const writtenRewrites = []
    const stagedRewrites = new Set()
    try {
      if (gitTopLevel) {
        const tracked = spawnSync('git', ['ls-files', '--', item.srcRel], { cwd: workspaceRoot, encoding: 'utf8' })
        if (tracked.status === 0 && (tracked.stdout || '').trim().length > 0) {
          for (const rewrite of item.rewrites) {
            const isTrackedFile = spawnSync('git', ['ls-files', '--error-unmatch', '--', rewrite.srcRel], { cwd: workspaceRoot, encoding: 'utf8' })
            if (isTrackedFile.status !== 0) continue
            const diffRes = spawnSync('git', ['diff', '--quiet', '--', rewrite.srcRel], { cwd: workspaceRoot, encoding: 'utf8' })
            if (diffRes.status === 0) cleanTrackedBeforeMove.add(rewrite.destRel)
          }
          const mv = spawnSync('git', ['mv', '--', item.srcRel, item.destRel], { cwd: workspaceRoot, encoding: 'utf8' })
          if (mv.status !== 0) {
            throw new Error(`git mv 归档失败（${item.srcRel}）：${(mv.stderr || mv.stdout || '').trim()}`)
          }
          moved = true
          movedByGit = true
        }
      }
      if (!movedByGit) {
        await rename(item.srcFull, item.destFull)
        moved = true
      }
      for (const rewrite of item.rewrites) {
        if (typeof options._beforeRewrite === 'function') await options._beforeRewrite(rewrite, item)
        await writeFile(rewrite.destFull, rewrite.updatedContent, 'utf8')
        writtenRewrites.push(rewrite)
        if (movedByGit && cleanTrackedBeforeMove.has(rewrite.destRel)) {
          const addRes = spawnSync('git', ['add', '--', rewrite.destRel], { cwd: workspaceRoot, encoding: 'utf8' })
          if (addRes.status !== 0) {
            throw new Error(`git add 暂存归档链接修正失败（${rewrite.destRel}）：${(addRes.stderr || addRes.stdout || '').trim()}`)
          }
          stagedRewrites.add(rewrite.destRel)
        }
      }
    } catch (err) {
      try {
        for (const rewrite of [...writtenRewrites].reverse()) {
          await writeFile(rewrite.destFull, rewrite.originalContent, 'utf8')
          if (movedByGit && stagedRewrites.has(rewrite.destRel)) {
            const readd = spawnSync('git', ['add', '--', rewrite.destRel], { cwd: workspaceRoot, encoding: 'utf8' })
            if (readd.status !== 0) {
              throw new Error((readd.stderr || readd.stdout || 'git add 回滚失败').trim())
            }
          }
        }
        if (moved) {
          if (movedByGit) {
            const rev = spawnSync('git', ['mv', '--', item.destRel, item.srcRel], { cwd: workspaceRoot, encoding: 'utf8' })
            if (rev.status !== 0) {
              throw new Error((rev.stderr || rev.stdout || 'git mv 回滚失败').trim())
            }
          } else {
            await rename(item.destFull, item.srcFull)
          }
        }
        if (!destDirExisted) await rmdir(item.destDir).catch(() => {})
        if (!archiveRootExisted) await rmdir(archiveRootAbs).catch(() => {})
      } catch (rbErr) {
        throw new Error(`${err.message}（回滚失败：${rbErr.message}）`)
      }
      throw err
    }
    io.log(`已归档：${item.srcRel} -> ${item.destRel}${item.partial ? '（部分交付/保留未验项）' : ''}`)
    if (item.rewrittenLinks > 0) {
      io.log(`  已自动修正 ${item.rewrittenLinks} 条相对链接。`)
    }
    for (const warn of item.linkWarnings) {
      io.log(`  提示：${warn.file}:${warn.line} 链接（${warn.href}）${warn.reason}。`)
    }
    if (item.largeFiles.length) {
      const mb = (item.largeFiles.reduce((sum, f) => sum + f.bytes, 0) / 1024 / 1024).toFixed(2)
      io.log(`  提示：含 ${item.largeFiles.length} 个 ≥500KB 附件（共 ${mb} MB），长期留存建议优先保留文本摘要或压缩媒体。`)
    }
  }
  io.log('提示：归档仅移动文件不自动提交；提交前可用 git ls-files --others --exclude-standard 核对未跟踪新文件。')
  return { dryRun: false, moved: plan.map(toPublicItem) }
}

export async function startCommand(workspaceRoot = root, io = console, options = {}) {
  const mainWorktree = await findMainWorktree(workspaceRoot)
  if (options.noPull) {
    io.log('已跳过远端拉取（--no-pull 只读模式）。')
  } else if (mainWorktree) {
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
  let projectsToInspect = []
  let exampleConfig = null
  const exampleById = new Map()
  try {
    exampleConfig = validateConfig(JSON.parse(await readFile(path.join(workspaceRoot, 'code/projects.example.json'), 'utf8')))
    for (const item of exampleConfig.projects) exampleById.set(item.id, item)
  } catch { /* 无有效共享示例配置时忽略 */ }
  const localConfigFile = 'code/projects.local.json'
  let configPath = path.join(workspaceRoot, localConfigFile)
  try {
    let config
    try { config = validateConfig(JSON.parse(await readFile(configPath, 'utf8'))) }
    catch (error) {
      if (error.code !== 'ENOENT') throw error
      if (mainWorktree) {
        configPath = path.join(mainWorktree, localConfigFile)
        config = (await loadInheritedConfig(workspaceRoot))?.config
      }
    }
    if (!config) io.log('本机尚未配置。只读资料可直接继续；要配置本机，可运行 npm run workspace:init，或告诉 Agent「帮我初始化这个空间」。')
    name = config?.workspace.name ?? exampleConfig?.workspace.name ?? name
    if (config?.roles.length) selectedRoles = config.roles.join('、')
    if (config && exampleConfig) {
      const localIds = new Set(config.projects.map(p => p.id))
      const localTargets = new Set(
        await Promise.all(config.projects.map(p => canonicalizeTarget(resolveProjectPath(p.path, workspaceRoot)))),
      )
      const extraShared = []
      for (const item of exampleConfig.projects) {
        if (localIds.has(item.id)) continue
        const target = await canonicalizeTarget(resolveProjectPath(item.path, workspaceRoot))
        if (localTargets.has(target)) continue
        extraShared.push(item)
      }
      projectsToInspect = [...config.projects, ...extraShared]
    } else {
      projectsToInspect = config?.projects ?? exampleConfig?.projects ?? []
    }
  } catch {
    io.log(`提示：无法读取或解析配置，请检查 ${configPath} 的权限、JSON 格式和字段。不会覆盖原文件。`)
  }

  const workspaceGitTopLevel = readGitTopLevel(workspaceRoot)
  if (projectsToInspect.length) {
    const canonicalRoot = await realpath(workspaceRoot).catch(() => path.resolve(workspaceRoot))
    const workspaceBranch = readGitBranch(workspaceRoot)
    const context = {
      workspaceRoot,
      canonicalRoot,
      isWorktree: Boolean(mainWorktree),
      workspaceBranch,
      fetch: Boolean(options.fetch),
      fetchTimeoutMs: Number.isInteger(options.fetchTimeoutMs) && options.fetchTimeoutMs > 0 ? options.fetchTimeoutMs : 5000,
      staleDays: Number.isInteger(options.staleDays) && options.staleDays > 0 ? options.staleDays : 7,
      nowMs: Number.isFinite(options.nowMs) ? options.nowMs : Date.now(),
    }
    const verifyStaleDays = Number.isInteger(options.verifyStaleDays) && options.verifyStaleDays > 0 ? options.verifyStaleDays : 14
    io.log(`关联业务仓状态（只读${context.fetch ? '，已尝试 fetch 远端' : ''}）：`)
    let hasMissing = false, hasDirty = false, hasOutdatedOrBranch = false
    const worktreeItems = [], staleVerifyItems = []
    for (const project of projectsToInspect) {
      if (!project || typeof project.id !== 'string' || typeof project.path !== 'string') continue
      const item = await inspectChildProjectStatus(project, exampleById.get(project.id) ?? null, context)
      io.log(item.line)
      if (item.missing) hasMissing = true
      if (item.dirty) hasDirty = true
      if (item.branchMismatch || item.behind || item.stale) hasOutdatedOrBranch = true
      if (!item.missing) {
        const hygiene = await inspectChildRepoHygiene(project, workspaceRoot, verifyStaleDays, workspaceGitTopLevel)
        if (hygiene.extraWorktrees > 0) worktreeItems.push(`${project.id}（${hygiene.extraWorktrees} 个分身）`)
        if (hygiene.staleVerifyDays !== null) staleVerifyItems.push(`verify-${project.id}（落后代码提交 ${hygiene.staleVerifyDays} 天）`)
      }
    }
    const hints = []
    if (hasMissing) hints.push('需要某个缺失业务仓时运行 npm run workspace:clone -- --projects <工程ID>')
    if (hasDirty) hints.push('目标子仓已有未提交改动时并发任务请用 npm run workspace:worktree 隔离勿混改')
    if (hasOutdatedOrBranch) {
      hints.push(`跨仓分析或改码前请核对子仓分支并在子仓拉取最新提交${context.fetch ? '' : '（或运行 npm run task:start -- --fetch 刷新远端计数）'}`)
    }
    if (worktreeItems.length) {
      hints.push(`检测到关联仓残留 Worktree 分身：${worktreeItems.join('、')}，已完工分支请用 npm run workspace:worktree -- remove 回收或 rebase`)
    }
    if (staleVerifyItems.length) {
      hints.push(`复验手册待校准：${staleVerifyItems.join('、')}，若路由或端口已变请用 create-verify-skill 同步`)
    }
    if (hints.length) io.log(`  提示：${hints.join('；')}。`)
  }

  const nowMsForTasks = Number.isFinite(options.nowMs) ? options.nowMs : Date.now()
  const taskStaleDays = Number.isInteger(options.taskStaleDays) && options.taskStaleDays > 0 ? options.taskStaleDays : 14
  const activeTaskLimit = Number.isInteger(options.activeTaskLimit) && options.activeTaskLimit > 0 ? options.activeTaskLimit : 15
  const formatSummaryList = (items, max = 5) =>
    items.length <= max ? items.join('、') : `${items.slice(0, max).join('、')} 等`
  const taskState = await inspectTaskCards(workspaceRoot, nowMsForTasks, taskStaleDays, workspaceGitTopLevel)
  if (taskState.stale.length) {
    io.log(`提示：发现 ${taskState.stale.length} 张超过 ${taskStaleDays} 天未更新的未结任务卡（${formatSummaryList(taskState.stale)}），请核对是否已完工、需 rebase 续接或归档（已结案可运行 npm run task:archive -- <任务> 收归 archive/YYYY-MM/）。`)
  }
  if (taskState.staleReview.length) {
    io.log(`提示：发现 ${taskState.staleReview.length} 张无完成标记的任务卡超过 ${taskStaleDays} 天未更新（${formatSummaryList(taskState.staleReview)}），请核对是否已收尾可归档（查看清单：npm run task:archive -- --list）。`)
  }
  if (taskState.activeCount > activeTaskLimit) {
    const doneHint = taskState.ready.length ? `（其中 ${taskState.ready.length} 张已勾完或标为完成）` : ''
    io.log(`提示：harness/tasks/ 根目录已有 ${taskState.activeCount} 张活跃任务卡${doneHint}，建议用 npm run task:archive -- <任务> 按月收归 archive/YYYY-MM/（查看清单：npm run task:archive -- --list）。`)
  } else if (taskState.ready.length) {
    io.log(`提示：有 ${taskState.ready.length} 张任务卡已勾完或标为完成，待归档（${formatSummaryList(taskState.ready.map(item => item.name))}）；确认正文已同步后可运行 npm run task:archive -- <任务> 移入 archive/YYYY-MM/。`)
  }

  const debtTargets = [{ id: 'workspace', dir: workspaceRoot }]
  for (const project of projectsToInspect) {
    if (project && typeof project.id === 'string' && typeof project.path === 'string') {
      debtTargets.push({ id: project.id, dir: resolveProjectPath(project.path, workspaceRoot) })
    }
  }
  const debt = summarizeShortcutDebt(debtTargets.map(target => ({ ...target, ...scanShortcutDebt(target.dir) })))
  if (debt.total > 0) {
    io.log(`提示：代码中有 ${debt.total} 条 shortcut 捷径债（${debt.noTrigger} 条未写升级触发条件），明细运行 npm run workspace:debt。`)
  }

  io.log(`空间：${name}；角色：${selectedRoles}。多人协作开工先同步（本命令）；Agent 先读 AGENTS.md 再动手。`)
}

// 仅认代码注释前缀后的 `shortcut:`；Markdown 文档里提及约定或示例命令不算技术债。
const SHORTCUT_GREP_PATTERN = '(^|[[:space:]])(#|//|/[*]|--)[[:space:]]?shortcut:'
const SHORTCUT_LINE_RE = /(?:^|\s)(?:#|\/\/|\/\*|--)\s?shortcut:\s*(.*)$/

export function parseShortcutMarker(line) {
  const match = SHORTCUT_LINE_RE.exec(String(line ?? ''))
  if (!match) return null
  const body = match[1].replace(/\s*(?:\*\/|-->)\s*$/, '').trim()
  const separator = body.search(/[,，;；]/)
  const limit = (separator === -1 ? body : body.slice(0, separator)).trim()
  const trigger = separator === -1 ? '' : body.slice(separator + 1).trim()
  return { limit, trigger, noTrigger: trigger.length === 0 }
}

export function scanShortcutDebt(repoDir) {
  const res = spawnSync('git', ['grep', '-n', '-I', '--untracked', '-E', SHORTCUT_GREP_PATTERN, '--', '.', ':(exclude)*.md'], {
    cwd: repoDir, encoding: 'utf8', maxBuffer: 16 * 1024 * 1024,
  })
  if (res.error || (res.status !== 0 && res.status !== 1)) {
    return { ok: false, items: [], error: ((res.stderr || res.error?.message || '').trim().split('\n')[0]) || '无法执行 git grep' }
  }
  const items = []
  for (const raw of (res.stdout || '').split(/\r?\n/)) {
    const match = /^(.+?):(\d+):(.*)$/.exec(raw)
    if (!match) continue
    const marker = parseShortcutMarker(match[3])
    if (marker) items.push({ file: match[1], line: Number(match[2]), ...marker })
  }
  return { ok: true, items }
}

export function summarizeShortcutDebt(results) {
  let total = 0, noTrigger = 0
  for (const result of results) {
    for (const item of result.items ?? []) {
      total++
      if (item.noTrigger) noTrigger++
    }
  }
  return { total, noTrigger }
}

async function loadDebtTargets(workspaceRoot) {
  const targets = [{ id: 'workspace', dir: workspaceRoot }]
  let config = null
  try { config = validateConfig(JSON.parse(await readFile(path.join(workspaceRoot, 'code/projects.local.json'), 'utf8'))) }
  catch (error) {
    if (error.code !== 'ENOENT') throw new Error('code/projects.local.json 无法读取或格式无效，不会覆盖原文件')
    config = (await loadInheritedConfig(workspaceRoot))?.config ?? null
    if (!config) {
      try { config = validateConfig(JSON.parse(await readFile(path.join(workspaceRoot, 'code/projects.example.json'), 'utf8'))) }
      catch { config = null }
    }
  }
  for (const project of config?.projects ?? []) {
    targets.push({ id: project.id, dir: resolveProjectPath(project.path, workspaceRoot) })
  }
  return targets
}

export async function debtCommand(workspaceRoot = root, io = console, options = {}) {
  const results = []
  for (const target of await loadDebtTargets(workspaceRoot)) {
    const exists = (await stat(target.dir).catch(() => null))?.isDirectory()
    results.push(exists ? { ...target, ...scanShortcutDebt(target.dir) } : { ...target, ok: false, items: [], error: '目录不存在' })
  }
  const summary = summarizeShortcutDebt(results)
  if (options.json) {
    io.log(JSON.stringify({
      ...summary,
      projects: results.map(({ id, ok, items, error }) => ({ id, ok, error: error ?? null, items })),
    }, null, 2))
    return { ...summary, results }
  }
  for (const result of results) {
    if (!result.ok) { io.log(`- ${result.id}：跳过（${result.error}）`); continue }
    if (!result.items.length) continue
    io.log(`- ${result.id}：${result.items.length} 条`)
    for (const item of result.items) {
      const tag = item.noTrigger ? ' [no-trigger]' : ''
      io.log(`  ${item.file}:${item.line}${tag} 上限：${item.limit || '（未写）'}；升级条件：${item.trigger || '（未写）'}`)
    }
  }
  io.log(summary.total
    ? `共 ${summary.total} 条 shortcut 捷径债，其中 ${summary.noTrigger} 条未写升级触发条件（no-trigger 最易永久化，请补写或偿还）。`
    : '没有 shortcut 捷径债。')
  return { ...summary, results }
}

const IGNORED_DISCOVER_DIRS = new Set([
  'node_modules', 'dist', 'dist-ssr', 'build', 'target', 'vendor',
  'coverage', 'deliverables', 'tmp', 'temp', 'logs', 'out', 'artifacts',
])

function extractRepoSlug(repoUrl) {
  if (typeof repoUrl !== 'string' || !repoUrl) return ''
  const tail = repoUrl.replace(/\.git$/i, '').split(/[/:]/).filter(Boolean).pop() || ''
  return tail.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '')
}

function deriveProjectId(dirName, repoUrl = null) {
  const fromDir = String(dirName)
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
  if (/^[A-Za-z0-9._-]+$/.test(String(dirName)) && fromDir) return fromDir
  const fromRepo = extractRepoSlug(repoUrl)
  return fromRepo || fromDir || 'repo'
}

function normalizeRepoComparisonKey(rawUrl) {
  const clean = sanitizeGitRemoteUrl(rawUrl)
  if (!clean) return null
  const scp = clean.match(/^[^@]+@([^:]+):(.+)$/)
  if (scp) return `${scp[1].toLowerCase()}/${scp[2].replace(/\.git$/i, '').replace(/^\/+/, '')}`
  try {
    const parsed = new URL(clean)
    return `${parsed.host.toLowerCase()}${parsed.pathname.replace(/\.git$/i, '').replace(/\/+$/, '')}`
  } catch {
    return clean.replace(/\.git$/i, '')
  }
}

async function isAnotherAiWorkspace(repoDir) {
  const base = path.basename(repoDir)
  if (base === 'ai-workspace-v2' || /-workspace$/i.test(base)) return true
  const hasTplVer = await lstat(path.join(repoDir, '.template-version.json')).catch(() => null)
  if (hasTplVer) return true
  const [hasRoles, hasSchema] = await Promise.all([
    lstat(path.join(repoDir, 'harness/roles.json')).catch(() => null),
    lstat(path.join(repoDir, 'code/projects.schema.json')).catch(() => null),
  ])
  return Boolean(hasRoles && hasSchema)
}

function readGitRemoteOrigin(repoDir) {
  const origin = spawnSync('git', ['remote', 'get-url', 'origin'], { cwd: repoDir, encoding: 'utf8' })
  if (origin.status === 0 && (origin.stdout || '').trim()) {
    return sanitizeGitRemoteUrl(origin.stdout.trim())
  }
  const remotes = spawnSync('git', ['remote'], { cwd: repoDir, encoding: 'utf8' })
  const first = (remotes.stdout || '').split(/\r?\n/).map(s => s.trim()).find(Boolean)
  if (!first) return null
  const fallback = spawnSync('git', ['remote', 'get-url', first], { cwd: repoDir, encoding: 'utf8' })
  return fallback.status === 0 ? sanitizeGitRemoteUrl((fallback.stdout || '').trim()) : null
}

function readGitLastCommit(repoDir) {
  const log = spawnSync('git', ['log', '-1', '--format=%ct|%cs'], { cwd: repoDir, encoding: 'utf8' })
  if (log.status !== 0) return { lastCommitTs: 0, lastCommitDate: null }
  const [tsRaw, dateStr] = (log.stdout || '').trim().split('|')
  const ts = Number.parseInt(tsRaw, 10)
  return {
    lastCommitTs: Number.isFinite(ts) ? ts : 0,
    lastCommitDate: dateStr || null,
  }
}

function readGitBranch(repoDir) {
  const sym = spawnSync('git', ['symbolic-ref', '--short', 'HEAD'], { cwd: repoDir, encoding: 'utf8' })
  if (sym.status === 0 && (sym.stdout || '').trim()) return sym.stdout.trim()
  const rev = spawnSync('git', ['rev-parse', '--abbrev-ref', 'HEAD'], { cwd: repoDir, encoding: 'utf8' })
  const out = (rev.stdout || '').trim()
  return rev.status === 0 && out && out !== 'HEAD' ? out : null
}

async function detectRepoLegacyAssets(repoDir) {
  const assets = []
  const checks = [
    ['AGENTS.md', 'file', 'AGENTS.md'],
    ['CLAUDE.md', 'file', 'CLAUDE.md'],
    ['docs', 'dir', 'docs/'],
    ['.agents/skills', 'dir', '.agents/skills/'],
    ['.claude/skills', 'dir', '.claude/skills/'],
    ['.claude/settings.json', 'file', '.claude/settings.json'],
    ['.claude/agents', 'dir', '.claude/agents/'],
    ['.claude/commands', 'dir', '.claude/commands/'],
    ['.claude/rules', 'dir', '.claude/rules/'],
    ['.mcp.json', 'file', '.mcp.json'],
    ['.cursor/rules', 'dir', '.cursor/rules/'],
  ]
  for (const [rel, kind, label] of checks) {
    const info = await lstat(path.join(repoDir, rel)).catch(() => null)
    if (!info || info.isSymbolicLink()) continue
    if ((kind === 'file' && info.isFile()) || (kind === 'dir' && info.isDirectory())) {
      assets.push(label)
    }
  }
  return assets
}

export async function discoverProjects(workspaceRoot = root, options = {}, io = console) {
  const canonicalRoot = await realpath(workspaceRoot).catch(() => path.resolve(workspaceRoot))
  const registeredPaths = new Map()
  const registeredRepos = new Map()

  for (const rel of ['code/projects.example.json', 'code/projects.local.json']) {
    try {
      const cfg = validateConfig(JSON.parse(await readFile(path.join(workspaceRoot, rel), 'utf8')))
      for (const proj of cfg.projects) {
        const target = await canonicalizeTarget(resolveProjectPath(proj.path, workspaceRoot))
        if (!registeredPaths.has(target)) registeredPaths.set(target, proj.id)
        const repoKey = proj.repo ? normalizeRepoComparisonKey(proj.repo) : null
        if (repoKey && !registeredRepos.has(repoKey)) registeredRepos.set(repoKey, proj.id)
      }
    } catch { /* ignore missing or uninitialized config during read-only scan */ }
  }

  const rawDirs = Array.isArray(options.dirs) && options.dirs.length
    ? options.dirs
    : [path.dirname(canonicalRoot)]
  const scanDirs = []
  for (const rawDir of rawDirs) {
    const resolved = await realpath(resolveProjectPath(rawDir, workspaceRoot)).catch(() => null)
    if (resolved && !scanDirs.includes(resolved)) scanDirs.push(resolved)
  }

  const maxDepth = Number.isInteger(options.maxDepth) && options.maxDepth >= 1 ? options.maxDepth : 2
  const seenRepos = new Set()
  const usedIds = new Set([...registeredPaths.values(), ...registeredRepos.values()])
  const candidates = []

  async function walk(currentDir, depth) {
    if (depth > maxDepth) return
    const entries = await readdir(currentDir, { withFileTypes: true }).catch(() => [])
    for (const entry of entries) {
      if (!entry.isDirectory() || entry.isSymbolicLink()) continue
      if (entry.name.startsWith('.') || IGNORED_DISCOVER_DIRS.has(entry.name)) continue
      const candidateDir = await realpath(path.join(currentDir, entry.name)).catch(() => null)
      if (!candidateDir || candidateDir === canonicalRoot || !isOutsideWorkspace(canonicalRoot, candidateDir)) continue
      const gitMarker = await lstat(path.join(candidateDir, '.git')).catch(() => null)
      if (gitMarker) {
        if (seenRepos.has(candidateDir)) continue
        seenRepos.add(candidateDir)
        if (await isAnotherAiWorkspace(candidateDir)) continue
        const name = path.basename(candidateDir)
        const repo = readGitRemoteOrigin(candidateDir)
        let suggestedId = deriveProjectId(name, repo)
        if (usedIds.has(suggestedId)) {
          let n = 2
          const baseId = deriveProjectId(`${path.basename(path.dirname(candidateDir))}-${suggestedId}`) || suggestedId
          suggestedId = usedIds.has(baseId) ? `${suggestedId}-${n++}` : baseId
          while (usedIds.has(suggestedId)) suggestedId = `${baseId}-${n++}`
        }
        const relFromWs = path.relative(canonicalRoot, candidateDir).split(path.sep).join('/')
        const portablePath = toPortableExamplePath(relFromWs, suggestedId)
        const repoKey = repo ? normalizeRepoComparisonKey(repo) : null
        const { lastCommitTs, lastCommitDate } = readGitLastCommit(candidateDir)
        const branch = readGitBranch(candidateDir)
        const legacyAssets = await detectRepoLegacyAssets(candidateDir)
        const registeredId = registeredPaths.get(candidateDir) || (repoKey ? registeredRepos.get(repoKey) : null) || null
        const registered = Boolean(registeredId)
        const finalId = registeredId || suggestedId
        usedIds.add(finalId)
        candidates.push({
          id: finalId,
          name,
          path: portablePath,
          localPath: candidateDir,
          ...(repo ? { repo } : {}),
          ...(branch ? { branch } : {}),
          lastCommitDate,
          lastCommitTs,
          registered,
          ...(registeredId ? { registeredId } : {}),
          recommended: !registered && Boolean(lastCommitDate || repo),
          legacyAssets,
          needsOnboardAudit: !registered && legacyAssets.length > 0,
        })
      } else if (depth < maxDepth) {
        await walk(candidateDir, depth + 1)
      }
    }
  }

  for (const dir of scanDirs) {
    await walk(dir, 1)
  }

  candidates.sort((a, b) => {
    if (a.registered !== b.registered) return a.registered ? 1 : -1
    if (b.lastCommitTs !== a.lastCommitTs) return b.lastCommitTs - a.lastCommitTs
    return a.id < b.id ? -1 : a.id > b.id ? 1 : 0
  })

  const unregisteredCount = candidates.filter(item => !item.registered).length
  const result = { scanDirs, total: candidates.length, unregistered: unregisteredCount, candidates }

  if (options.json) {
    io.log(JSON.stringify(result, null, 2))
  } else if (!options.silent) {
    io.log(`扫描目录：${scanDirs.join('、') || '（无有效目录）'}（共发现 ${candidates.length} 个业务 Git 仓库，未关联候选 ${unregisteredCount} 个）`)
    for (const item of candidates) {
      const badge = item.registered
        ? `[已关联: ${item.registeredId}]`
        : (item.recommended ? '[推荐接入]' : '[候选空仓]')
      const meta = [
        `建议 id: ${item.id}`,
        `共享路径: ${item.path}`,
        item.repo ? `远端: ${item.repo}` : '远端: 未配置',
        `最近提交: ${item.lastCommitDate || '暂无提交'}`,
      ]
      if (item.legacyAssets.length) {
        meta.push(`存量线索: ${item.legacyAssets.join(', ')}${item.needsOnboardAudit ? '（建议按 repo-onboard 4 桶盘点）' : ''}`)
      }
      io.log(`- ${badge} ${item.name}｜${meta.join('｜')}`)
    }
  }

  return result
}

function looksLikeGitRemote(raw) {
  if (typeof raw !== 'string') return false
  const trimmed = raw.trim()
  if (!trimmed || /[\s\0]/.test(trimmed) || trimmed.startsWith('-')) return false
  if (/^(?:https?|ssh|git):\/\//i.test(trimmed)) return true
  return /^[^@/:]+@[A-Za-z0-9._-]+:[A-Za-z0-9._/-]+$/.test(trimmed)
}

function uniqueDerivedId(baseId, takenIds) {
  if (!takenIds.has(baseId)) return baseId
  let n = 2
  while (takenIds.has(`${baseId}-${n}`)) n++
  return `${baseId}-${n}`
}

function uniquePortablePath(basePortable, id, takenPaths) {
  if (!takenPaths.has(basePortable)) return basePortable
  const fallback = `../${id}`
  if (!takenPaths.has(fallback)) return fallback
  let n = 2
  while (takenPaths.has(`../${id}-${n}`)) n++
  return `../${id}-${n}`
}

export async function addProject(workspaceRoot = root, targetInput = '', options = {}, io = console) {
  const target = String(targetInput || '').trim()
  if (!target) {
    throw new Error(WORKSPACE_CLI_SPECS.add.usage)
  }
  const initDetails = await initConfigWithDetails(workspaceRoot)
  const examplePath = path.join(workspaceRoot, 'code/projects.example.json')
  const localPath = path.join(workspaceRoot, 'code/projects.local.json')
  const exampleConfig = validateConfig(JSON.parse(await readFile(examplePath, 'utf8')))
  const localConfig = validateConfig(JSON.parse(await readFile(localPath, 'utf8')))
  const canonicalRoot = await realpath(workspaceRoot)

  const candidateLocalPath = resolveProjectPath(target, workspaceRoot)
  const localStat = await stat(candidateLocalPath).catch(err => { if (err.code === 'ENOENT') return null; throw err })
  if (localStat && !localStat.isDirectory()) {
    throw new Error(`目标路径不是目录：${target}`)
  }

  if (localStat) {
    const canonicalTarget = await realpath(candidateLocalPath)
    assertOutsideWorkspace(canonicalRoot, canonicalTarget, options.id || path.basename(canonicalTarget))
    if (await isAnotherAiWorkspace(canonicalTarget)) {
      throw new Error('目标目录是另一个知识空间，请关联独立的业务代码仓库')
    }

    let existingLocalIdx = -1
    for (let i = 0; i < localConfig.projects.length; i++) {
      const existingCanonical = await canonicalizeTarget(resolveProjectPath(localConfig.projects[i].path, workspaceRoot))
      if (existingCanonical === canonicalTarget || (options.id && localConfig.projects[i].id === options.id.trim())) {
        existingLocalIdx = i
        break
      }
    }
    const existingLocal = existingLocalIdx >= 0 ? localConfig.projects[existingLocalIdx] : null
    const detectedRepo = options.repo !== undefined ? options.repo.trim() : (existingLocal?.repo ?? readGitRemoteOrigin(canonicalTarget))
    const takenIds = new Set(
      [...exampleConfig.projects, ...localConfig.projects]
        .map(p => p.id)
        .filter(existingId => existingId !== existingLocal?.id),
    )
    const dirName = path.basename(canonicalTarget)
    const id = options.id?.trim() || existingLocal?.id || uniqueDerivedId(deriveProjectId(dirName, detectedRepo), takenIds)
    const existingExampleIdx = exampleConfig.projects.findIndex(p => p.id === id)
    const existingExample = existingExampleIdx >= 0 ? exampleConfig.projects[existingExampleIdx] : null

    const name = options.name?.trim() || existingExample?.name || existingLocal?.name || dirName
    const relFromWs = path.relative(canonicalRoot, canonicalTarget).split(path.sep).join('/')
    const takenSharedPaths = new Set(
      exampleConfig.projects.filter((_, idx) => idx !== existingExampleIdx).map(p => p.path),
    )
    const desiredShared = options.path
      ? (normalizePortableExamplePath(options.path) || toPortableExamplePath(options.path, id))
      : (existingExample?.path || toPortableExamplePath(relFromWs, id))
    const sharedPath = uniquePortablePath(desiredShared, id, takenSharedPaths)
    const localStoredPath = isPortableExamplePath(relFromWs) ? relFromWs : canonicalTarget

    const repo = options.repo !== undefined ? (options.repo.trim() || undefined) : (detectedRepo || existingExample?.repo || undefined)
    const defaultBranch = options.branch !== undefined ? (options.branch.trim() || undefined) : (existingExample?.defaultBranch ?? existingLocal?.defaultBranch)
    const note = options.note !== undefined ? (options.note.trim() || undefined) : (existingExample?.note ?? existingLocal?.note)
    const group = options.group !== undefined ? (options.group.trim() || undefined) : (existingExample?.group ?? existingLocal?.group)

    const sharedEntry = {
      id,
      name,
      path: sharedPath,
      ...(repo ? { repo } : {}),
      ...(defaultBranch ? { defaultBranch } : {}),
      ...(note ? { note } : {}),
      ...(group ? { group } : {}),
    }
    const localEntry = {
      id,
      name,
      path: localStoredPath,
      ...(repo ? { repo } : {}),
      ...(defaultBranch ? { defaultBranch } : {}),
      ...(note ? { note } : {}),
      ...(group ? { group } : {}),
    }

    const nextExampleProjects = [...exampleConfig.projects]
    if (existingExampleIdx >= 0) nextExampleProjects[existingExampleIdx] = sharedEntry
    else nextExampleProjects.push(sharedEntry)

    const nextLocalProjects = [...localConfig.projects]
    if (existingLocalIdx >= 0) nextLocalProjects[existingLocalIdx] = localEntry
    else nextLocalProjects.push(localEntry)

    const validatedExample = validateSharedExampleConfig({ ...exampleConfig, roles: [], projects: nextExampleProjects })
    const validatedLocal = validateConfig({ ...localConfig, projects: nextLocalProjects })

    const legacyAssets = await detectRepoLegacyAssets(canonicalTarget)
    await writeFile(examplePath, JSON.stringify(validatedExample, null, 2) + '\n')
    await writeFile(localPath, JSON.stringify(validatedLocal, null, 2) + '\n')
    await ensureChildAgentEntry(canonicalTarget, workspaceRoot, localEntry, sharedEntry, io)
    await syncAgentsProjectsBlock(workspaceRoot)
    const endSync = await syncLocalWorkspaceFiles(workspaceRoot)

    io.log(`已关联业务工程 ${id}（${name}）：共享路径 ${sharedPath}｜本机路径 ${localStoredPath}${repo ? `｜远端 ${repo}` : ''}`)
    if (existingLocalIdx === -1 && legacyAssets.length) {
      io.log(`提示：检测到存量资产线索（${legacyAssets.join(', ')}），如需收拢跨仓规范可让 Agent 按 repo-onboard 技能做 4 桶盘点。`)
    }
    logLocalConfigUpdate(io, {
      agentLinksChanged: initDetails.agentLinksChanged,
      claude: initDetails.synced.claude || endSync.claude,
      codex: initDetails.synced.codex || endSync.codex,
    })
    return { id, mode: 'local', updated: existingLocalIdx >= 0, sharedEntry, localEntry, legacyAssets }
  }

  if (!looksLikeGitRemote(target)) {
    throw new Error(`未找到本地目录且不是有效的 Git 远端地址：${target}`)
  }

  const repo = target
  const repoLeaf = repo.replace(/[/\\]+$/, '').replace(/\.git$/i, '').split(/[/:]/).filter(Boolean).pop() || 'repo'
  const existingExampleByRepo = exampleConfig.projects.find(
    p => p.repo && normalizeRepoComparisonKey(p.repo) === normalizeRepoComparisonKey(repo),
  )
  const takenIds = new Set(
    [...exampleConfig.projects, ...localConfig.projects]
      .map(p => p.id)
      .filter(existingId => existingId !== existingExampleByRepo?.id),
  )
  const id = options.id?.trim() || existingExampleByRepo?.id || uniqueDerivedId(deriveProjectId(repoLeaf, repo), takenIds)
  const existingExampleIdx = exampleConfig.projects.findIndex(p => p.id === id)
  const existingExample = existingExampleIdx >= 0 ? exampleConfig.projects[existingExampleIdx] : null
  const existingLocalIdx = localConfig.projects.findIndex(p => p.id === id)
  const existingLocal = existingLocalIdx >= 0 ? localConfig.projects[existingLocalIdx] : null

  const name = options.name?.trim() || existingExample?.name || existingLocal?.name || repoLeaf || id
  const takenSharedPaths = new Set(
    exampleConfig.projects.filter((_, idx) => idx !== existingExampleIdx).map(p => p.path),
  )
  const desiredShared = options.path
    ? (normalizePortableExamplePath(options.path) || toPortableExamplePath(options.path, id))
    : (existingExample?.path || toPortableExamplePath(`../${repoLeaf}`, id))
  const sharedPath = uniquePortablePath(desiredShared, id, takenSharedPaths)
  const localStoredPath = options.path?.trim() || existingLocal?.path || sharedPath

  const defaultBranch = options.branch !== undefined ? (options.branch.trim() || undefined) : (existingExample?.defaultBranch ?? existingLocal?.defaultBranch)
  const note = options.note !== undefined ? (options.note.trim() || undefined) : (existingExample?.note ?? existingLocal?.note)
  const group = options.group !== undefined ? (options.group.trim() || undefined) : (existingExample?.group ?? existingLocal?.group)

  const sharedEntry = {
    id,
    name,
    path: sharedPath,
    repo,
    ...(defaultBranch ? { defaultBranch } : {}),
    ...(note ? { note } : {}),
    ...(group ? { group } : {}),
  }
  const localEntry = {
    id,
    name,
    path: localStoredPath,
    repo,
    ...(defaultBranch ? { defaultBranch } : {}),
    ...(note ? { note } : {}),
    ...(group ? { group } : {}),
  }

  const nextExampleProjects = [...exampleConfig.projects]
  if (existingExampleIdx >= 0) nextExampleProjects[existingExampleIdx] = sharedEntry
  else nextExampleProjects.push(sharedEntry)

  const nextLocalProjects = [...localConfig.projects]
  if (existingLocalIdx >= 0) nextLocalProjects[existingLocalIdx] = localEntry
  else nextLocalProjects.push(localEntry)

  const validatedExample = validateSharedExampleConfig({ ...exampleConfig, roles: [], projects: nextExampleProjects })
  const validatedLocal = validateConfig({ ...localConfig, projects: nextLocalProjects })

  await writeFile(examplePath, JSON.stringify(validatedExample, null, 2) + '\n')
  await writeFile(localPath, JSON.stringify(validatedLocal, null, 2) + '\n')
  await syncAgentsProjectsBlock(workspaceRoot)

  if (!options.noClone) {
    const preChanged = initDetails.agentLinksChanged || initDetails.synced.claude || initDetails.synced.codex
    await cloneProjects(workspaceRoot, io, { projects: id, _preChanged: preChanged })
  } else {
    const endSync = await syncLocalWorkspaceFiles(workspaceRoot)
    io.log(`已登记业务工程 ${id}（${name}）：共享路径 ${sharedPath}｜远端 ${repo}（已跳过克隆，需要时运行 npm run workspace:clone -- --projects ${id}）。`)
    logLocalConfigUpdate(io, {
      agentLinksChanged: initDetails.agentLinksChanged,
      claude: initDetails.synced.claude || endSync.claude,
      codex: initDetails.synced.codex || endSync.codex,
    })
  }
  return { id, mode: 'remote', cloned: !options.noClone, sharedEntry, localEntry }
}

function parseSkillFrontmatterSummary(raw, fallbackName) {
  const match = raw.match(/^---\r?\n([\s\S]*?)\r?\n---(?:\r?\n|$)/)
  if (!match) return { name: fallbackName, description: '' }
  const lines = match[1].split(/\r?\n/)
  let name = fallbackName
  let description = ''
  for (let i = 0; i < lines.length; i++) {
    const nm = lines[i].match(/^name:\s*['"]?([^'"\r\n]+)['"]?\s*$/)
    if (nm) { name = nm[1].trim(); continue }
    const dm = lines[i].match(/^description:\s*(.*)$/)
    if (dm) {
      const rest = dm[1].trim()
      if (/^[>|][-+]?$/.test(rest)) {
        const folded = []
        for (let j = i + 1; j < lines.length && /^\s+\S/.test(lines[j]); j++) {
          folded.push(lines[j].trim())
        }
        description = folded.join(' ').trim()
      } else {
        description = rest.replace(/^['"]|['"]$/g, '').trim()
      }
    }
  }
  return { name: name || fallbackName, description }
}

export async function discoverPersonalSkills(workspaceRoot = root, options = {}, io = console) {
  const canonicalRoot = await realpath(workspaceRoot).catch(() => path.resolve(workspaceRoot))
  const wsSkillsDir = path.join(canonicalRoot, '.agents/skills')
  const workspaceSkillNames = new Set()
  for (const entry of await readdir(wsSkillsDir, { withFileTypes: true }).catch(() => [])) {
    if (entry.isDirectory() && !entry.name.startsWith('.')) workspaceSkillNames.add(entry.name)
  }

  const userHome = options.userHome || homedir()
  const rawSkillDirs = Array.isArray(options.skillDirs) && options.skillDirs.length
    ? options.skillDirs
    : [
        path.join(userHome, '.agents/skills'),
        path.join(userHome, '.claude/skills'),
        path.join(userHome, '.codex/skills'),
      ]

  const scannedDirs = []
  const seenTargets = new Set()
  const seenNames = new Set()
  const skills = []

  for (const rawDir of rawSkillDirs) {
    const resolvedRoot = path.resolve(rawDir)
    const rootInfo = await stat(resolvedRoot).catch(() => null)
    if (!rootInfo?.isDirectory()) continue
    scannedDirs.push(resolvedRoot)

    const entries = await readdir(resolvedRoot, { withFileTypes: true }).catch(() => [])
    for (const entry of entries) {
      if (entry.name.startsWith('.')) continue
      const entryPath = path.join(resolvedRoot, entry.name)
      const entryStat = await lstat(entryPath).catch(() => null)
      if (!entryStat || (!entryStat.isDirectory() && !entryStat.isSymbolicLink())) continue
      const isSymlink = entryStat.isSymbolicLink()
      const canonicalSkillDir = await realpath(entryPath).catch(() => null)
      if (!canonicalSkillDir || !isOutsideWorkspace(canonicalRoot, canonicalSkillDir)) continue
      if (seenTargets.has(canonicalSkillDir)) continue

      const skillFile = path.join(canonicalSkillDir, 'SKILL.md')
      const fileInfo = await lstat(skillFile).catch(() => null)
      if (!fileInfo || !fileInfo.isFile() || fileInfo.isSymbolicLink() || fileInfo.size > 262_144) continue
      seenTargets.add(canonicalSkillDir)

      const raw = await readFile(skillFile, 'utf8').catch(() => '')
      const meta = parseSkillFrontmatterSummary(raw, entry.name)
      if (seenNames.has(meta.name)) continue
      seenNames.add(meta.name)
      const inWorkspace = workspaceSkillNames.has(meta.name) || workspaceSkillNames.has(entry.name)
      const status = inWorkspace
        ? 'in-workspace'
        : (isSymlink ? 'installed-link' : 'personal-candidate')

      skills.push({
        name: meta.name,
        dirName: entry.name,
        description: meta.description,
        sourceDir: entryPath,
        canonicalPath: canonicalSkillDir,
        isSymlink,
        status,
      })
    }
  }

  const orderRank = { 'personal-candidate': 0, 'installed-link': 1, 'in-workspace': 2 }
  skills.sort((a, b) => (orderRank[a.status] - orderRank[b.status]) || (a.name < b.name ? -1 : a.name > b.name ? 1 : 0))
  const promotableCount = skills.filter(item => item.status === 'personal-candidate').length
  const result = { scannedDirs, total: skills.length, promotable: promotableCount, skills }

  if (options.json) {
    io.log(JSON.stringify(result, null, 2))
  } else if (!options.silent) {
    io.log(`本机技能目录盘点：${scannedDirs.join('、') || '（未发现个人技能目录）'}（共 ${skills.length} 个技能，可迁入团队空间共享 ${promotableCount} 个）`)
    for (const item of skills) {
      const badge = item.status === 'personal-candidate'
        ? '[个人自建·可迁入共享]'
        : (item.status === 'installed-link' ? '[外部链接·保持全局]' : '[已在空间]')
      const desc = item.description ? ` — ${item.description.slice(0, 80)}${item.description.length > 80 ? '…' : ''}` : ''
      io.log(`- ${badge} ${item.name}（${item.sourceDir}）${desc}`)
    }
  }
  return result
}

const PRE_PUSH_MARKER = '# Managed by ai-workspace: pre-push gate'

// 与 .claude/settings.json 的 deny 清单同源，但在 git 层拦截，对所有 Agent 与手敲命令生效。
// 只拦不可逆动作（改写远端历史、删除远端引用）；普通快进推送是否该做仍由“未经要求不推送”规则约束，钩子无从判断。
// 远端提交本地缺失时也会拦截（无法证明是快进），先 git fetch 即可。
export const PUSH_GUARD_SCRIPT = [
  'if [ "$AI_WORKSPACE_ALLOW_FORCE_PUSH" != "1" ]; then',
  '  zero=0000000000000000000000000000000000000000',
  '  while read -r local_ref local_sha remote_ref remote_sha; do',
  '    [ -n "$local_ref" ] || continue',
  '    if [ "$local_sha" = "$zero" ]; then',
  '      echo "[ai-workspace] 已拦截：删除远端引用 ${remote_ref}（确需执行请设 AI_WORKSPACE_ALLOW_FORCE_PUSH=1）" >&2',
  '      exit 1',
  '    fi',
  '    if [ "$remote_sha" != "$zero" ] && ! git merge-base --is-ancestor "$remote_sha" "$local_sha" 2>/dev/null; then',
  '      echo "[ai-workspace] 已拦截：推送 $remote_ref 将改写远端历史或本地缺少远端提交（先 git fetch；确需强推请设 AI_WORKSPACE_ALLOW_FORCE_PUSH=1）" >&2',
  '      exit 1',
  '    fi',
  '  done',
  'fi',
].join('\n')

export async function installGitHooks(workspaceRoot = root, options = {}, io = console) {
  const res = spawnSync('git', ['rev-parse', '--git-path', 'hooks'], { cwd: workspaceRoot, encoding: 'utf8' })
  if (res.status !== 0 || !(res.stdout || '').trim()) {
    throw new Error('当前目录不是有效的 Git 仓库，无法配置 Git 钩子')
  }
  const hooksDir = path.resolve(workspaceRoot, res.stdout.trim())
  const hookPath = path.join(hooksDir, 'pre-push')
  const existingInfo = await lstat(hookPath).catch(err => { if (err.code === 'ENOENT') return null; throw err })
  if (existingInfo?.isSymbolicLink()) {
    throw new Error('检测到 .git/hooks/pre-push 为符号链接，出于安全考虑未修改')
  }
  const existingRaw = existingInfo ? await readFile(hookPath, 'utf8') : null
  const isManaged = existingRaw !== null && existingRaw.includes(PRE_PUSH_MARKER)

  if (options.remove) {
    if (!existingInfo) {
      io.log('当前未安装 pre-push 自动检查钩子，无需移除。')
      return { removed: false }
    }
    if (!isManaged) {
      throw new Error('当前 pre-push 钩子并非由 ai-workspace 创建，为防误删已保留原文件')
    }
    await unlink(hookPath)
    io.log('已移除 ai-workspace 推送前自动检查钩子。')
    return { removed: true, hookPath }
  }

  if (existingInfo && !isManaged && !options.force) {
    throw new Error('已存在自定义 pre-push 钩子；如需覆盖请传入 --force，或手动将 npm run check:workspace && npm run check:content 合入现有钩子')
  }

  await mkdir(hooksDir, { recursive: true })
  const script = [
    '#!/bin/sh',
    PRE_PUSH_MARKER,
    'set -e',
    PUSH_GUARD_SCRIPT,
    '# 业务仓没有这些脚本时只做上面的强推拦截，不因缺脚本而阻断推送',
    'if grep -q \'"check:workspace"\' package.json 2>/dev/null; then',
    '  echo "[ai-workspace] 推送前自动校验空间配置与文档链接..."',
    '  npm run check:workspace',
    'fi',
    'if grep -q \'"check:content"\' package.json 2>/dev/null; then',
    '  npm run check:content',
    'fi',
    '',
  ].join('\n')
  await writeFile(hookPath, script, { mode: 0o755 })
  await chmod(hookPath, 0o755)
  io.log('已启用 Git pre-push 自动门禁（拦截强推与删除远端引用，并自动跑 check:workspace 与 check:content；卸载运行 npm run workspace:hooks -- --remove）。')
  return { installed: true, hookPath }
}

const WORKSPACE_USAGE = [
  '用法：',
  '  node scripts/workspace.mjs init [--clone [--projects id1,id2]]',
  '  node scripts/workspace.mjs add <本地目录或Git远端地址> [--id <id>] [--name <名称>] [--path <共享路径>] [--repo <地址>] [--branch <分支>] [--group <分组>] [--note <备注>] [--no-clone]',
  '  node scripts/workspace.mjs clone [--projects id1,id2]',
  '  node scripts/workspace.mjs discover [--dir <目录>] [--skills] [--json]',
  '  node scripts/workspace.mjs hooks [--dir <仓库路径>] [--remove] [--force]',
  '  node scripts/workspace.mjs start [--fetch] [--no-pull]',
  '  node scripts/workspace.mjs archive --list',
  '  node scripts/workspace.mjs archive <任务文件或目录...> [--partial] [--dry-run] [--month YYYY-MM]',
  '  node scripts/workspace.mjs debt [--json]',
  '  node scripts/workspace.mjs check',
  '  node scripts/workspace.mjs check-template',
  '  node scripts/workspace.mjs role <角色...>',
].join('\n')

export const WORKSPACE_CLI_SPECS = {
  start: {
    label: 'task:start',
    usage: '用法：npm run task:start [-- [--fetch] [--no-pull]]',
    boolFlags: ['fetch', 'no-pull'],
    positionals: 'none',
  },
  archive: {
    label: 'task:archive',
    usage: '用法：npm run task:archive -- --list\n      npm run task:archive -- <任务文件或目录...> [--partial] [--dry-run] [--month YYYY-MM]',
    boolFlags: ['list', 'dry-run', 'partial'],
    valueFlags: ['month'],
    positionals: 'many',
  },
  debt: {
    label: 'workspace:debt',
    usage: '用法：npm run workspace:debt [-- --json]',
    boolFlags: ['json'],
    positionals: 'none',
  },
  add: {
    label: 'workspace:add',
    usage: '用法：npm run workspace:add -- <本地目录或Git远端地址> [--id <id>] [--name <名称>] [--path <共享路径>] [--repo <地址>] [--branch <分支>] [--group <分组>] [--note <备注>] [--no-clone]',
    boolFlags: ['no-clone'],
    valueFlags: ['id', 'name', 'path', 'repo', 'branch', 'note', 'group'],
    positionals: 'optional',
  },
  hooks: {
    label: 'workspace:hooks',
    usage: '用法：npm run workspace:hooks [-- [--dir <仓库路径>] [--remove] [--force]]',
    boolFlags: ['remove', 'force'],
    repeatableFlags: ['dir'],
    shortAliases: { d: 'dir' },
    positionals: 'none',
  },
  discover: {
    label: 'workspace:discover',
    usage: '用法：npm run workspace:discover [-- [--dir <目录>] [--skills] [--json]]',
    boolFlags: ['skills', 'json'],
    repeatableFlags: ['dir'],
    shortAliases: { d: 'dir' },
    positionals: 'none',
  },
  role: {
    label: 'workspace:role',
    usage: '用法：npm run workspace:role -- <角色...>',
    positionals: 'many',
  },
  clone: {
    label: 'workspace:clone',
    usage: '用法：npm run workspace:clone [-- --projects id1,id2]',
    valueFlags: ['projects'],
    shortAliases: { p: 'projects' },
    positionals: 'none',
  },
  init: {
    label: 'workspace:init',
    usage: '用法：npm run workspace:init [-- --clone [--projects id1,id2]]',
    boolFlags: ['clone'],
    valueFlags: ['projects'],
    shortAliases: { p: 'projects' },
    positionals: 'none',
  },
  check: {
    label: 'workspace:check',
    usage: '用法：npm run workspace:check',
    positionals: 'none',
  },
  'check-template': {
    label: 'check:workspace',
    usage: '用法：npm run check:workspace',
    positionals: 'none',
  },
}

export function validateWorkspaceCliArgs(argv, { allowPlaceholders = false } = {}) {
  if (!Array.isArray(argv) || !argv.length) {
    throw new Error(WORKSPACE_USAGE)
  }
  const [command, ...rest] = argv.map(String)
  if (argv.length === 1 && (command === '--help' || command === '-h')) {
    return { help: true, usage: WORKSPACE_USAGE }
  }
  const spec = WORKSPACE_CLI_SPECS[command]
  if (!spec) throw new Error(WORKSPACE_USAGE)
  const parsed = parseStrictCliArgs(rest, spec)
  if (parsed.help) {
    return { help: true, command, spec, usage: spec.usage }
  }
  const { bools, values, lists, positionals } = parsed
  if (command === 'archive') {
    if (bools.list && (positionals.length || bools['dry-run'] || bools.partial || values.month !== undefined)) {
      throw new Error(spec.usage)
    }
    if (!bools.list && !positionals.length) {
      throw new Error(spec.usage)
    }
    if (values.month !== undefined && !(allowPlaceholders && isDocPlaceholderValue(values.month))) {
      if (!ARCHIVE_MONTH_RE.test(values.month)) {
        throw new Error(`无效的归档月份：${values.month}（格式须为 YYYY-MM）`)
      }
    }
  } else if (command === 'add') {
    if (!String(positionals[0] || '').trim()) {
      throw new Error(spec.usage)
    }
  } else if (command === 'hooks') {
    if (lists.dir.length > 1) throw new Error('workspace:hooks 只允许传入一个 --dir 目录')
  } else if (command === 'role') {
    if (!positionals.length) {
      throw new Error('请选择一个或多个角色：' + Object.keys(roles).join(', '))
    }
    if (!allowPlaceholders || positionals.some(item => !isDocPlaceholderValue(item))) {
      const concrete = allowPlaceholders ? positionals.filter(item => !isDocPlaceholderValue(item)) : positionals
      const selected = [...new Set(concrete.flatMap(item => item.toUpperCase().split(',')).filter(Boolean))]
      if (!selected.length || selected.some(role => !Object.hasOwn(roles, role))) {
        throw new Error('请选择一个或多个角色：' + Object.keys(roles).join(', '))
      }
    }
  } else if (command === 'init') {
    if (!bools.clone && values.projects !== undefined) {
      throw new Error('workspace:init 不支持在未启用 --clone 时传入 --projects')
    }
  }
  return { help: false, command, spec, ...parsed }
}

async function main(command) {
  const validated = validateWorkspaceCliArgs(process.argv.slice(2))
  if (validated.help) {
    console.log(validated.usage)
    return
  }
  const { command: resolvedCommand, bools, values, lists, positionals } = validated
  command = resolvedCommand

  if (command === 'start') {
    await startCommand(root, console, {
      fetch: Boolean(bools.fetch),
      noPull: Boolean(bools['no-pull']),
    })
    return
  }
  if (command === 'archive') {
    await archiveTaskCommand(root, positionals, {
      list: Boolean(bools.list),
      dryRun: Boolean(bools['dry-run']),
      partial: Boolean(bools.partial),
      month: values.month,
    }, console)
    return
  }
  if (command === 'debt') {
    await debtCommand(root, console, { json: Boolean(bools.json) })
    return
  }
  if (command === 'add') {
    await addProject(root, positionals[0] || '', {
      ...values,
      noClone: Boolean(bools['no-clone']),
    }, console)
    return
  }
  if (command === 'hooks') {
    await installGitHooks(lists.dir[0] ? path.resolve(lists.dir[0]) : root, {
      remove: Boolean(bools.remove),
      force: Boolean(bools.force),
    }, console)
    return
  }
  if (command === 'discover') {
    if (bools.skills) {
      await discoverPersonalSkills(root, { skillDirs: lists.dir, json: Boolean(bools.json) }, console)
    } else {
      await discoverProjects(root, { dirs: lists.dir, json: Boolean(bools.json) }, console)
    }
    return
  }
  if (command === 'role') {
    const selected = await selectRole(positionals)
    console.log(`已选择 ${selected.join('、')}，可维护各角色目录的并集。`)
    return
  }
  if (command === 'clone' || (command === 'init' && bools.clone)) {
    const result = await cloneProjects(root, console, { projects: values.projects ?? null })
    console.log(`仓库同步完成：新增克隆 ${result.cloned} 个，跳过 ${result.skipped} 个。`)
    return
  }
  if (command === 'init') {
    const created = await initConfig(root, console)
    console.log(created ? '已创建 code/projects.local.json，请填写本地业务项目路径（需要缺失工程时再按工程 ID 拉取）。' : '本地配置已存在，保留个人路径与角色（已同步共享工程元信息、Agent 技能链接与多端跨仓配置）。')
    return
  }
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
  await checkMcpConfig(root)
  const verifyReport = await checkVerifySkills(config, root)
  if (template) {
    validateSharedExampleConfig(config)
    await checkAgentsProjectsBlock(root, config)
  } else {
    await checkPaths(config)
    await syncLocalWorkspaceFiles(root)
  }
  const verifySuffix = verifyReport.checked ? `（已校验 ${verifyReport.checked} 个业务仓复验技能）` : ''
  console.log(`${template ? '模板结构' : '本地项目配置'}检查通过${inheritedFrom ? '（继承自主工作树配置）' : ''}，共 ${config.projects.length} 个代码引用${verifySuffix}。${!config.projects.length ? '尚未关联业务工程。' : ''}`)
}
if (isCliEntrypoint(import.meta.url)) {
  main(process.argv[2]).catch(error => { console.error(error.message); process.exitCode = 1 })
}
