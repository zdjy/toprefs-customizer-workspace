import { createHash, randomUUID } from 'node:crypto'
import { mkdir, readdir, readFile, writeFile, rename, rm } from 'node:fs/promises'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { isCliEntrypoint, isDocPlaceholderValue, parseStrictCliArgs } from './cli-args.mjs'

let schema = null
try {
  schema = await import('./knowledge-schema.mjs')
} catch (error) {
  if (error?.code !== 'ERR_MODULE_NOT_FOUND') throw error
}

export const KNOWLEDGE_LIFECYCLES = schema?.KNOWLEDGE_LIFECYCLES ?? ['current', 'planned', 'reference', 'archived']
export const KNOWLEDGE_KINDS = schema?.KNOWLEDGE_KINDS ?? ['overview', 'spec', 'decision', 'guide', 'record', 'template']
const text = value => typeof value === 'string' && value.trim().length > 0
const compare = (a, b) => a < b ? -1 : a > b ? 1 : 0
export const KNOWLEDGE_CATALOG_PATH = 'harness/knowledge-catalog.json'
const stable = value => Array.isArray(value) ? value.map(stable) : value && typeof value === 'object' ? Object.fromEntries(Object.keys(value).sort(compare).map(key => [key, stable(value[key])])) : value
const stripFrontmatter = raw => {
  const match = raw.match(/^---\r?\n[\s\S]*?\r?\n---(?:\r?\n|$)/)
  return match ? raw.slice(match[0].length) : raw
}
const sha256 = raw => createHash('sha256').update(raw).digest('hex')
const normalizeHref = raw => raw.replace(/%[0-9A-Fa-f]{2}|[^A-Za-z0-9\-._~!$&'()*+,;=:@/?#]/g, m => m.startsWith('%') ? m : encodeURIComponent(m))

function isKnowledgeDate(value) {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return false
  const parsed = new Date(`${value}T00:00:00.000Z`)
  return !Number.isNaN(parsed.getTime()) && parsed.toISOString().slice(0, 10) === value
}

function unquoteYamlScalar(raw) {
  const trimmed = raw.trim()
  if (trimmed.startsWith("'") && trimmed.endsWith("'") && trimmed.length >= 2) {
    return trimmed.slice(1, -1).replace(/''/g, "'")
  }
  if (trimmed.startsWith('"') && trimmed.endsWith('"') && trimmed.length >= 2) {
    try { return JSON.parse(trimmed) } catch { return trimmed.slice(1, -1) }
  }
  const plain = trimmed.replace(/\s+#.*$/, '').trim()
  return (plain === 'null' || plain === '~') ? null : plain
}

function parseInlineYamlArray(raw) {
  const inner = raw.slice(1, -1).trim()
  if (!inner) return []
  const items = []
  let cur = '', quote = null
  for (let i = 0; i < inner.length; i++) {
    const ch = inner[i]
    if (quote) {
      cur += ch
      if (ch === '\\' && quote === '"' && i + 1 < inner.length) cur += inner[++i]
      else if (ch === quote) quote = null
    } else if (ch === "'" || ch === '"') { quote = ch; cur += ch }
    else if (ch === ',') { items.push(unquoteYamlScalar(cur)); cur = '' }
    else cur += ch
  }
  items.push(unquoteYamlScalar(cur))
  return items
}

// shortcut: headless fallback supports flat scalars and string arrays used by workspace frontmatter, install yaml/markdown-it via npm ci for nested YAML
function parseHeadlessFrontmatter(block) {
  const meta = Object.create(null)
  const seen = new Set()
  let listKey = null
  for (const line of block.split(/\r?\n/)) {
    if (!line.trim() || /^\s*#/.test(line)) continue
    if (listKey && /^\s*-\s*(.*)$/.test(line)) {
      if (meta[listKey] === null) meta[listKey] = []
      const itemRaw = line.replace(/^\s*-\s*/, '')
      meta[listKey].push(itemRaw.trim() ? unquoteYamlScalar(itemRaw) : '')
      continue
    }
    listKey = null
    const kv = line.match(/^([A-Za-z0-9_-]+)\s*:(?:\s+(.*)|\s*)$/)
    if (!kv) throw new Error('frontmatter 必须为 YAML 键值对')
    const [, key, rest = ''] = kv
    if (seen.has(key)) throw new Error(`YAML frontmatter 存在重复字段 ${key}`)
    seen.add(key)
    const trimmed = rest.replace(/\s+#.*$/, '').trim()
    if (!rest.trim() || !trimmed) {
      meta[key] = null
      listKey = key
    } else if (trimmed.startsWith('[') && trimmed.endsWith(']')) {
      meta[key] = parseInlineYamlArray(trimmed)
    } else {
      meta[key] = unquoteYamlScalar(rest)
    }
  }
  return meta
}

function stripFencedCode(body) {
  const lines = []
  let fence = null
  for (const line of body.split(/\r?\n/)) {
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

const REF_DEF_RE = /^\s{0,3}\[([^\[\]]+)\]:\s*(?:<([^>\r\n]*)>|([^\s]+))(?:\s+(?:"[^"]*"|'[^']*'|\([^)]*\)))?\s*$/
const normalizeRefLabel = value => value.trim().replace(/\s+/g, ' ').toLowerCase()

function extractReferenceDefs(lines) {
  const refDefs = new Map()
  const defLineIndexes = new Set()
  lines.forEach((line, index) => {
    const def = line.match(REF_DEF_RE)
    if (!def) return
    defLineIndexes.add(index)
    const key = normalizeRefLabel(def[1])
    if (!refDefs.has(key)) refDefs.set(key, normalizeHref((def[2] ?? def[3] ?? '').trim()))
  })
  return { refDefs, defLineIndexes }
}

function parseHeadlessDocument(docPath, raw) {
  const match = raw.match(/^---\r?\n([\s\S]*?)\r?\n---(?:\r?\n|$)/)
  if (!match) throw new Error('需要完整的 YAML frontmatter（由两行 --- 包围）')
  const meta = parseHeadlessFrontmatter(match[1])
  const body = raw.slice(match[0].length)
  const stripped = stripFencedCode(body)
  const strippedLines = stripped.split(/\r?\n/)

  const headings = []
  for (const line of strippedLines) {
    const h = line.match(/^\s{0,3}#{1,6}(?:[^\S\n]+(.*?))?(?:[^\S\n]+#+)?[^\S\n]*$/)
    if (h && (/^\s{0,3}#{1,6}$/.test(line.trimEnd()) || /^\s{0,3}#{1,6}\s/.test(line))) {
      headings.push((h[1] || '').trim())
    }
  }

  const { refDefs, defLineIndexes } = extractReferenceDefs(strippedLines)
  const nonDefLines = strippedLines.filter((_line, index) => !defLineIndexes.has(index))

  const noCode = nonDefLines.join('\n').replace(/(`+)[\s\S]*?\1/g, ' ')
  const noImages = noCode
    .replace(/!\[(?:[^\[\]]|\[[^\]]*\])*\]\(\s*(?:<[^>\r\n]*>|[^\s()]+(?:\([^\s()]*\)[^\s()]*)*)(?:\s+(?:"[^"]*"|'[^']*'|\([^)]*\)))?\s*\)/g, '')
    .replace(/!\[[^\[\]]*\]\[[^\[\]]*\]/g, '')

  const rawHrefs = []
  const withoutInlineLinks = noImages.replace(
    /\[(?:[^\[\]]|\[[^\]]*\])*\]\(\s*(?:<([^>\r\n]*)>|([^\s()]+(?:\([^\s()]*\)[^\s()]*)*))(?:\s+(?:"[^"]*"|'[^']*'|\([^)]*\)))?\s*\)/g,
    (_m, angleHref, bareHref) => {
      rawHrefs.push(normalizeHref((angleHref ?? bareHref ?? '').trim()))
      return ''
    },
  )
  withoutInlineLinks.replace(/\[([^\[\]]+)\](?:\[([^\[\]]*)\])?/g, (_m, label, ref) => {
    const key = normalizeRefLabel(ref || label)
    if (refDefs.has(key)) rawHrefs.push(refDefs.get(key))
    return ''
  })
  withoutInlineLinks.replace(/<((?:[a-z][a-z0-9+.-]*:\/\/|mailto:)[^>\s]+)>/gi, (_m, url) => {
    rawHrefs.push(normalizeHref(url))
    return ''
  })

  return { path: docPath, raw, meta, body, headings, hrefs: [...new Set(rawHrefs)].sort(compare) }
}

function headlessKnowledgeLinks(doc, documents) {
  const byPath = new Map(documents.map(item => [item.path, item]))
  const bySlug = new Map(documents.map(item => [item.meta.slug, item]))
  return doc.hrefs.map(href => {
    let target, heading
    try {
      if (href.startsWith('#/')) {
        const [slug, query] = href.slice(2).split('?')
        target = bySlug.get(decodeURIComponent(slug))
        heading = new URLSearchParams(query).get('heading') || undefined
      } else if (href.startsWith('#')) {
        target = doc
        heading = decodeURIComponent(href.slice(1)) || undefined
      } else if (!/^(?:[a-z][a-z\d+.-]*:|\/\/)/i.test(href) && /\.md(?:[?#]|$)/i.test(href)) {
        const url = new URL(href, 'https://knowledge.invalid/' + doc.path)
        target = byPath.get(decodeURIComponent(url.pathname.slice(1)))
        heading = decodeURIComponent(url.hash.slice(1)) || undefined
      } else return { href, type: /^(?:[a-z][a-z\d+.-]*:|\/\/)/i.test(href) ? 'external' : 'asset' }
    } catch { /* Invalid encodings remain visible as unresolved links. */ }
    return { href, type: 'document', ...(target ? { slug: target.meta.slug, path: 'src/content/' + target.path } : {}), ...(heading ? { heading } : {}) }
  })
}

function inspectHeadlessKnowledge(files) {
  const errors = [], warnings = [], documents = []
  const issue = (list, p, code, message) => list.push({ path: p, code, message })
  for (const [docPath, raw] of Object.entries(files).sort(([a], [b]) => compare(a, b))) {
    if (!/\.md$/i.test(docPath)) continue
    let doc
    try { doc = parseHeadlessDocument(docPath, raw) }
    catch (error) { issue(errors, docPath, 'frontmatter', error.message); continue }
    documents.push(doc)
    const { meta, headings, body } = doc
    for (const field of ['title', 'slug', 'description', 'status', 'owner', 'topic']) {
      if (!text(meta[field])) issue(errors, docPath, `required-${field}`, `${field} 必须为非空字符串`)
    }
    for (const field of ['date', 'updated']) {
      if (!isKnowledgeDate(meta[field])) issue(errors, docPath, `invalid-${field}`, `${field} 必须是有效的 YYYY-MM-DD 字符串日期`)
    }
    if (isKnowledgeDate(meta.date) && isKnowledgeDate(meta.updated) && meta.updated < meta.date) issue(errors, docPath, 'updated-before-created', 'updated 不得早于首次创建日期 date')
    if (!KNOWLEDGE_LIFECYCLES.includes(meta.lifecycle)) issue(errors, docPath, 'invalid-lifecycle', `lifecycle 必须为 ${KNOWLEDGE_LIFECYCLES.join(' / ')}`)
    if (!KNOWLEDGE_KINDS.includes(meta.kind)) issue(errors, docPath, 'invalid-kind', `kind 必须为 ${KNOWLEDGE_KINDS.join(' / ')}`)
    if (!Array.isArray(meta.tags) || meta.tags.some(tag => !text(tag))) issue(errors, docPath, 'invalid-tags', 'tags 必须为字符串数组，可为空数组')
    if (meta.lifecycle === 'archived' && !text(meta.archived_reason)) issue(errors, docPath, 'missing-archive-reason', 'archived 文档必须填写 archived_reason，说明为何归档')
    if (Object.hasOwn(meta, 'superseded_by') && !text(meta.superseded_by)) issue(errors, docPath, 'invalid-successor', 'superseded_by 如有填写，必须为替代文档的 slug')
    if (meta.lifecycle === 'current') {
      if (/\bV\d+(?:\.\d+)+\b|修订|最新|最终版/i.test(meta.title || '')) issue(errors, docPath, 'unstable-current-title', 'current 文档标题应使用稳定主题，不包含版本号、修订、最新或最终版')
      const patchHeadings = headings.filter(heading => /\bV\d+(?:\.\d+)+[^\n]{0,16}(?:新增|增补)|(?:新增|增补)[^\n]{0,16}\bV\d+(?:\.\d+)+/i.test(heading))
      if (patchHeadings.length || /以新规则覆盖旧规则/.test(body)) issue(warnings, docPath, 'possible-appended-patch', `可能仍有追加补丁，请确认已将规则整合到稳定章节${patchHeadings.length ? `：${patchHeadings.join('；')}` : ''}。合理版本说明不受限制`)
      if (docPath.startsWith('03-技术空间/') && ['overview', 'spec', 'guide'].includes(meta.kind)) {
        const firstHeading = body.match(/^##[^\S\n]+(.+)$/m)?.[1]?.trim()
        if (firstHeading !== '影响摘要') issue(errors, docPath, 'missing-impact-summary', '技术空间 overview/spec/guide 类 current 正文第一个二级标题须为「影响摘要」，用业务语言说明改动、受影响流程与关键结论')
      }
    }
  }

  const bySlug = new Map(), authoritative = new Map()
  for (const doc of documents) {
    const { meta, path: docPath } = doc
    if (text(meta.slug)) {
      if (bySlug.has(meta.slug)) issue(errors, docPath, 'duplicate-slug', `slug ${meta.slug} 与 ${bySlug.get(meta.slug).path} 重复`)
      else bySlug.set(meta.slug, doc)
    }
    if (meta.lifecycle === 'current' && text(meta.topic) && KNOWLEDGE_KINDS.includes(meta.kind)) {
      const key = JSON.stringify([meta.topic, meta.kind])
      if (authoritative.has(key)) issue(errors, docPath, 'duplicate-authority', `同一 topic + kind 只能有一篇 current 文档；${meta.topic} / ${meta.kind} 已由 ${authoritative.get(key)} 维护`)
      else authoritative.set(key, docPath)
    }
  }
  for (const { path: docPath, meta } of documents) {
    if (!text(meta.superseded_by)) continue
    if (meta.superseded_by === meta.slug) issue(errors, docPath, 'self-successor', 'superseded_by 不能指向自身')
    else if (!bySlug.has(meta.superseded_by)) issue(errors, docPath, 'missing-successor', `替代文档 slug 不存在：${meta.superseded_by}`)
  }
  const complete = new Set()
  for (const start of bySlug.keys()) {
    const chain = [], visiting = new Set()
    let slug = start
    while (bySlug.has(slug) && !complete.has(slug)) {
      if (visiting.has(slug)) {
        const cycle = chain.slice(chain.indexOf(slug))
        if (cycle.length > 1) issue(errors, bySlug.get(slug).path, 'successor-cycle', `superseded_by 存在循环：${[...cycle, slug].join(' → ')}`)
        break
      }
      visiting.add(slug); chain.push(slug)
      slug = bySlug.get(slug).meta.superseded_by
    }
    chain.forEach(item => complete.add(item))
  }
  return { documents, errors, warnings }
}

const headlessEngine = {
  inspectKnowledge: inspectHeadlessKnowledge,
  assertKnowledge(files) {
    const result = inspectHeadlessKnowledge(files)
    if (result.errors.length) throw new Error(result.errors.map(issue => `${issue.path}：${issue.message}`).join('\n'))
    return result
  },
  knowledgeLinks: headlessKnowledgeLinks,
}

export async function readKnowledgeFiles(root) {
  const files = Object.create(null)
  async function walk(relative = '') {
    const entries = await readdir(path.join(root, 'src/content', relative), { withFileTypes: true })
    for (const entry of entries.sort((a, b) => compare(a.name, b.name))) {
      if (entry.name.startsWith('.')) continue
      const child = relative ? `${relative}/${entry.name}` : entry.name
      if (entry.isSymbolicLink()) throw new Error(`知识目录不能使用符号链接：${child}`)
      if (entry.isDirectory()) await walk(child)
      else if (entry.isFile() && /\.md$/i.test(entry.name)) files[child] = await readFile(path.join(root, 'src/content', child), 'utf8')
    }
  }
  await walk()
  return files
}

export function createKnowledgeCatalog(files, { forceHeadless = false } = {}) {
  const engine = (!schema || forceHeadless) ? headlessEngine : schema
  const { documents, warnings } = engine.assertKnowledge(files)
  const catalog = {
    version: 1,
    scope: 'src/content',
    documents: documents.map(doc => ({
      slug: doc.meta.slug,
      path: 'src/content/' + doc.path,
      title: doc.meta.title,
      description: doc.meta.description,
      meta: stable(doc.meta),
      headings: doc.headings,
      links: engine.knowledgeLinks(doc, documents),
      content_hash: sha256(doc.raw),
    })).sort((a, b) => compare(a.slug, b.slug) || compare(a.path, b.path)),
  }
  return { catalog, documents, warnings, raw: JSON.stringify(catalog, null, 2) + '\n' }
}

export async function loadCatalogDocuments(root, { requireFresh = false } = {}) {
  const catalogFile = path.join(root, KNOWLEDGE_CATALOG_PATH)
  let rawCatalog
  try {
    rawCatalog = await readFile(catalogFile, 'utf8')
  } catch (error) {
    if (error.code === 'ENOENT') {
      throw new Error(`知识目录缺失（${KNOWLEDGE_CATALOG_PATH}）；请运行 npm run knowledge:catalog 生成`)
    }
    throw error
  }
  let catalog
  try {
    catalog = JSON.parse(rawCatalog)
  } catch {
    throw new Error(`${KNOWLEDGE_CATALOG_PATH} JSON 格式无效`)
  }
  if (catalog?.version !== 1 || catalog?.scope !== 'src/content' || !Array.isArray(catalog.documents)) {
    throw new Error(`${KNOWLEDGE_CATALOG_PATH} 结构无效`)
  }

  const files = await readKnowledgeFiles(root)
  const indexedPaths = new Set()
  const documents = []
  const warnings = []
  let drifted = rawCatalog !== JSON.stringify(catalog, null, 2) + '\n'

  for (const entry of catalog.documents) {
    if (!entry || typeof entry.path !== 'string' || !entry.path.startsWith('src/content/') || !entry.meta || typeof entry.meta !== 'object') {
      drifted = true
      continue
    }
    const relPath = entry.path.slice('src/content/'.length)
    indexedPaths.add(relPath)
    const raw = files[relPath]
    if (raw === undefined) {
      drifted = true
      continue
    }
    if (sha256(raw) !== entry.content_hash) drifted = true
    documents.push({
      path: relPath,
      raw,
      meta: entry.meta,
      headings: Array.isArray(entry.headings) ? entry.headings : [],
      body: stripFrontmatter(raw),
    })
  }

  for (const relPath of Object.keys(files)) {
    if (!indexedPaths.has(relPath)) {
      drifted = true
      warnings.push({
        path: relPath,
        code: 'unindexed-document',
        message: `尚未写入 ${KNOWLEDGE_CATALOG_PATH}；运行 npm run knowledge:catalog 可刷新目录`,
      })
    }
  }

  if (requireFresh && drifted) {
    throw new Error(`知识目录缺失或已过期；运行 npm run knowledge:catalog 更新 ${KNOWLEDGE_CATALOG_PATH}`)
  }
  return { catalog, documents, warnings, raw: rawCatalog }
}

export async function syncKnowledgeCatalog(root, { check = false, forceCatalogFallback = false, forceHeadless = false } = {}) {
  if (forceCatalogFallback) {
    return loadCatalogDocuments(root, { requireFresh: true })
  }
  const result = createKnowledgeCatalog(await readKnowledgeFiles(root), { forceHeadless })
  const output = path.join(root, KNOWLEDGE_CATALOG_PATH)
  if (check) {
    let existing
    try { existing = await readFile(output, 'utf8') }
    catch (error) { if (error.code !== 'ENOENT') throw error }
    if (existing !== result.raw) throw new Error(`知识目录缺失或已过期；运行 npm run knowledge:catalog 更新 ${KNOWLEDGE_CATALOG_PATH}`)
  } else {
    await mkdir(path.dirname(output), { recursive: true })
    const temp = `${output}.${randomUUID()}.tmp`
    try { await writeFile(temp, result.raw); await rename(temp, output) }
    finally { await rm(temp, { force: true }) }
  }
  return result
}

const QUERY_FIELD_WEIGHTS = [10, 8, 5, 3, 1]
const ZH_WORD_SEGMENTER = typeof Intl?.Segmenter === 'function' ? new Intl.Segmenter('zh', { granularity: 'word' }) : null
const CJK_QUERY_STOPWORDS = new Set(['的', '了', '吗', '呢', '吧', '啊', '与', '和', '及', '或', '在', '是', '把', '被', '对', '中', '里', '后', '前', '怎么', '如何', '什么', '哪些', '多少', '是否', '可以', '需要', '一定', '以后'])
const SUBTERM_CHUNK_RE = /[a-z0-9_]+(?:[-./:][a-z0-9_]+)*|\p{Script=Han}+/gu
const HAS_HAN_RE = /\p{Script=Han}/u
const isPromptArchivePath = docPath => docPath.startsWith('08-提示词/') || docPath.startsWith('src/content/08-提示词/')

function pushBigrams(run, cjkBigrams, singleCjk) {
  if (run.length >= 2) {
    for (let index = 0; index < run.length - 1; index++) cjkBigrams.push(run.slice(index, index + 2))
  } else if (run.length === 1 && !CJK_QUERY_STOPWORDS.has(run)) {
    singleCjk.push(run)
  }
}

function decomposeQueryNeedle(needle) {
  const chunks = [...needle.matchAll(SUBTERM_CHUNK_RE)].map(match => match[0])
  if (!chunks.length) return { ascii: [needle], cjkWords: [], cjkBigrams: [], singleCjk: [] }
  const ascii = [], cjkWords = [], cjkBigrams = [], singleCjk = []
  for (const chunk of chunks) {
    if (!HAS_HAN_RE.test(chunk)) {
      ascii.push(chunk)
      continue
    }
    if (chunk.length === 1) {
      if (!CJK_QUERY_STOPWORDS.has(chunk)) singleCjk.push(chunk)
      continue
    }
    if (chunk.length === 2) {
      if (!CJK_QUERY_STOPWORDS.has(chunk)) cjkWords.push(chunk)
      continue
    }
    if (!ZH_WORD_SEGMENTER) {
      pushBigrams(chunk, cjkBigrams, singleCjk)
      continue
    }
    let run = ''
    for (const { segment } of ZH_WORD_SEGMENTER.segment(chunk)) {
      if (segment.length >= 2) {
        pushBigrams(run, cjkBigrams, singleCjk)
        run = ''
        if (!CJK_QUERY_STOPWORDS.has(segment)) cjkWords.push(segment)
      } else {
        run += segment
      }
    }
    pushBigrams(run, cjkBigrams, singleCjk)
  }
  const deduped = {
    ascii: [...new Set(ascii)],
    cjkWords: [...new Set(cjkWords)],
    cjkBigrams: [...new Set(cjkBigrams)],
    singleCjk: [...new Set(singleCjk)],
  }
  if (!deduped.ascii.length && !deduped.cjkWords.length && !deduped.cjkBigrams.length && !deduped.singleCjk.length) return null
  return deduped
}

export function queryKnowledge(documents, { terms = [], lifecycle = 'current', status, kind, topic, owner, tag } = {}) {
  if (lifecycle !== 'all' && !KNOWLEDGE_LIFECYCLES.includes(lifecycle)) throw new Error(`未知 lifecycle：${lifecycle}`)
  if (kind && !KNOWLEDGE_KINDS.includes(kind)) throw new Error(`未知 kind：${kind}`)
  const norm = value => String(value ?? '').normalize('NFKC').toLocaleLowerCase()
  const needles = terms.flatMap(term => norm(term).trim().split(/\s+/)).filter(Boolean)
  const candidates = documents.filter(doc => {
    const { meta } = doc
    if (!topic && isPromptArchivePath(doc.path)) return false
    return !(lifecycle !== 'all' && meta.lifecycle !== lifecycle || status && meta.status !== status || kind && meta.kind !== kind || topic && meta.topic !== topic || owner && meta.owner !== owner || tag && !meta.tags.includes(tag))
  }).map(doc => {
    const { meta } = doc
    const fields = [meta.title, [meta.slug, meta.topic, ...(Array.isArray(meta.tags) ? meta.tags : [])].join(' '), meta.description, doc.headings.join(' '), doc.body].map(norm)
    return { doc, fields }
  })
  const toResult = (doc, score) => {
    const { meta } = doc
    return { slug: meta.slug, path: 'src/content/' + doc.path, title: meta.title, description: meta.description, lifecycle: meta.lifecycle, status: meta.status, kind: meta.kind, topic: meta.topic, owner: meta.owner, updated: meta.updated, tags: meta.tags, ...(meta.superseded_by ? { superseded_by: meta.superseded_by } : {}), score }
  }
  const scoreFields = (fields, term) => fields.reduce((sum, value, index) => sum + (value.includes(term) ? QUERY_FIELD_WEIGHTS[index] : 0), 0)
  const sortResults = results => results.sort((a, b) => b.score - a.score || compare(a.slug, b.slug))

  const exactHits = []
  for (const { doc, fields } of candidates) {
    if (!needles.every(term => fields.some(value => value.includes(term)))) continue
    const score = needles.reduce((total, term) => total + scoreFields(fields, term), 0)
    exactHits.push(toResult(doc, score))
  }
  if (!needles.length) return sortResults(exactHits)

  // Expand compound queries even when a structured exact match exists (e.g. a same-name TODO stub), so split-word confirmed rules are not dropped.
  const decomposed = needles.map(decomposeQueryNeedle)
  if (decomposed.some(item => !item)) return sortResults(exactHits)
  const isCompound = decomposed.some((part, index) => {
    const subterms = [...part.ascii, ...part.cjkWords, ...part.cjkBigrams, ...part.singleCjk]
    return subterms.length >= 2 || (subterms.length === 1 && subterms[0] !== needles[index])
  })
  if (exactHits.length && !isCompound) return sortResults(exactHits)

  const exactSlugs = new Set(exactHits.map(item => item.slug))
  const fallbackScale = exactHits.length ? 8 : 10
  const fallbackHits = candidates.flatMap(({ doc, fields }) => {
    if (exactSlugs.has(doc.meta.slug)) return []
    const has = term => fields.some(value => value.includes(term))
    let total = 0
    for (const part of decomposed) {
      if (!part.ascii.every(has)) return []
      const wordHits = part.cjkWords.filter(has)
      const bigramHits = part.cjkBigrams.filter(has)
      const singleHits = part.singleCjk.filter(has)
      if (part.cjkWords.length > 0) {
        const minWords = part.cjkWords.length <= 2 ? part.cjkWords.length : Math.ceil(part.cjkWords.length * 0.75)
        if (wordHits.length < minWords) return []
        if (part.cjkBigrams.length >= 2 && !bigramHits.length) return []
      } else if (part.cjkBigrams.length > 0) {
        if (bigramHits.length < Math.max(1, Math.ceil(part.cjkBigrams.length * 0.5))) return []
      } else if (!part.ascii.length && !singleHits.length) {
        return []
      }
      for (const term of new Set([...part.ascii, ...wordHits, ...bigramHits])) total += scoreFields(fields, term)
      for (const term of singleHits) total += scoreFields(fields, term) * 0.3
    }
    return [toResult(doc, Math.round(total * fallbackScale) / 10)]
  })
  const rankedExact = exactHits.length && fallbackHits.length ? exactHits.map(item => ({ ...item, score: item.score + 1 })) : exactHits
  return sortResults([...rankedExact, ...fallbackHits])
}

function parseDaysOption(flag, raw) {
  if (!/^\d+$/.test(raw)) throw new Error(`${flag} 必须为非负整数天数`)
  return Number(raw)
}

function parsePositiveIntOption(flag, raw) {
  if (!/^[1-9]\d*$/.test(raw)) throw new Error(`${flag} 必须为正整数`)
  return Number(raw)
}

function daysBetween(older, newer) {
  const toUtcMs = value => {
    const [y, m, d] = value.split('-').map(Number)
    return Date.UTC(y, m - 1, d)
  }
  return Math.floor((toUtcMs(newer) - toUtcMs(older)) / 86_400_000)
}

const AI_SLOP_MARKERS = [
  { label: '赋能', re: /赋能/ },
  { label: '抓手', re: /抓手/ },
  { label: '闭环生态', re: /闭环生态/ },
  { label: '组合拳', re: /组合拳/ },
  { label: '顶层设计', re: /顶层设计/ },
  { label: '显著提升整体', re: /显著提升整体/ },
  { label: '全方位保障', re: /全方位保障/ },
  { label: '无缝衔接全链路', re: /无缝衔接[^\n。；]{0,8}全链路/ },
  { label: '空泛递进套话', re: /不仅[^\n。]{2,20}而且[^\n。]{2,20}更进一步/ },
  { label: '空泛总结套话', re: /总而言之，通过上述/ },
]

function detectAiSlopMarkers(rawBody) {
  if (!text(rawBody)) return []
  const cleaned = stripFencedCode(rawBody)
    .replace(/(`+)[\s\S]*?\1/g, ' ')
    .replace(/(?:避免|禁止|切勿|不要|如|例如|标记|提示|扫描)[^\n]*?[“"「][^”"」\n]{1,36}[”"」]/g, ' ')
  return AI_SLOP_MARKERS.filter(item => item.re.test(cleaned)).map(item => item.label)
}

// 标注块约定：`> **Disputed（YYYY-MM-DD）**：分歧说明；来源：出处；待确认人：角色`，Outdated 同形（不强制待确认人）。
const STATUS_BLOCK_RE = /^\s{0,3}>\s*(?:\[![A-Z]+\]\s*)?(?:\*\*)?\s*(Disputed|Outdated)\b/i
const ISO_DATE_RE = /\b\d{4}-\d{2}-\d{2}\b/
const OWNER_FIELD_RE = /(?:待确认人|待确认角色|待确认|owner)\s*[:：]\s*\S/i

function inspectStatusBlocks(rawBody) {
  const blocks = []
  if (!text(rawBody)) return blocks
  stripFencedCode(rawBody).split(/\r?\n/).forEach((line, index) => {
    const match = STATUS_BLOCK_RE.exec(line)
    if (!match) return
    const kind = match[1][0].toUpperCase() + match[1].slice(1).toLowerCase()
    const missing = []
    if (!ISO_DATE_RE.test(line)) missing.push('日期')
    if (!/(?:来源|source)\s*[:：]\s*\S/i.test(line)) missing.push('来源')
    if (kind === 'Disputed' && !OWNER_FIELD_RE.test(line)) missing.push('待确认人')
    const explanation = line
      .replace(/^[^：:]*[：:]/, '')
      .replace(/(?:来源|source|待确认人|待确认角色|待确认|owner)\s*[:：][\s\S]*$/i, '')
      .replace(/[；;]\s*$/, '')
      .trim()
    if (!explanation) missing.push('说明')
    blocks.push({ kind, line: index + 1, missing, text: line.trim().slice(0, 160) })
  })
  return blocks
}

// 只抽高信号字面量：ISO 日期、千分位/带单位/多段小数/4 位以上数字、15 字以上引语。小整数留给人工语义复核。
// 覆盖边界冻结（只检高信噪比字面量：ISO 日期、千分位/带单位/小数/4位以上数字、>=15字直引）：
// 刻意不检小 plain 整数、口语日期、意译与派生计算值，交由写作时定位来源与语义评审判断；
// 扩展说明请更新此处边界注释，不要往正则里不断堆特例补丁制造误报。
const FIDELITY_PATTERNS = [
  /\b\d{4}-\d{2}(?:-\d{2})?\b/g,
  /\b\d{1,3}(?:,\d{3})+(?:\.\d+)?(?:\s?(?:[KMB%]|万|亿))?/g,
  /\b\d+(?:\.\d+)?\s?(?:[KMB](?![A-Za-z])|%|万|亿)/g,
  /\b\d+(?:\.\d+){1,}\b/g,
  /\b\d{4,}\b/g,
]
const FIDELITY_QUOTE_RES = [/“([^”\n]{15,})”/g, /「([^」\n]{15,})」/g, /"([^"\n]{15,})"/g]
const INLINE_OR_REF_LINK_RE = /(`+)[^\r\n]*?\1|(!?)\[((?:[^\[\]]|\[[^\]]*\])*)\]\(\s*(?:<([^>\r\n]*)>|([^\s()]+(?:\([^\s()]*\)[^\s()]*)*))(?:\s+(?:"[^"]*"|'[^']*'|\([^)]*\)))?\s*\)|(!?)\[((?:[^\[\]]|\[[^\]]*\])*)\](?:\[([^\[\]]*)\])?/g
const normalizeSpace = value => value.replace(/\s+/g, ' ').trim()

const escapeRegExp = value => value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')

function extractFidelityCandidates(line) {
  let rest = line.replace(/(`+)[\s\S]*?\1/g, ' ')
  const found = []
  const seen = new Set()
  const add = (kind, raw) => {
    const value = raw.trim()
    const key = `${kind}:${value}`
    if (!value || seen.has(key)) return
    seen.add(key)
    found.push({ kind, value })
  }
  for (const re of FIDELITY_QUOTE_RES) rest = rest.replace(re, (_m, quote) => { add('quote', normalizeSpace(quote)); return ' ' })
  for (const [index, re] of FIDELITY_PATTERNS.entries()) {
    const kind = index === 0 ? 'date' : 'number'
    rest = rest.replace(re, value => { add(kind, value); return ' ' })
  }
  return found
}

function haystackContainsCandidate(haystack, candidate) {
  if (candidate.kind === 'quote') return haystack.includes(candidate.value)
  const monthGuard = candidate.kind === 'date' && candidate.value.length === 7 ? '(?!-\\d{2})' : ''
  const unitGuard = /\d$/.test(candidate.value) ? '|\\s+(?:[KMB](?![A-Za-z0-9])|[万亿%])' : ''
  const re = new RegExp(`(?<![\\d.,])${escapeRegExp(candidate.value)}${monthGuard}(?![A-Za-z0-9万亿]|[.,]\\d|%${unitGuard})`)
  return re.test(haystack)
}

function inspectSourceFidelity(doc, rawBody, docsBySlug, bodyBySlug) {
  const suspects = []
  if (!text(rawBody)) return suspects
  const slugByHref = new Map((doc.links || []).filter(link => link.type === 'document' && link.slug).map(link => [normalizeHref(link.href), link.slug]))
  const lines = stripFencedCode(rawBody).split(/\r?\n/)
  const { refDefs, defLineIndexes } = extractReferenceDefs(lines)
  lines.forEach((line, index) => {
    if (defLineIndexes.has(index)) return
    const sources = []
    const recordSource = href => {
      const slug = slugByHref.get(normalizeHref(href))
      if (slug && slug !== doc.slug && docsBySlug.get(slug)?.meta?.lifecycle === 'reference' && text(bodyBySlug.get(slug))) sources.push(slug)
    }
    const textOnly = line.replace(INLINE_OR_REF_LINK_RE, (match, codeFence, inlineImg, inlineLabel, angleHref, bareHref, refImg, refLabel, refId) => {
      if (codeFence) return ' '
      if (inlineLabel !== undefined) {
        if (!inlineImg) recordSource((angleHref ?? bareHref ?? '').trim())
        return inlineImg ? ' ' : inlineLabel
      }
      const key = normalizeRefLabel(refId || refLabel)
      if (!refDefs.has(key)) return match
      if (!refImg) recordSource(refDefs.get(key))
      return refImg ? ' ' : refLabel
    })
    if (!sources.length) return
    const haystack = sources.map(slug => normalizeSpace(stripFrontmatter(bodyBySlug.get(slug)))).join('\n')
    const missing = extractFidelityCandidates(textOnly).filter(candidate => !haystackContainsCandidate(haystack, candidate)).map(candidate => candidate.value)
    if (missing.length) suspects.push({ line: index + 1, sources: [...new Set(sources)], missing })
  })
  return suspects
}

const GLOSSARY_IDENTIFIER_RE = /^[A-Za-z][A-Za-z0-9_-]{2,47}$/
const GLOSSARY_IGNORE_LOWER = new Set(['project-glossary', 'superseded_by', 'archived_reason', 'project_contract'])

function extractGlossaryIdentifierCandidates(rawBody) {
  const seen = new Map()
  if (!text(rawBody)) return seen
  for (const match of stripFencedCode(rawBody).matchAll(/(`+)([^\r\n`]+?)\1/g)) {
    const token = match[2].trim()
    if (!GLOSSARY_IDENTIFIER_RE.test(token) || !(/[a-z]/.test(token) && /[A-Z_-]/.test(token))) continue
    const key = token.toLowerCase()
    if (GLOSSARY_IGNORE_LOWER.has(key) || seen.has(key)) continue
    seen.set(key, token)
  }
  return seen
}

export const QUERY_SNAPSHOT_TAG = '问答快照'

export function lintKnowledge(catalog, { staleDays = 90, draftDays = 30, glossaryMinDocs = 3, today = new Date().toISOString().slice(0, 10), documents = null } = {}) {
  if (!Number.isInteger(staleDays) || staleDays < 0) throw new Error('staleDays 必须为非负整数')
  if (!Number.isInteger(draftDays) || draftDays < 0) throw new Error('draftDays 必须为非负整数')
  if (!Number.isInteger(glossaryMinDocs) || glossaryMinDocs < 1) throw new Error('glossaryMinDocs 必须为正整数')
  if (!isKnowledgeDate(today)) throw new Error(`today 必须是有效的 YYYY-MM-DD 日期：${today}`)

  const docs = catalog.documents || []
  const bodyBySlug = new Map()
  if (Array.isArray(documents)) {
    for (const item of documents) {
      if (item?.meta?.slug && typeof item.body === 'string') bodyBySlug.set(item.meta.slug, item.body)
    }
  }
  const inLinks = new Map()
  for (const doc of docs) {
    if (doc.meta?.lifecycle === 'archived') continue
    for (const link of doc.links || []) {
      if (link.type !== 'document' || !link.slug || link.slug === doc.slug) continue
      if (!inLinks.has(link.slug)) inLinks.set(link.slug, new Set())
      inLinks.get(link.slug).add(doc.slug)
    }
  }

  const findings = []
  const currentDocs = docs.filter(doc => doc.meta?.lifecycle === 'current')
  for (const doc of currentDocs) {
    const { meta } = doc
    const incoming = inLinks.get(doc.slug)?.size || 0
    if (meta.kind !== 'overview' && incoming === 0 && !doc.path.startsWith('src/content/06-空间配置/')) {
      findings.push({
        code: 'orphan-current',
        slug: doc.slug,
        path: doc.path,
        title: doc.title,
        kind: meta.kind,
        owner: meta.owner,
        updated: meta.updated,
        message: '无任何非归档文档链接到此 current 正文，建议从领域入口补充链接或评估归档',
      })
    }
    if (isKnowledgeDate(meta.updated)) {
      const ageDays = daysBetween(meta.updated, today)
      if (ageDays > staleDays) {
        findings.push({
          code: 'stale-current',
          slug: doc.slug,
          path: doc.path,
          title: doc.title,
          owner: meta.owner,
          updated: meta.updated,
          ageDays,
          message: `超过 ${staleDays} 天未实质更新（距今 ${ageDays} 天），请按需核验内容是否仍有效；切勿空刷日期`,
        })
      }
      if (/草稿|待评审|待确认/.test(String(meta.status || '')) && ageDays > draftDays) {
        findings.push({
          code: 'stalled-draft',
          slug: doc.slug,
          path: doc.path,
          title: doc.title,
          status: meta.status,
          owner: meta.owner,
          updated: meta.updated,
          ageDays,
          message: `状态仍为「${meta.status}」且已停滞 ${ageDays} 天（阈值 ${draftDays} 天），请推进评审或归档`,
        })
      }
    }
    const slopMarkers = detectAiSlopMarkers(bodyBySlug.get(doc.slug))
    if (slopMarkers.length >= 2) {
      findings.push({
        code: 'ai-slop-suspect',
        slug: doc.slug,
        path: doc.path,
        title: doc.title,
        owner: meta.owner,
        updated: meta.updated,
        markers: slopMarkers,
        message: `正文中密集出现高频 AI 空泛套话（${slopMarkers.join('、')}），建议改写为明确条件、表格或具体例子`,
      })
    }
  }

  const docsBySlug = new Map(docs.map(doc => [doc.slug, doc]))
  for (const doc of docs.filter(item => item.meta?.lifecycle !== 'archived')) {
    const base = { slug: doc.slug, path: doc.path, title: doc.title, owner: doc.meta?.owner, updated: doc.meta?.updated }
    for (const block of inspectStatusBlocks(bodyBySlug.get(doc.slug))) {
      if (block.missing.length) {
        const formatHint = block.kind === 'Disputed'
          ? '> **Disputed（YYYY-MM-DD）**：说明；来源：出处；待确认人：角色'
          : '> **Outdated（YYYY-MM-DD）**：说明；来源：出处'
        findings.push({ ...base, code: 'status-block-malformed', line: block.line, block: block.kind, missing: block.missing,
          message: `第 ${block.line} 行 ${block.kind} 标注缺少${block.missing.join('、')}；格式：${formatHint}` })
      } else if (block.kind === 'Disputed') {
        findings.push({ ...base, code: 'open-disputed', line: block.line, text: block.text,
          message: `第 ${block.line} 行仍有未关闭的 Disputed 分歧，请由待确认人拍板后改写正文并移除标注` })
      }
    }
    for (const suspect of inspectSourceFidelity(doc, bodyBySlug.get(doc.slug), docsBySlug, bodyBySlug)) {
      findings.push({ ...base, code: 'source-fidelity-suspect', line: suspect.line, sources: suspect.sources, missing: suspect.missing,
        message: `第 ${suspect.line} 行引用来源（${suspect.sources.join('、')}）中找不到原文字面量：${suspect.missing.join('、')}；请核对原值，衍生值写清组成项（待复核，不代表一定错误）` })
    }
  }

  const isQuerySnapshot = doc => doc.meta?.lifecycle === 'reference' && Array.isArray(doc.meta?.tags) && doc.meta.tags.includes(QUERY_SNAPSHOT_TAG)
  const referenceUsage = []
  for (const doc of docs) {
    if (doc.meta?.lifecycle !== 'reference' || doc.meta?.kind === 'template' || isQuerySnapshot(doc) || doc.path.startsWith('src/content/08-提示词/')) continue
    const incoming = [...(inLinks.get(doc.slug) || [])].sort(compare)
    const citedBy = incoming.filter(slug => {
      const { lifecycle, kind } = docsBySlug.get(slug).meta
      return lifecycle === 'current' && kind !== 'overview' && kind !== 'template'
    })
    const status = citedBy.length ? 'cited' : incoming.length ? 'listed-only' : 'unlinked'
    referenceUsage.push({ slug: doc.slug, status, citedBy })
    if (!citedBy.length) findings.push({
      code: incoming.length ? 'listed-only-reference' : 'unreferenced-reference',
      slug: doc.slug, path: doc.path, title: doc.title, owner: doc.meta.owner, kind: doc.meta.kind, updated: doc.meta.updated,
      message: incoming.length ? `仅被收录（${incoming.join('、')}），未找到现行正文引用；按需核对，不必为消除提示写正文` : '未找到任何非归档文档引用；请按需提炼或保留原稿',
    })
  }

  // Query snapshots are point-in-time answers: never cascade-updated, so flag when a cited authority changed or was archived/superseded.
  const resolveSuccessor = slug => {
    const seen = new Set([slug])
    let current = docsBySlug.get(slug)
    let latest = ''
    while (current && text(current.meta?.superseded_by)) {
      const nextSlug = current.meta.superseded_by.trim()
      if (seen.has(nextSlug)) break
      seen.add(nextSlug)
      latest = nextSlug
      current = docsBySlug.get(nextSlug)
    }
    return latest
  }
  for (const doc of docs.filter(isQuerySnapshot)) {
    if (!isKnowledgeDate(doc.meta?.updated)) continue
    const changed = [...new Set((doc.links || []).filter(link => link.type === 'document' && link.slug && link.slug !== doc.slug).map(link => link.slug))]
      .map(slug => docsBySlug.get(slug))
      .filter(Boolean)
      .flatMap(target => {
        if (target.meta?.lifecycle === 'archived') {
          const successor = resolveSuccessor(target.slug)
          return [successor ? `${target.slug}（已归档，替代文档：${successor}）` : `${target.slug}（已归档）`]
        }
        if (isKnowledgeDate(target.meta?.updated) && target.meta.updated > doc.meta.updated) {
          return [`${target.slug}（updated=${target.meta.updated}）`]
        }
        return []
      })
      .sort(compare)
    if (changed.length) {
      findings.push({
        code: 'snapshot-source-stale',
        slug: doc.slug,
        path: doc.path,
        title: doc.title,
        owner: doc.meta.owner,
        updated: doc.meta.updated,
        sources: changed,
        message: `问答快照引用的正文已更新或归档：${changed.join('、')}；快照只代表当时结论，请复核后另存新快照或归档本快照，不要改写旧快照`,
      })
    }
  }

  const glossaryDoc = docs.find(doc => doc.slug === 'project-glossary' && doc.meta?.lifecycle !== 'archived')
  if (glossaryDoc && text(bodyBySlug.get(glossaryDoc.slug))) {
    const glossaryHaystack = stripFrontmatter(bodyBySlug.get(glossaryDoc.slug)).toLowerCase()
    const termDocs = new Map()
    for (const doc of currentDocs) {
      if (doc.slug === 'project-glossary' || doc.path.startsWith('src/content/06-空间配置/')) continue
      for (const [key, token] of extractGlossaryIdentifierCandidates(bodyBySlug.get(doc.slug))) {
        if (glossaryHaystack.includes(key)) continue
        if (!termDocs.has(key)) termDocs.set(key, { term: token, docs: [] })
        termDocs.get(key).docs.push(doc.path)
      }
    }
    const gaps = [...termDocs.values()]
      .filter(entry => entry.docs.length >= glossaryMinDocs)
      .map(entry => ({ term: entry.term, docs: [...entry.docs].sort(compare) }))
      .sort((a, b) => b.docs.length - a.docs.length || compare(a.term, b.term))
    for (const entry of gaps) {
      findings.push({
        code: 'glossary-gap-suspect',
        slug: glossaryDoc.slug,
        path: glossaryDoc.path,
        title: glossaryDoc.title,
        owner: glossaryDoc.meta?.owner,
        updated: glossaryDoc.meta?.updated,
        term: entry.term,
        docs: entry.docs,
        message: `标识 \`${entry.term}\` 在 ${entry.docs.length} 篇 current 文档出现（${entry.docs.slice(0, 3).join('、')}${entry.docs.length > 3 ? ' 等' : ''}），尚未收入项目术语表（待复核：确属领域概念才补词条，命令/局部变量可忽略）`,
      })
    }
  }

  const counts = {
    total: findings.length,
    orphan: findings.filter(item => item.code === 'orphan-current').length,
    stale: findings.filter(item => item.code === 'stale-current').length,
    stalledDraft: findings.filter(item => item.code === 'stalled-draft').length,
    aiSlop: findings.filter(item => item.code === 'ai-slop-suspect').length,
    statusBlockMalformed: findings.filter(item => item.code === 'status-block-malformed').length,
    openDisputed: findings.filter(item => item.code === 'open-disputed').length,
    sourceFidelity: findings.filter(item => item.code === 'source-fidelity-suspect').length,
    unreferencedReference: findings.filter(item => item.code === 'unreferenced-reference').length,
    listedOnlyReference: findings.filter(item => item.code === 'listed-only-reference').length,
    glossaryGap: findings.filter(item => item.code === 'glossary-gap-suspect').length,
    snapshotStale: findings.filter(item => item.code === 'snapshot-source-stale').length,
  }
  return { today, staleDays, draftDays, glossaryMinDocs, scanned: currentDocs.length, counts, findings, referenceUsage }
}

const help = `知识治理工具（本地读取 src/content，不依赖网络；未安装前端依赖时自动启用原生解析）
  npm run knowledge:catalog                      校验并生成稳定机器目录
  npm run check:knowledge                        校验元数据、权威唯一性、替代关系及目录漂移
  npm run knowledge:lint                         只读巡检孤儿文档、超期未复核、停滞草稿、标注块、来源字面量、未消化资料、术语表缺口嫌疑与过时问答快照
  npm run knowledge:query -- 角色                 默认只检索 current，匹配标题、标签、描述和正文
  npm run knowledge:query -- --lifecycle all      包含计划、参考和归档
  npm run knowledge:query -- --status 待评审 --kind spec --json
  npm run knowledge:find -- 角色                  knowledge:query 的同义命令

query 筛选：--lifecycle current|planned|reference|archived|all
             --status 状态 --kind 类型 --topic 主题 --owner 负责人 --tag 标签
             --json 机器可读输出；多个关键词全部匹配
lint 参数：--stale-days 天数（默认 90） --draft-days 天数（默认 30） --glossary-min-docs 篇数（默认 3） --today YYYY-MM-DD --json
所有命令可用 --root <workspace> 指定目标目录。current 表示当前维护位置，不代表已审批。`

export const KNOWLEDGE_CLI_SPECS = {
  generate: { valueFlags: ['root'], positionals: 'none' },
  check: { valueFlags: ['root'], positionals: 'none' },
  lint: { boolFlags: ['json'], valueFlags: ['root', 'stale-days', 'draft-days', 'glossary-min-docs', 'today'], positionals: 'none' },
  query: { boolFlags: ['json'], valueFlags: ['root', 'lifecycle', 'status', 'kind', 'topic', 'owner', 'tag'], positionals: 'many', allowDoubleDashTerms: true },
}

export function validateKnowledgeCliArgs(args, { allowPlaceholders = false } = {}) {
  if (!Array.isArray(args) || !args.length || (args.length === 1 && (args[0] === '--help' || args[0] === '-h'))) {
    return { help: true, usage: help }
  }
  const [command, ...rest] = args.map(String)
  const spec = KNOWLEDGE_CLI_SPECS[command]
  if (!spec) throw new Error(`未知命令 ${command}；运行 node scripts/knowledge.mjs --help 查看用法`)
  const parsed = parseStrictCliArgs(rest, { ...spec, usage: help })
  if (parsed.help) return { help: true, command, usage: help }

  const lintOptions = {}
  const options = { terms: parsed.positionals }
  const shouldCheckValue = val => !(allowPlaceholders && isDocPlaceholderValue(val))

  if (command === 'lint') {
    if (parsed.values['stale-days'] !== undefined && shouldCheckValue(parsed.values['stale-days'])) {
      lintOptions.staleDays = parseDaysOption('--stale-days', parsed.values['stale-days'])
    }
    if (parsed.values['draft-days'] !== undefined && shouldCheckValue(parsed.values['draft-days'])) {
      lintOptions.draftDays = parseDaysOption('--draft-days', parsed.values['draft-days'])
    }
    if (parsed.values['glossary-min-docs'] !== undefined && shouldCheckValue(parsed.values['glossary-min-docs'])) {
      lintOptions.glossaryMinDocs = parsePositiveIntOption('--glossary-min-docs', parsed.values['glossary-min-docs'])
    }
    if (parsed.values.today !== undefined && shouldCheckValue(parsed.values.today)) {
      if (!isKnowledgeDate(parsed.values.today)) throw new Error(`today 必须是有效的 YYYY-MM-DD 日期：${parsed.values.today}`)
      lintOptions.today = parsed.values.today
    }
  } else if (command === 'query') {
    for (const key of ['lifecycle', 'status', 'kind', 'topic', 'owner', 'tag']) {
      if (parsed.values[key] !== undefined) options[key] = parsed.values[key]
    }
    if (options.lifecycle !== undefined && shouldCheckValue(options.lifecycle) && options.lifecycle !== 'all' && !KNOWLEDGE_LIFECYCLES.includes(options.lifecycle)) {
      throw new Error(`未知 lifecycle：${options.lifecycle}`)
    }
    if (options.kind !== undefined && shouldCheckValue(options.kind) && !KNOWLEDGE_KINDS.includes(options.kind)) {
      throw new Error(`未知 kind：${options.kind}`)
    }
  }
  return { help: false, command, parsed, options, lintOptions }
}

export async function runKnowledgeCli(args, io = console, { forceCatalogFallback = process.env.AI_WORKSPACE_NO_DEPS === '1', forceHeadless = false } = {}) {
  const validated = validateKnowledgeCliArgs(args)
  if (validated.help) { io.log(validated.usage); return }
  const { command, parsed, options, lintOptions } = validated
  const root = parsed.values.root ? path.resolve(parsed.values.root) : process.cwd()
  const json = Boolean(parsed.bools.json)
  if (command === 'lint') {
    const { catalog, documents, warnings } = forceCatalogFallback
      ? await loadCatalogDocuments(root, { requireFresh: false })
      : createKnowledgeCatalog(await readKnowledgeFiles(root), { forceHeadless })
    warnings.forEach(issue => io.error(`提示 ${issue.path}：${issue.message}`))
    const report = lintKnowledge(catalog, { ...lintOptions, documents })
    if (json) io.log(JSON.stringify(report, null, 2))
    else {
      io.log(`已巡检 ${report.scanned} 篇 current 文档（基准日期 ${report.today}）：孤儿文档 ${report.counts.orphan} · 超期未复核 ${report.counts.stale} · 停滞草稿 ${report.counts.stalledDraft} · AI 套话嫌疑 ${report.counts.aiSlop} · 标注块格式错误 ${report.counts.statusBlockMalformed} · 未关闭分歧 ${report.counts.openDisputed} · 来源字面量待复核 ${report.counts.sourceFidelity} · 无入链原稿 ${report.counts.unreferencedReference} · 仅收录 ${report.counts.listedOnlyReference} · 术语表缺口嫌疑 ${report.counts.glossaryGap} · 过时问答快照 ${report.counts.snapshotStale}`)
      for (const ref of report.referenceUsage) if (ref.status === 'cited') io.log(`- [正文引用] ${ref.slug} ← ${ref.citedBy.join('、')}`)
      for (const item of report.findings) io.log(`- [${item.code}] ${item.path}（${item.title}，owner=${item.owner}，updated=${item.updated}）：${item.message}`)
      if (!report.findings.length) io.log('未发现结构级孤儿页、超期未复核、长期停滞草稿、高频 AI 套话、标注块问题、来源字面量待复核、未消化资料、术语表缺口嫌疑或过时问答快照。')
      io.log('本巡检为只读诊断，不替代跨文档语义矛盾审查；深度巡检可使用 knowledge-lint 技能。')
    }
    return report
  }
  if (command === 'query') {
    const engine = (!schema || forceHeadless) ? headlessEngine : schema
    const { documents, warnings } = forceCatalogFallback
      ? await loadCatalogDocuments(root, { requireFresh: false })
      : engine.assertKnowledge(await readKnowledgeFiles(root))
    warnings.forEach(issue => io.error(`提示 ${issue.path}：${issue.message}`))
    const results = queryKnowledge(documents, options)
    if (json) io.log(JSON.stringify({ count: results.length, filters: { lifecycle: 'current', ...options }, documents: results }, null, 2))
    else {
      io.log(`找到 ${results.length} 篇文档（lifecycle=${options.lifecycle || 'current'}）`)
      for (const doc of results) io.log(`\n${doc.title} [${doc.lifecycle} · ${doc.status}]\n  ${doc.path}\n  slug=${doc.slug} · topic=${doc.topic} · kind=${doc.kind}\n  ${doc.description}${doc.superseded_by ? `\n  替代文档：${doc.superseded_by}` : ''}`)
      io.log('检索结果不是结论；回答项目问题请读正文小节，按 harness/rules/knowledge-governance.md 的「带依据回答项目问题」说明依据与未知项。')
      if (!results.length && (!options.lifecycle || options.lifecycle === 'current')) io.log('需要历史、规划或参考资料时使用 --lifecycle all。')
    }
    return results
  }
  const result = await syncKnowledgeCatalog(root, { check: command === 'check', forceCatalogFallback, forceHeadless })
  result.warnings.forEach(issue => io.error(`提示 ${issue.path}：${issue.message}`))
  io.log(`${command === 'check' ? '已验证' : '已生成'} ${result.catalog.documents.length} 篇文档的知识目录；当前权威唯一、元数据与替代关系有效。`)
  return result
}

if (isCliEntrypoint(import.meta.url)) {
  runKnowledgeCli(process.argv.slice(2)).catch(error => { console.error(error.message); process.exitCode = 1 })
}
