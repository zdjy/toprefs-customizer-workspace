import assert from 'node:assert/strict'
import { test } from 'node:test'
import { execFileSync, spawnSync } from 'node:child_process'
import { copyFile, lstat, mkdtemp, mkdir, readFile, realpath, rm, stat, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { checkPaths } from './workspace.mjs'
import { createSuite, isolateProjects, listSuites, removeSuite, validateSlug } from './worktree.mjs'

const git = (args, cwd) => execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@t', '-c', 'commit.gpgsign=false', ...args], { cwd, encoding: 'utf8' })

async function makeMultiRepoFixture(run) {
  const temp = await mkdtemp(path.join(tmpdir(), 'wt-suite-test-'))
  try {
    const space = path.join(temp, 'demo-workspace')
    const web = path.join(temp, 'demo-web')
    const api = path.join(temp, 'demo-api')
    await mkdir(path.join(space, 'code'), { recursive: true })
    await mkdir(path.join(space, '.agents/skills/workspace-rd'), { recursive: true })
    await mkdir(path.join(space, 'node_modules/fake-pkg'), { recursive: true })
    await writeFile(path.join(space, 'node_modules/fake-pkg/index.js'), 'export default 1\n')
    await writeFile(path.join(space, '.agents/skills/workspace-rd/SKILL.md'), '# RD\n')
    await writeFile(path.join(space, '.gitignore'), 'node_modules/\n/code/projects.local.json\n/.claude/skills\n/.claude/worktrees/\n')
    await writeFile(path.join(space, 'code/projects.example.json'), JSON.stringify({ version: 1, workspace: { name: 'Demo' }, roles: [], projects: [] }))
    git(['init', '-q'], space)
    git(['add', '.'], space)
    git(['commit', '-qm', 'init space'], space)

    await mkdir(path.join(web, 'node_modules/vue'), { recursive: true })
    await writeFile(path.join(web, 'node_modules/vue/index.js'), 'export default 2\n')
    await writeFile(path.join(web, '.gitignore'), 'node_modules/\n.env\n')
    await writeFile(path.join(web, '.env'), 'SECRET=1\n')
    await writeFile(path.join(web, 'AGENTS.md'), 'See ../demo-workspace/AGENTS.md\n')
    git(['init', '-q'], web)
    git(['add', '.gitignore', 'AGENTS.md'], web)
    git(['commit', '-qm', 'init web'], web)

    await mkdir(path.join(api, '.venv/lib'), { recursive: true })
    await mkdir(path.join(api, 'runtime'), { recursive: true })
    await writeFile(path.join(api, '.venv/lib/site.py'), '# py\n')
    await writeFile(path.join(api, 'runtime/session.json'), '{}')
    await writeFile(path.join(api, '.gitignore'), '.venv/\nruntime/\n')
    await writeFile(path.join(api, 'README.md'), '# API\n')
    git(['init', '-q'], api)
    git(['add', '.gitignore', 'README.md'], api)
    git(['commit', '-qm', 'init api'], api)

    await writeFile(path.join(space, 'code/projects.local.json'), JSON.stringify({
      version: 1,
      workspace: { name: 'Demo' },
      roles: ['RD', 'FE'],
      projects: [
        { id: 'web', name: 'Web', path: '../demo-web' },
        { id: 'api', name: 'API', path: '../demo-api' },
      ],
    }))
    await run({ temp, space, web, api })
  } finally { await rm(temp, { recursive: true, force: true }) }
}

test('validateSlug rejects traversal, flags and uppercase', () => {
  assert.equal(validateSlug('export-modal-2'), 'export-modal-2')
  for (const bad of ['', '../escape', '-flag', 'UpperCase', 'a/b', 'a b']) {
    assert.throws(() => validateSlug(bad))
  }
})

test('createSuite pairs workspace + selected business worktrees, links deps, skips secrets, and removeSuite guards dirty state', () => makeMultiRepoFixture(async ({ space, web, api }) => {
  const logs = []
  const suite = await createSuite('export-modal', { projects: 'web' }, space, { log: line => logs.push(line) })
  assert.equal(suite.projects.length, 1)
  assert.equal(suite.projects[0].id, 'web')
  assert.match(logs.join('\n'), /\.env/)
  // Workspace and web worktrees sit side-by-side so ../demo-workspace/AGENTS.md resolves naturally
  assert.equal(path.dirname(suite.workspaceWorktree), path.dirname(suite.projects[0].worktreePath))
  assert.equal((await lstat(path.join(suite.workspaceWorktree, 'node_modules'))).isSymbolicLink(), true)
  assert.equal((await lstat(path.join(suite.projects[0].worktreePath, 'node_modules'))).isSymbolicLink(), true)
  await assert.rejects(stat(path.join(suite.projects[0].worktreePath, '.env')))
  const wtConfig = JSON.parse(await readFile(path.join(suite.workspaceWorktree, 'code/projects.local.json'), 'utf8'))
  await checkPaths(wtConfig, suite.workspaceWorktree)
  assert.equal(wtConfig.projects.find(p => p.id === 'web').path, suite.projects[0].worktreePath)
  assert.equal(wtConfig.projects.find(p => p.id === 'api').path, await realpath(api))
  const wtClaude = JSON.parse(await readFile(path.join(suite.workspaceWorktree, '.claude/settings.local.json'), 'utf8'))
  assert.deepEqual(wtClaude.permissions.additionalDirectories, [suite.projects[0].worktreePath, await realpath(api)])
  const wtCodex = await readFile(path.join(suite.workspaceWorktree, '.codex/config.toml'), 'utf8')
  assert.ok(wtCodex.includes(JSON.stringify(suite.projects[0].worktreePath)))
  const wtCodeWs = JSON.parse(await readFile(path.join(suite.workspaceWorktree, 'workspace.code-workspace'), 'utf8'))
  assert.equal(wtCodeWs.folders[0].path, '.')
  assert.equal(wtCodeWs.folders[1].path, suite.projects[0].worktreePath)

  // Dirty business worktree blocks removal
  await writeFile(path.join(suite.projects[0].worktreePath, 'dirty.txt'), 'wip\n')
  const listed = await listSuites(space, { log: () => {} })
  assert.equal(listed[0].statuses.find(s => s.label === 'web').dirty, 1)
  await assert.rejects(removeSuite('export-modal', space, { log: () => {} }), /未提交改动/)

  // Once clean, removeSuite tears down worktrees while preserving main node_modules
  await rm(path.join(suite.projects[0].worktreePath, 'dirty.txt'))
  await removeSuite('export-modal', space, { log: () => {} })
  await assert.rejects(stat(suite.workspaceWorktree))
  await assert.rejects(stat(suite.projects[0].worktreePath))
  assert.equal(await readFile(path.join(web, 'node_modules/vue/index.js'), 'utf8'), 'export default 2\n')
  assert.equal(await readFile(path.join(space, 'node_modules/fake-pkg/index.js'), 'utf8'), 'export default 1\n')
}))

test('isolateProjects in main workspace creates in-repo worktrees on clean mainline without mutating main config', () => makeMultiRepoFixture(async ({ space, web }) => {
  await assert.rejects(isolateProjects(null, {}, space, { log: () => {} }), /指定任务标识/)

  // Simulate another developer/session leaving web on a half-finished feature branch + untracked file
  const mainBranch = git(['symbolic-ref', '--short', 'HEAD'], web).trim()
  git(['checkout', '-q', '-b', 'feat/dirty-wip'], web)
  await writeFile(path.join(web, 'half-baked.js'), 'export const broken = true\n')
  git(['add', 'half-baked.js'], web)
  git(['commit', '-qm', 'wip commit on feature branch'], web)
  await writeFile(path.join(web, 'uncommitted.txt'), 'draft\n')

  const logs = []
  const isolated = await isolateProjects('hotfix-auth', { projects: 'web' }, space, { log: line => logs.push(line) })
  assert.equal(isolated.slug, 'hotfix-auth')
  assert.equal(isolated.workspaceWorktree, null)
  assert.equal(isolated.projects.length, 1)

  const webReal = await realpath(web)
  const wtPath = isolated.projects[0].worktreePath
  // Placed inside already-authorized <web>/.worktrees/<slug>
  assert.equal(wtPath, path.join(webReal, '.worktrees', 'hotfix-auth'))
  assert.equal(isolated.projects[0].baseRef, mainBranch)
  assert.match(logs.join('\n'), /无需重开/)

  // Must branch from clean mainline, NOT inherit feat/dirty-wip commit
  await assert.rejects(stat(path.join(wtPath, 'half-baked.js')), { code: 'ENOENT' })
  assert.equal((await lstat(path.join(wtPath, 'node_modules'))).isSymbolicLink(), true)

  // Parent repo git status ignores .worktrees/ (only shows uncommitted.txt), and main workspace config is untouched
  const parentStatus = git(['status', '--porcelain'], web).trim()
  assert.equal(parentStatus, '?? uncommitted.txt')
  assert.equal(git(['status', '--porcelain'], space).trim(), '')
  const mainSaved = JSON.parse(await readFile(path.join(space, 'code/projects.local.json'), 'utf8'))
  assert.equal(mainSaved.projects.find(p => p.id === 'web').path, '../demo-web')

  const listed = await listSuites(space, { log: () => {} })
  assert.equal(listed.length, 1)
  assert.equal(listed[0].slug, 'hotfix-auth')

  await removeSuite('hotfix-auth', space, { log: () => {} })
  await assert.rejects(stat(wtPath), { code: 'ENOENT' })
  await assert.rejects(stat(path.join(webReal, '.worktrees')), { code: 'ENOENT' })
  assert.equal(await readFile(path.join(web, 'node_modules/vue/index.js'), 'utf8'), 'export default 2\n')
}))

test('isolateProjects prefers remote mainline (origin/<defaultBranch>) and supports --base override', () => makeMultiRepoFixture(async ({ temp, space, api }) => {
  const bareRemote = path.join(temp, 'api-origin.git')
  git(['init', '-q', '--bare', bareRemote], temp)
  const mainBranch = git(['symbolic-ref', '--short', 'HEAD'], api).trim()
  git(['remote', 'add', 'origin', bareRemote], api)
  git(['push', '-q', '-u', 'origin', mainBranch], api)

  // Advance origin/<mainBranch> via a temporary clone while local api sits on an old dirty branch
  const peerClone = path.join(temp, 'api-peer')
  git(['clone', '-q', bareRemote, peerClone], temp)
  await writeFile(path.join(peerClone, 'remote-latest.py'), 'V = 2\n')
  git(['add', 'remote-latest.py'], peerClone)
  git(['commit', '-qm', 'upstream release'], peerClone)
  git(['push', '-q', 'origin', mainBranch], peerClone)

  git(['fetch', '-q', 'origin'], api)
  git(['checkout', '-q', '-b', 'feat/old-local'], api)
  await writeFile(path.join(api, 'local-only.py'), 'WIP = 1\n')
  git(['add', 'local-only.py'], api)
  git(['commit', '-qm', 'local wip'], api)

  const suite = await isolateProjects('sync-upstream', { projects: 'api' }, space, { log: () => {} })
  const wtPath = suite.projects[0].worktreePath
  assert.equal(suite.projects[0].baseRef, `origin/${mainBranch}`)
  assert.equal(await readFile(path.join(wtPath, 'remote-latest.py'), 'utf8'), 'V = 2\n')
  await assert.rejects(stat(path.join(wtPath, 'local-only.py')), { code: 'ENOENT' })
  await removeSuite('sync-upstream', space, { log: () => {} })

  // Explicit --base override also works and rejects unknown refs
  await assert.rejects(isolateProjects('bad-base', { projects: 'api', base: 'nonexistent-ref' }, space, { log: () => {} }), /无法在仓库中解析/)
  const customSuite = await isolateProjects('from-old', { projects: 'api', base: 'feat/old-local' }, space, { log: () => {} })
  assert.equal(await readFile(path.join(customSuite.projects[0].worktreePath, 'local-only.py'), 'utf8'), 'WIP = 1\n')
  await removeSuite('from-old', space, { log: () => {} })
}))

test('isolateProjects also works inside externally-created worktrees (Codex / Claude -w / Cursor)', () => makeMultiRepoFixture(async ({ temp, space, web, api }) => {
  const externalWt = path.join(temp, 'external-host-wt/demo-workspace')
  await mkdir(path.dirname(externalWt), { recursive: true })
  git(['worktree', 'add', '-q', '-b', 'fix-api-bug', externalWt], space)
  const logs = []
  const isolated = await isolateProjects(null, { projects: 'api' }, externalWt, { log: line => logs.push(line) })
  assert.equal(isolated.slug, 'fix-api-bug')
  assert.equal(isolated.workspaceWorktree, null)
  assert.equal(isolated.projects.length, 1)
  const apiWt = isolated.projects[0].worktreePath
  assert.equal(apiWt, path.join(await realpath(api), '.worktrees', 'fix-api-bug'))
  assert.equal((await lstat(path.join(apiWt, '.venv'))).isSymbolicLink(), true)
  await assert.rejects(stat(path.join(apiWt, 'runtime')))
  assert.match(logs.join('\n'), /runtime/)
  const saved = JSON.parse(await readFile(path.join(externalWt, 'code/projects.local.json'), 'utf8'))
  assert.equal(saved.projects.find(p => p.id === 'api').path, apiWt)
  assert.equal(saved.projects.find(p => p.id === 'web').path, await realpath(web))
  const isoClaude = JSON.parse(await readFile(path.join(externalWt, '.claude/settings.local.json'), 'utf8'))
  assert.deepEqual(isoClaude.permissions.additionalDirectories, [ await realpath(web), apiWt ])
  // Main workspace projects.local.json remains untouched
  const mainSaved = JSON.parse(await readFile(path.join(space, 'code/projects.local.json'), 'utf8'))
  assert.equal(mainSaved.projects.find(p => p.id === 'api').path, '../demo-api')
  await removeSuite('fix-api-bug', space, { log: () => {} })
  assert.equal(await readFile(path.join(api, '.venv/lib/site.py'), 'utf8'), '# py\n')
}))

test('listSuites classifies clean worktrees by merge status (unmerged vs removable) and dirty state', () => makeMultiRepoFixture(async ({ space, web }) => {
  const mainBranch = git(['symbolic-ref', '--short', 'HEAD'], web).trim()
  const isolated = await isolateProjects('merge-check', { projects: 'web' }, space, { log: () => {} })
  const wtPath = isolated.projects[0].worktreePath

  // 1. New commit in worktree (clean working tree, not yet merged into mainline) -> unmerged
  await writeFile(path.join(wtPath, 'feature.js'), 'export const ok = true\n')
  git(['add', 'feature.js'], wtPath)
  git(['commit', '-qm', 'add feature'], wtPath)

  const logsUnmerged = []
  const listUnmerged = await listSuites(space, { log: line => logsUnmerged.push(line) })
  const stUnmerged = listUnmerged[0].statuses.find(s => s.label === 'web')
  assert.equal(stUnmerged.bucket, 'unmerged')
  assert.equal(stUnmerged.ahead, 1)
  assert.equal(stUnmerged.merged, false)
  assert.equal(stUnmerged.compareRef, mainBranch)
  assert.match(logsUnmerged.join('\n'), /1 个未合提交/)

  // 2. Uncommitted change alongside unmerged commit -> dirty (still reports ahead count)
  await writeFile(path.join(wtPath, 'draft.txt'), 'wip\n')
  const logsDirty = []
  const listDirty = await listSuites(space, { log: line => logsDirty.push(line) })
  const stDirty = listDirty[0].statuses.find(s => s.label === 'web')
  assert.equal(stDirty.bucket, 'dirty')
  assert.equal(stDirty.dirty, 1)
  assert.equal(stDirty.ahead, 1)
  assert.match(logsDirty.join('\n'), /1 处未提交改动.*1 个未合提交/)

  // 3. Clean working tree and merge branch into mainline -> removable
  await rm(path.join(wtPath, 'draft.txt'))
  git(['merge', '--ff-only', 'wt/merge-check'], web)
  const logsMerged = []
  const listMerged = await listSuites(space, { log: line => logsMerged.push(line) })
  const stMerged = listMerged[0].statuses.find(s => s.label === 'web')
  assert.equal(stMerged.bucket, 'removable')
  assert.equal(stMerged.ahead, 0)
  assert.equal(stMerged.merged, true)
  assert.match(logsMerged.join('\n'), /已合入.*可回收/)

  await removeSuite('merge-check', space, { log: () => {} })
}))

test('worktree CLI rejects unknown flags and empty --projects before creating worktrees', () => makeMultiRepoFixture(async ({ space, web }) => {
  await mkdir(path.join(space, 'scripts'), { recursive: true })
  await mkdir(path.join(space, 'harness'), { recursive: true })
  for (const file of ['scripts/worktree.mjs', 'scripts/workspace.mjs', 'scripts/cli-args.mjs', 'harness/config.mjs', 'harness/roles.json']) {
    await copyFile(new URL(`../${file}`, import.meta.url), path.join(space, file))
  }
  const cli = path.join(space, 'scripts/worktree.mjs')
  for (const args of [
    ['create', 'demo', '--dry-run'],
    ['isolate', 'demo', '--projects='],
    ['isolate', 'demo', '--project', 'web'],
    ['list', '--json'],
    ['remove', 'demo', '--dry-run'],
  ]) {
    const res = spawnSync(process.execPath, [cli, ...args], { cwd: space, encoding: 'utf8' })
    assert.notEqual(res.status, 0, `expected failure for ${args.join(' ')}`)
    assert.match(res.stderr, /不支持|需要参数值/)
  }
  const helpRes = spawnSync(process.execPath, [cli, '--help'], { cwd: space, encoding: 'utf8' })
  assert.equal(helpRes.status, 0, helpRes.stderr)
  assert.equal((await listSuites(space, { log: () => {} })).length, 0)
  assert.equal(git(['branch', '--list', 'wt/demo'], web).trim(), '')
}))
