import assert from 'node:assert/strict'
import { lstat, readdir, readFile, realpath } from 'node:fs/promises'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { isCliEntrypoint, parseStrictCliArgs } from './cli-args.mjs'
import { parseNavigationOrder } from './navigation-order.mjs'

const defaultRoot = fileURLToPath(new URL('../', import.meta.url))

let markdownDeps = null
try {
  const [{ parse: parseYaml }, { default: MarkdownIt }, { default: anchor }] = await Promise.all([
    import('yaml'),
    import('markdown-it'),
    import('markdown-it-anchor'),
  ])
  markdownDeps = { parseYaml, MarkdownIt, anchor }
} catch (error) {
  if (error?.code !== 'ERR_MODULE_NOT_FOUND') throw error
}

const LIFECYCLES = new Set(['current', 'planned', 'reference', 'archived'])
const KINDS = new Set(['overview', 'spec', 'decision', 'guide', 'record', 'template'])
const SOURCE_EXTENSIONS = new Set([
  'sql', 'java', 'kt', 'kts', 'groovy', 'gradle', 'js', 'mjs', 'cjs', 'jsx',
  'ts', 'tsx', 'vue', 'html', 'htm', 'xml', 'css', 'scss', 'less', 'json',
  'yaml', 'yml', 'properties', 'toml', 'sh', 'bash', 'zsh', 'fish', 'ps1',
  'py', 'go', 'rs', 'c', 'h', 'cc', 'cpp', 'hpp', 'cs', 'php', 'rb', 'swift',
  'dart', 'lua', 'pl', 'r',
])
const NAMED_SOURCES = new Set(['dockerfile', 'makefile'])
const UNSAFE_PROTOCOL_RE = /^(?:javascript|vbscript|data):/i
const VIRTUAL_MANAGEMENT_PAGES = [
  {
    id: 'workspace-settings',
    path: '06-空间配置/00-配置中心.md',
    raw: '---\ntitle: 配置中心\nslug: workspace-settings\ndescription: 管理本机代码仓库、多角色与目录范围。\nstatus: 本地配置\n---\n## 代码仓库\n\n## 我的角色与目录范围\n\n## Harness 工作约定\n\n## 保存本地配置\n',
  },
  {
    id: 'workspace-harness',
    path: '06-空间配置/01-Harness管理.md',
    raw: '---\ntitle: Harness 管理\nslug: workspace-harness\ndescription: 在页面维护工程工作规则、角色目录约束和技能。\nstatus: 团队配置\n---\n',
  },
]

const cleanName = name => name.replace(/^\d+[.-]/, '').replace(/\.md$/i, '')
const slugifyHeading = text => text.trim().toLowerCase().replace(/\s+/g, '-')

export function isSupportedContentPath(rawPath) {
  const file = (rawPath.split(/[?#]/)[0] || '').trim()
  if (!file) return false
  if (/\.md$/i.test(file)) return true
  const base = file.split('/').at(-1) || ''
  if (NAMED_SOURCES.has(base.toLowerCase())) return true
  const ext = base.match(/\.([^.]+)$/)?.[1]?.toLowerCase() || ''
  return SOURCE_EXTENSIONS.has(ext)
}

function isExternalUrl(value) {
  return /^(?:[a-z][a-z\d+.-]*:|\/\/)/i.test(value)
}

async function assertRegularFileInside(baseDir, candidatePath, message) {
  const rel = path.relative(baseDir, candidatePath)
  assert(rel && !rel.startsWith('..') && !path.isAbsolute(rel), message)
  const info = await lstat(candidatePath).catch(() => null)
  assert(info?.isFile() && !info.isSymbolicLink(), message)
  const [realBase, realTarget] = await Promise.all([
    realpath(baseDir).catch(() => null),
    realpath(candidatePath).catch(() => null),
  ])
  assert(realBase && realTarget, message)
  const realRel = path.relative(realBase, realTarget)
  assert(realRel && !realRel.startsWith('..') && !path.isAbsolute(realRel), message)
}

async function checkSiteBrandAssets(root) {
  const siteConfigPath = path.join(root, 'src/site.config.ts')
  const raw = await readFile(siteConfigPath, 'utf8')
  const publicDir = path.join(root, 'public')
  for (const field of ['logo', 'hero']) {
    const match = raw.match(new RegExp(`\\b${field}\\s*:\\s*(['"])([^'"\\r\\n]+)\\1`))
    assert(match, `src/site.config.ts 缺少有效的 site.${field} 字符串配置`)
    const value = match[2]
    assert(!value.startsWith('//'), `site.${field} 必须引用本地品牌素材`)
    const url = new URL(value, 'https://workspace.invalid/')
    assert.equal(url.origin, 'https://workspace.invalid', `site.${field} 必须引用本地品牌素材`)
    const asset = path.join(publicDir, decodeURI(url.pathname))
    await assertRegularFileInside(publicDir, asset, `site.${field} 找不到品牌文件：${value}`)
  }
}

async function readWorkspaceContentFiles(root) {
  const contentDir = path.join(root, 'src/content')
  const files = Object.create(null)
  let navigationRaw = null

  async function walk(relDir = '') {
    const entries = await readdir(path.join(contentDir, relDir), { withFileTypes: true })
    for (const entry of entries.sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0))) {
      const relPath = relDir ? `${relDir}/${entry.name}` : entry.name
      if (entry.isSymbolicLink()) throw new Error(`知识目录不能使用符号链接：${relPath}`)
      if (entry.name.startsWith('.')) {
        if (!relDir && entry.name === '.navigation.json' && entry.isFile()) {
          navigationRaw = await readFile(path.join(contentDir, relPath), 'utf8')
        }
        continue
      }
      if (entry.isDirectory()) {
        await walk(relPath)
      } else if (entry.isFile() && isSupportedContentPath(entry.name)) {
        files[relPath] = await readFile(path.join(contentDir, relPath), 'utf8')
      }
    }
  }

  await walk()
  return { files, navigationRaw }
}

function unquoteYamlScalar(raw) {
  const trimmed = raw.trim()
  if ((trimmed.startsWith("'") && trimmed.endsWith("'")) || (trimmed.startsWith('"') && trimmed.endsWith('"'))) {
    return trimmed.slice(1, -1)
  }
  return trimmed
}

function parseSimpleFrontmatter(filePath, block) {
  const meta = Object.create(null)
  const seen = new Set()
  let inListField = null
  for (const line of block.split(/\r?\n/)) {
    if (!line.trim() || /^\s*#/.test(line)) continue
    if (inListField && /^\s*-\s+(.+)$/.test(line)) {
      meta[inListField].push(unquoteYamlScalar(line.replace(/^\s*-\s+/, '')))
      continue
    }
    inListField = null
    const kv = line.match(/^([A-Za-z0-9_-]+)\s*:\s*(.*)$/)
    if (!kv) continue
    const [, key, rest] = kv
    if (seen.has(key)) throw new Error(`${filePath}：YAML frontmatter 存在重复字段 ${key}`)
    seen.add(key)
    if (!rest.trim()) {
      meta[key] = []
      inListField = key
    } else {
      meta[key] = unquoteYamlScalar(rest)
    }
  }
  return meta
}

function stripFencedBlocks(body) {
  const out = []
  let fence = null
  for (const line of body.split(/\r?\n/)) {
    const trimmed = line.trimStart()
    if (!fence) {
      const open = trimmed.match(/^(`{3,}|~{3,})/)
      if (open) {
        fence = { char: open[1][0], len: open[1].length }
        continue
      }
      out.push(line)
    } else {
      const close = trimmed.match(new RegExp(`^${fence.char}{${fence.len},}\\s*$`))
      if (close) fence = null
    }
  }
  return out.join('\n')
}

function stripInlineCode(text) {
  return text.replace(/`+[^`]*`+/g, '')
}

function plainHeadingText(rawTitle) {
  return rawTitle
    .replace(/!\[([^\]]*)\]\([^)]*\)/g, '$1')
    .replace(/\[([^\]]*)\]\([^)]*\)/g, '$1')
    .replace(/`+([^`]*)`+/g, '$1')
    .replace(/[*_~]+/g, '')
    .trim()
}

function parseMarkdownFallback(filePath, raw) {
  const fmMatch = raw.match(/^---\r?\n([\s\S]*?)\r?\n---(?:\r?\n|$)/)
  if (/^---\r?\n/.test(raw) && !fmMatch) throw new Error(`${filePath}：文档信息缺少结尾的 ---`)
  const meta = fmMatch ? parseSimpleFrontmatter(filePath, fmMatch[1]) : {}
  const body = fmMatch ? raw.slice(fmMatch[0].length) : raw
  const lifecycle = meta.lifecycle || 'current'
  const kind = meta.kind || 'spec'
  if (!LIFECYCLES.has(lifecycle)) throw new Error(`${filePath}：lifecycle 应为 current、planned、reference 或 archived`)
  if (!KINDS.has(kind)) throw new Error(`${filePath}：kind 文档类型无效`)

  const strippedFences = stripFencedBlocks(body)
  const strippedCode = stripInlineCode(strippedFences)

  const refDefs = new Map()
  for (const line of strippedCode.split(/\r?\n/)) {
    const def = line.match(/^\s{0,3}\[([^\]]+)\]:\s*<?([^\s>]+)>?/)
    if (def) refDefs.set(def[1].trim().toLowerCase(), def[2].trim())
  }

  const seenHeadingIds = new Set()
  const headings = []
  for (const line of strippedFences.split(/\r?\n/)) {
    const h = line.match(/^(#{2,3})\s+(.+?)\s*#*\s*$/)
    if (!h) continue
    const title = plainHeadingText(h[2])
    const base = slugifyHeading(title)
    let id = base
    let suffix = 1
    while (seenHeadingIds.has(id)) id = `${base}-${suffix++}`
    seenHeadingIds.add(id)
    headings.push({ id, title, level: h[1].length })
  }

  const images = []
  const withoutImages = strippedCode.replace(/!\[[^\]]*\]\(\s*<?([^\s)>]+)>?(?:\s+["'][^"']*["'])?\s*\)/g, (_m, src) => {
    images.push(src)
    return ''
  })

  const hrefs = []
  withoutImages.replace(/\[[^\]]*\]\(\s*<?([^\s)>]+)>?(?:\s+["'][^"']*["'])?\s*\)/g, (_m, href) => {
    hrefs.push(href)
    return ''
  })
  withoutImages.replace(/\[([^\]]+)\]\[([^\]]*)\]/g, (_m, text, ref) => {
    const key = (ref || text).trim().toLowerCase()
    if (refDefs.has(key)) hrefs.push(refDefs.get(key))
    return ''
  })

  const segments = filePath.split('/')
  return {
    id: String(meta.slug || filePath.replace(/\.md$/i, '')),
    path: filePath,
    title: String(meta.title || cleanName(segments.at(-1))),
    format: 'markdown',
    headings,
    hrefs,
    images,
  }
}

function createMarkdownParser(useFallback) {
  if (useFallback || !markdownDeps) return parseMarkdownFallback
  const { parseYaml, MarkdownIt, anchor } = markdownDeps
  const md = new MarkdownIt({ html: false, linkify: true, typographer: true })
    .use(anchor, { level: [2, 3], slugify: slugifyHeading })

  return function parseMarkdownFull(filePath, raw) {
    const fmMatch = raw.match(/^---\r?\n([\s\S]*?)\r?\n---(?:\r?\n|$)/)
    if (/^---\r?\n/.test(raw) && !fmMatch) throw new Error(`${filePath}：文档信息缺少结尾的 ---`)
    const meta = fmMatch ? parseYaml(fmMatch[1]) : {}
    if (meta && (typeof meta !== 'object' || Array.isArray(meta))) throw new Error(`${filePath}：文档信息应为 YAML 键值对`)
    const body = fmMatch ? raw.slice(fmMatch[0].length) : raw
    const lifecycle = meta?.lifecycle || 'current'
    const kind = meta?.kind || 'spec'
    if (!LIFECYCLES.has(lifecycle)) throw new Error(`${filePath}：lifecycle 应为 current、planned、reference 或 archived`)
    if (!KINDS.has(kind)) throw new Error(`${filePath}：kind 文档类型无效`)

    const tokens = md.parse(body, {})
    const html = md.renderer.render(tokens, md.options, {})
    assert(!/<(?:script|iframe)\b/i.test(html), '不应渲染可执行 HTML')

    const headings = tokens.flatMap((token, index) => (
      token.type === 'heading_open' && ['h2', 'h3'].includes(token.tag)
        ? [{ id: token.attrGet('id') || '', title: tokens[index + 1]?.content || '', level: Number(token.tag.slice(1)) }]
        : []
    ))
    const hrefs = []
    const images = []
    for (const block of tokens) {
      for (const child of block.children || []) {
        if (child.type === 'link_open') hrefs.push(child.attrGet('href') || '')
        else if (child.type === 'image') images.push(child.attrGet('src') || '')
      }
    }
    // Also detect blocked unsafe schemes such as javascript: that markdown-it strips before token emission.
    const rawLinks = stripInlineCode(stripFencedBlocks(body))
    for (const [, rawTarget] of rawLinks.matchAll(/!?\[[^\]]*\]\(\s*<?([^\s)>]+)>?/g)) {
      if (UNSAFE_PROTOCOL_RE.test(rawTarget.trim())) hrefs.push(rawTarget.trim())
    }

    const segments = filePath.split('/')
    return {
      id: String(meta?.slug || filePath.replace(/\.md$/i, '')),
      path: filePath,
      title: String(meta?.title || cleanName(segments.at(-1))),
      format: 'markdown',
      headings,
      hrefs,
      images,
    }
  }
}

function resolveRelativeTargetPath(currentDocPath, rawFilePart) {
  const dirParts = currentDocPath.split('/').slice(0, -1)
  let decoded
  try { decoded = decodeURIComponent(rawFilePart.split('?')[0] || '') }
  catch { return null }
  if (!decoded || decoded.startsWith('/')) return null
  const stack = [...dirParts]
  for (const seg of decoded.split('/')) {
    if (!seg || seg === '.') continue
    if (seg === '..') {
      if (!stack.length) return null
      stack.pop()
    } else {
      stack.push(seg)
    }
  }
  return stack.join('/')
}

function resolvePublicAssetPath(publicDir, rawFilePart) {
  let decoded
  try { decoded = decodeURIComponent((rawFilePart.split('?')[0] || '').trim()) }
  catch { return null }
  if (!decoded || /[\\\x00-\x1f]/.test(decoded)) return null
  const isDir = decoded.endsWith('/')
  const stack = []
  for (const seg of decoded.split('/')) {
    if (!seg || seg === '.') continue
    if (seg === '..') {
      if (!stack.length) return null
      stack.pop()
    } else {
      stack.push(seg)
    }
  }
  if (!stack.length) return null
  if (isDir) stack.push('index.html')
  return path.join(publicDir, ...stack)
}

function decodeFragment(raw) {
  if (!raw) return undefined
  try { return decodeURIComponent(raw) }
  catch { return raw }
}

export async function checkWorkspaceContent(root = defaultRoot, { forceFallback = process.env.AI_WORKSPACE_NO_DEPS === '1', readOnly = process.env.VITE_WORKSPACE_READ_ONLY === 'true', io = console } = {}) {
  await checkSiteBrandAssets(root)
  const { files, navigationRaw } = await readWorkspaceContentFiles(root)
  parseNavigationOrder(navigationRaw)

  const parseMarkdown = createMarkdownParser(forceFallback)
  const mergedFiles = { ...files }

  if (readOnly) {
    for (const [relPath, raw] of Object.entries(mergedFiles)) {
      if (/\.md$/i.test(relPath) && ['workspace-settings', 'workspace-harness'].includes(parseMarkdown(relPath, raw).id)) {
        delete mergedFiles[relPath]
      }
    }
  } else {
    const existingIds = new Set(
      Object.entries(mergedFiles)
        .filter(([relPath]) => /\.md$/i.test(relPath))
        .map(([relPath, raw]) => parseMarkdown(relPath, raw).id),
    )
    for (const page of VIRTUAL_MANAGEMENT_PAGES) {
      if (existingIds.has(page.id)) continue
      let pagePath = page.path
      let suffix = 0
      while (Object.hasOwn(mergedFiles, pagePath)) pagePath = `06-空间配置/${page.id}-${++suffix}.md`
      mergedFiles[pagePath] = page.raw
    }
  }

  const docs = Object.entries(mergedFiles).map(([relPath, raw]) => {
    if (/\.md$/i.test(relPath)) return parseMarkdown(relPath, raw)
    return {
      id: `source:${relPath}`,
      path: relPath,
      title: relPath.split('/').at(-1),
      format: 'source',
      headings: [],
      hrefs: [],
      images: [],
    }
  })

  assert(docs.length > 0, '知识库至少应有一篇文档')
  assert.equal(new Set(docs.map(d => d.id)).size, docs.length, 'slug 必须唯一')

  const byId = new Map(docs.map(d => [d.id, d]))
  const byPath = new Map(docs.map(d => [d.path, d]))
  const publicDir = path.join(root, 'public')

  for (const doc of docs) {
    if (doc.format !== 'markdown') continue
    assert.equal(new Set(doc.headings.map(h => h.id)).size, doc.headings.length, `${doc.title} 标题 ID 应唯一`)

    for (const href of doc.hrefs) {
      if (!href) continue
      assert(!UNSAFE_PROTOCOL_RE.test(href.trim()), `${doc.title} 禁止使用不安全的协议链接: ${href}`)
      if (isExternalUrl(href)) continue
      if (href.startsWith('#/')) {
        const [rawId, query] = href.slice(2).split('?')
        const target = byId.get(decodeURIComponent(rawId || ''))
        assert(target, `${doc.title} 内部文档链接应存在: ${href}`)
        const heading = new URLSearchParams(query).get('heading')
        if (heading) assert(target.headings.some(h => h.id === heading), `${doc.title} 目标标题应存在: ${href}`)
        continue
      }
      if (href.startsWith('#')) {
        const heading = decodeFragment(href.slice(1))
        if (heading) assert(doc.headings.some(h => h.id === heading), `${doc.title} 目标标题应存在: ${href}`)
        continue
      }
      const [filePart, rawHeading] = href.split('#')
      if (/\.md(?:[?]|$)/i.test(filePart)) {
        const targetPath = resolveRelativeTargetPath(doc.path, filePart)
        const target = targetPath ? byPath.get(targetPath) : null
        assert(target, `${doc.title} 存在未解析的内容链接: ${href}`)
        const heading = decodeFragment(rawHeading)
        if (heading) assert(target.headings.some(h => h.id === heading), `${doc.title} 目标标题应存在: ${href}`)
        continue
      }
      if (isSupportedContentPath(filePart)) {
        const targetPath = resolveRelativeTargetPath(doc.path, filePart)
        const target = targetPath ? byPath.get(targetPath) : null
        if (target) {
          const heading = decodeFragment(rawHeading)
          if (heading) assert(target.headings.some(h => h.id === heading), `${doc.title} 目标标题应存在: ${href}`)
          continue
        }
      }
      const assetPath = resolvePublicAssetPath(publicDir, filePart)
      assert(assetPath, `${doc.title} 找不到本地附件或页面: ${href}`)
      await assertRegularFileInside(publicDir, assetPath, `${doc.title} 找不到本地附件或页面: ${href}`)
    }

    for (const src of doc.images) {
      if (!src) continue
      assert(!UNSAFE_PROTOCOL_RE.test(src.trim()), `${doc.title} 禁止使用不安全的媒体地址: ${src}`)
      if (isExternalUrl(src)) continue
      const url = new URL(src, 'https://workspace.invalid/')
      assert.equal(url.origin, 'https://workspace.invalid', `${doc.title} 媒体路径无效: ${src}`)
      const assetPath = path.join(publicDir, decodeURI(url.pathname))
      await assertRegularFileInside(publicDir, assetPath, `${doc.title} 找不到本地媒体文件: ${src}`)
    }
  }

  const modeNote = (!markdownDeps || forceFallback) ? '（免依赖快速模式）' : ''
  io?.log?.(`已验证 ${docs.length} 篇文档${modeNote}：唯一链接、品牌与媒体资源、导航配置、内部锚点及安全渲染。`)
  return { count: docs.length, fallback: Boolean(!markdownDeps || forceFallback) }
}

const CHECK_CONTENT_USAGE = '用法：node scripts/check-content.mjs [--root <目录>]'

export function validateCheckContentCliArgs(argv) {
  return parseStrictCliArgs(argv, {
    label: 'check:content',
    usage: CHECK_CONTENT_USAGE,
    valueFlags: ['root'],
    positionals: 'none',
  })
}

if (isCliEntrypoint(import.meta.url)) {
  Promise.resolve().then(() => {
    const parsed = validateCheckContentCliArgs(process.argv.slice(2))
    if (parsed.help) {
      console.log(CHECK_CONTENT_USAGE)
      return
    }
    const root = parsed.values.root ? path.resolve(parsed.values.root) : defaultRoot
    return checkWorkspaceContent(root)
  }).catch(error => {
    console.error(error.message)
    process.exitCode = 1
  })
}
