import { createHash, randomUUID } from 'node:crypto'
import { mkdir, readdir, readFile, writeFile, rename, rm } from 'node:fs/promises'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

let schema = null
try {
  schema = await import('./knowledge-schema.mjs')
} catch (error) {
  if (error?.code !== 'ERR_MODULE_NOT_FOUND') throw error
}

export const KNOWLEDGE_LIFECYCLES = schema?.KNOWLEDGE_LIFECYCLES ?? ['current', 'planned', 'reference', 'archived']
export const KNOWLEDGE_KINDS = schema?.KNOWLEDGE_KINDS ?? ['overview', 'spec', 'decision', 'guide', 'record', 'template']
const compare = (a, b) => a < b ? -1 : a > b ? 1 : 0
export const KNOWLEDGE_CATALOG_PATH = 'harness/knowledge-catalog.json'
const stable = value => Array.isArray(value) ? value.map(stable) : value && typeof value === 'object' ? Object.fromEntries(Object.keys(value).sort(compare).map(key => [key, stable(value[key])])) : value
const stripFrontmatter = raw => {
  const match = raw.match(/^---\r?\n[\s\S]*?\r?\n---(?:\r?\n|$)/)
  return match ? raw.slice(match[0].length) : raw
}
const sha256 = raw => createHash('sha256').update(raw).digest('hex')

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

export function createKnowledgeCatalog(files) {
  if (!schema) throw new Error('生成知识目录需要解析依赖（yaml / markdown-it）；请先运行 npm ci')
  const { documents, warnings } = schema.assertKnowledge(files)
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
      links: schema.knowledgeLinks(doc, documents),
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
      throw new Error(`知识目录缺失（${KNOWLEDGE_CATALOG_PATH}）；未安装依赖时无法重新生成，请先运行 npm ci 再执行 npm run knowledge:catalog`)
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
        message: `尚未写入 ${KNOWLEDGE_CATALOG_PATH}；运行 npm ci && npm run knowledge:catalog 可刷新目录`,
      })
    }
  }

  if (requireFresh && drifted) {
    throw new Error(`知识目录缺失或已过期；当前环境未安装解析依赖，请先运行 npm ci 再执行 npm run knowledge:catalog 更新 ${KNOWLEDGE_CATALOG_PATH}`)
  }
  return { catalog, documents, warnings, raw: rawCatalog }
}

export async function syncKnowledgeCatalog(root, { check = false, forceCatalogFallback = false } = {}) {
  if (!schema || forceCatalogFallback) {
    return loadCatalogDocuments(root, { requireFresh: true })
  }
  const result = createKnowledgeCatalog(await readKnowledgeFiles(root))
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

export function queryKnowledge(documents, { terms = [], lifecycle = 'current', status, kind, topic, owner, tag } = {}) {
  if (lifecycle !== 'all' && !KNOWLEDGE_LIFECYCLES.includes(lifecycle)) throw new Error(`未知 lifecycle：${lifecycle}`)
  if (kind && !KNOWLEDGE_KINDS.includes(kind)) throw new Error(`未知 kind：${kind}`)
  const needles = terms.flatMap(term => term.trim().toLocaleLowerCase().split(/\s+/)).filter(Boolean)
  return documents.flatMap(doc => {
    const { meta } = doc
    if (lifecycle !== 'all' && meta.lifecycle !== lifecycle || status && meta.status !== status || kind && meta.kind !== kind || topic && meta.topic !== topic || owner && meta.owner !== owner || tag && !meta.tags.includes(tag)) return []
    const fields = [meta.title, [meta.slug, meta.topic, ...(Array.isArray(meta.tags) ? meta.tags : [])].join(' '), meta.description, doc.headings.join(' '), doc.body].map(value => String(value ?? '').toLocaleLowerCase())
    if (!needles.every(term => fields.some(value => value.includes(term)))) return []
    const score = needles.reduce((total, term) => total + fields.reduce((sum, value, index) => sum + (value.includes(term) ? [10, 8, 5, 3, 1][index] : 0), 0), 0)
    return [{ slug: meta.slug, path: 'src/content/' + doc.path, title: meta.title, description: meta.description, lifecycle: meta.lifecycle, status: meta.status, kind: meta.kind, topic: meta.topic, owner: meta.owner, updated: meta.updated, tags: meta.tags, ...(meta.superseded_by ? { superseded_by: meta.superseded_by } : {}), score }]
  }).sort((a, b) => b.score - a.score || compare(a.slug, b.slug))
}

const help = `知识治理工具（本地读取 src/content，不依赖网络；query 在未装依赖时自动回退读取已编目索引）
  npm run knowledge:catalog                      校验并生成稳定机器目录
  npm run check:knowledge                        校验元数据、权威唯一性、替代关系及目录漂移
  npm run knowledge:query -- 角色                 默认只检索 current，匹配标题、标签、描述和正文
  npm run knowledge:query -- --lifecycle all      包含计划、参考和归档
  npm run knowledge:query -- --status 待评审 --kind spec --json
  npm run knowledge:find -- 角色                  knowledge:query 的同义命令

query 筛选：--lifecycle current|planned|reference|archived|all
             --status 状态 --kind 类型 --topic 主题 --owner 负责人 --tag 标签
             --json 机器可读输出；多个关键词全部匹配
所有命令可用 --root <workspace> 指定目标目录。current 表示当前维护位置，不代表已审批。`

export async function runKnowledgeCli(args, io = console, { forceCatalogFallback = process.env.AI_WORKSPACE_NO_DEPS === '1' } = {}) {
  if (!args.length || args.includes('--help') || args.includes('-h')) { io.log(help); return }
  const [command, ...rest] = args
  if (!['generate', 'check', 'query'].includes(command)) throw new Error(`未知命令 ${command}；运行 node scripts/knowledge.mjs --help 查看用法`)
  const options = { terms: [] }
  let root = process.cwd(), json = false
  for (let index = 0; index < rest.length; index++) {
    const arg = rest[index]
    if (arg === '--json' && command === 'query') { json = true; continue }
    if (arg === '--root' || command === 'query' && ['--lifecycle', '--status', '--kind', '--topic', '--owner', '--tag'].includes(arg)) {
      const value = rest[++index]
      if (!value || value.startsWith('--')) throw new Error(`${arg} 需要参数值`)
      if (arg === '--root') root = path.resolve(value)
      else options[arg.slice(2)] = value
    } else if (arg.startsWith('--') || command !== 'query') throw new Error(`不支持的参数：${arg}`)
    else options.terms.push(arg)
  }
  if (command === 'query') {
    const { documents, warnings } = (!schema || forceCatalogFallback)
      ? await loadCatalogDocuments(root, { requireFresh: false })
      : schema.assertKnowledge(await readKnowledgeFiles(root))
    warnings.forEach(issue => io.error(`提示 ${issue.path}：${issue.message}`))
    const results = queryKnowledge(documents, options)
    if (json) io.log(JSON.stringify({ count: results.length, filters: { lifecycle: 'current', ...options }, documents: results }, null, 2))
    else {
      io.log(`找到 ${results.length} 篇文档（lifecycle=${options.lifecycle || 'current'}）`)
      for (const doc of results) io.log(`\n${doc.title} [${doc.lifecycle} · ${doc.status}]\n  ${doc.path}\n  slug=${doc.slug} · topic=${doc.topic} · kind=${doc.kind}\n  ${doc.description}${doc.superseded_by ? `\n  替代文档：${doc.superseded_by}` : ''}`)
      if (!results.length && (!options.lifecycle || options.lifecycle === 'current')) io.log('需要历史、规划或参考资料时使用 --lifecycle all。')
    }
    return results
  }
  const result = await syncKnowledgeCatalog(root, { check: command === 'check', forceCatalogFallback })
  result.warnings.forEach(issue => io.error(`提示 ${issue.path}：${issue.message}`))
  io.log(`${command === 'check' ? '已验证' : '已生成'} ${result.catalog.documents.length} 篇文档的知识目录；当前权威唯一、元数据与替代关系有效。`)
  return result
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  runKnowledgeCli(process.argv.slice(2)).catch(error => { console.error(error.message); process.exitCode = 1 })
}
