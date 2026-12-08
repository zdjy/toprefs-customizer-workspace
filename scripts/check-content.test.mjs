import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { cp, mkdtemp, mkdir, readFile, rm, writeFile } from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import test from 'node:test'
import { fileURLToPath } from 'node:url'
import { checkWorkspaceContent } from './check-content.mjs'

const repoRoot = fileURLToPath(new URL('../', import.meta.url))
const silent = { log() {} }

async function withWorkspaceFixture(fn) {
  const root = await mkdtemp(path.join(os.tmpdir(), 'check-content-'))
  try {
    await mkdir(path.join(root, 'src/content/guides'), { recursive: true })
    await mkdir(path.join(root, 'public/brand'), { recursive: true })
    await mkdir(path.join(root, 'public/media/rd/demo'), { recursive: true })
    await mkdir(path.join(root, 'public/media/rd/empty-dir'), { recursive: true })
    await mkdir(path.join(root, 'public/media/docs'), { recursive: true })
    await writeFile(
      path.join(root, 'src/site.config.ts'),
      "export const site = { name: 'Demo', slogan: 's', label: 'w', logo: './brand/logo.svg', hero: './brand/hero.png' } as const\n",
    )
    await writeFile(path.join(root, 'public/brand/logo.svg'), '<svg xmlns="http://www.w3.org/2000/svg" width="16" height="16"></svg>\n')
    await writeFile(path.join(root, 'public/brand/hero.png'), 'png')
    await writeFile(path.join(root, 'public/media/ok.png'), 'png')
    await writeFile(path.join(root, 'public/media/rd/demo/index.html'), '<!doctype html><title>Demo</title>\n')
    await writeFile(path.join(root, 'public/media/docs/说明.pdf'), '%PDF-1.4\n')
    await writeFile(
      path.join(root, 'src/content/guides/01-intro.md'),
      [
        '---',
        'title: 入门说明',
        'slug: intro-doc',
        'lifecycle: current',
        'kind: guide',
        '---',
        '## 快速开始',
        '',
        '阅读 [架构规范](./02-spec.md#核心约束) 与 [路由跳转](#/spec-doc?heading=%E6%A0%B8%E5%BF%83%E7%BA%A6%E6%9D%9F) 及 [配置中心](#/workspace-settings)。',
        '',
        '离线页与附件：[交互架构图](./media/rd/demo/index.html)、[交互图锚点](./media/rd/demo/index.html#section)、[目录入口](./media/rd/demo/)、[中文附件](./media/docs/说明.pdf?download=1) 与 [原图](/media/ok.png)。',
        '',
        '![示意图](./media/ok.png "width=320")',
        '',
        '```markdown',
        '![代码块示例不校验物理文件](./media/not-a-real-file.png)',
        '[代码块死链示例](./missing-in-fence.md)',
        '```',
        '',
        '行内示例 `![inline](./media/missing-inline.png)` 与 `[inline](./missing-inline.md)` 同样忽略。',
        '',
      ].join('\n'),
    )
    await writeFile(
      path.join(root, 'src/content/guides/02-spec.md'),
      [
        '---',
        'title: 架构规范',
        'slug: spec-doc',
        'lifecycle: current',
        'kind: spec',
        '---',
        '## 核心约束',
        '',
        '见同篇 [核心约束](#核心约束) 与源码 [schema.sql](./schema.sql)。',
        '',
      ].join('\n'),
    )
    await writeFile(path.join(root, 'src/content/guides/schema.sql'), 'CREATE TABLE demo (id INT PRIMARY KEY);\n')
    await fn(root)
  } finally {
    await rm(root, { recursive: true, force: true })
  }
}

test('both full parser and headless fallback accept valid workspace content and current repo', async () => {
  await checkWorkspaceContent(repoRoot, { forceFallback: false, io: silent })
  await checkWorkspaceContent(repoRoot, { forceFallback: true, io: silent })
  await withWorkspaceFixture(async root => {
    const full = await checkWorkspaceContent(root, { forceFallback: false, io: silent })
    const fallback = await checkWorkspaceContent(root, { forceFallback: true, io: silent })
    assert.equal(full.fallback, false)
    assert.equal(fallback.fallback, true)
    assert.equal(full.count, fallback.count)
  })
})

test('both modes reject broken links, missing headings, duplicate slugs, missing media, missing brand assets and unsafe protocols', async () => {
  for (const forceFallback of [false, true]) {
    // 1. Duplicate slug
    await withWorkspaceFixture(async root => {
      await writeFile(path.join(root, 'src/content/guides/dup.md'), '---\nslug: intro-doc\n---\n## 重复\n')
      await assert.rejects(checkWorkspaceContent(root, { forceFallback, io: silent }), /slug 必须唯一/)
    })

    // 2. Broken relative markdown link
    await withWorkspaceFixture(async root => {
      await writeFile(path.join(root, 'src/content/guides/bad-link.md'), '---\nslug: bad-link\n---\n## 链接\n[缺失](./nope.md)\n')
      await assert.rejects(checkWorkspaceContent(root, { forceFallback, io: silent }), /存在未解析的内容链接/)
    })

    // 3. Broken #/slug route and missing heading anchor
    await withWorkspaceFixture(async root => {
      await writeFile(path.join(root, 'src/content/guides/bad-route.md'), '---\nslug: bad-route\n---\n## 路由\n[无此文档](#/ghost-slug)\n')
      await assert.rejects(checkWorkspaceContent(root, { forceFallback, io: silent }), /内部文档链接应存在/)
      await writeFile(path.join(root, 'src/content/guides/bad-route.md'), '---\nslug: bad-route\n---\n## 路由\n[无此标题](#/spec-doc?heading=missing-heading)\n')
      await assert.rejects(checkWorkspaceContent(root, { forceFallback, io: silent }), /目标标题应存在/)
    })

    // 4. Missing local media file outside code block
    await withWorkspaceFixture(async root => {
      await writeFile(path.join(root, 'src/content/guides/bad-media.md'), '---\nslug: bad-media\n---\n## 媒体\n![丢图](./media/missing.png)\n')
      await assert.rejects(checkWorkspaceContent(root, { forceFallback, io: silent }), /找不到本地媒体文件/)
    })

    // 5. Missing brand asset or remote brand URL in site.config.ts
    await withWorkspaceFixture(async root => {
      await writeFile(path.join(root, 'src/site.config.ts'), "export const site = { logo: 'https://evil.example/logo.png', hero: './brand/hero.png' }\n")
      await assert.rejects(checkWorkspaceContent(root, { forceFallback, io: silent }), /必须引用本地品牌素材/)
      await writeFile(path.join(root, 'src/site.config.ts'), "export const site = { logo: './brand/missing.svg', hero: './brand/hero.png' }\n")
      await assert.rejects(checkWorkspaceContent(root, { forceFallback, io: silent }), /找不到品牌文件/)
    })

    // 6. Unsafe javascript: scheme
    await withWorkspaceFixture(async root => {
      await writeFile(path.join(root, 'src/content/guides/xss.md'), '---\nslug: xss-doc\n---\n## 风险\n[点我](javascript:alert(1))\n')
      await assert.rejects(checkWorkspaceContent(root, { forceFallback, io: silent }), /禁止使用不安全的协议链接/)
    })

    // 7. Missing offline HTML pages, directory index, PDF attachments, missing source files, and parent traversal
    await withWorkspaceFixture(async root => {
      await writeFile(path.join(root, 'src/content/guides/bad-asset.md'), '---\nslug: bad-asset\n---\n## 附件\n[缺失交互图](./media/rd/missing/index.html)\n')
      await assert.rejects(checkWorkspaceContent(root, { forceFallback, io: silent }), /找不到本地附件或页面/)
      await writeFile(path.join(root, 'src/content/guides/bad-asset.md'), '---\nslug: bad-asset\n---\n## 附件\n[空目录入口](./media/rd/empty-dir/)\n')
      await assert.rejects(checkWorkspaceContent(root, { forceFallback, io: silent }), /找不到本地附件或页面/)
      await writeFile(path.join(root, 'src/content/guides/bad-asset.md'), '---\nslug: bad-asset\n---\n## 附件\n[缺失PDF](./media/docs/missing.pdf)\n')
      await assert.rejects(checkWorkspaceContent(root, { forceFallback, io: silent }), /找不到本地附件或页面/)
      await writeFile(path.join(root, 'src/content/guides/bad-asset.md'), '---\nslug: bad-asset\n---\n## 源码\n[缺失源码](./missing.sql)\n')
      await assert.rejects(checkWorkspaceContent(root, { forceFallback, io: silent }), /找不到本地附件或页面/)
      await writeFile(path.join(root, 'src/content/guides/bad-asset.md'), '---\nslug: bad-asset\n---\n## 越界\n[越界附件](../media/ok.png)\n')
      await assert.rejects(checkWorkspaceContent(root, { forceFallback, io: silent }), /找不到本地附件或页面/)
    })
  }
})

async function verifyZeroDepsSubprocesses(sourceRoot) {
  const isolated = await mkdtemp(path.join(os.tmpdir(), 'zero-deps-workspace-'))
  try {
    await mkdir(path.join(isolated, 'scripts'), { recursive: true })
    await mkdir(path.join(isolated, 'harness'), { recursive: true })
    await mkdir(path.join(isolated, 'src'), { recursive: true })
    for (const scriptName of ['check-content.mjs', 'cli-args.mjs', 'navigation-order.mjs', 'knowledge.mjs']) {
      await cp(path.join(repoRoot, 'scripts', scriptName), path.join(isolated, 'scripts', scriptName))
    }
    await cp(path.join(sourceRoot, 'src/site.config.ts'), path.join(isolated, 'src/site.config.ts'))
    await cp(path.join(sourceRoot, 'src/content'), path.join(isolated, 'src/content'), { recursive: true })
    await cp(path.join(sourceRoot, 'public'), path.join(isolated, 'public'), { recursive: true })
    // Generate fresh catalog from current src/content using full repo environment first
    const { syncKnowledgeCatalog } = await import('./knowledge.mjs')
    let { catalog } = await syncKnowledgeCatalog(isolated)

    let targetDoc = catalog.documents.find(doc => doc.meta?.lifecycle === 'current' && !doc.path.startsWith('src/content/08-提示词/'))
    if (!targetDoc) {
      await writeFile(
        path.join(isolated, 'src/content/00-zero-deps-probe.md'),
        [
          '---',
          'title: 零依赖探针文档',
          'slug: zero-deps-probe',
          'description: 验证无依赖运行环境的最小现行文档。',
          'date: "2026-12-08"',
          'status: 已确认',
          'lifecycle: current',
          'kind: guide',
          'owner: 测试维护者',
          'topic: 零依赖探针',
          'updated: "2026-12-08"',
          'tags: [探针]',
          '---',
          '## 说明',
          '',
          '最小现行文档正文。',
          '',
        ].join('\n'),
      )
      ;({ catalog } = await syncKnowledgeCatalog(isolated))
      targetDoc = catalog.documents.find(doc => doc.slug === 'zero-deps-probe')
    }
    assert(targetDoc, 'isolated workspace should contain at least one current document')

    const contentRun = spawnSync(process.execPath, ['scripts/check-content.mjs'], { cwd: isolated, encoding: 'utf8' })
    assert.equal(contentRun.status, 0, contentRun.stderr || contentRun.stdout)
    assert.match(contentRun.stdout, /免依赖快速模式/)

    const queryRun = spawnSync(process.execPath, ['scripts/knowledge.mjs', 'query', targetDoc.slug, '--json'], { cwd: isolated, encoding: 'utf8' })
    assert.equal(queryRun.status, 0, queryRun.stderr || queryRun.stdout)
    const parsed = JSON.parse(queryRun.stdout)
    assert(parsed.count >= 1)
    assert(parsed.documents.some(doc => doc.slug === targetDoc.slug))

    const checkRun = spawnSync(process.execPath, ['scripts/knowledge.mjs', 'check'], { cwd: isolated, encoding: 'utf8' })
    assert.equal(checkRun.status, 0, checkRun.stderr || checkRun.stdout)

    // Mutating a markdown file without node_modules must fail check:knowledge until knowledge:catalog refreshes it (also dependency-free)
    const targetFile = path.join(isolated, targetDoc.path)
    await writeFile(targetFile, (await readFile(targetFile, 'utf8')) + '\n补充一行未编目修改。\n')
    const driftedCheck = spawnSync(process.execPath, ['scripts/knowledge.mjs', 'check'], { cwd: isolated, encoding: 'utf8' })
    assert.notEqual(driftedCheck.status, 0)
    assert.match(driftedCheck.stderr, /knowledge:catalog/)

    const genRun = spawnSync(process.execPath, ['scripts/knowledge.mjs', 'generate'], { cwd: isolated, encoding: 'utf8' })
    assert.equal(genRun.status, 0, genRun.stderr || genRun.stdout)
    const recheckRun = spawnSync(process.execPath, ['scripts/knowledge.mjs', 'check'], { cwd: isolated, encoding: 'utf8' })
    assert.equal(recheckRun.status, 0, recheckRun.stderr || recheckRun.stdout)
    const contentRecheck = spawnSync(process.execPath, ['scripts/check-content.mjs'], { cwd: isolated, encoding: 'utf8' })
    assert.equal(contentRecheck.status, 0, contentRecheck.stderr || contentRecheck.stdout)

    const rootEqRun = spawnSync(process.execPath, ['scripts/check-content.mjs', `--root=${isolated}`], { cwd: repoRoot, encoding: 'utf8' })
    assert.equal(rootEqRun.status, 0, rootEqRun.stderr || rootEqRun.stdout)

    for (const badArgs of [['--root=/nonexistent-workspace-dir'], ['--dir', isolated], [isolated]]) {
      const badRun = spawnSync(process.execPath, ['scripts/check-content.mjs', ...badArgs], { cwd: repoRoot, encoding: 'utf8' })
      assert.notEqual(badRun.status, 0, `expected check-content to reject ${badArgs.join(' ')}`)
    }
  } finally {
    await rm(isolated, { recursive: true, force: true })
  }
}

test('check-content.mjs and knowledge.mjs run in a clean temp directory with zero node_modules', async () => {
  await verifyZeroDepsSubprocesses(repoRoot)

  // Also guard custom downstream content trees that rename/remove factory files and do not mention "MCP".
  const customRoot = await mkdtemp(path.join(os.tmpdir(), 'custom-zero-deps-'))
  try {
    await mkdir(path.join(customRoot, 'src/content/01-custom'), { recursive: true })
    await mkdir(path.join(customRoot, 'public/brand'), { recursive: true })
    await writeFile(
      path.join(customRoot, 'src/site.config.ts'),
      "export const site = { name: 'Custom', slogan: 's', label: 'w', logo: './brand/logo.svg', hero: './brand/hero.png' } as const\n",
    )
    await writeFile(path.join(customRoot, 'public/brand/logo.svg'), '<svg xmlns="http://www.w3.org/2000/svg" width="16" height="16"></svg>\n')
    await writeFile(path.join(customRoot, 'public/brand/hero.png'), 'png')
    await writeFile(
      path.join(customRoot, 'src/content/01-custom/01-overview.md'),
      [
        '---',
        'title: 定制空间总览',
        'slug: custom-overview',
        'description: 不含出厂文件名与特定词汇的自定义知识库。',
        'date: "2026-12-08"',
        'status: 已确认',
        'lifecycle: current',
        'kind: overview',
        'owner: 项目维护者',
        'topic: 空间总览',
        'updated: "2026-12-08"',
        'tags: [总览]',
        '---',
        '## 目录',
        '',
        '自定义正文。',
        '',
      ].join('\n'),
    )
    await verifyZeroDepsSubprocesses(customRoot)
  } finally {
    await rm(customRoot, { recursive: true, force: true })
  }
})
