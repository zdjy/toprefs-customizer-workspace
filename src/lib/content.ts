import mediaDimensions from '../generated/media-dimensions.json'
import { readOnly } from './runtime'
import { managementFolder, managementFolderKey, managementPages } from './management-pages'
import { reactive } from 'vue'
import MarkdownIt from 'markdown-it'
import anchor from 'markdown-it-anchor'
import hljs from 'highlight.js/lib/common'
import dart from 'highlight.js/lib/languages/dart'
import dockerfile from 'highlight.js/lib/languages/dockerfile'
import groovy from 'highlight.js/lib/languages/groovy'
import powershell from 'highlight.js/lib/languages/powershell'
import { parse, parseDocument as parseYamlDocument } from 'yaml'
import { parseNavigationOrder } from '../../scripts/navigation-order.mjs'

export interface Heading { id: string; title: string; level: number }
export const lifecycleLabels = { current: '当前维护', planned: '后续规划', reference: '参考资料', archived: '历史归档' } as const
export const kindLabels = { overview: '总览', spec: '规范', decision: '决策', guide: '指南', record: '记录', template: '模板' } as const
export type Lifecycle = keyof typeof lifecycleLabels
export type KnowledgeScope = Lifecycle | 'all'
export type ContentFormat = 'markdown' | 'source'
export interface Doc { id: string; path: string; raw: string; title: string; description: string; date: string; status: string; lifecycle: Lifecycle; kind: keyof typeof kindLabels; owner: string; topic: string; updated: string; tags: string[]; supersededBy: string; body: string; html: string; headings: Heading[]; categories: string[]; minutes: number; format: ContentFormat; language: string; languageLabel: string }
export interface NavNode { key: string; title: string; children?: NavNode[]; doc?: Doc }
export type AssetResolver = (src: string) => string
const md: MarkdownIt = new MarkdownIt({ html: false, linkify: true, typographer: true, highlight(code, language): string { return hljs.getLanguage(language) ? hljs.highlight(code, { language }).value : md.utils.escapeHtml(code) } }).use(anchor, { level: [2, 3], slugify: (s: string) => s.trim().toLowerCase().replace(/\s+/g, '-') })
hljs.registerLanguage('dart', dart)
hljs.registerLanguage('dockerfile', dockerfile)
hljs.registerLanguage('groovy', groovy)
hljs.registerLanguage('powershell', powershell)
md.renderer.rules.table_open = () => '<div class="table-wrap" tabindex="0" role="region" aria-label="表格"><table>\n'
md.renderer.rules.table_close = () => '</table></div>\n'
const escape = md.utils.escapeHtml
const defaultFence = md.renderer.rules.fence
md.renderer.rules.fence = (tokens, index, options, env, self) => {
  const token = tokens[index]!
  const language = token.info.trim().split(/\s+/)[0]?.toLocaleLowerCase()
  if (language !== 'mermaid') {
    const rendered = defaultFence ? defaultFence(tokens, index, options, env, self) : self.renderToken(tokens, index, options)
    return rendered.replace(/^<pre>/, `<pre data-language="${escape((language || 'code').toLocaleUpperCase())}">`)
  }
  const source = escape(token.content)
  return '<figure class="mermaid-diagram" data-mermaid-diagram>'
    + '<div class="mermaid-diagram-canvas" tabindex="0" role="region" aria-label="Mermaid 图表"></div>'
    + '<p class="mermaid-diagram-status" role="status">正在渲染图表…</p>'
    + '<details class="mermaid-diagram-source"><summary>查看图表源码</summary><pre><code>' + source + '</code></pre></details>'
    + '</figure>\n'
}
const dimension = (value?: string) => value && /^(?:\d{1,4}|(?:100|[1-9]?\d)%)$/.test(value) ? (/^\d+$/.test(value) ? Math.max(1, Math.min(4096, Number(value))) + 'px' : value) : ''
md.renderer.rules.image = (tokens, idx, _options, env) => {
  const token = tokens[idx]!
  const original = token.attrGet('src') || ''
  const source = env.resolveAsset?.(original) || original
  const title = token.attrGet('title') || ''
  const width = dimension(title.match(/(?:^|\s)width=(\d+%?)(?:\s|$)/)?.[1])
  const height = dimension(title.match(/(?:^|\s)height=(\d+)(?:\s|$)/)?.[1])
  const style = `max-width:100%;${width ? 'width:' + width + ';' : ''}${height ? 'height:' + height + ';object-fit:contain;' : 'height:auto;'}`
  const alt = escape(token.content)
  const sizeTitle = /(?:^|\s)(width|height)=/.test(title)
  if (/\.(mp4|webm|ogv|mov)(?:[?#]|$)/i.test(original)) return `<video class="document-video" src="${escape(source)}" controls playsinline preload="metadata" style="${style}" aria-label="${alt || '视频'}">你的浏览器不支持此视频格式。</video>`
  const size = (mediaDimensions as Record<string, { width: number; height: number }>)[original]
  const intrinsic = size ? ` width="${size.width}" height="${size.height}"` : ''
  return `<img${intrinsic} src="${escape(source)}" alt="${alt}" style="${style}" loading="lazy"${title && !sizeTitle ? ` title="${escape(title)}"` : ''} />`
}
export const clean = (name: string) => name.replace(/^\d+[.-]/, '').replace(/\.md$/, '')
export const docHref = (id: string) => '#/' + encodeURIComponent(id)
export function updateDocumentDate(raw: string, updated: string) {
  const match = raw.match(/^---\r?\n([\s\S]*?)\r?\n---\r?\n/)
  if (!match) throw new Error('文档需要 YAML 信息区，才能保存更新日期。')
  const meta = parseYamlDocument(match[1])
  if (meta.errors.length) throw new Error('请先修正文档的 YAML 信息区。')
  meta.set('updated', updated)
  return '---\n' + String(meta) + '---\n' + raw.slice(match[0].length)
}
export function parseDocument(path: string, raw: string): Doc {
  const match = raw.match(/^---\r?\n([\s\S]*?)\r?\n---\r?\n/)
  if (raw.startsWith('---\n') && !match) throw new Error(`${path}：文档信息缺少结尾的 ---`)
  const meta = match ? parse(match[1]) : {}
  if (meta && (typeof meta !== 'object' || Array.isArray(meta))) throw new Error(`${path}：文档信息应为 YAML 键值对`)
  const body = match ? raw.slice(match[0].length) : raw
  const tokens = md.parse(body, {})
  const headings = tokens.flatMap((token, index) => token.type === 'heading_open' && ['h2', 'h3'].includes(token.tag) ? [{ id: token.attrGet('id') || '', title: tokens[index + 1]?.content || '', level: Number(token.tag.slice(1)) }] : [])
  const segments = path.split('/')
  const lifecycle: Lifecycle = meta?.lifecycle || 'current'
  const kind: keyof typeof kindLabels = meta?.kind || 'spec'
  if (!Object.hasOwn(lifecycleLabels, lifecycle)) throw new Error(`${path}：lifecycle 应为 current、planned、reference 或 archived`)
  if (!Object.hasOwn(kindLabels, kind)) throw new Error(`${path}：kind 文档类型无效`)
  return { id: String(meta?.slug || path.replace(/\.md$/, '')), path, raw, title: String(meta?.title || clean(segments.at(-1)!)), description: String(meta?.description || ''), date: String(meta?.date || ''), status: String(meta?.status || '草稿'), lifecycle, kind, owner: String(meta?.owner || ''), topic: String(meta?.topic || ''), updated: String(meta?.updated || meta?.date || ''), tags: Array.isArray(meta?.tags) ? meta.tags.filter((tag: unknown) => typeof tag === 'string') : [], supersededBy: String(meta?.superseded_by || ''), categories: segments.slice(0, -1).map(clean), body, html: '', headings, minutes: Math.max(1, Math.ceil(body.length / 450)), format: 'markdown', language: '', languageLabel: '' }
}

const sourceLanguages: Record<string, { language: string; label: string }> = {
  sql: { language: 'sql', label: 'SQL' },
  java: { language: 'java', label: 'Java' },
  kt: { language: 'kotlin', label: 'Kotlin' }, kts: { language: 'kotlin', label: 'Kotlin' },
  groovy: { language: 'groovy', label: 'Groovy' }, gradle: { language: 'groovy', label: 'Gradle' },
  js: { language: 'javascript', label: 'JavaScript' }, mjs: { language: 'javascript', label: 'JavaScript' }, cjs: { language: 'javascript', label: 'JavaScript' }, jsx: { language: 'javascript', label: 'JSX' },
  ts: { language: 'typescript', label: 'TypeScript' }, tsx: { language: 'typescript', label: 'TSX' },
  vue: { language: 'xml', label: 'Vue' }, html: { language: 'xml', label: 'HTML' }, htm: { language: 'xml', label: 'HTML' }, xml: { language: 'xml', label: 'XML' },
  css: { language: 'css', label: 'CSS' }, scss: { language: 'scss', label: 'SCSS' }, less: { language: 'less', label: 'Less' },
  json: { language: 'json', label: 'JSON' }, yaml: { language: 'yaml', label: 'YAML' }, yml: { language: 'yaml', label: 'YAML' }, properties: { language: 'ini', label: 'Properties' }, toml: { language: 'ini', label: 'TOML' },
  sh: { language: 'bash', label: 'Shell' }, bash: { language: 'bash', label: 'Bash' }, zsh: { language: 'bash', label: 'Zsh' }, fish: { language: 'bash', label: 'Fish' }, ps1: { language: 'powershell', label: 'PowerShell' },
  py: { language: 'python', label: 'Python' }, go: { language: 'go', label: 'Go' }, rs: { language: 'rust', label: 'Rust' },
  c: { language: 'cpp', label: 'C' }, h: { language: 'cpp', label: 'C/C++' }, cc: { language: 'cpp', label: 'C++' }, cpp: { language: 'cpp', label: 'C++' }, hpp: { language: 'cpp', label: 'C++' }, cs: { language: 'csharp', label: 'C#' },
  php: { language: 'php', label: 'PHP' }, rb: { language: 'ruby', label: 'Ruby' }, swift: { language: 'swift', label: 'Swift' }, dart: { language: 'dart', label: 'Dart' },
  lua: { language: 'lua', label: 'Lua' }, pl: { language: 'perl', label: 'Perl' }, r: { language: 'r', label: 'R' },
}
const namedSourceLanguages: Record<string, { language: string; label: string }> = {
  dockerfile: { language: 'dockerfile', label: 'Dockerfile' },
  makefile: { language: 'makefile', label: 'Makefile' },
}
export function sourceLanguageForPath(path: string) {
  const name = path.split('/').at(-1) || ''
  const named = namedSourceLanguages[name.toLocaleLowerCase()]
  if (named) return named
  return sourceLanguages[name.match(/\.([^.]+)$/)?.[1]?.toLocaleLowerCase() || '']
}
export function isSupportedContentPath(path: string) {
  const file = path.split(/[?#]/)[0] || ''
  return /\.md$/i.test(file) || !!sourceLanguageForPath(file)
}
export function parseContentFile(path: string, raw: string): Doc {
  if (/\.md$/i.test(path)) return parseDocument(path, raw)
  const source = sourceLanguageForPath(path)
  if (!source) throw new Error(`${path}：不支持的源码文件类型`)
  const segments = path.split('/')
  const highlighted = hljs.getLanguage(source.language) ? hljs.highlight(raw, { language: source.language }).value : escape(raw)
  return {
    id: `source:${path}`,
    path,
    raw,
    title: segments.at(-1)!,
    description: `${source.label} 源码，只读预览。`,
    date: '',
    status: '只读',
    lifecycle: 'current',
    kind: 'record',
    owner: '',
    topic: '',
    updated: '',
    tags: [],
    supersededBy: '',
    body: raw,
    html: highlighted,
    headings: [],
    categories: segments.slice(0, -1).map(clean),
    minutes: 0,
    format: 'source',
    language: source.language,
    languageLabel: source.label,
  }
}
export function documentsInScope(collection: Doc[], scope: KnowledgeScope = 'current') {
  return scope === 'all' ? collection : collection.filter(doc => doc.lifecycle === scope)
}
export function navigationInScope(nodes: NavNode[], scope: KnowledgeScope = 'current'): NavNode[] {
  if (scope === 'all') return nodes
  return nodes.flatMap(node => {
    if (node.doc) return node.doc.lifecycle === scope ? [node] : []
    const children = navigationInScope(node.children || [], scope)
    // Keep physical empty folders available for creation in the current view.
    return children.length || (!node.children?.length && scope === 'current') ? [{ ...node, children }] : []
  })
}
export function adjacentDocuments(collection: Doc[], id: string, scope: KnowledgeScope = 'current') {
  const visible = documentsInScope(collection, scope)
  const index = visible.findIndex(doc => doc.id === id)
  return { previous: index > 0 ? visible[index - 1] : undefined, following: index >= 0 ? visible[index + 1] : undefined }
}
export interface KnowledgeSearchResult { doc: Doc; excerpt: string }
export function searchKnowledge(collection: Doc[], query: string, scope: KnowledgeScope = 'current'): KnowledgeSearchResult[] {
  const terms = query.trim().toLocaleLowerCase().split(/\s+/).filter(Boolean)
  if (!terms.length) return []
  return documentsInScope(collection, scope).flatMap(doc => {
    const fields = [doc.title, doc.tags.join(' '), doc.description, doc.topic, doc.id, doc.body].map(value => value.toLocaleLowerCase())
    if (!terms.every(term => fields.some(field => field.includes(term)))) return []
    const score = terms.reduce((sum, term) => sum + (fields[0]!.includes(term) ? 10 : fields[1]!.includes(term) ? 6 : fields[2]!.includes(term) ? 4 : 1), 0)
    const body = doc.body.replace(/!\[[^\]]*\]\([^)]*\)/g, '').replace(/\[([^\]]+)\]\([^)]*\)/g, '$1').replace(/[#*`>|]+/g, ' ').replace(/\s+/g, ' ').trim()
    const found = terms.map(term => body.toLocaleLowerCase().indexOf(term)).find(index => index >= 0) ?? -1
    const start = Math.max(0, found - 28)
    const excerpt = found >= 0 ? (start ? '…' : '') + body.slice(start, start + 110) + (body.length > start + 110 ? '…' : '') : doc.description.slice(0, 110)
    return [{ doc, score, excerpt }]
  }).sort((a, b) => b.score - a.score).map(({ doc, excerpt }) => ({ doc, excerpt }))
}
export function resolveMarkdownLink(href: string, current: Doc, collection: Doc[] = docs) {
  // Hash routes identify another document; only bare #heading links refer to
  // the current article. Keep unresolved routes intact for link validation.
  if (href.startsWith('#/')) {
    const [id, query] = href.slice(2).split('?')
    return { doc: collection.find(doc => doc.id === decodeURIComponent(id!)), heading: new URLSearchParams(query).get('heading') || undefined }
  }
  const [file, rawHeading] = href.split('#')
  let heading = rawHeading
  try { if (rawHeading) heading = decodeURIComponent(rawHeading) } catch { /* Preserve literal anchors. */ }
  if (!file) return { doc: current, heading }
  const path = decodeURIComponent(new URL(file, 'https://content.local/' + current.path).pathname.slice(1))
  return { doc: collection.find(d => d.path === path), heading }
}
export function renderDocument(doc: Doc, collection: Doc[] = docs, resolveAsset?: AssetResolver) {
  const tokens = md.parse(doc.body, {})
  for (const block of tokens) for (const token of block.children || []) {
    if (token.type !== 'link_open') continue
    const href = token.attrGet('href') || ''
    if (/^(?:[a-z][a-z\d+.-]*:|\/\/)/i.test(href)) continue
    if (href.startsWith('#') || isSupportedContentPath(href)) {
      try {
        const target = resolveMarkdownLink(href, doc, collection)
        if (target.doc) token.attrSet('href', docHref(target.doc.id) + (target.heading ? '?heading=' + encodeURIComponent(target.heading) : ''))
      } catch { /* Leave unresolved author links visible for correction. */ }
    }
  }
  return md.renderer.render(tokens, md.options, { resolveAsset })
}
export function mediaSources(raw: string) {
  const document = parseDocument('media.md', raw)
  return md.parse(document.body, {}).flatMap(block => (block.children || []).filter(t => t.type === 'image').map(t => t.attrGet('src') || ''))
}
function compareContentPaths(a: string, b: string) {
  // Numeric prefixes define order; raw names break locale-equivalent ties.
  return a.localeCompare(b, 'zh-CN', { numeric: true }) || (a < b ? -1 : a > b ? 1 : 0)
}
export function buildKnowledge(files: Record<string, string>, folders: string[] = [], resolveAsset?: AssetResolver, navigationRaw: string | null = null) {
  const { order } = parseNavigationOrder(navigationRaw)
  const items = Object.entries(files).sort(([a], [b]) => compareContentPaths(a, b)).map(([path, raw]) => parseContentFile(path, raw))
  if (new Set(items.map(d => d.id)).size !== items.length) throw new Error('文档 slug 重复，请设置唯一标识后保存。')
  const tree: NavNode[] = []
  function folderNode(path: string) {
    let nodes = tree, key = ''
    for (const folder of path.split('/').filter(Boolean)) {
      key += '/' + folder
      let node = nodes.find(n => n.key === key && n.children)
      if (!node) { node = { key, title: clean(folder), children: [] }; nodes.push(node) }
      nodes = node.children!
    }
    return nodes
  }
  for (const path of folders) folderNode(path)
  for (const doc of items) {
    folderNode(doc.path.split('/').slice(0, -1).join('/')).push({ key: doc.id, title: doc.title, doc })
    if (doc.format === 'markdown') doc.html = renderDocument(doc, items, resolveAsset)
  }
  // Static builds supply only .gitkeep folders; local connections supply every
  // directory. Sort the merged tree so those inputs produce the same order.
  const orderedDocs: Doc[] = []
  function sortNodes(nodes: NavNode[], parent = '') {
    const sourcePath = (node: NavNode) => node.doc?.path || node.key.slice(1)
    const positions = new Map((order[parent] || []).map((name, index) => [name, index]))
    const position = (node: NavNode) => positions.get(sourcePath(node).split('/').at(-1)!) ?? Number.MAX_SAFE_INTEGER
    const pinned = (node: NavNode) => Number(node.key === managementFolderKey)
    nodes.sort((a, b) => pinned(a) - pinned(b) || position(a) - position(b) || compareContentPaths(sourcePath(a), sourcePath(b)))
    for (const node of nodes) {
      if (node.children) sortNodes(node.children, sourcePath(node))
      else if (node.doc) orderedDocs.push(node.doc)
    }
  }
  sortNodes(tree)
  return { docs: orderedDocs, navigation: tree }
}
export function withManagementPages(files: Record<string, string>) {
  const result = { ...files }
  if (readOnly) {
    for (const [path, raw] of Object.entries(result)) if (/\.md$/i.test(path) && ['workspace-settings', 'workspace-harness'].includes(parseDocument(path, raw).id)) delete result[path]
    return result
  }
  const ids = new Set(Object.entries(files).filter(([path]) => /\.md$/i.test(path)).map(([path, raw]) => parseDocument(path, raw).id))
  for (const page of managementPages) {
    if (ids.has(page.id)) continue
    let path = page.path
    let suffix = 0
    while (Object.hasOwn(result, path)) path = `${managementFolder}/${page.id}-${++suffix}.md`
    result[path] = page.raw
  }
  return result
}
export function collectContentPaths(files: Record<string, string>, folders: string[] = []): Set<string> {
  const paths = new Set<string>()
  for (const entry of [...Object.keys(files), ...folders]) {
    let path = entry
    while (path) {
      paths.add(path)
      path = path.slice(0, Math.max(0, path.lastIndexOf('/')))
    }
  }
  return paths
}
export function isSortableNode(node: NavNode, paths: ReadonlySet<string> = realContentPaths): boolean {
  if (node.key === managementFolderKey) return false
  if (node.doc && ['workspace-settings', 'workspace-harness'].includes(node.doc.id)) return false
  return paths.has(node.doc?.path || node.key.slice(1))
}
export function filterSortableNodes(nodes: NavNode[], paths: ReadonlySet<string> = realContentPaths): NavNode[] {
  return nodes.filter(node => isSortableNode(node, paths))
}
const rawFiles = import.meta.glob([
  '../content/**/*.{md,sql,java,kt,kts,groovy,gradle,js,mjs,cjs,jsx,ts,tsx,vue,html,htm,xml,css,scss,less,json,yaml,yml,properties,toml,sh,bash,zsh,fish,ps1,py,go,rs,c,h,cc,cpp,hpp,cs,php,rb,swift,dart,lua,pl,r}',
  '../content/**/Dockerfile',
  '../content/**/Makefile',
], { query: '?raw', import: 'default', eager: true }) as Record<string, string>
const markers = import.meta.glob('../content/**/.gitkeep', { query: '?raw', import: 'default', eager: true })
const navigationFiles = import.meta.glob('../content/.navigation.json', { query: '?raw', import: 'default', eager: true }) as Record<string, string>
export const bundledFiles = Object.fromEntries(Object.entries(rawFiles).map(([path, raw]) => [path.replace('../content/', ''), raw]))
export const bundledFolders = Object.keys(markers).map(path => path.replace('../content/', '').replace(/\/.gitkeep$/, ''))
export const bundledNavigationRaw = navigationFiles['../content/.navigation.json'] ?? null
const initial = buildKnowledge(withManagementPages(bundledFiles), bundledFolders, undefined, bundledNavigationRaw)
const state: { docs: Doc[]; navigation: NavNode[]; local: boolean; navigationMetadata?: { raw: string | null }; realContentPaths?: Set<string> } = import.meta.hot?.data.knowledge || { docs: reactive<Doc[]>(initial.docs), navigation: reactive<NavNode[]>(initial.navigation), local: false }
export const docs = state.docs
export const navigation = state.navigation
export const navigationMetadata = state.navigationMetadata ||= reactive({ raw: bundledNavigationRaw })
export const realContentPaths = state.realContentPaths ||= reactive(collectContentPaths(bundledFiles, bundledFolders))
function updateRealContentPaths(files: Record<string, string>, folders: string[]) {
  const next = collectContentPaths(files, folders)
  realContentPaths.clear()
  next.forEach(path => realContentPaths.add(path))
}
export function replaceKnowledge(files: Record<string, string>, folders: string[] = [], resolveAsset?: AssetResolver, navigationRaw: string | null = null) {
  const next = buildKnowledge(withManagementPages(files), folders, resolveAsset, navigationRaw)
  state.local = true
  updateRealContentPaths(files, folders)
  docs.splice(0, docs.length, ...next.docs)
  navigation.splice(0, navigation.length, ...next.navigation)
  navigationMetadata.raw = navigationRaw
}
if (import.meta.hot) {
  import.meta.hot.dispose(data => { data.knowledge = state })
  import.meta.hot.accept(next => {
    if (!next || state.local) return
    const updated = buildKnowledge(withManagementPages(next.bundledFiles), next.bundledFolders, undefined, next.bundledNavigationRaw)
    updateRealContentPaths(next.bundledFiles, next.bundledFolders)
    docs.splice(0, docs.length, ...updated.docs)
    navigation.splice(0, navigation.length, ...updated.navigation)
    navigationMetadata.raw = next.bundledNavigationRaw
  })
}
