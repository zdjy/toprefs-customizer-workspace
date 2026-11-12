import { parse } from 'yaml'
import MarkdownIt from 'markdown-it'

// Shared by Node checks and browser saves. Keep this module free of Node APIs.
export const KNOWLEDGE_LIFECYCLES = ['current', 'planned', 'reference', 'archived']
export const KNOWLEDGE_KINDS = ['overview', 'spec', 'decision', 'guide', 'record', 'template']
const markdown = new MarkdownIt({ html: false })
const text = value => typeof value === 'string' && value.trim().length > 0
const compare = (a, b) => a < b ? -1 : a > b ? 1 : 0

export function isKnowledgeDate(value) {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return false
  const parsed = new Date(`${value}T00:00:00.000Z`)
  return !Number.isNaN(parsed.getTime()) && parsed.toISOString().slice(0, 10) === value
}

export function parseKnowledgeDocument(path, raw) {
  const match = raw.match(/^---\r?\n([\s\S]*?)\r?\n---(?:\r?\n|$)/)
  if (!match) throw new Error('需要完整的 YAML frontmatter（由两行 --- 包围）')
  const meta = parse(match[1])
  if (!meta || typeof meta !== 'object' || Array.isArray(meta)) throw new Error('frontmatter 必须为 YAML 键值对')
  const body = raw.slice(match[0].length)
  const tokens = markdown.parse(body, {})
  const headings = tokens.flatMap((token, index) => token.type === 'heading_open' ? [tokens[index + 1]?.content || ''] : [])
  const hrefs = [...new Set(tokens.flatMap(block => (block.children || []).filter(token => token.type === 'link_open').map(token => token.attrGet('href') || '')))].sort(compare)
  return { path, raw, meta, body, headings, hrefs }
}

export function inspectKnowledge(files) {
  const errors = [], warnings = [], documents = []
  const issue = (list, path, code, message) => list.push({ path, code, message })
  for (const [path, raw] of Object.entries(files).sort(([a], [b]) => compare(a, b))) {
    // Source files share the navigation tree but are read-only references, not
    // governed Markdown authorities with YAML frontmatter.
    if (!/\.md$/i.test(path)) continue
    let doc
    try { doc = parseKnowledgeDocument(path, raw) }
    catch (error) { issue(errors, path, 'frontmatter', error.message); continue }
    documents.push(doc)
    const { meta, headings, body } = doc
    for (const field of ['title', 'slug', 'description', 'status', 'owner', 'topic']) {
      if (!text(meta[field])) issue(errors, path, `required-${field}`, `${field} 必须为非空字符串`)
    }
    for (const field of ['date', 'updated']) {
      if (!isKnowledgeDate(meta[field])) issue(errors, path, `invalid-${field}`, `${field} 必须是有效的 YYYY-MM-DD 字符串日期`)
    }
    if (isKnowledgeDate(meta.date) && isKnowledgeDate(meta.updated) && meta.updated < meta.date) issue(errors, path, 'updated-before-created', 'updated 不得早于首次创建日期 date')
    if (!KNOWLEDGE_LIFECYCLES.includes(meta.lifecycle)) issue(errors, path, 'invalid-lifecycle', `lifecycle 必须为 ${KNOWLEDGE_LIFECYCLES.join(' / ')}`)
    if (!KNOWLEDGE_KINDS.includes(meta.kind)) issue(errors, path, 'invalid-kind', `kind 必须为 ${KNOWLEDGE_KINDS.join(' / ')}`)
    if (!Array.isArray(meta.tags) || meta.tags.some(tag => !text(tag))) issue(errors, path, 'invalid-tags', 'tags 必须为字符串数组，可为空数组')
    if (meta.lifecycle === 'archived' && !text(meta.archived_reason)) issue(errors, path, 'missing-archive-reason', 'archived 文档必须填写 archived_reason，说明为何归档')
    if (Object.hasOwn(meta, 'superseded_by') && !text(meta.superseded_by)) issue(errors, path, 'invalid-successor', 'superseded_by 如有填写，必须为替代文档的 slug')
    if (meta.lifecycle === 'current') {
      // Naming is mechanically checkable; semantic patch detection is advisory.
      if (/\bV\d+(?:\.\d+)+\b|修订|最新|最终版/i.test(meta.title || '')) issue(errors, path, 'unstable-current-title', 'current 文档标题应使用稳定主题，不包含版本号、修订、最新或最终版')
      const patchHeadings = headings.filter(heading => /\bV\d+(?:\.\d+)+[^\n]{0,16}(?:新增|增补)|(?:新增|增补)[^\n]{0,16}\bV\d+(?:\.\d+)+/i.test(heading))
      if (patchHeadings.length || /以新规则覆盖旧规则/.test(body)) issue(warnings, path, 'possible-appended-patch', `可能仍有追加补丁，请确认已将规则整合到稳定章节${patchHeadings.length ? `：${patchHeadings.join('；')}` : ''}。合理版本说明不受限制`)
      if (path.startsWith('03-技术空间/') && ['overview', 'spec', 'guide'].includes(meta.kind)) {
        const firstHeading = body.match(/^##[^\S\n]+(.+)$/m)?.[1]?.trim()
        if (firstHeading !== '影响摘要') issue(errors, path, 'missing-impact-summary', '技术空间 overview/spec/guide 类 current 正文第一个二级标题须为「影响摘要」，用业务语言说明改动、受影响流程与关键结论')
      }
    }
  }

  const bySlug = new Map(), authoritative = new Map()
  for (const doc of documents) {
    const { meta, path } = doc
    if (text(meta.slug)) {
      if (bySlug.has(meta.slug)) issue(errors, path, 'duplicate-slug', `slug ${meta.slug} 与 ${bySlug.get(meta.slug).path} 重复`)
      else bySlug.set(meta.slug, doc)
    }
    if (meta.lifecycle === 'current' && text(meta.topic) && KNOWLEDGE_KINDS.includes(meta.kind)) {
      const key = JSON.stringify([meta.topic, meta.kind])
      if (authoritative.has(key)) issue(errors, path, 'duplicate-authority', `同一 topic + kind 只能有一篇 current 文档；${meta.topic} / ${meta.kind} 已由 ${authoritative.get(key)} 维护`)
      else authoritative.set(key, path)
    }
  }
  for (const { path, meta } of documents) {
    if (!text(meta.superseded_by)) continue
    if (meta.superseded_by === meta.slug) issue(errors, path, 'self-successor', 'superseded_by 不能指向自身')
    else if (!bySlug.has(meta.superseded_by)) issue(errors, path, 'missing-successor', `替代文档 slug 不存在：${meta.superseded_by}`)
  }
  // Follow each successor chain once, independent of lifecycle and document order.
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

export function assertKnowledge(files) {
  const result = inspectKnowledge(files)
  if (result.errors.length) throw new Error(result.errors.map(issue => `${issue.path}：${issue.message}`).join('\n'))
  return result
}

// Local edits must be valid without making unrelated legacy files uneditable.
// The complete repository check remains strict. Cross-document errors introduced
// by this change (including errors reported on another path) still block saving.
export function assertKnowledgeChange(files, path, raw) {
  const before = inspectKnowledge(files)
  const after = inspectKnowledge({ ...files, [path]: raw })
  const signature = issue => JSON.stringify([issue.path, issue.code, issue.message])
  const existing = new Set(before.errors.map(signature))
  const errors = after.errors.filter(issue => issue.path === path || !existing.has(signature(issue)))
  const previousSlug = before.documents.find(doc => doc.path === path)?.meta.slug
  const nextSlug = after.documents.find(doc => doc.path === path)?.meta.slug
  if (text(previousSlug) && previousSlug !== nextSlug) errors.push({
    path,
    code: 'changed-stable-slug',
    message: `请保留已有稳定 slug「${previousSlug}」，避免旧链接失效；如需拆分主题，请新建文档，并将原文档归档、填写 superseded_by 指向替代文档`,
  })
  if (errors.length) throw new Error(errors.map(issue => `${issue.path}：${issue.message}`).join('\n'))
  return { ...after, errors }
}

export function knowledgeLinks(doc, documents) {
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
