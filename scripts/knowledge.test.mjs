import assert from 'node:assert/strict'
import { existsSync } from 'node:fs'
import { mkdtemp, mkdir, readFile, rm, writeFile } from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import test from 'node:test'
import { stringify } from 'yaml'
import { assertKnowledge, assertKnowledgeChange, inspectKnowledge, isKnowledgeDate } from './knowledge-schema.mjs'
import { fileURLToPath } from 'node:url'
import { createKnowledgeCatalog, lintKnowledge, queryKnowledge, readKnowledgeFiles, runKnowledgeCli, syncKnowledgeCatalog, KNOWLEDGE_CATALOG_PATH } from './knowledge.mjs'

const document = (slug, overrides = {}, body = '## 维护主题\n正文。\n') => `---\n${stringify({ title: '账号与角色', slug, description: '角色资格与权限的维护位置', date: '2026-09-19', status: '待评审', lifecycle: 'current', kind: 'spec', owner: 'PM', topic: slug, updated: '2026-09-21', tags: ['权限'], ...overrides })}---\n${body}`
const codes = files => inspectKnowledge(files).errors.map(issue => issue.code)

test('topic + kind identifies exactly one current authority regardless of review status', () => {
  const files = { 'a.md': document('a', { topic: 'identity' }), 'b.md': document('b', { topic: 'identity', status: '已确认' }) }
  assert(codes(files).includes('duplicate-authority'))
  files['b.md'] = document('b', { topic: 'identity', lifecycle: 'planned' })
  assertKnowledge(files)
  files['b.md'] = document('b', { topic: 'identity', kind: 'overview' })
  assertKnowledge(files)
  assertKnowledge({ ...files, 'schema.sql': 'CREATE TABLE account (id BIGINT PRIMARY KEY);' })
})

test('slug uniqueness is independent of folder or lifecycle', () => {
  assert(codes({ 'a.md': document('same'), 'archive/a.md': document('same', { lifecycle: 'archived', archived_reason: '历史快照' }) }).includes('duplicate-slug'))
})

test('archives require reasons; successors must exist and cannot form self or indirect cycles', () => {
  assert(codes({ 'old.md': document('old', { lifecycle: 'archived' }) }).includes('missing-archive-reason'))
  assert(codes({ 'old.md': document('old', { superseded_by: 'missing' }) }).includes('missing-successor'))
  assert(codes({ 'old.md': document('old', { superseded_by: 'old' }) }).includes('self-successor'))
  const cycle = { 'a.md': document('a', { superseded_by: 'b' }), 'b.md': document('b', { superseded_by: 'c' }), 'c.md': document('c', { superseded_by: 'a' }) }
  assert(codes(cycle).includes('successor-cycle'))
  assert(codes(Object.fromEntries(Object.entries(cycle).reverse())).includes('successor-cycle'))
  const valid = { 'old.md': document('old', { lifecycle: 'archived', archived_reason: '已合并', superseded_by: 'current' }), 'current.md': document('current') }
  assertKnowledge(valid)
})

test('dates are calendar dates, updated cannot precede creation, malformed metadata fails clearly', () => {
  for (const value of ['2026-02-29', '2026-02-30', '2026-13-01', '2026-00-01', '2026-9-1', 20260921, 'yesterday']) assert.equal(isKnowledgeDate(value), false)
  for (const value of ['2024-02-29', '2026-09-21']) assert.equal(isKnowledgeDate(value), true)
  assert(codes({ 'bad.md': document('bad', { updated: '2026-02-30' }) }).includes('invalid-updated'))
  assert(codes({ 'bad.md': document('bad', { updated: '2026-09-18' }) }).includes('updated-before-created'))
  assert(codes({ 'bad.md': '## no metadata' }).includes('frontmatter'))
  assert(codes({ 'bad.md': document('bad', { owner: '', topic: ' ', tags: '权限' }) }).includes('required-owner'))
  assert(codes({ 'bad.md': document('bad', { tags: [1] }) }).includes('invalid-tags'))
  assert(codes({ 'bad.md': '---\ntitle: first\ntitle: second\n---\n' }).includes('frontmatter'))
})

test('current titles remain stable; semantic patch warnings do not reject legitimate version descriptions', () => {
  for (const title of ['产品 V0.2', '产品修订', '最新需求', '最终版']) assert(codes({ 'a.md': document('a', { title }) }).includes('unstable-current-title'))
  assertKnowledge({ 'a.md': document('a', { title: '产品 V0.2 修订', lifecycle: 'archived', archived_reason: '评审记录' }) })
  const advisory = inspectKnowledge({ 'a.md': document('a', {}, '## V0.3 新增权限\n需要整合。') })
  assert.equal(advisory.errors.length, 0)
  assert.equal(advisory.warnings[0].code, 'possible-appended-patch')
  assert.equal(inspectKnowledge({ 'a.md': document('a', {}, '## 发布兼容性\nV0.3 开始支持权限查询；版本说明保留在变更记录。') }).warnings.length, 0)
})

test('catalog stays deterministic, retains extension metadata, and resolves relative, route and reference links', () => {
  const files = {
    '主题/a.md': document('a', { custom: { z: 1, a: ['扩展字段'] } }, '## 阅读入口\n[目标](../资料/b.md#目标) [路由](#/b) [网站](https://example.com) [附件](./media/x.png)\n\n[参考][other]\n\n[other]: ../资料/b.md\n'),
    '资料/b.md': document('b', {}, '## 目标\n内容。'),
  }
  const first = createKnowledgeCatalog(files)
  assert.equal(first.raw, createKnowledgeCatalog(Object.fromEntries(Object.entries(files).reverse())).raw)
  assert.equal(first.raw, createKnowledgeCatalog(files).raw)
  assert(!first.raw.includes('generated_at'))
  const a = first.catalog.documents.find(doc => doc.slug === 'a')
  assert.deepEqual(a.meta.custom, { a: ['扩展字段'], z: 1 })
  assert(a.links.some(link => link.slug === 'b' && link.path === 'src/content/资料/b.md' && link.heading === '目标'))
  assert(a.links.some(link => link.href === '#/b' && link.slug === 'b'))
  assert(a.links.some(link => decodeURIComponent(link.href) === '../资料/b.md' && link.slug === 'b'))
  assert(a.links.some(link => link.type === 'external' && link.href === 'https://example.com'))
  const changed = createKnowledgeCatalog({ ...files, '资料/b.md': document('b', {}, '## 目标\n仅正文改变。') })
  assert.notEqual(first.catalog.documents.find(doc => doc.slug === 'b').content_hash, changed.catalog.documents.find(doc => doc.slug === 'b').content_hash)
})

test('query defaults to current, searches body, and combines lifecycle, status and other filters', () => {
  const { documents } = assertKnowledge({
    'a.md': document('a', { status: '已确认' }, '## 售后\n退款归平台客服处理。'),
    'b.md': document('b', { lifecycle: 'planned' }, '## 售后\n规划退款。'),
    'c.md': document('c', { lifecycle: 'archived', archived_reason: '历史内容' }, '## 售后\n历史退款。'),
  })
  assert.deepEqual(queryKnowledge(documents, { terms: ['退款'] }).map(doc => doc.slug), ['a'])
  assert.equal(queryKnowledge(documents, { lifecycle: 'all', terms: ['退款'] }).length, 3)
  assert.deepEqual(queryKnowledge(documents, { lifecycle: 'all', status: '已确认', kind: 'spec', tag: '权限', owner: 'PM', topic: 'a' }).map(doc => doc.slug), ['a'])
  assert.equal(queryKnowledge(documents, { terms: ['退款', '不存在'] }).length, 0)
  assert.throws(() => queryKnowledge(documents, { lifecycle: 'latest' }), /未知 lifecycle/)
})

test('local edit validation tolerates unrelated legacy metadata but rejects new cross-document conflicts', () => {
  const files = { 'legacy.md': '## 旧文档\n暂无元数据', 'a.md': document('a'), 'z.md': document('z') }
  assertKnowledgeChange(files, 'a.md', document('a', { owner: 'QA' }))
  assert.throws(() => assertKnowledgeChange(files, 'a.md', document('a', { owner: '' })), /owner/)
  // The duplicate error is reported on z.md, not on the edited a.md.
  assert.throws(() => assertKnowledgeChange(files, 'a.md', document('a', { topic: 'z' })), /只能有一篇/)
  assert.throws(() => assertKnowledgeChange(files, 'a.md', document('z')), /slug.*重复/)
  const successor = { ...files, 'z.md': document('z', { superseded_by: 'a' }) }
  assert.throws(() => assertKnowledgeChange(successor, 'a.md', document('renamed')), /替代文档 slug 不存在/)
  assert.throws(() => assertKnowledgeChange(successor, 'a.md', document('a', { superseded_by: 'z' })), /循环/)
})

test('saving preserves established slugs even with no incoming links, while legacy documents can acquire a slug', () => {
  const files = { 'only.md': document('stable-link') }
  assert.throws(() => assertKnowledgeChange(files, 'only.md', document('renamed-link')), /请保留已有稳定 slug.*stable-link.*新建文档.*归档/)
  assertKnowledgeChange(files, 'only.md', document('stable-link', { title: '重新命名的主题', status: '已确认' }))
  assertKnowledgeChange({ 'legacy.md': '## 没有 frontmatter 的旧文档' }, 'legacy.md', document('new-stable-link'))
  assertKnowledgeChange({ 'legacy.md': '---\ntitle: 旧文档\n---\n## 缺少 slug\n' }, 'legacy.md', document('new-stable-link'))
  const replacement = { ...files, 'replacement.md': document('replacement') }
  assertKnowledgeChange(replacement, 'only.md', document('stable-link', { lifecycle: 'archived', archived_reason: '主题已拆分', superseded_by: 'replacement' }))
})

test('check is read-only and rejects missing, stale and body-only drift; generate repairs derived catalog', async () => {
  const root = await mkdtemp(path.join(os.tmpdir(), 'knowledge-governance-'))
  try {
    await mkdir(path.join(root, 'src/content'), { recursive: true })
    await writeFile(path.join(root, 'src/content/a.md'), document('a'))
    await assert.rejects(syncKnowledgeCatalog(root, { check: true }), /缺失或已过期/)
    await syncKnowledgeCatalog(root)
    const before = await readFile(path.join(root, KNOWLEDGE_CATALOG_PATH), 'utf8')
    await syncKnowledgeCatalog(root, { check: true })
    await writeFile(path.join(root, 'src/content/a.md'), document('a', {}, '## 修改正文\n新的知识。'))
    await assert.rejects(syncKnowledgeCatalog(root, { check: true }), /缺失或已过期/)
    assert.equal(await readFile(path.join(root, KNOWLEDGE_CATALOG_PATH), 'utf8'), before)
    await syncKnowledgeCatalog(root)
    await syncKnowledgeCatalog(root, { check: true })
    const output = [], errors = [], io = { log: value => output.push(value), error: value => errors.push(value) }
    await runKnowledgeCli(['query', '新的知识', '--root', root, '--json'], io)
    assert.equal(JSON.parse(output[0]).documents[0].slug, 'a')
    assert.equal(errors.length, 0)
    await assert.rejects(runKnowledgeCli(['query', '--status'], io), /需要参数/)
    await assert.rejects(runKnowledgeCli(['query', '--unknown'], io), /不支持的参数/)
    await assert.rejects(runKnowledgeCli(['query', '-j', '新的知识'], io), /不支持的参数：-j/)
    await runKnowledgeCli(['query', '--', '新的知识'], { log: () => {}, error: () => {} })
  } finally { await rm(root, { recursive: true, force: true }) }
})

test('tech-space current overview/spec/guide must open with an impact summary', () => {
  const tech = '03-技术空间/01-架构设计/01-方案.md'
  assert(codes({ [tech]: document('arch-guide', { kind: 'guide' }, '## 架构方案\n正文。\n') }).includes('missing-impact-summary'))
  assertKnowledge({ [tech]: document('arch-guide', { kind: 'guide' }, '## 影响摘要\n调整登录链路，用户操作不变。\n\n## 架构方案\n正文。\n') })
  // record、template、非技术空间与 planned 文档不强制
  assertKnowledge({ '03-技术空间/04-Coding实战/log.md': document('build-log', { kind: 'record' }, '## 搭建记录\n正文。\n') })
  assertKnowledge({ '03-技术空间/05-经验与分享/tpl.md': document('retro-tpl', { kind: 'template' }, '## 复盘模板\n正文。\n') })
  assertKnowledge({ '01-产品空间/01-产品设计/prd.md': document('prd-home', { kind: 'spec' }, '## 需求\n正文。\n') })
  assertKnowledge({ '03-技术空间/01-架构设计/02-规划.md': document('arch-plan', { kind: 'guide', lifecycle: 'planned' }, '## 方案\n正文。\n') })
})

test('catalog fallback supports dependency-free query and fresh check while warning on unindexed files and rejecting drift', async () => {
  const root = await mkdtemp(path.join(os.tmpdir(), 'knowledge-fallback-'))
  try {
    await mkdir(path.join(root, 'src/content'), { recursive: true })
    await writeFile(path.join(root, 'src/content/a.md'), document('a', { title: '结算契约', tags: ['支付'] }, '## 对账入口\n支持按单号回查。\n'))
    await syncKnowledgeCatalog(root)

    // Fresh catalog passes check and query under forceCatalogFallback
    await syncKnowledgeCatalog(root, { check: true, forceCatalogFallback: true })
    const logs = [], errs = [], io = { log: v => logs.push(v), error: v => errs.push(v) }
    await runKnowledgeCli(['query', '按单号回查', '--root', root, '--json'], io, { forceCatalogFallback: true })
    assert.equal(JSON.parse(logs[0]).documents[0].slug, 'a')
    assert.equal(errs.length, 0)

    // Adding an unindexed file warns during query and fails strict check
    await writeFile(path.join(root, 'src/content/unindexed.md'), document('unindexed', { topic: 'other' }))
    logs.length = 0
    await runKnowledgeCli(['query', '对账入口', '--root', root, '--json'], io, { forceCatalogFallback: true })
    assert.equal(JSON.parse(logs[0]).documents[0].slug, 'a')
    assert(errs.some(msg => msg.includes('unindexed.md') && msg.includes('knowledge-catalog.json')))
    await assert.rejects(syncKnowledgeCatalog(root, { check: true, forceCatalogFallback: true }), /知识目录缺失或已过期/)
  } finally {
    await rm(root, { recursive: true, force: true })
  }
})


test('headless fallback produces byte-identical catalog on workspace content and enforces governance rules without deps', async () => {
  const repoRoot = fileURLToPath(new URL('../', import.meta.url))
  const realFiles = await readKnowledgeFiles(repoRoot)
  const full = createKnowledgeCatalog(realFiles, { forceHeadless: false })
  const headless = createKnowledgeCatalog(realFiles, { forceHeadless: true })
  assert.equal(headless.raw, full.raw)

  assert.throws(() => createKnowledgeCatalog({ 'a.md': document('a', { topic: 'same' }), 'b.md': document('b', { topic: 'same' }) }, { forceHeadless: true }), /同一 topic \+ kind 只能有一篇 current 文档/)
  assert.throws(() => createKnowledgeCatalog({ 'a.md': document('dup'), 'b.md': document('dup', { topic: 'other' }) }, { forceHeadless: true }), /slug dup 与 a\.md 重复/)
  assert.throws(() => createKnowledgeCatalog({ '03-技术空间/01-架构设计/x.md': document('x', { kind: 'spec' }, '## 方案\n正文。\n') }, { forceHeadless: true }), /第一个二级标题须为「影响摘要」/)
})

test('lintKnowledge detects orphan current docs, stale updates, stalled drafts and AI slop suspects while ignoring code/anti-examples/archives', async () => {
  const files = {
    '01-总览.md': document('overview-home', { kind: 'overview', status: '已确认', date: '2026-01-01', updated: '2026-11-01' }, '## 入口\n[活跃规则](02-规则.md) [空话文](05-套话文.md)\n避免写“赋能与闭环生态”这类套话。\n```md\n赋能 抓手 闭环生态\n```\n'),
    '02-规则.md': document('active-spec', { status: '已确认', date: '2026-01-01', updated: '2026-11-10' }, '## 规则\n正文。\n'),
    '03-孤儿过期草稿.md': document('orphan-stale-draft', { status: '待评审', date: '2026-01-01', updated: '2026-06-01' }, '## 草稿\n无人链接。\n'),
    '04-归档.md': document('archived-doc', { lifecycle: 'archived', archived_reason: '已废弃', date: '2026-01-01', updated: '2026-01-10' }, '## 旧入口\n[孤儿](03-孤儿过期草稿.md)\n赋能业务抓手，打造闭环生态。\n'),
    '05-套话文.md': document('slop-doc', { status: '已确认', date: '2026-11-01', updated: '2026-11-15' }, '## 背景\n本模块通过顶层设计赋能核心抓手，打造闭环生态并显著提升整体效率。\n'),
    '06-空间配置/01-配置页.md': document('config-page', { status: '使用指南', date: '2026-01-01', updated: '2026-11-10' }, '## 配置\n管理入口。\n'),
  }
  const { catalog, documents } = createKnowledgeCatalog(files)
  const report = lintKnowledge(catalog, { staleDays: 90, draftDays: 30, today: '2026-11-20', documents })
  assert.equal(report.scanned, 5)
  assert.deepEqual(report.counts, { total: 4, orphan: 1, stale: 1, stalledDraft: 1, aiSlop: 1, statusBlockMalformed: 0, openDisputed: 0, sourceFidelity: 0, unreferencedReference: 0, listedOnlyReference: 0, glossaryGap: 0, snapshotStale: 0 })
  assert.deepEqual(report.findings.map(item => [item.code, item.slug]), [
    ['orphan-current', 'orphan-stale-draft'],
    ['stale-current', 'orphan-stale-draft'],
    ['stalled-draft', 'orphan-stale-draft'],
    ['ai-slop-suspect', 'slop-doc'],
  ])

  const root = await mkdtemp(path.join(os.tmpdir(), 'knowledge-lint-'))
  try {
    await mkdir(path.join(root, 'src/content/06-空间配置'), { recursive: true })
    for (const [rel, raw] of Object.entries(files)) await writeFile(path.join(root, 'src/content', rel), raw)
    const logs = [], errs = [], io = { log: value => logs.push(value), error: value => errs.push(value) }
    await runKnowledgeCli(['lint', '--root', root, '--stale-days', '90', '--draft-days', '30', '--today', '2026-11-20', '--json'], io, { forceHeadless: true })
    const parsed = JSON.parse(logs[0])
    assert.deepEqual(parsed.counts, { total: 4, orphan: 1, stale: 1, stalledDraft: 1, aiSlop: 1, statusBlockMalformed: 0, openDisputed: 0, sourceFidelity: 0, unreferencedReference: 0, listedOnlyReference: 0, glossaryGap: 0, snapshotStale: 0 })
    assert.equal(errs.length, 0)
    await assert.rejects(runKnowledgeCli(['lint', '--stale-days', 'abc'], io), /非负整数/)
    await assert.rejects(runKnowledgeCli(['lint', '--today', '2026-02-30'], io), /YYYY-MM-DD/)
  } finally {
    await rm(root, { recursive: true, force: true })
  }
})

for (const forceHeadless of [false, true]) test(`lintKnowledge validates Disputed/Outdated blocks and spot-checks literals against linked reference sources (headless=${forceHeadless})`, () => {
  const nav = document('nav', { kind: 'overview', topic: 'nav' }, '## 入口\n[规则](rule.md) [价格](price.md) [源](source.md)\n')
  const rule = document('rule', { topic: 'rule' }, [
    '## 规则',
    '> **Disputed（2026-11-20）**：上限取 50 还是 100 未定；来源：评审会纪要；待确认人：PM',
    '> **Disputed（2026-11-20）**：重试次数取 2 还是 3 未定；来源：评审会纪要',
    '> **Outdated**：旧阈值作废',
    '> **Outdated（2026-11-01）**：被新阈值替代；来源：[价格](price.md)',
    '```md',
    '> **Disputed**：代码块里的示例不算',
    '```',
    '',
  ].join('\n'))
  const source = document('source', { lifecycle: 'reference', kind: 'record', topic: 'source' }, '## 原文\n上线日期 2026-10-07，峰值 42K QPS，可用性 99.9%，"每个账号每日最多生成五十条视频"。\n')
  const price = document('price', { topic: 'price' }, [
    '## 定价',
    '据[调研原文](source.md)，峰值 42K QPS，可用性 99.9%，2026-10-07 上线。',
    '据[调研原文](source.md)，峰值 42,000 QPS，于 2026-10-08 上线，"每个账号每日最多生成一百条视频"。',
    '本系统自行测得 12345 次调用，未引用来源，不检查。',
    '',
  ].join('\n'))
  const { catalog, documents } = createKnowledgeCatalog({ 'nav.md': nav, 'rule.md': rule, 'source.md': source, 'price.md': price }, { forceHeadless })
  const report = lintKnowledge(catalog, { today: '2026-11-20', documents })
  const pick = code => report.findings.filter(item => item.code === code)
  assert.deepEqual(pick('open-disputed').map(item => [item.slug, item.line]), [['rule', 2]])
  const malformed = pick('status-block-malformed')
  assert.equal(malformed.length, 2)
  assert.deepEqual(malformed.map(item => [item.line, item.block, item.missing]), [
    [3, 'Disputed', ['待确认人']],
    [4, 'Outdated', ['日期', '来源']],
  ])
  assert.match(malformed[0].message, /待确认人/)
  const fidelity = pick('source-fidelity-suspect')
  assert.equal(fidelity.length, 1)
  assert.equal(fidelity[0].line, 3)
  assert.deepEqual(fidelity[0].missing.sort(), ['42,000', '2026-10-08', '每个账号每日最多生成一百条视频'].sort())
  assert.equal(report.counts.openDisputed, 1)
  assert.equal(report.counts.statusBlockMalformed, 2)
  assert.equal(report.counts.sourceFidelity, 1)
})

for (const forceHeadless of [false, true]) test(`lintKnowledge checks full token boundaries for source fidelity numbers and dates while allowing substring quotes (headless=${forceHeadless})`, async () => {
  const nav = document('nav', { kind: 'overview', topic: 'nav' }, '## 入口\n[报告](report.md) [原文](raw.md)\n')
  const raw = document('raw', { lifecycle: 'reference', kind: 'record', topic: 'raw' }, [
    '## 原始数据',
    '于 2026-11-22 实测：峰值 142K QPS，预算 5000万（另有一项 6000 万），转化率 12.5%，系数 3.1415。',
    '原文承诺："每个账号每日最多生成五十条视频，超出按队列顺延"。',
    '',
  ].join('\n'))
  const reportDoc = document('report', { topic: 'report' }, [
    '## 结论',
    '据[原文](raw.md)，2026-11-22 测得约142K QPS，预算 5000万，系数 3.1415，"每个账号每日最多生成五十条视频"。',
    '据[原文](raw.md)，2026-11 测得 42K QPS，预算 5000 与 6000，转化率 2.5%，系数 3.14。',
    '',
  ].join('\n'))
  const { catalog, documents } = createKnowledgeCatalog({ 'nav.md': nav, 'raw.md': raw, 'report.md': reportDoc }, { forceHeadless })
  const report = lintKnowledge(catalog, { today: '2026-11-22', documents })
  const fidelity = report.findings.filter(item => item.code === 'source-fidelity-suspect')
  assert.equal(fidelity.length, 1)
  assert.equal(fidelity[0].line, 3)
  assert.deepEqual(fidelity[0].missing.sort(), ['2.5%', '2026-11', '3.14', '42K', '5000', '6000'].sort())
})

for (const forceHeadless of [false, true]) test(`lintKnowledge spot-checks source fidelity for Markdown reference-style links without flagging definitions or inline code (headless=${forceHeadless})`, () => {
  const nav = document('nav', { kind: 'overview', topic: 'nav' }, '## 入口\n[报告](report.md) [原文](调研原稿.md)\n')
  const raw = document('raw', { lifecycle: 'reference', kind: 'record', topic: 'raw' }, [
    '## 原始数据',
    '于 2026-11-22 实测：峰值 142K QPS，预算 5000万。',
    '',
  ].join('\n'))
  const reportDoc = document('report', { topic: 'report' }, [
    '## 结论',
    '据[原稿][来源]，峰值 142K QPS，预算 5000万。',
    '据[原稿][来源]，峰值 42K QPS。',
    '据[来源][]，2026-11 预算 5000。',
    '据[来源]，峰值 99K QPS。',
    '行内代码示例 `[原稿][来源]` 写 42K 不应触发检查。',
    '图片引用 ![架构图][来源] 写 42K 不应触发检查。',
    '',
    '[来源]: 调研原稿.md "2026-01-01 999K"',
    '',
  ].join('\n'))
  const { catalog, documents } = createKnowledgeCatalog({ 'nav.md': nav, '调研原稿.md': raw, 'report.md': reportDoc }, { forceHeadless })
  const report = lintKnowledge(catalog, { today: '2026-11-22', documents })
  const fidelity = report.findings.filter(item => item.code === 'source-fidelity-suspect')
  assert.deepEqual(
    fidelity.map(item => [item.line, item.missing.sort()]),
    [
      [3, ['42K']],
      [4, ['2026-11', '5000']],
      [5, ['99K']],
    ],
  )
})

for (const forceHeadless of [false, true]) test(`lintKnowledge reports undigested reference sources and glossary gap suspects without touching templates or code blocks (headless=${forceHeadless})`, async () => {
  const glossary = document('project-glossary', { kind: 'overview', topic: 'glossary' }, '## 术语\n| 术语 | 标识 |\n| --- | --- |\n| 任务 | `taskId` |\n')
  const nav = document('nav', { kind: 'overview', topic: 'nav' }, '## 入口\n[术语](glossary.md) [甲](a.md) [乙](b.md) [丙](c.md) [已消化](digested.md) [仅目录](listed.md)\n')
  const body = '## 正文\n调用 `renderJob` 时传 `taskId` 与 `output_path`。\n```sh\nrun `codeOnly`\n```\n'
  const files = {
    'glossary.md': glossary,
    'nav.md': nav,
    'a.md': document('a', { topic: 'a' }, body),
    'b.md': document('b', { topic: 'b' }, body),
    'c.md': document('c', { topic: 'c' }, body.replace('`output_path`', '输出目录') + '[已消化](digested.md)\n'),
    'digested.md': document('digested', { lifecycle: 'reference', kind: 'record', topic: 'digested' }, '## 原文\n已被引用。\n'),
    'listed.md': document('listed', { lifecycle: 'reference', kind: 'record' }),
    'planned.md': document('plan', { lifecycle: 'planned' }, '[草稿来源](other.md)'),
    'other.md': document('other', { lifecycle: 'reference', kind: 'record' }),
    'archived.md': document('old', { lifecycle: 'archived', archived_reason: '已有后继', superseded_by: 'a' }, '[旧引用](raw.md)'),
    'raw.md': document('raw', { lifecycle: 'reference', kind: 'record', topic: 'raw' }, '## 原文\n无人引用。\n'),
    'tpl.md': document('tpl', { lifecycle: 'reference', kind: 'template', topic: 'tpl' }, '## 模板\n供复制。\n'),
  }
  const { catalog, documents } = createKnowledgeCatalog(files, { forceHeadless })
  const report = lintKnowledge(catalog, { today: '2026-11-20', documents })
  const pick = code => report.findings.filter(item => item.code === code)
  assert.deepEqual(pick('unreferenced-reference').map(item => item.slug), ['raw'])
  assert.deepEqual(pick('listed-only-reference').map(item => item.slug).sort(), ['listed', 'other'])
  assert.deepEqual(report.referenceUsage.map(({ slug, status, citedBy }) => [slug, status, citedBy]), [
    ['digested', 'cited', ['c']], ['listed', 'listed-only', []], ['other', 'listed-only', []], ['raw', 'unlinked', []],
  ])
  const gaps = pick('glossary-gap-suspect')
  assert.deepEqual(gaps.map(item => item.term), ['renderJob'])
  assert.equal(gaps[0].path, 'src/content/glossary.md')
  assert.deepEqual(gaps[0].docs, ['src/content/a.md', 'src/content/b.md', 'src/content/c.md'])
  assert.deepEqual(lintKnowledge(catalog, { today: '2026-11-20', documents, glossaryMinDocs: 2 }).findings.filter(item => item.code === 'glossary-gap-suspect').map(item => item.term), ['renderJob', 'output_path'])
  assert.throws(() => lintKnowledge(catalog, { documents, glossaryMinDocs: 0 }), /正整数/)
  const withoutGlossary = createKnowledgeCatalog(Object.fromEntries(Object.entries(files).filter(([name]) => name !== 'glossary.md')), { forceHeadless })
  assert.equal(lintKnowledge(withoutGlossary.catalog, { today: '2026-11-20', documents: withoutGlossary.documents }).counts.glossaryGap, 0)
  await assert.rejects(runKnowledgeCli(['lint', '--glossary-min-docs', '0']), /正整数/)
})

for (const forceHeadless of [false, true]) test(`lintKnowledge flags query snapshots whose cited authorities changed later, and exempts them from undigested-reference (headless=${forceHeadless})`, () => {
  const nav = document('nav', { kind: 'overview', topic: 'nav', updated: '2026-11-01' }, '## 入口\n[规则](rule.md) [定价](price.md)\n')
  const rule = document('rule', { topic: 'rule', updated: '2026-11-15' }, '## 规则\n正文。\n')
  const price = document('price', { topic: 'price', updated: '2026-11-05' }, '## 定价\n正文。\n')
  const snapshot = (slug, updated, body) => document(slug, { lifecycle: 'reference', kind: 'record', topic: slug, tags: ['问答快照'], updated }, body)
  const files = {
    'nav.md': nav,
    'rule.md': rule,
    'price.md': price,
    'stale.md': snapshot('stale-snap', '2026-11-10', '## 回答\n依据 [规则](rule.md) 与 [定价](price.md)。\n'),
    'fresh.md': snapshot('fresh-snap', '2026-11-16', '## 回答\n依据 [规则](rule.md)。\n'),
    'plain.md': document('plain-ref', { lifecycle: 'reference', kind: 'record', topic: 'plain', updated: '2026-11-01' }, '## 原文\n[规则](rule.md)\n'),
  }
  const { catalog, documents } = createKnowledgeCatalog(files, { forceHeadless })
  const report = lintKnowledge(catalog, { today: '2026-11-20', documents })
  const pick = code => report.findings.filter(item => item.code === code)
  assert.deepEqual(pick('snapshot-source-stale').map(item => [item.slug, item.sources]), [['stale-snap', ['rule（updated=2026-11-15）']]])
  assert.equal(report.counts.snapshotStale, 1)
  assert.deepEqual(pick('unreferenced-reference').map(item => item.slug), ['plain-ref'])
})

for (const forceHeadless of [false, true]) test(`lintKnowledge flags query snapshots whose cited authorities were archived or superseded (headless=${forceHeadless})`, () => {
  const nav = document('nav', { kind: 'overview', topic: 'nav', updated: '2026-11-01' }, '## 入口\n[新规](new-rule.md)\n')
  const oldRule = document('old-rule', { lifecycle: 'archived', archived_reason: '已由新规替代', superseded_by: 'mid-rule', topic: 'rule-old', updated: '2026-11-01' }, '## 旧规\n正文。\n')
  const midRule = document('mid-rule', { lifecycle: 'archived', archived_reason: '再升级', superseded_by: 'new-rule', topic: 'rule-mid', updated: '2026-11-05' }, '## 过渡\n正文。\n')
  const newRule = document('new-rule', { topic: 'rule-new', updated: '2026-11-15' }, '## 新规\n正文。\n')
  const retired = document('retired', { lifecycle: 'archived', archived_reason: '已下线', topic: 'retired', updated: '2026-11-01' }, '## 下线\n正文。\n')
  const snapshot = (slug, updated, body) => document(slug, { lifecycle: 'reference', kind: 'record', topic: slug, tags: ['问答快照'], updated }, body)
  const files = {
    'nav.md': nav,
    'old-rule.md': oldRule,
    'mid-rule.md': midRule,
    'new-rule.md': newRule,
    'retired.md': retired,
    'snap-superseded.md': snapshot('snap-superseded', '2026-11-10', '## 回答\n依据 [旧规](old-rule.md)。\n'),
    'snap-retired.md': snapshot('snap-retired', '2026-11-10', '## 回答\n依据 [下线](retired.md)。\n'),
    'snap-fresh.md': snapshot('snap-fresh', '2026-11-16', '## 回答\n依据 [新规](new-rule.md)。\n'),
  }
  const { catalog, documents } = createKnowledgeCatalog(files, { forceHeadless })
  const report = lintKnowledge(catalog, { today: '2026-11-20', documents })
  const stale = report.findings.filter(item => item.code === 'snapshot-source-stale').map(item => [item.slug, item.sources])
  assert.deepEqual(stale, [
    ['snap-retired', ['retired（已归档）']],
    ['snap-superseded', ['old-rule（已归档，替代文档：new-rule）']],
  ])
  assert.equal(report.counts.snapshotStale, 2)
})

test('queryKnowledge falls back to CJK/mixed-script sub-terms only on zero exact hits and excludes 08-提示词 unless topic is specified', () => {
  const { documents } = assertKnowledge({
    'auth.md': document(
      'connection-and-authorization',
      { title: '连接与授权说明', topic: 'auth', description: '刷新后何时需要重新授权。' },
      '## 重新授权\n刷新知识站后本地服务需要重新授权，直接写盘需浏览器读写权限。\n',
    ),
    'editor.md': document(
      'local-editor',
      { title: '本地编辑与媒体', topic: 'editor', description: '在浏览器中保存冲突处理。' },
      '## 保存冲突\n本地编辑遇到保存冲突时保留草稿；普通退款流程不适用。\n',
    ),
    'api-web.md': document(
      'api-web-design',
      { title: 'api-web 接口层设计', topic: 'api-web', description: 'api-web 透传路由清单与职责边界。' },
      '## 路由\n负责透传路由分发，不负责退款。\n',
    ),
    'production.md': document(
      'production-api-contract',
      { title: 'production-api 后期服务契约', topic: 'production-api', description: 'Qwen3-TTS 配音与抽帧拼图服务。' },
      '## 能力\n支持 Qwen3 配音转写，以及防 413 紧凑拼图。\n',
    ),
    'db.md': document(
      'database-design',
      { title: '数据库设计', topic: 'database', description: 'cc__ 业务表结构与台账。' },
      '## 表结构\ncc__ 前缀用于业务域表结构。\n',
    ),
    '08-提示词/01-归档提示词.md': document(
      'prompt-archive-doc',
      { title: '旧版提示词合集', lifecycle: 'reference', kind: 'record', topic: 'prompt-archive', description: '提示词归档参考。' },
      '## 提示词\n这里记录提示词样例。\n',
    ),
  })

  // 1. 精确命中优先且排序/分数不变，多词与不存在词仍严格 0 篇
  const exactHits = queryKnowledge(documents, { terms: ['保存冲突'] })
  assert.deepEqual(exactHits.map(doc => [doc.slug, doc.score]), [['local-editor', 9]])
  assert.equal(queryKnowledge(documents, { terms: ['退款', '不存在'] }).length, 0)

  // 2. 纯中文连写与整句提问回退
  assert.equal(queryKnowledge(documents, { terms: ['刷新授权'] })[0]?.slug, 'connection-and-authorization')
  assert.equal(queryKnowledge(documents, { terms: ['本地编辑保存冲突'] })[0]?.slug, 'local-editor')
  assert.equal(queryKnowledge(documents, { terms: ['刷新知识站以后一定要重新授权吗'] })[0]?.slug, 'connection-and-authorization')

  // 3. 中英数粘连词回退 & 缺英文/数字段时严格 0 篇
  assert.equal(queryKnowledge(documents, { terms: ['api-web透传路由'] })[0]?.slug, 'api-web-design')
  assert.equal(queryKnowledge(documents, { terms: ['Qwen3配音'] })[0]?.slug, 'production-api-contract')
  assert.equal(queryKnowledge(documents, { terms: ['防413拼图'] })[0]?.slug, 'production-api-contract')
  assert.equal(queryKnowledge(documents, { terms: ['cc__表结构'] })[0]?.slug, 'database-design')
  assert.equal(queryKnowledge(documents, { terms: ['v999透传路由'] }).length, 0)

  // 4. 防噪音与纯虚词兜底
  assert.equal(queryKnowledge(documents, { terms: ['宇宙飞船登录'] }).length, 0)
  assert.equal(queryKnowledge(documents, { terms: ['区块链挖矿'] }).length, 0)
  assert.equal(queryKnowledge(documents, { terms: ['的了吗'] }).length, 0)

  // 5. 08-提示词/ 默认排除守卫（显式指定 --topic 时才放行）
  assert.equal(queryKnowledge(documents, { lifecycle: 'all', terms: ['提示词'] }).some(doc => doc.slug === 'prompt-archive-doc'), false)
  assert.equal(queryKnowledge(documents, { lifecycle: 'reference', terms: ['提示词'] }).some(doc => doc.slug === 'prompt-archive-doc'), false)
  assert.deepEqual(
    queryKnowledge(documents, { lifecycle: 'reference', topic: 'prompt-archive' }).map(doc => doc.slug),
    ['prompt-archive-doc'],
  )
})

test('queryKnowledge avoids letting a body-only exact match shadow a compound dedicated manual and works on real workspace corpus', async () => {
  const { documents } = assertKnowledge({
    'mvp.md': document(
      'mvp-scope',
      { title: 'MVP 范围', topic: '产品范围', description: '基础流程。' },
      '## 范围\n支持保存冲突提示与基础导出。\n',
    ),
    'editor.md': document(
      'local-editor',
      { title: '本地编辑与媒体', topic: '本地编辑', description: '在浏览器中维护文件。' },
      '## 保存与发布的区别\n文件已被外部修改时，会提示冲突并保留草稿；另见保存方式。\n',
    ),
  })

  const compoundHits = queryKnowledge(documents, { terms: ['保存冲突'] })
  assert.deepEqual(compoundHits.map(doc => doc.slug), ['local-editor', 'mvp-scope'])
  assert(compoundHits[0].score > compoundHits[1].score)

  const repoRoot = fileURLToPath(new URL('../', import.meta.url))
  const realDocs = createKnowledgeCatalog(await readKnowledgeFiles(repoRoot)).documents
  const realConflict = queryKnowledge(realDocs, { terms: ['保存冲突'] })
  if (!existsSync(path.join(repoRoot, '.template-version.json'))) {
    assert.equal(realConflict[0]?.slug, 'local-editor')
    assert.ok(realConflict.some(doc => doc.slug === 'mvp-scope'))
    assert.equal(queryKnowledge(realDocs, { terms: ['连接与授权'] })[0]?.slug, 'connection-and-authorization')
    const realLocalEdit = queryKnowledge(realDocs, { terms: ['本地编辑'] })
    assert.equal(realLocalEdit[0]?.slug, 'local-editor')
    assert.equal(realLocalEdit.length, 9)
    assert.equal(realLocalEdit.at(-1)?.slug, 'writing-guide')
  } else {
    assert.ok(Array.isArray(realConflict) && realDocs.length > 0)
  }
})

test('queryKnowledge recalls split-word confirmed rules alongside a same-name TODO stub while keeping missing IDs at zero hits and normalizing NFKC', () => {
  const todo = document('callback-retry-todo', { title: '回调重试次数', status: '待评审', topic: 'callback-todo', description: '待讨论项。' }, '## 待办\n待确定。\n')
  const policy = document('callback-policy', { title: '支付回调策略', status: '已确认', topic: 'callback-policy', description: '回调重试与幂等约定。' }, '## 重试次数上限\n只有上游幂等时，回调失败最多重试 4 次；永久错误只尝试 1 次。\n')
  const bodyOnlyRule = document('legacy-webhook-note', { title: '网关接入说明', status: '已确认', topic: 'webhook-note', description: '外部通知处理。' }, '## 异常处理\n下游回调遇到超时可重试，总尝试次数上限为 2。\n')
  const apiWeb = document('api-web-design', { title: 'api-web 接口层设计', topic: 'api-web', description: 'api-web 透传路由清单。' }, '## 路由\n负责透传路由分发。\n')

  const { documents } = assertKnowledge({
    'todo.md': todo,
    'policy.md': policy,
    'body-only-rule.md': bodyOnlyRule,
    'api-web.md': apiWeb,
  })

  const hits = queryKnowledge(documents, { terms: ['回调重试次数'] }).map(d => d.slug)
  assert.equal(hits[0], 'callback-policy')
  assert.ok(hits.includes('callback-retry-todo'))
  assert.ok(hits.includes('legacy-webhook-note'))

  const withoutPolicy = assertKnowledge({ 'todo.md': todo, 'body-only-rule.md': bodyOnlyRule }).documents
  const bodyHits = queryKnowledge(withoutPolicy, { terms: ['回调重试次数'] }).map(d => d.slug)
  assert.ok(bodyHits.includes('callback-retry-todo'))
  assert.ok(bodyHits.includes('legacy-webhook-note'))

  assert.equal(queryKnowledge(documents, { terms: ['回调重试次数', 'TASK-9999'] }).length, 0)
  assert.equal(queryKnowledge(documents, { terms: ['TASK-9999回调重试次数'] }).length, 0)
  assert.equal(queryKnowledge(documents, { terms: ['ＡＰＩ－ＷＥＢ透传路由'] })[0]?.slug, 'api-web-design')
})
