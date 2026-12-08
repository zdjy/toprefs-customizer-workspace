import assert from 'node:assert/strict'
import { statSync } from 'node:fs'
import path from 'node:path'
import { isCliEntrypoint, parseStrictCliArgs } from './cli-args.mjs'
import { parseNavigationOrder, serializeNavigationOrder, MAX_NAVIGATION_BYTES } from './navigation-order.mjs'

const CHECK_ENGINE_USAGE = '用法：npm run check:engine'

export function validateCheckEngineCliArgs(argv) {
  return parseStrictCliArgs(argv, { label: 'check:engine', usage: CHECK_ENGINE_USAGE, positionals: 'none' })
}

async function main() {
  if (validateCheckEngineCliArgs(process.argv.slice(2)).help) {
    console.log(CHECK_ENGINE_USAGE)
    return
  }
  const { createServer } = await import('vite')
  const server = await createServer({ server: { middlewareMode: true, hmr: false, ws: false }, optimizeDeps: { noDiscovery: true, include: [] } })
try {
  const { site } = await server.ssrLoadModule('/src/site.config.ts')
  for (const field of ['logo', 'hero']) {
    const url = new URL(site[field], 'https://workspace.invalid/')
    assert.equal(url.origin, 'https://workspace.invalid', `site.${field} 必须引用本地品牌素材`)
    const asset = path.join(server.config.publicDir, decodeURI(url.pathname))
    assert(statSync(asset, { throwIfNoEntry: false })?.isFile(), `site.${field} 找不到品牌文件：${site[field]}`)
  }
  const content = await server.ssrLoadModule('/src/lib/content.ts')
  const { docs, resolveMarkdownLink, parseDocument, parseContentFile, renderDocument, buildKnowledge, withManagementPages, collectContentPaths, isSortableNode, filterSortableNodes, documentsInScope, navigationInScope, searchKnowledge, adjacentDocuments, updateDocumentDate, isSupportedContentPath } = content
  const { sortableSiblingsAt, resolveNavigationMove, planNavigationOrder } = await server.ssrLoadModule('/src/lib/navigation-sort.ts')
  assert(docs.length > 0, '知识库至少应有一篇文档')
  assert.equal(new Set(docs.map(d => d.id)).size, docs.length, 'slug 必须唯一')
  function checkDocumentLinks(doc, collection) {
    for (const [, href] of doc.html.matchAll(/href="([^"]+)"/g)) {
      const external = /^(?:https?:)?\/\//i.test(href)
      const unresolvedMarkdown = !external && /\.md(?:[?#]|$)/i.test(href)
      const unresolvedKnownSource = isSupportedContentPath(href) && !!resolveMarkdownLink(href, doc, collection).doc
      assert(!unresolvedMarkdown && !unresolvedKnownSource, `${doc.title} 存在未解析的内容链接: ${href}`)
      if (href.startsWith('#/')) {
        const [id, query] = href.slice(2).split('?')
        const target = collection.find(d => d.id === decodeURIComponent(id))
        assert(target, `${doc.title} 内部文档链接应存在`)
        const heading = new URLSearchParams(query).get('heading')
        if (heading) assert(target.headings.some(h => h.id === heading), `${doc.title} 目标标题应存在`)
      }
    }
  }
  for (const doc of docs) {
    assert.equal(new Set(doc.headings.map(h => h.id)).size, doc.headings.length, `${doc.title} 标题 ID 应唯一`)
    assert(!/<(?:script|iframe)\b/i.test(doc.html), '不应渲染可执行 HTML')
    checkDocumentLinks(doc, docs)
  }
  // Parser fixtures must not depend on the template project's sample articles.
  const writing = parseDocument('guides/writing.md', '---\nslug: fixture-writing\n---\n## Markdown 排版示例\n')
  const welcome = parseDocument('intro/welcome.md', '---\nslug: fixture-welcome\n---\n## 欢迎\n')
  const vision = parseDocument('product/vision.md', '---\nslug: fixture-vision\n---\n## 愿景\n')
  const fixtures = [writing, welcome, vision]
  assert.equal(resolveMarkdownLink('#markdown-%E6%8E%92%E7%89%88%E7%A4%BA%E4%BE%8B', writing, fixtures).heading, 'markdown-排版示例')
  assert.equal(resolveMarkdownLink('../product/vision.md', welcome, fixtures).doc?.id, 'fixture-vision')
  const routeSource = parseDocument('route-source.md', '---\nslug: route-source\n---\n[愿景](#/fixture-vision)\n\n[愿景标题](#/fixture-vision?heading=%E6%84%BF%E6%99%AF)')
  const routeCollection = [...fixtures, routeSource]
  routeSource.html = renderDocument(routeSource, routeCollection)
  assert(routeSource.html.includes('href="#/fixture-vision"'), '内部 #/slug 链接必须指向目标文档，不能变成当前文档的标题锚点')
  assert(routeSource.html.includes('href="#/fixture-vision?heading=%E6%84%BF%E6%99%AF"'), '内部路由应保留并正确编码目标标题')
  assert.deepEqual(resolveMarkdownLink('#/fixture-vision?heading=%E6%84%BF%E6%99%AF', routeSource, routeCollection), { doc: vision, heading: '愿景' })
  checkDocumentLinks(routeSource, routeCollection)
  const externalMarkdown = parseDocument('external-reference.md', '[官方技能](https://example.com/SKILL.md)')
  externalMarkdown.html = renderDocument(externalMarkdown, [externalMarkdown])
  checkDocumentLinks(externalMarkdown, [externalMarkdown])
  const brokenMarkdown = { ...externalMarkdown, html: '<a href="./missing.md">缺失正文</a>' }
  assert.throws(() => checkDocumentLinks(brokenMarkdown, [brokenMarkdown]), /未解析的内容链接/)

  const sql = parseContentFile('database/schema.sql', 'CREATE TABLE account (id BIGINT PRIMARY KEY);')
  const java = parseContentFile('backend/Account.java', 'public class Account {}')
  const frontend = parseContentFile('frontend/account.ts', 'export const account = true')
  const shell = parseContentFile('scripts/setup.sh', '#!/usr/bin/env bash\nset -euo pipefail')
  const sourceLink = parseDocument('database/readme.md', '[建表脚本](./schema.sql)')
  const sourceCollection = [sourceLink, sql, java, frontend, shell]
  sourceLink.html = renderDocument(sourceLink, sourceCollection)
  assert(sourceLink.html.includes('href="#/source%3Adatabase%2Fschema.sql"'), '相对源码链接应转成站内路由')
  assert.equal(resolveMarkdownLink('./schema.sql', sourceLink, sourceCollection).doc, sql)
  const staticAssetLink = parseDocument('database/assets.md', '[交互架构图](./media/rd/demo/index.html#section) 与 [规格书](./media/docs/spec.pdf)')
  staticAssetLink.html = renderDocument(staticAssetLink, [staticAssetLink, ...sourceCollection])
  assert(staticAssetLink.html.includes('href="./media/rd/demo/index.html#section"'), 'public 离线 HTML 链接应原样保留，不能误写成源码路由')
  assert(staticAssetLink.html.includes('href="./media/docs/spec.pdf"'), 'public 静态附件链接应原样保留')
  checkDocumentLinks(staticAssetLink, [staticAssetLink, ...sourceCollection])
  assert.deepEqual([sql, java, frontend, shell].map(doc => [doc.format, doc.languageLabel]), [['source', 'SQL'], ['source', 'Java'], ['source', 'TypeScript'], ['source', 'Shell']])
  assert(sql.html.includes('hljs-keyword'), 'SQL 应使用 highlight.js 生成语法高亮')
  assert(buildKnowledge({ 'database/schema.sql': sql.raw }).docs[0].html.includes('hljs-keyword'), '构建目录时不能用 Markdown 渲染覆盖源码高亮')
  const unicodeTarget = parseDocument('unicode.md', '---\nslug: 中文主题\n---\n## 概述\n')
  assert.equal(resolveMarkdownLink('#/%E4%B8%AD%E6%96%87%E4%B8%BB%E9%A2%98', routeSource, [unicodeTarget]).doc, unicodeTarget, '路由应解码中文稳定标识')
  const missingRoute = parseDocument('missing-route.md', '[失效文档](#/missing-document)')
  missingRoute.html = renderDocument(missingRoute, routeCollection)
  assert(missingRoute.html.includes('href="#/missing-document"'), '不存在的 slug 必须保留为失效路由供检查，不能降级成当前文档锚点')
  assert.throws(() => checkDocumentLinks(missingRoute, routeCollection), /内部文档链接应存在/, '内容检查必须拦截不存在的路由目标')
  const missingHeading = parseDocument('missing-heading.md', '[失效标题](#/fixture-vision?heading=missing-heading)')
  missingHeading.html = renderDocument(missingHeading, routeCollection)
  assert.throws(() => checkDocumentLinks(missingHeading, routeCollection), /目标标题应存在/, '内容检查必须拦截路由中不存在的目标标题')
  const nested = buildKnowledge({ '产品/需求/场景.md': '## 场景' }).navigation
  assert(nested.some(n => n.children?.some(child => child.children)), '应支持多层目录')

  // Lifecycle and approval are separate; filtering must never remove direct links.
  const lifecycleFiles = {
    '主题/01-当前.md': '---\nslug: current-spec\ntitle: 成员权限\ndescription: 组织权限边界\nlifecycle: current\nkind: spec\nowner: PM\ntopic: identity.roles\nupdated: "2026-09-21"\nstatus: 待评审\ntags: [账号, access]\n---\n## 当前规则\n离职后需要资产交接。',
    '主题/02-历史.md': '---\nslug: archived-spec\ntitle: 成员权限初稿\nlifecycle: archived\nstatus: 已确认\nsuperseded_by: current-spec\n---\n## 历史规则\n[当前规则](01-当前.md)\n旧权限规则',
    '规划/01-未来.md': '---\nslug: planned-spec\nlifecycle: planned\n---\n## 三期设想',
    '参考/来源.md': '---\nslug: source-note\nlifecycle: reference\n---\n## 外部参考',
  }
  const scopedKnowledge = buildKnowledge(lifecycleFiles, ['空目录'])
  assert.deepEqual(documentsInScope(scopedKnowledge.docs).map(doc => doc.id), ['current-spec'], '默认范围只能包含当前维护文档，待评审不能等同归档')
  assert.equal(documentsInScope(scopedKnowledge.docs, 'archived')[0].status, '已确认', '生命周期切换不能改变审批状态')
  assert.equal(documentsInScope(scopedKnowledge.docs, 'all').length, 4)
  const scopedTree = navigationInScope(scopedKnowledge.navigation)
  assert(scopedTree.some(node => node.title === '空目录'), '当前模式保留真正空目录供创建资料')
  assert(!scopedTree.some(node => ['规划', '参考'].includes(node.title)), '筛选排空的分支不能显示为当前资料')
  assert.deepEqual(scopedTree.find(node => node.title === '主题').children.map(node => node.doc.id), ['current-spec'])
  assert.equal(scopedKnowledge.docs.find(doc => doc.id === 'archived-spec').supersededBy, 'current-spec', '旧 slug 继续保留及提供替代关系')
  assert(scopedKnowledge.docs.find(doc => doc.id === 'archived-spec').html.includes('#/current-spec'), '归档文档指向当前正文的链接继续可用')
  for (const query of ['成员权限', '组织权限', 'ACCESS', '资产交接', 'identity.roles', 'current-spec', '账号 交接']) {
    assert.deepEqual(searchKnowledge(scopedKnowledge.docs, query).map(result => result.doc.id), ['current-spec'], `应搜索标题、简介、标签、主题、标识和全文：${query}`)
  }
  assert.equal(searchKnowledge(scopedKnowledge.docs, '旧权限').length, 0, '默认搜索不混入历史结论')
  assert.equal(searchKnowledge(scopedKnowledge.docs, '旧权限', 'all')[0].doc.id, 'archived-spec', '全部范围可以找回历史资料')
  assert.equal(searchKnowledge(scopedKnowledge.docs, '账号 不存在').length, 0, '多个关键词必须全部匹配')
  assert.equal(searchKnowledge(scopedKnowledge.docs, '   ').length, 0)
  assert(searchKnowledge(scopedKnowledge.docs, '交接')[0].excerpt.includes('资产交接'), '正文命中提供上下文')
  assert.equal(adjacentDocuments(scopedKnowledge.docs, 'current-spec').following, undefined, '当前文档的前后篇不指向历史或后续规划')
  assert.deepEqual(adjacentDocuments(scopedKnowledge.docs, 'archived-spec'), { previous: undefined, following: undefined }, '直接访问不在筛选范围中的旧 slug 不能意外关联第一篇')
  assert(adjacentDocuments(scopedKnowledge.docs, 'current-spec', 'all').following, '全部范围沿用全目录顺序')
  assert.equal(parseDocument('legacy.md', '## 旧文档').lifecycle, 'current', '旧文档缺字段仍可读取和编辑')
  assert.throws(() => parseDocument('bad.md', '---\nlifecycle: unknown\n---\n## 正文'), /lifecycle/)
  const originalDated = '---\nslug: original\ndate: "2025-01-01"\nstatus: 已确认\nupdated: "2025-03-01"\n---\n## 不变的正文\n'
  const updatedDated = parseDocument('dated.md', updateDocumentDate(originalDated, '2026-09-21'))
  assert.equal(updatedDated.updated, '2026-09-21')
  assert.equal(updatedDated.date, '2025-01-01', '刷新 updated 不能改写原始证据日期')
  assert.equal(updatedDated.status, '已确认', '更新时间不能自动提升或撤销审批状态')
  assert.equal(updatedDated.body, parseDocument('dated.md', originalDated).body, '更新时间不能改写原文')

  // Static builds list only .gitkeep directories; authorized local reads list
  // every directory. Both must yield the same visible order at every depth.
  const navigationPath = node => node.doc?.path ?? node.key.slice(1)
  const navigationShape = nodes => nodes.map(node => ({
    path: navigationPath(node),
    kind: node.children ? 'folder' : 'document',
    children: node.children ? navigationShape(node.children) : [],
  }))
  const orderFiles = {
    '03-技术空间/02-技术记录.md': '## 技术记录',
    '01-产品空间/03-交付.md': '## 交付',
    '00-开始阅读/01-项目介绍.md': '## 项目介绍',
    '01-产品空间/01-需求.md': '## 需求',
    '01-产品空间/02-需求探索/01-场景.md': '## 场景',
    '02-设计空间/01-视觉原则.md': '## 视觉原则',
    '01-产品空间/04-评审/02-记录.md': '## 记录',
  }
  const staticFolders = ['02-设计空间/设计稿']
  const localFolders = ['03-技术空间', '01-产品空间/04-评审', '02-设计空间/设计稿', '00-开始阅读', '02-设计空间', '01-产品空间', '01-产品空间/02-需求探索']
  const staticNavigation = buildKnowledge(orderFiles, staticFolders).navigation
  const localNavigation = buildKnowledge(orderFiles, localFolders).navigation
  assert.deepEqual(navigationShape(staticNavigation), navigationShape(localNavigation), '静态空目录标记与本地完整目录列表必须生成相同顺序的导航树')
  assert.deepEqual(staticNavigation.map(navigationPath), ['00-开始阅读', '01-产品空间', '02-设计空间', '03-技术空间'], '空间应按原始数字前缀排序，空目录不能提前其所属空间')
  assert.deepEqual(staticNavigation.find(node => navigationPath(node) === '01-产品空间').children.map(navigationPath), [
    '01-产品空间/01-需求.md', '01-产品空间/02-需求探索', '01-产品空间/03-交付.md', '01-产品空间/04-评审',
  ], '同目录的文档与子目录应按数字前缀混排，不能强制目录在前')
  assert.deepEqual(buildKnowledge(orderFiles, localFolders).docs.map(doc => doc.path), [
    '00-开始阅读/01-项目介绍.md', '01-产品空间/01-需求.md', '01-产品空间/02-需求探索/01-场景.md',
    '01-产品空间/03-交付.md', '01-产品空间/04-评审/02-记录.md', '02-设计空间/01-视觉原则.md', '03-技术空间/02-技术记录.md',
  ], '上一篇与下一篇应遵循最终菜单顺序，跳过空目录')

  const expectedNavigation = navigationShape(staticNavigation)
  const fileEntries = Object.entries(orderFiles)
  const shuffledFiles = Object.fromEntries([...fileEntries.slice(3), ...fileEntries.slice(0, 3)].reverse())
  const renamedTitles = Object.fromEntries(fileEntries.map(([path], index) => [path, `---\ntitle: 标题${100 - index}\n---\n## 正文`]))
  for (const files of [orderFiles, shuffledFiles, renamedTitles]) {
    for (const folders of [staticFolders, [...localFolders].reverse()]) {
      for (let read = 0; read < 2; read++) assert.deepEqual(navigationShape(buildKnowledge(files, folders).navigation), expectedNavigation, '输入顺序、显示标题和重复读取不能改变路径排序')
    }
  }
  const collectPaths = nodes => nodes.flatMap(node => [node.path, ...collectPaths(node.children)])
  const existingPaths = new Set(collectPaths(expectedNavigation))
  const existingOnly = nodes => nodes.filter(node => existingPaths.has(node.path)).map(node => ({ ...node, children: existingOnly(node.children) }))
  const addedEmptyFolders = ['01-产品空间/02-需求探索/00-补充空目录', '01-产品空间/02-新空目录', '02-设计空间/00-新草稿', ...localFolders]
  assert.deepEqual(existingOnly(navigationShape(buildKnowledge(shuffledFiles, addedEmptyFolders).navigation)), expectedNavigation, '新增空目录不能改变既有文档和目录的相对顺序')

  const manualOrder = { version: 1, order: {
    '01-产品空间': ['04-评审', '03-交付.md', '01-需求.md', '02-需求探索'],
    '': ['03-技术空间', '01-产品空间', '00-开始阅读', '02-设计空间'],
  } }
  const navigationRaw = serializeNavigationOrder(manualOrder)
  const manualTree = buildKnowledge(orderFiles, staticFolders, undefined, navigationRaw).navigation
  assert.deepEqual(manualTree.map(navigationPath), ['03-技术空间', '01-产品空间', '00-开始阅读', '02-设计空间'], '根目录应使用持久化手动顺序')
  assert.deepEqual(manualTree.find(node => navigationPath(node) === '01-产品空间').children.map(navigationPath), [
    '01-产品空间/04-评审', '01-产品空间/03-交付.md', '01-产品空间/01-需求.md', '01-产品空间/02-需求探索',
  ], '同级文档与目录应共同遵循手动顺序')
  assert.deepEqual(navigationShape(buildKnowledge(shuffledFiles, localFolders, undefined, navigationRaw).navigation), navigationShape(manualTree), '静态构建、本地读取及磁盘枚举变化必须保留同一手动顺序')
  assert.deepEqual(navigationShape(buildKnowledge(orderFiles, staticFolders, undefined, serializeNavigationOrder(parseNavigationOrder(navigationRaw))).navigation), navigationShape(manualTree), '排序配置序列化和刷新后不能改变顺序')
  const withNewDoc = buildKnowledge({ ...orderFiles, '01-产品空间/00-新资料.md': '## 新资料' }, localFolders, undefined, navigationRaw)
  assert.deepEqual(withNewDoc.navigation.find(node => navigationPath(node) === '01-产品空间').children.map(navigationPath), [
    '01-产品空间/04-评审', '01-产品空间/03-交付.md', '01-产品空间/01-需求.md', '01-产品空间/02-需求探索', '01-产品空间/00-新资料.md',
  ], '新资料应追加在既有手动顺序后，不能因数字前缀提前或重排既有项')
  const partialRaw = serializeNavigationOrder({ version: 1, order: { '01-产品空间': ['已删除.md', '03-交付.md'] } })
  assert.deepEqual(buildKnowledge(orderFiles, localFolders, undefined, partialRaw).navigation.find(node => navigationPath(node) === '01-产品空间').children.map(navigationPath), [
    '01-产品空间/03-交付.md', '01-产品空间/01-需求.md', '01-产品空间/02-需求探索', '01-产品空间/04-评审',
  ], '已列出的有效项应优先，失效项忽略，未列出的项沿用数字自然排序')
  assert.deepEqual(navigationShape(buildKnowledge(orderFiles, localFolders, undefined, null).navigation), expectedNavigation, '不存在排序文件时应保留原数字排序')
  assert.equal(Object.getPrototypeOf(parseNavigationOrder(null).order), null, '排序映射不能继承原型属性')
  assert.equal(serializeNavigationOrder(parseNavigationOrder(navigationRaw)), navigationRaw, '序列化应稳定')
  for (const value of [
    { version: 2, order: {} }, { version: 1, order: [] }, { version: 1, order: {}, extra: true },
    { version: 1, order: { '../escape': [] } }, { version: 1, order: { '.hidden': [] } },
    { version: 1, order: { 'a//b': [] } }, { version: 1, order: { '': ['child/path'] } },
    { version: 1, order: { '': ['same.md', 'same.md'] } }, { version: 1, order: { '': ['constructor'] } },
    { version: 1, order: { '': ['.navigation.json'] } }, { version: 1, order: { '': ['x'.repeat(121)] } },
  ]) assert.throws(() => parseNavigationOrder(JSON.stringify(value)), /导航排序配置无效/)
  assert.throws(() => parseNavigationOrder('{"version":1,"order":{"__proto__":[]}}'), /导航排序配置无效/)
  assert.throws(() => parseNavigationOrder('x'.repeat(MAX_NAVIGATION_BYTES + 1)), /256 KiB/)
  assert.throws(() => parseNavigationOrder('中'.repeat(90000)), /256 KiB/, '大小限制应按 UTF-8 字节计量')

  const physicalFiles = { '01-资料/01-介绍.md': '## 介绍', '05-普通目录/文章.md': '## 普通资料', '07-真实目录/文章.md': '## 真实资料' }
  const physicalPaths = collectContentPaths(physicalFiles, ['08-空目录/子目录'])
  const syntheticTree = buildKnowledge(withManagementPages(physicalFiles), ['08-空目录/子目录']).navigation
  const virtualDirectory = syntheticTree.find(node => navigationPath(node) === '06-空间配置')
  assert(virtualDirectory?.children?.length, '无管理资料的空间仍应合成管理入口')
  assert(!physicalPaths.has('06-空间配置'), '合成管理目录不能计入真实文件路径')
  assert(physicalPaths.has('01-资料') && physicalPaths.has('08-空目录'), '静态文件及空目录的祖先属于真实目录')
  assert(!isSortableNode(virtualDirectory, physicalPaths), '合成目录不能作为拖拽源或目标')
  assert(virtualDirectory.children.every(node => !isSortableNode(node, physicalPaths)), '合成管理文档不可排序')
  assert.deepEqual(filterSortableNodes(syntheticTree, physicalPaths).map(navigationPath), ['01-资料', '05-普通目录', '07-真实目录', '08-空目录'], '排序菜单索引必须过滤合成管理目录')
  assert.deepEqual(resolveNavigationMove(syntheticTree, '05-普通目录', 'move-down', physicalPaths), { source: '05-普通目录', target: '07-真实目录', position: 'after' }, '下移必须跳过虚拟目录')
  assert.equal(resolveNavigationMove(syntheticTree, '08-空目录', 'move-down', physicalPaths), null, '末个真实节点的下移应禁用')
  assert.throws(() => planNavigationOrder(syntheticTree, { source: '05-普通目录', target: '06-空间配置', position: 'after' }, null, physicalPaths), /内置配置页不参与排序/)
  const filteredOrder = parseNavigationOrder(planNavigationOrder(syntheticTree, { source: '05-普通目录', target: '07-真实目录', position: 'after' }, null, physicalPaths))
  assert.deepEqual(filteredOrder.order[''], ['01-资料', '07-真实目录', '05-普通目录', '08-空目录'], '保存顺序不得包含虚拟管理目录')
  const reloadedTree = buildKnowledge(withManagementPages(physicalFiles), ['08-空目录/子目录'], undefined, serializeNavigationOrder({ version: 1, order: { '': ['05-普通目录', '01-资料', '07-真实目录', '08-空目录'] } })).navigation
  assert.equal(resolveNavigationMove(reloadedTree, '05-普通目录', 'move-down', physicalPaths).target, '01-资料', '授权读取改变顺序后，上下移目标应按当前真实同级顺序重新计算')
  const existingManagement = {
    '管理/01-普通.md': '## 普通一',
    '管理/02-配置.md': '---\nslug: workspace-settings\n---\n## 配置',
    '管理/03-普通.md': '## 普通二',
  }
  const existingManagementPaths = collectContentPaths(existingManagement)
  const managementTree = buildKnowledge(withManagementPages(existingManagement)).navigation
  assert.deepEqual(sortableSiblingsAt(managementTree, '管理', existingManagementPaths).map(navigationPath), ['管理/01-普通.md', '管理/03-普通.md'], '真实管理文档仍应禁拖且不能作为菜单排序目标')
  assert.equal(resolveNavigationMove(managementTree, '管理/01-普通.md', 'move-down', existingManagementPaths).target, '管理/03-普通.md')
  assert.throws(() => resolveNavigationMove(managementTree, '管理/02-配置.md', 'move-up', existingManagementPaths), /内置配置页不参与排序/)
  content.replaceKnowledge(physicalFiles)
  assert(!content.realContentPaths.has('06-空间配置') && !isSortableNode(virtualDirectory), '本地替换资料后应同步真实路径状态')
  const legacyOrder = serializeNavigationOrder({ version: 1, order: { '': ['06-空间配置', '07-真实目录'] } })
  content.replaceKnowledge({ ...physicalFiles, '06-空间配置/真实资料.md': '## 真实资料', '99-新资料/说明.md': '## 新资料' }, [], undefined, legacyOrder)
  assert.deepEqual(content.navigation.map(navigationPath), ['07-真实目录', '01-资料', '05-普通目录', '99-新资料', '06-空间配置'], '空间配置始终位于根目录末尾，旧排序与新增资料不得将其提前')
  assert(content.realContentPaths.has('06-空间配置') && !isSortableNode(content.navigation.at(-1)), '空间配置目录有真实文件时也不参与排序')
  content.replaceKnowledge(physicalFiles)
  assert(!content.realContentPaths.has('06-空间配置'), '重新读取后不能残留上一资料库的真实路径')
  content.replaceKnowledge(content.bundledFiles, content.bundledFolders, undefined, content.bundledNavigationRaw)

  // Numeric collation treats leading zeroes as equal. Equivalent Unicode
  // spellings also need a raw-path tie-breaker, never the input insertion order.
  const numericPaths = ['10-alpha.md', '2-Alpha.md', '2-alpha.md', '02-alpha.md', '2-É.md', '2-É.md']
  const expectedNumericPaths = ['02-alpha.md', '2-alpha.md', '2-Alpha.md', '2-É.md', '2-É.md', '10-alpha.md']
  for (const paths of [numericPaths, [...numericPaths].reverse(), [...numericPaths.slice(2), ...numericPaths.slice(0, 2)]]) {
    const files = Object.fromEntries(paths.map(path => [path, '## 数字排序']))
    assert.deepEqual(buildKnowledge(files).navigation.map(navigationPath), expectedNumericPaths, '数字 2 应先于 10，大小写保持自然排序，前导零与等价字形按原始路径确定顺序')
  }
  for (const folders of [['10-group', '2-group', '02-group'], ['02-group', '2-group', '10-group']]) {
    assert.deepEqual(buildKnowledge({}, folders).navigation.map(navigationPath), ['02-group', '2-group', '10-group'], '纯空目录也应使用数字自然排序和原始路径兜底')
  }
  for (const [language, source] of [['json', '{"role":"PM"}'], ['yaml', 'name: workspace-pm'], ['bash', 'echo "workspace"']]) {
    const sample = parseDocument('config.md', '```' + language + '\n' + source + '\n```')
    assert(renderDocument(sample, [sample]).includes('hljs-'), `${language} 配置示例应语法高亮`)
  }
  const mermaidDoc = parseDocument('diagram.md', '~~~mermaid\nerDiagram\n  ACCOUNT ||--o{ AUTH_METHOD : has\n  ACCOUNT {\n    string label "<script>alert(1)</script>"\n  }\n~~~\n\n```text\nordinary code\n```')
  const mermaidHtml = renderDocument(mermaidDoc, [mermaidDoc])
  assert(mermaidHtml.includes('data-mermaid-diagram'), 'mermaid 代码围栏应输出可渲染的图表容器')
  assert(mermaidHtml.includes('ACCOUNT ||--o{ AUTH_METHOD : has'), 'Mermaid 源码应保留作为失败降级')
  assert(!mermaidHtml.includes('<script>alert(1)</script>'), 'Mermaid 源码不能绕过 HTML 转义')
  assert.equal((mermaidHtml.match(/data-mermaid-diagram/g) || []).length, 1, '普通代码块不能被当作 Mermaid 图表')
  const mediaDoc = parseDocument('media.md', '![图片](./media/test.png "width=320")\n\n![视频](./media/test.webm "width=640 height=360")\n\n<script>alert(1)</script>')
  const mediaHtml = renderDocument(mediaDoc, [mediaDoc])
  assert(mediaHtml.includes('width:320px;'), '图片宽度应保留')
  assert(mediaHtml.includes('<video') && mediaHtml.includes('controls') && mediaHtml.includes('height:360px;'), '视频应带控制栏并保留尺寸')
  assert(!mediaHtml.includes('<script>'), '媒体语法不能开启原始 HTML 执行')
  const sized = parseDocument('invalid-size.md', '![图片](./media/test.png "width=1;position:fixed height=999999")')
  assert(!renderDocument(sized, [sized]).includes('position:fixed'), '媒体尺寸不能注入 CSS')
  assert(buildKnowledge({}, ['目录/空子目录']).navigation[0].children[0].children, '空目录也应进入文档树')
  console.log(`已验证 ${docs.length} 篇文档：唯一链接、目录层级、导航稳定排序、内部链接、中文标题与安全渲染。`)
} finally { await server.close() }
}

if (isCliEntrypoint(import.meta.url)) {
  main().catch(error => { console.error(error?.message || error); process.exitCode = 1 })
}
