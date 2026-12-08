import assert from 'node:assert/strict'
import { test } from 'node:test'
import { execFileSync, spawnSync } from 'node:child_process'
import { existsSync } from 'node:fs'
import { chmod, copyFile, mkdtemp, mkdir, writeFile, readFile, realpath, rm, stat, symlink } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { utimes } from 'node:fs/promises'
import { PUSH_GUARD_SCRIPT, startCommand, archiveTaskCommand, validateConfig, validateSharedExampleConfig, buildSharedExampleConfig, syncLocalMetadataFromExample, resolveProjectPath, checkPaths, checkVerifySkills, initConfig, selectRole, cloneProjects, loadInheritedConfig, syncClaudeLocalSettings, syncCodexLocalConfig, syncCodeWorkspaceFile, renderAgentsProjectsBlock, syncAgentsProjectsBlock, checkAgentsProjectsBlock, validateMcpConfig, checkMcpConfig, sanitizeGitRemoteUrl, discoverProjects, discoverPersonalSkills, addProject, ensureChildAgentEntry, CHILD_PARENTS_BEGIN, CHILD_PARENTS_END, installGitHooks, PROJECTS_GROUP_THRESHOLD, buildAgentsProjectsGroupFiles, parseShortcutMarker, scanShortcutDebt, debtCommand } from './workspace.mjs'
const config = projects => ({ version: 1, workspace: { name: 'Test' }, role: 'PM', projects })
async function fixture(run) {
  const temp = await mkdtemp(path.join(tmpdir(), 'workspace-test-'))
  try {
    await mkdir(path.join(temp, 'space/code'), { recursive: true })
    await mkdir(path.join(temp, 'business'))
    await run(temp, path.join(temp, 'space'))
  } finally { await rm(temp, { recursive: true, force: true }) }
}
test('empty project list supports design-only workspace', () => {
  assert.equal(validateConfig(config([])).projects.length, 0)
  assert.throws(() => validateConfig({ ...config([]), role: 'UNKNOWN' }), /role/)
})
test('reject malformed config, blank fields, duplicate IDs and unknown commands', () => {
  for (const invalid of [null, [], {}, {...config([]),version:2}, {...config([]),workspace:{name:' '}}, {...config([]),command:'run'}, config([{id:'web',name:' ',path:'../web'}]), config([{id:'Web',name:'Web',path:'../web'}]), config([{id:'web',name:'Web',path:'../web'},{id:'web',name:'Other',path:'../other'}])]) {
    assert.throws(() => validateConfig(invalid))
  }
})
test('relative and home paths resolve independently of command cwd', () => {
  assert.equal(resolveProjectPath('../business','/tmp/space','/tmp/user'),'/tmp/business')
  assert.equal(resolveProjectPath('~/business','/tmp/space','/tmp/user'),'/tmp/user/business')
})
test('init never overwrites personal paths or selected role', async () => fixture(async (_temp,root) => {
  await writeFile(path.join(root,'code/projects.example.json'), JSON.stringify(config([])))
  assert.equal(await initConfig(root), true)
  const personal = JSON.stringify(config([{id:'web',name:'Web',path:'../business'}]))
  await writeFile(path.join(root,'code/projects.local.json'), personal)
  assert.equal(await initConfig(root), false)
  assert.equal(await readFile(path.join(root,'code/projects.local.json'),'utf8'), personal)
}))
test('accept external project, reject missing directory and regular file', async () => fixture(async (temp,root) => {
  await checkPaths(config([{id:'web',name:'Web',path:'../business'}]),root)
  await assert.rejects(checkPaths(config([{id:'web',name:'Web',path:'../missing'}]),root),/路径/)
  await writeFile(path.join(temp,'file'),'text')
  await assert.rejects(checkPaths(config([{id:'web',name:'Web',path:'../file'}]),root),/路径/)
}))
test('reject workspace and nested source references', async () => fixture(async (_temp,root) => {
  for (const target of ['.', 'code']) {
    await assert.rejects(checkPaths(config([{id:'web',name:'Web',path:target}]),root),/workspace 内部/)
  }
}))
test('canonical paths prevent symlink escape and duplicate references', async () => fixture(async (temp,root) => {
  await symlink(root, path.join(temp,'alias-space'),'dir')
  await assert.rejects(checkPaths(config([{id:'web',name:'Web',path:'../alias-space'}]),root),/workspace 内部/)
  await symlink(path.join(temp,'business'),path.join(temp,'alias-business'),'dir')
  await assert.rejects(checkPaths(config([{id:'web',name:'Web',path:'../business'},{id:'api',name:'API',path:'../alias-business'}]),root),/同一目录/)
}))

test('role selection preserves project references and rejects unknown role without writes', async () => fixture(async (_temp,root) => {
  const initial = config([{id:'web',name:'Web',path:'../business'}])
  await writeFile(path.join(root,'code/projects.example.json'), JSON.stringify(initial))
  await selectRole('fe',root)
  const configPath = path.join(root,'code/projects.local.json')
  const saved = JSON.parse(await readFile(configPath,'utf8'))
  assert.deepEqual(saved.roles,['FE']); assert.equal(saved.role,undefined)
  assert.deepEqual(saved.projects,initial.projects)
  const before = await readFile(configPath,'utf8')
  await assert.rejects(selectRole('unknown',root))
  assert.equal(await readFile(configPath,'utf8'),before)
}))

test('multiple roles persist together and legacy single role normalizes', async () => fixture(async (_temp,root) => {
  await writeFile(path.join(root,'code/projects.example.json'),JSON.stringify(config([])))
  await selectRole(['pm','qa'],root)
  const saved=JSON.parse(await readFile(path.join(root,'code/projects.local.json'),'utf8'))
  assert.deepEqual(saved.roles,['PM','QA'])
  assert.deepEqual(validateConfig(config([])).roles,['PM'])
  assert.throws(()=>validateConfig({...config([]),roles:['PM','QA']}))
  const multi={...config([]),role:undefined,roles:['PM','QA']}
  assert.deepEqual(validateConfig(multi).roles,['PM','QA'])
  assert.throws(()=>validateConfig({...multi,roles:['QA','QA']}))
  assert.throws(()=>validateConfig({...multi,roles:null}))
}))

test('start reports pull failure, pending changes and selected roles', async () => fixture(async (_temp, root) => {
  const git = args => execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@t', '-c', 'commit.gpgsign=false', ...args], { cwd: root, encoding: 'utf8' })
  git(['init', '-q'])
  await mkdir(path.join(root, 'code'), { recursive: true })
  await writeFile(path.join(root, 'README.md'), '# Space\n')
  git(['add', '.'])
  git(['commit', '-qm', 'init'])
  await writeFile(path.join(root, 'draft.md'), '未提交\n')
  await writeFile(path.join(root, 'code/projects.local.json'), JSON.stringify({ ...config([]), role: undefined, roles: ['PM', 'QA'] }))
  const output = []
  await startCommand(root, { log: value => output.push(value) })
  const joined = output.join('\n')
  assert.match(joined, /git pull --ff-only 未完成/) // 无远端仓库走提示分支，不阻塞
  assert.match(joined, /2 个未提交改动/)
  assert.match(joined, /draft\.md/)
  assert.match(joined, /空间：Test；角色：PM、QA/)
}))

test('start distinguishes an unselected role from a broken local configuration', async () => fixture(async (_temp, root) => {
  const file = path.join(root, 'code/projects.local.json')
  const noRole = JSON.stringify({ ...config([]), role: undefined, roles: [] })
  for (const content of [noRole, '{', 'null']) {
    await writeFile(file, content)
    const logs = []
    await startCommand(root, { log: line => logs.push(line) })
    const out = logs.join('\n')
    assert.doesNotMatch(out, /本机尚未配置/)
    if (content === noRole) assert.match(out, /空间：Test；角色：未选择/)
    else assert.ok(out.includes(`请检查 ${file}`))
    assert.equal(await readFile(file, 'utf8'), content)
  }
}))

test('accept optional repo and defaultBranch, reject credentials and flag injection', () => {
  const valid = validateConfig(config([
    { id: 'web', name: 'Web', path: '../web', repo: 'https://gitee.com/panda-ai/web.git', defaultBranch: 'develop' },
    { id: 'api', name: 'API', path: '../api', repo: 'git@gitee.com:panda-ai/api.git' },
  ]))
  assert.equal(valid.projects[0].repo, 'https://gitee.com/panda-ai/web.git')
  assert.equal(valid.projects[0].defaultBranch, 'develop')
  for (const badRepo of [' ', '--upload-pack=evil', '-oProxyCommand=evil', 'https://token@gitee.com/org/repo.git', 'https://user:pass@gitee.com/org/repo.git']) {
    assert.throws(() => validateConfig(config([{ id: 'web', name: 'Web', path: '../web', repo: badRepo }])))
  }
  for (const badBranch of [' ', '-b', 'main..dev', '/head', 'tail/', 'bad branch']) {
    assert.throws(() => validateConfig(config([{ id: 'web', name: 'Web', path: '../web', defaultBranch: badBranch }])))
  }
})

test('initConfig creates cross-platform .claude/skills link idempotently when .agents/skills exists', async () => fixture(async (_temp, root) => {
  await mkdir(path.join(root, '.agents/skills/workspace-pm'), { recursive: true })
  await writeFile(path.join(root, '.agents/skills/workspace-pm/SKILL.md'), '# PM\n')
  await writeFile(path.join(root, 'code/projects.example.json'), JSON.stringify(config([])))
  assert.equal(await initConfig(root), true)
  assert.equal(await readFile(path.join(root, '.claude/skills/workspace-pm/SKILL.md'), 'utf8'), '# PM\n')
  assert.equal(await initConfig(root), false)
  assert.equal(await readFile(path.join(root, '.claude/skills/workspace-pm/SKILL.md'), 'utf8'), '# PM\n')
}))

test('secondary git worktree inherits main worktree config with resolved absolute paths', async () => fixture(async (temp, root) => {
  const git = (args, cwd = root) => execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@t', '-c', 'commit.gpgsign=false', ...args], { cwd, encoding: 'utf8' })
  git(['init', '-q'])
  await writeFile(path.join(root, '.gitignore'), '/code/projects.local.json\n')
  await writeFile(path.join(root, 'code/projects.example.json'), JSON.stringify({ version: 1, workspace: { name: 'Tpl' }, roles: [], projects: [] }))
  await writeFile(path.join(root, 'code/projects.local.json'), JSON.stringify({
    version: 1,
    workspace: { name: 'MainSpace' },
    roles: ['RD'],
    projects: [{ id: 'web', name: 'Web', path: '../business' }],
  }))
  git(['add', '.'])
  git(['commit', '-qm', 'init'])
  const wt = path.join(temp, 'nested/worktrees/wt-1')
  await mkdir(path.dirname(wt), { recursive: true })
  git(['worktree', 'add', '-q', '-b', 'feat-wt', wt])
  const inherited = await loadInheritedConfig(wt)
  assert.ok(inherited)
  assert.equal(inherited.config.workspace.name, 'MainSpace')
  assert.equal(inherited.config.projects[0].path, await realpath(path.resolve(root, '../business')))
  const logs = []
  await startCommand(wt, { log: line => logs.push(line) })
  assert.doesNotMatch(logs.join('\n'), /本机尚未配置/)
  assert.match(logs.join('\n'), /独立 Git Worktree/)
  assert.match(logs.join('\n'), /空间：MainSpace；角色：RD/)
  assert.equal(await initConfig(wt), true)
  const wtSaved = JSON.parse(await readFile(path.join(wt, 'code/projects.local.json'), 'utf8'))
  await checkPaths(wtSaved, wt)
}))

test('cloneProjects merges new example projects by id, clones missing repos and skips existing dirs', async () => fixture(async (temp, root) => {
  const remoteSrc = path.join(temp, 'api-src')
  const remoteBare = path.join(temp, 'api-bare.git')
  await mkdir(remoteSrc, { recursive: true })
  const git = (args, cwd) => execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@t', '-c', 'commit.gpgsign=false', ...args], { cwd, encoding: 'utf8' })
  git(['init', '-q'], remoteSrc)
  await writeFile(path.join(remoteSrc, 'README.md'), '# API\n')
  git(['add', '.'], remoteSrc)
  git(['commit', '-qm', 'init api'], remoteSrc)
  execFileSync('git', ['clone', '--quiet', '--bare', remoteSrc, remoteBare])

  await writeFile(path.join(root, 'code/projects.example.json'), JSON.stringify({
    version: 1,
    workspace: { name: 'TeamSpace' },
    roles: [],
    projects: [
      { id: 'web', name: 'Web', path: '../default-web', repo: remoteBare },
      { id: 'api', name: 'API', path: '../cloned-api', repo: remoteBare },
    ],
  }))
  await writeFile(path.join(root, 'code/projects.local.json'), JSON.stringify({
    version: 1,
    workspace: { name: 'MySpace' },
    roles: ['FE'],
    projects: [{ id: 'web', name: 'Web', path: '../business' }],
  }))
  const logs = []
  const first = await cloneProjects(root, { log: line => logs.push(line) })
  assert.deepEqual(first, { added: ['api'], cloned: 1, skipped: 1 })
  assert.equal(await readFile(path.join(temp, 'cloned-api/README.md'), 'utf8'), '# API\n')
  const merged = JSON.parse(await readFile(path.join(root, 'code/projects.local.json'), 'utf8'))
  assert.deepEqual(merged.roles, ['FE'])
  assert.equal(merged.projects[0].path, '../business')
  assert.equal(merged.projects[1].id, 'api')
  const second = await cloneProjects(root, { log: () => {} })
  assert.deepEqual(second, { added: [], cloned: 0, skipped: 2 })
}))

test('accept optional single-line note and reject empty, multiline or oversized note', () => {
  const valid = validateConfig(config([
    { id: 'api', name: 'API', path: '../api', note: '独立 Python 服务，修改前必读其根 AGENTS.md 素材规范' },
  ]))
  assert.equal(valid.projects[0].note, '独立 Python 服务，修改前必读其根 AGENTS.md 素材规范')
  for (const badNote of ['', '   ', 'line1\nline2', 'x'.repeat(501), 123]) {
    assert.throws(() => validateConfig(config([{ id: 'api', name: 'API', path: '../api', note: badNote }])))
  }
})

test('cloneProjects supports --projects filter and syncs .claude/settings.local.json preserving existing keys', async () => fixture(async (temp, root) => {
  const remoteSrc = path.join(temp, 'svc-src')
  const remoteBare = path.join(temp, 'svc-bare.git')
  await mkdir(remoteSrc, { recursive: true })
  const git = (args, cwd) => execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@t', '-c', 'commit.gpgsign=false', ...args], { cwd, encoding: 'utf8' })
  git(['init', '-q'], remoteSrc)
  await writeFile(path.join(remoteSrc, 'README.md'), '# SVC\n')
  git(['add', '.'], remoteSrc)
  git(['commit', '-qm', 'init svc'], remoteSrc)
  execFileSync('git', ['clone', '--quiet', '--bare', remoteSrc, remoteBare])

  await mkdir(path.join(root, '.claude'), { recursive: true })
  await writeFile(path.join(root, '.claude/settings.local.json'), JSON.stringify({ permissions: { allow: ['Bash(pytest*)'] }, env: { FOO: '1' } }))
  await writeFile(path.join(root, 'code/projects.example.json'), JSON.stringify({
    version: 1,
    workspace: { name: 'TeamSpace' },
    roles: [],
    projects: [
      { id: 'web', name: 'Web', path: '../only-web', repo: remoteBare, note: '前端工作台' },
      { id: 'heavy-ai', name: 'Heavy AI', path: '../heavy-ai', repo: remoteBare, note: '重型服务' },
    ],
  }))
  await writeFile(path.join(root, 'code/projects.local.json'), JSON.stringify({
    version: 1,
    workspace: { name: 'MySpace' },
    roles: ['FE'],
    projects: [],
  }))

  await assert.rejects(cloneProjects(root, { log: () => {} }, { projects: 'unknown-id' }), /未知工程 id/)
  const logs = []
  const res = await cloneProjects(root, { log: line => logs.push(line) }, { projects: 'web' })
  assert.deepEqual(res, { added: ['web'], cloned: 1, skipped: 0 })
  assert.match(logs.join('\n'), /备注：前端工作台/)
  assert.equal(await readFile(path.join(temp, 'only-web/README.md'), 'utf8'), '# SVC\n')
  await assert.rejects(readFile(path.join(temp, 'heavy-ai/README.md'), 'utf8'))

  const claudeLocal = JSON.parse(await readFile(path.join(root, '.claude/settings.local.json'), 'utf8'))
  assert.deepEqual(claudeLocal.permissions.allow, ['Bash(pytest*)'])
  assert.deepEqual(claudeLocal.env, { FOO: '1' })
  assert.deepEqual(claudeLocal.permissions.additionalDirectories, [await realpath(path.join(temp, 'only-web'))])
  assert.equal(await syncClaudeLocalSettings(root), false)
}))

test('cloneProjects auto-scaffolds minimal AGENTS.md/CLAUDE.md when missing, preserves existing files, and syncs Codex + VS Code workspace files', async () => fixture(async (temp, root) => {
  const bareEmpty = path.join(temp, 'empty-bare.git')
  const srcEmpty = path.join(temp, 'empty-src')
  await mkdir(srcEmpty, { recursive: true })
  const git = (args, cwd) => execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@t', '-c', 'commit.gpgsign=false', ...args], { cwd, encoding: 'utf8' })
  git(['init', '-q'], srcEmpty)
  await writeFile(path.join(srcEmpty, 'README.md'), '# New Service\n')
  git(['add', '.'], srcEmpty)
  git(['commit', '-qm', 'init'], srcEmpty)
  execFileSync('git', ['clone', '--quiet', '--bare', srcEmpty, bareEmpty])

  // Existing repo already has its own domain AGENTS.md without backlink
  await writeFile(path.join(temp, 'business/AGENTS.md'), '# 独立素材规范\n严禁覆盖本文件。\n')
  await writeFile(path.join(temp, 'business/CLAUDE.md'), '# Custom Claude\n')

  // Existing user TOML settings and VS Code workspace settings must be preserved
  await mkdir(path.join(root, '.codex'), { recursive: true })
  await writeFile(path.join(root, '.codex/config.toml'), 'model = "gpt-5.4"\n')
  await writeFile(path.join(root, 'workspace.code-workspace'), JSON.stringify({ folders: [], settings: { 'editor.tabSize': 2 } }))

  await writeFile(path.join(root, 'code/projects.example.json'), JSON.stringify({
    version: 1,
    workspace: { name: 'MyHub' },
    roles: [],
    projects: [
      { id: 'existing-biz', name: '已有服务', path: '../business' },
      { id: 'new-svc', name: '新服务', path: '../new-svc', repo: bareEmpty },
    ],
  }))

  const logs = []
  const res = await cloneProjects(root, { log: line => logs.push(line) })
  assert.deepEqual(res, { added: [], cloned: 1, skipped: 1 })

  // 1. Missing AGENTS.md & CLAUDE.md are scaffolded with accurate relative link
  const generatedAgents = await readFile(path.join(temp, 'new-svc/AGENTS.md'), 'utf8')
  assert.match(generatedAgents, /\.\.\/space\/AGENTS\.md/)
  assert.equal(await readFile(path.join(temp, 'new-svc/CLAUDE.md'), 'utf8'), '@AGENTS.md\n')

  // 2. Existing AGENTS.md & CLAUDE.md are never overwritten, only hinted
  assert.equal(await readFile(path.join(temp, 'business/AGENTS.md'), 'utf8'), '# 独立素材规范\n严禁覆盖本文件。\n')
  assert.equal(await readFile(path.join(temp, 'business/CLAUDE.md'), 'utf8'), '# Custom Claude\n')
  assert.match(logs.join('\n'), /已有根 AGENTS\.md（未覆盖）[\s\S]*\.agents\/skills\/repo-onboard\/SKILL\.md/)

  // 3. .codex/config.toml preserves user keys and appends writable_roots idempotently
  const codexToml = await readFile(path.join(root, '.codex/config.toml'), 'utf8')
  assert.match(codexToml, /^model = "gpt-5\.4"/m)
  assert.match(codexToml, /\[sandbox_workspace_write\]/)
  assert.match(codexToml, /new-svc/)
  assert.equal(await syncCodexLocalConfig(root), false)

  // 4. workspace.code-workspace preserves user settings and lists workspace + external folders
  const codeWs = JSON.parse(await readFile(path.join(root, 'workspace.code-workspace'), 'utf8'))
  assert.deepEqual(codeWs.settings, { 'editor.tabSize': 2 })
  assert.equal(codeWs.folders.length, 3)
  assert.deepEqual(codeWs.folders[0], { name: 'MyHub（知识空间）', path: '.' })
  assert.equal(codeWs.folders[1].path, await realpath(path.join(temp, 'business')))
  assert.equal(codeWs.folders[2].path, await realpath(path.join(temp, 'new-svc')))
  assert.equal(await syncCodeWorkspaceFile(root), false)

  // 5. Emptying projects cleans managed block while preserving custom settings
  await writeFile(path.join(root, 'code/projects.local.json'), JSON.stringify({ version: 1, workspace: { name: 'MyHub' }, roles: [], projects: [] }))
  await syncCodexLocalConfig(root)
  await syncCodeWorkspaceFile(root)
  assert.equal(await readFile(path.join(root, '.codex/config.toml'), 'utf8'), 'model = "gpt-5.4"\n')
  const emptiedWs = JSON.parse(await readFile(path.join(root, 'workspace.code-workspace'), 'utf8'))
  assert.deepEqual(emptiedWs.folders, [{ name: 'MyHub（知识空间）', path: '.' }])
  assert.deepEqual(emptiedWs.settings, { 'editor.tabSize': 2 })
}))

test('syncAgentsProjectsBlock and checkAgentsProjectsBlock keep AGENTS.md zero-call summary synced with projects.example.json only', async () => fixture(async (_temp, root) => {
  await writeFile(path.join(root, 'code/projects.example.json'), JSON.stringify({
    version: 1,
    workspace: { name: 'Hub' },
    roles: [],
    projects: [
      { id: 'web', name: '前端工作台', path: '../web', repo: 'https://example.com/org/web.git', note: 'Vue3 应用；改后跑 npm test' },
      { id: 'api', name: '后端服务', path: '../api', repo: 'https://example.com/org/api.git', defaultBranch: 'develop' },
    ],
  }))

  // Legacy AGENTS.md without markers is untouched and passes check
  await writeFile(path.join(root, 'AGENTS.md'), '# Legacy Space\n无受管块。\n')
  assert.equal(await syncAgentsProjectsBlock(root), false)
  assert.equal(await checkAgentsProjectsBlock(root), false)
  assert.equal(await readFile(path.join(root, 'AGENTS.md'), 'utf8'), '# Legacy Space\n无受管块。\n')

  // Broken markers fail check
  await writeFile(path.join(root, 'AGENTS.md'), '# Broken\n<!-- BEGIN ai-workspace managed projects -->\n')
  await assert.rejects(checkAgentsProjectsBlock(root), /受管标记不完整/)

  // Valid markers are synced by initConfig from projects.example.json, ignoring personal local overrides
  await writeFile(path.join(root, 'AGENTS.md'), [
    '# Hub Rules',
    '<!-- BEGIN ai-workspace managed projects -->',
    'stale',
    '<!-- END ai-workspace managed projects -->',
    '## Footer',
    '',
  ].join('\n'))
  await assert.rejects(checkAgentsProjectsBlock(root), /不一致/)

  await initConfig(root)
  assert.equal(await checkAgentsProjectsBlock(root), true)
  assert.equal(await syncAgentsProjectsBlock(root), false)
  const syncedAgents = await readFile(path.join(root, 'AGENTS.md'), 'utf8')
  assert.match(syncedAgents, /^# Hub Rules\n/)
  assert.match(syncedAgents, /真源为 `code\/projects\.example\.json`，勿手改本块/)
  assert.match(syncedAgents, /`web`（前端工作台）：默认路径 `\.\.\/web`｜远端 `https:\/\/example\.com\/org\/web\.git` — Vue3 应用；改后跑 npm test/)
  assert.match(syncedAgents, /`api`（后端服务）：默认路径 `\.\.\/api`｜远端 `https:\/\/example\.com\/org\/api\.git`（分支 `develop`）/)
  assert.match(syncedAgents, /\n## Footer\n$/)

  // Personal projects.local.json overrides never dirty AGENTS.md
  await writeFile(path.join(root, 'code/projects.local.json'), JSON.stringify({
    version: 1,
    workspace: { name: 'MyPrivateHub' },
    roles: ['FE'],
    projects: [{ id: 'web', name: '前端工作台', path: '/private/user/custom-web' }],
  }))
  assert.equal(await syncAgentsProjectsBlock(root), false)
  assert.equal(await readFile(path.join(root, 'AGENTS.md'), 'utf8'), syncedAgents)
  assert.doesNotMatch(syncedAgents, /\/private\/user/)
  assert.match(renderAgentsProjectsBlock({ version: 1, workspace: { name: 'Empty' }, roles: [], projects: [] }), /暂未登记共享业务工程/)
}))

test('initConfig syncs updated shared metadata from projects.example.json while preserving personal paths, roles and local-only projects', async () => fixture(async (_temp, root) => {
  await writeFile(path.join(root, 'code/projects.example.json'), JSON.stringify({
    version: 1,
    workspace: { name: 'Hub' },
    roles: [],
    projects: [
      { id: 'unity-api', name: 'unity-api 服务', path: '../unity-api', repo: 'https://example.com/org/unity-api.git', defaultBranch: 'main', note: '新版备注：改后跑 unittest' },
      { id: 'web', name: '工作台', path: '../web', repo: 'https://example.com/org/web.git' },
    ],
  }))
  await writeFile(path.join(root, 'code/projects.local.json'), JSON.stringify({
    version: 1,
    workspace: { name: 'MyHub' },
    roles: ['RD', 'FE'],
    projects: [
      { id: 'unity-api', name: '旧名称', path: '/Users/dev/custom/unity-api', note: '旧备注' },
      { id: 'web', name: '工作台', path: '../business', note: '待移除的旧备注' },
      { id: 'local-sandbox', name: '私有沙盒', path: '../sandbox', note: '仅本机私有' },
    ],
  }))

  assert.equal(await initConfig(root), false)
  const synced = JSON.parse(await readFile(path.join(root, 'code/projects.local.json'), 'utf8'))
  assert.equal(synced.workspace.name, 'MyHub')
  assert.deepEqual(synced.roles, ['RD', 'FE'])
  assert.deepEqual(synced.projects, [
    { id: 'unity-api', name: 'unity-api 服务', path: '/Users/dev/custom/unity-api', repo: 'https://example.com/org/unity-api.git', defaultBranch: 'main', note: '新版备注：改后跑 unittest' },
    { id: 'web', name: '工作台', path: '../business', repo: 'https://example.com/org/web.git' },
    { id: 'local-sandbox', name: '私有沙盒', path: '../sandbox', note: '仅本机私有' },
  ])
  assert.deepEqual(await syncLocalMetadataFromExample(root), { changed: false, updatedIds: [] })
}))

test('validateSharedExampleConfig and buildSharedExampleConfig sanitize personal paths and roles', () => {
  for (const badPath of ['/Users/dev/app', '~/projects/app', 'C:\\work\\app', 'C:/work/app', '.', '..', 'code/sub', '../dir\\sub']) {
    assert.throws(() => validateSharedExampleConfig({
      version: 1,
      workspace: { name: 'Hub' },
      roles: [],
      projects: [{ id: 'app', name: 'App', path: badPath }],
    }), /可移植相对路径/)
  }
  assert.throws(() => validateSharedExampleConfig({
    version: 1,
    workspace: { name: 'Hub' },
    roles: ['FE'],
    projects: [],
  }), /roles 必须为空数组/)

  const shared = buildSharedExampleConfig(
    {
      version: 1,
      workspace: { name: '创意中心' },
      roles: ['RD', 'PM'],
      projects: [
        { id: 'unity-api', name: '生成服务', path: '/Users/jieni/Desktop/unity-api', repo: 'https://example.com/org/unity-api.git', note: '必读规范' },
        { id: 'admin-a', name: '后台A', path: '~/work/team-a/app' },
        { id: 'admin-b', name: '后台B', path: '/opt/team-b/app' },
        { id: 'kept-rel', name: '子包', path: '../../packages/shared-ui' },
      ],
    },
    {
      $schema: './projects.schema.json',
      version: 1,
      workspace: { name: '旧名' },
      roles: [],
      projects: [{ id: 'unity-api', name: '生成服务', path: '../custom-shared-unity' }],
    },
  )
  assert.deepEqual(shared, {
    $schema: './projects.schema.json',
    version: 1,
    workspace: { name: '创意中心' },
    projects: [
      { id: 'unity-api', name: '生成服务', path: '../custom-shared-unity', repo: 'https://example.com/org/unity-api.git', note: '必读规范' },
      { id: 'admin-a', name: '后台A', path: '../app' },
      { id: 'admin-b', name: '后台B', path: '../admin-b' },
      { id: 'kept-rel', name: '子包', path: '../../packages/shared-ui' },
    ],
    roles: [],
  })
})

test('init and check warn about Codex MCP compatibility without logging argument values', async () => fixture(async (_temp, root) => {
  for (const dir of ['scripts', 'harness']) await mkdir(path.join(root, dir))
  for (const file of ['scripts/workspace.mjs', 'scripts/cli-args.mjs', 'harness/config.mjs', 'harness/roles.json']) {
    await copyFile(new URL(`../${file}`, import.meta.url), path.join(root, file))
  }
  await writeFile(path.join(root, 'code/projects.example.json'), JSON.stringify(config([])))
  const servers = {
    local: { command: 'example', args: ['--option=${PRIVATE_ARG}', 'not-for-logs'] },
    legacy: { type: 'sse', url: 'https://example.org/events' },
    off: { type: 'sse', url: 'https://example.org/off', disabled: true },
  }
  for (const mcpServers of [{}, servers]) {
    await writeFile(path.join(root, '.mcp.json'), JSON.stringify({ mcpServers }))
    for (const cmd of ['init', 'check']) {
      const { status, stderr } = spawnSync(process.execPath, ['scripts/workspace.mjs', cmd], { cwd: root, encoding: 'utf8' })
      assert.equal(status, 0, stderr)
      if (mcpServers === servers) {
        assert.match(stderr, /local.*args.*原样写入/)
        assert.match(stderr, /legacy.*SSE.*未同步到 Codex/)
        assert.doesNotMatch(stderr, /PRIVATE_ARG|not-for-logs|example\.org|off/)
        const toml = await readFile(path.join(root, '.codex/config.toml'), 'utf8')
        assert.ok(toml.includes('--option=${PRIVATE_ARG}'))
        assert.doesNotMatch(toml, /legacy|off/)
      } else assert.equal(stderr.trim(), '')
    }
  }
}))

test('validateMcpConfig and syncCodexLocalConfig enforce secret-free .mcp.json and bridge Codex MCP servers', async () => fixture(async (_temp, root) => {
  assert.deepEqual(validateMcpConfig({ mcpServers: {} }), { mcpServers: {} })

  const validMcp = {
    mcpServers: {
      gitee: {
        command: 'npx',
        args: ['-y', '@gitee/mcp-gitee'],
        env: {
          GITEE_ACCESS_TOKEN: '${GITEE_ACCESS_TOKEN}',
          GITEE_API_BASE: 'https://gitee.com/api/v5',
        },
      },
      feishu: {
        type: 'http',
        url: 'https://mcp.feishu.example.com/mcp',
        headers: {
          Authorization: 'Bearer ${FEISHU_MCP_TOKEN}',
          'X-App-Secret': '${FEISHU_APP_SECRET}',
          'X-Workspace': 'creative-hub',
        },
      },
      legacy_sse: {
        type: 'sse',
        url: 'https://sse.example.com/events',
      },
    },
  }
  assert.ok(validateMcpConfig(validMcp))

  for (const [bad, pattern] of [
    [{ mcpServers: { bad: { command: 'npx', env: { GITEE_ACCESS_TOKEN: 'plaintext-token' } } } }, /严禁硬编码明文/],
    [{ mcpServers: { bad: { command: 'npx', env: { GITEE_ACCESS_TOKEN: '${OTHER_TOKEN}' } } } }, /同名环境变量占位符/],
    [{ mcpServers: { bad: { command: 'npx', env: { GITEE_ACCESS_TOKEN: '${GITEE_ACCESS_TOKEN:-fallback}' } } } }, /内联默认值/],
    [{ mcpServers: { bad: { command: 'npx', args: ['--token=abc123'] } } }, /不得硬编码凭据.*env.*不要使用 args/],
    [{ mcpServers: { bad: { command: 'npx', env: { CUSTOM_FIELD: 'ghp_1234567890abcdefghijklmnop' } } } }, /明文凭据/],
    [{ mcpServers: { bad: { url: 'https://user:pass@mcp.example.com/mcp' } } }, /凭据/],
    [{ mcpServers: { bad: { url: 'https://mcp.example.com/mcp?api_key=secret123' } } }, /查询参数/],
    [{ mcpServers: { bad: { url: 'https://mcp.example.com/mcp', headers: { Authorization: 'Bearer real-secret-token' } } } }, /占位符/],
    [{ mcpServers: { bad: { url: 'https://mcp.example.com/mcp', headers: { 'X-Api-Key': 'hardcoded' } } } }, /占位符/],
  ]) {
    assert.throws(() => validateMcpConfig(bad), pattern)
  }

  // Bridges into .codex/config.toml even when workspace has 0 external code repos
  execFileSync('git', ['init', '-q'], { cwd: root })
  await writeFile(path.join(root, 'code/projects.example.json'), JSON.stringify({ version: 1, workspace: { name: 'McpHub' }, roles: [], projects: [] }))
  await writeFile(path.join(root, '.mcp.json'), JSON.stringify(validMcp, null, 2) + '\n')
  assert.ok(await checkMcpConfig(root))
  await initConfig(root)

  const codexToml = await readFile(path.join(root, '.codex/config.toml'), 'utf8')
  assert.match(codexToml, /# BEGIN ai-workspace managed mcp_servers/)
  assert.match(codexToml, /\[mcp_servers\.gitee\]/)
  assert.match(codexToml, /env_vars = \["GITEE_ACCESS_TOKEN"\]/)
  assert.match(codexToml, /GITEE_API_BASE = "https:\/\/gitee\.com\/api\/v5"/)
  assert.match(codexToml, /\[mcp_servers\.feishu\]/)
  assert.match(codexToml, /bearer_token_env_var = "FEISHU_MCP_TOKEN"/)
  assert.match(codexToml, /env_http_headers = \{ "X-App-Secret" = "FEISHU_APP_SECRET" \}/)
  assert.match(codexToml, /http_headers = \{ "X-Workspace" = "creative-hub" \}/)
  assert.doesNotMatch(codexToml, /legacy_sse/)
  assert.equal(await syncCodexLocalConfig(root), false)

  // Manual [mcp_servers.gitee] in unmanaged section prevents duplicate table emission
  await writeFile(path.join(root, '.codex/config.toml'), '[mcp_servers.gitee]\ncommand = "custom-gitee"\n')
  assert.equal(await syncCodexLocalConfig(root), true)
  const dedupedToml = await readFile(path.join(root, '.codex/config.toml'), 'utf8')
  assert.equal((dedupedToml.match(/\[mcp_servers\.gitee\]/g) || []).length, 1)
  assert.match(dedupedToml, /\[mcp_servers\.feishu\]/)

  // Emptying .mcp.json cleans managed mcp_servers block while keeping manual TOML
  await writeFile(path.join(root, '.mcp.json'), '{"mcpServers":{}}\n')
  await syncCodexLocalConfig(root)
  assert.equal(await readFile(path.join(root, '.codex/config.toml'), 'utf8'), '[mcp_servers.gitee]\ncommand = "custom-gitee"\n')
}))

test('discoverProjects scans sibling and nested git repos read-only, strips URL credentials and flags legacy assets', async () => fixture(async (temp, root) => {
  assert.equal(sanitizeGitRemoteUrl('https://jieni:secret_pat_123@gitee.com/panda-ai/order-api.git?access_token=abc'), 'https://gitee.com/panda-ai/order-api.git')
  assert.equal(sanitizeGitRemoteUrl('git:pass@github.com:acme/web.git/'), 'git@github.com:acme/web.git')

  const gitEnv = { ...process.env, GIT_AUTHOR_NAME: 't', GIT_AUTHOR_EMAIL: 't@t', GIT_COMMITTER_NAME: 't', GIT_COMMITTER_EMAIL: 't@t' }
  execFileSync('git', ['init', '-q'], { cwd: root })

  // 1. Registered repo in ../business
  execFileSync('git', ['init', '-q'], { cwd: path.join(temp, 'business') })
  execFileSync('git', ['remote', 'add', 'origin', 'https://example.com/org/business.git'], { cwd: path.join(temp, 'business') })

  // 2. Unregistered legacy repo with embedded credentials + AGENTS.md + docs/ + .env (must never read .env)
  const cnDir = path.join(temp, '企业微信运营助手')
  await mkdir(cnDir)
  execFileSync('git', ['init', '-q'], { cwd: cnDir })
  execFileSync('git', ['remote', 'add', 'origin', 'https://gitee.com/panda-ai/wecom-agent.git'], { cwd: cnDir })

  const legacyDir = path.join(temp, 'Legacy_Order_API')
  await mkdir(path.join(legacyDir, 'docs'), { recursive: true })
  await mkdir(path.join(legacyDir, '.claude/agents'), { recursive: true })
  await mkdir(path.join(legacyDir, '.claude/rules'), { recursive: true })
  await writeFile(path.join(legacyDir, 'AGENTS.md'), '# Old rules\n')
  await writeFile(path.join(legacyDir, '.claude/settings.json'), '{"hooks":{}}\n')
  await writeFile(path.join(legacyDir, '.mcp.json'), '{"mcpServers":{"x":{"env":{"TOKEN":"never_touch"}}}}\n')
  await writeFile(path.join(legacyDir, '.env'), 'SUPER_SECRET=never_touch\n')
  execFileSync('git', ['init', '-q'], { cwd: legacyDir })
  execFileSync('git', ['remote', 'add', 'origin', 'https://dev:glpat-secret999@gitee.com/panda-ai/order-api.git'], { cwd: legacyDir })
  execFileSync('git', ['-c', 'commit.gpgsign=false', 'add', 'AGENTS.md'], { cwd: legacyDir })
  execFileSync('git', ['-c', 'commit.gpgsign=false', 'commit', '-qm', 'init'], { cwd: legacyDir, env: gitEnv })

  // 3. Another workspace instance & node_modules repo must be skipped
  const otherWs = path.join(temp, 'other-workspace')
  await mkdir(otherWs)
  execFileSync('git', ['init', '-q'], { cwd: otherWs })
  const nmRepo = path.join(temp, 'node_modules/pkg')
  await mkdir(nmRepo, { recursive: true })
  execFileSync('git', ['init', '-q'], { cwd: nmRepo })

  await writeFile(path.join(root, 'code/projects.example.json'), JSON.stringify({
    version: 1,
    workspace: { name: 'Hub' },
    roles: [],
    projects: [{ id: 'biz-core', name: '核心业务', path: '../business', repo: 'https://example.com/org/business.git' }],
  }))

  const logs = []
  const discovered = await discoverProjects(root, {}, { log: line => logs.push(line) })
  assert.equal(discovered.total, 3)
  assert.equal(discovered.unregistered, 2)

  const [first, cnCandidate, second] = discovered.candidates
  assert.equal(cnCandidate.id, 'wecom-agent')
  assert.equal(first.id, 'legacy-order-api')
  assert.equal(first.path, '../Legacy_Order_API')
  assert.equal(first.repo, 'https://gitee.com/panda-ai/order-api.git')
  assert.doesNotMatch(JSON.stringify(discovered), /glpat-secret999|never_touch/)
  assert.equal(first.registered, false)
  assert.equal(first.recommended, true)
  assert.equal(first.needsOnboardAudit, true)
  assert.deepEqual(first.legacyAssets, ['AGENTS.md', 'docs/', '.claude/settings.json', '.claude/agents/', '.claude/rules/', '.mcp.json'])

  assert.equal(second.id, 'biz-core')
  assert.equal(second.registered, true)
  assert.match(logs.join('\n'), /\[推荐接入\] Legacy_Order_API[\s\S]*repo-onboard/)
  assert.match(logs.join('\n'), /\[已关联: biz-core\]/)
}))

test('startCommand inspects child repos read-only: clean, missing, dirty/branch-mismatch/stale and --fetch', async () => fixture(async (temp, root) => {
  const git = (args, cwd) => execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@t', '-c', 'commit.gpgsign=false', ...args], { cwd, encoding: 'utf8' })
  git(['init', '-q'], root)
  await writeFile(path.join(root, '.gitignore'), '/code/projects.local.json\n')
  await writeFile(path.join(root, 'README.md'), '# Space\n')

  const upstreamSrc = path.join(temp, 'upstream-src')
  const upstreamBare = path.join(temp, 'upstream-bare.git')
  await mkdir(upstreamSrc, { recursive: true })
  git(['init', '-q', '-b', 'master'], upstreamSrc)
  await writeFile(path.join(upstreamSrc, 'index.js'), 'export const v = 1\n')
  git(['add', '.'], upstreamSrc)
  git(['commit', '-qm', 'v1'], upstreamSrc)
  execFileSync('git', ['clone', '--quiet', '--bare', upstreamSrc, upstreamBare])

  const cleanClone = path.join(temp, 'web-clean')
  const dirtyClone = path.join(temp, 'api-dirty')
  execFileSync('git', ['clone', '--quiet', upstreamBare, cleanClone])
  execFileSync('git', ['clone', '--quiet', upstreamBare, dirtyClone])

  // 1) All existing clones clean & fresh -> zero nag hint
  await writeFile(path.join(root, 'code/projects.example.json'), JSON.stringify({
    version: 1,
    workspace: { name: 'Hub' },
    roles: [],
    projects: [
      { id: 'web', name: 'Web', path: '../web-clean' },
      { id: 'api', name: 'API', path: '../api-dirty' },
    ],
  }))
  git(['add', '.'], root)
  git(['commit', '-qm', 'init'], root)

  // Uninitialized workspace falls back to projects.example.json cleanly
  const cleanLogs = []
  await startCommand(root, { log: line => cleanLogs.push(line) })
  const cleanOut = cleanLogs.join('\n')
  assert.match(cleanOut, /本机尚未配置。只读资料可直接继续.*workspace:init/)
  await assert.rejects(readFile(path.join(root, 'code/projects.local.json')), { code: 'ENOENT' })
  assert.match(cleanOut, /关联业务仓状态（只读）：/)
  assert.match(cleanOut, /- web \[master\]：干净｜今日已同步/)
  assert.match(cleanOut, /- api \[master\]：干净｜今日已同步/)
  assert.doesNotMatch(cleanOut, /  提示：/)

  // 2) Switch api to feature branch, leave uncommitted files, add uncloned project, simulate 10 days elapsed
  git(['checkout', '-q', '-b', 'feat/tts'], dirtyClone)
  await writeFile(path.join(dirtyClone, 'draft.py'), 'x = 1\n')
  await writeFile(path.join(dirtyClone, 'index.js'), 'export const v = 99\n')
  await writeFile(path.join(root, 'code/projects.local.json'), JSON.stringify({
    version: 1,
    workspace: { name: 'Hub' },
    roles: ['RD'],
    projects: [
      { id: 'web', name: 'Web', path: '../web-clean' },
      { id: 'api', name: 'API', path: '../api-dirty' },
      { id: 'ops', name: 'Ops', path: '../ops-missing' },
    ],
  }))

  const staleLogs = []
  const tenDaysLater = Date.now() + 10 * 86_400_000
  await startCommand(root, { log: line => staleLogs.push(line) }, { nowMs: tenDaysLater })
  const staleOut = staleLogs.join('\n')
  assert.match(staleOut, /- web \[master\]：干净｜⏳ 已 10 天未同步远端/)
  assert.match(staleOut, /- api \[feat\/tts ≠ master\]：⚠️ 2 处未提交改动｜⏳ 已 10 天未同步远端/)
  assert.match(staleOut, /- ops：未克隆（按需运行 npm run workspace:clone -- --projects ops）/)
  assert.match(staleOut, /提示：.*workspace:clone.*workspace:worktree.*--fetch/)

  // 3) Push a new commit to upstreamBare; --fetch reports exact behind count without mutating child working tree or HEAD
  const beforeHead = git(['rev-parse', 'HEAD'], cleanClone).trim()
  await writeFile(path.join(upstreamSrc, 'index.js'), 'export const v = 2\n')
  git(['add', '.'], upstreamSrc)
  git(['commit', '-qm', 'v2'], upstreamSrc)
  git(['push', '-q', upstreamBare, 'master'], upstreamSrc)

  const fetchLogs = []
  await startCommand(root, { log: line => fetchLogs.push(line) }, { fetch: true, nowMs: tenDaysLater })
  const fetchOut = fetchLogs.join('\n')
  assert.match(fetchOut, /关联业务仓状态（只读，已尝试 fetch 远端）：/)
  assert.match(fetchOut, /- web \[master\]：干净｜⬇️ 落后远端 1 个提交｜刚刚已 fetch/)
  assert.equal(git(['rev-parse', 'HEAD'], cleanClone).trim(), beforeHead)
  assert.equal(await readFile(path.join(cleanClone, 'index.js'), 'utf8'), 'export const v = 1\n')

  // 4) Team adds a new shared project in projects.example.json while projects.local.json still only has older entries
  await writeFile(path.join(root, 'code/projects.example.json'), JSON.stringify({
    version: 1,
    workspace: { name: 'Hub' },
    roles: [],
    projects: [
      { id: 'web', name: 'Web', path: '../web-clean' },
      { id: 'api', name: 'API', path: '../api-dirty' },
      { id: 'production-api', name: '后期服务', path: '../production-api', repo: 'https://example.com/org/production-api.git' },
    ],
  }))
  const teamAddedLogs = []
  await startCommand(root, { log: line => teamAddedLogs.push(line) })
  const teamAddedOut = teamAddedLogs.join('\n')
  assert.match(teamAddedOut, /- production-api：未克隆（按需运行 npm run workspace:clone -- --projects production-api）/)
  // Must remain strictly read-only: projects.local.json is not mutated
  const localAfterStart = JSON.parse(await readFile(path.join(root, 'code/projects.local.json'), 'utf8'))
  assert.equal(localAfterStart.projects.some(p => p.id === 'production-api'), false)
}))

test('every JSON snippet in harness/templates/mcp-recipes.md passes zero-secret MCP validation and Codex bridging', async () => {
  const { renderCodexMcpBlock } = await import('./workspace.mjs')
  const { fileURLToPath } = await import('node:url')
  const recipesPath = path.join(fileURLToPath(new URL('../', import.meta.url)), 'harness/templates/mcp-recipes.md')
  const raw = await readFile(recipesPath, 'utf8')
  const blocks = [...raw.matchAll(/```json\r?\n([\s\S]*?)```/g)].map(match => match[1])
  assert(blocks.length >= 3, 'mcp-recipes.md 应至少包含 Gitee、GitHub 与飞书三组 JSON 配置示例')
  const mergedServers = {}
  for (const snippet of blocks) {
    const parsed = JSON.parse(snippet)
    const validated = validateMcpConfig(parsed)
    const warnings = []
    const toml = renderCodexMcpBlock(validated, { warn: msg => warnings.push(msg) })
    assert.equal(warnings.length, 0, `模板片段不应触发桥接告警：${warnings.join('; ')}`)
    assert.match(toml, /\[mcp_servers\./)
    Object.assign(mergedServers, parsed.mcpServers)
  }
  // Combined multi-server config must also pass validation cleanly
  const combined = validateMcpConfig({ mcpServers: mergedServers })
  assert(Object.keys(combined.mcpServers).length >= 3)
  // Reverse check: replacing a placeholder with a literal token must be rejected
  assert.throws(() => validateMcpConfig({
    mcpServers: {
      ...mergedServers,
      github: { ...mergedServers.github, env: { GITHUB_PERSONAL_ACCESS_TOKEN: 'ghp_1234567890abcdef1234567890' } },
    },
  }), /严禁硬编码|占位符/)
})

test('group field validation and progressive disclosure folding past 15 repos', async () => fixture(async (_temp, root) => {
  // Invalid group values rejected
  for (const bad of ['', '   ', '../escape', 'fe/web', 'a\nb', '.hidden', 'x'.repeat(65)]) {
    assert.throws(() => validateConfig(config([{ id: 'web', name: 'Web', path: '../web', group: bad }])), /group/)
  }
  // <= 15 repos stays flat in AGENTS.md and writes no code/groups/*.md
  const agentsSeed = '# Test\n<!-- BEGIN ai-workspace managed projects -->\n<!-- END ai-workspace managed projects -->\n'
  await writeFile(path.join(root, 'AGENTS.md'), agentsSeed)
  const twoProjects = {
    version: 1,
    workspace: { name: 'SmallHub' },
    roles: [],
    projects: [
      { id: 'web', name: 'Web', path: '../web', group: '前端' },
      { id: 'api', name: 'API', path: '../api', group: '后端' },
    ],
  }
  await writeFile(path.join(root, 'code/projects.example.json'), JSON.stringify(twoProjects, null, 2))
  await syncAgentsProjectsBlock(root)
  const flatAgents = await readFile(path.join(root, 'AGENTS.md'), 'utf8')
  assert.match(flatAgents, /`web`（Web，分组 `前端`）：默认路径 `\.\.\/web`/)
  assert.deepEqual(buildAgentsProjectsGroupFiles(twoProjects), {})
  await checkAgentsProjectsBlock(root)

  // > 15 repos folds AGENTS.md into group pointers and generates code/groups/<slug>.md
  const manyProjects = {
    version: 1,
    workspace: { name: 'MegaHub' },
    roles: [],
    projects: Array.from({ length: PROJECTS_GROUP_THRESHOLD + 2 }, (_, idx) => ({
      id: `svc-${idx + 1}`,
      name: `服务 ${idx + 1}`,
      path: `../svc-${idx + 1}`,
      group: idx < 6 ? '前端应用' : '后端服务',
      note: `备注 ${idx + 1}`,
    })),
  }
  await writeFile(path.join(root, 'code/projects.example.json'), JSON.stringify(manyProjects, null, 2))
  await syncAgentsProjectsBlock(root)
  const foldedAgents = await readFile(path.join(root, 'AGENTS.md'), 'utf8')
  assert.match(foldedAgents, /已超 15 个自动按组折叠/)
  assert.match(foldedAgents, /\*\*前端应用\*\*（6 个：`svc-1`、`svc-2`、`svc-3` 等）：见 \[code\/groups\/前端应用\.md\]\(code\/groups\/前端应用\.md\)/)
  assert.match(foldedAgents, /\*\*后端服务\*\*（11 个：`svc-7`、`svc-8`、`svc-9` 等）：见 \[code\/groups\/后端服务\.md\]\(code\/groups\/后端服务\.md\)/)
  const feGroup = await readFile(path.join(root, 'code/groups/前端应用.md'), 'utf8')
  assert.match(feGroup, /# 前端应用 — 共享业务工程清单/)
  assert.match(feGroup, /`svc-6`（服务 6）：默认路径 `\.\.\/svc-6` — 备注 6/)
  await checkAgentsProjectsBlock(root)

  // Tampering a generated group file fails checkAgentsProjectsBlock until resynced
  await writeFile(path.join(root, 'code/groups/前端应用.md'), 'tampered\n')
  await assert.rejects(() => checkAgentsProjectsBlock(root), /不一致/)

  // Shrinking back <= 15 cleans up stale code/groups/*.md files
  await writeFile(path.join(root, 'code/projects.example.json'), JSON.stringify(twoProjects, null, 2))
  await syncAgentsProjectsBlock(root)
  await checkAgentsProjectsBlock(root)
  await assert.rejects(() => readFile(path.join(root, 'code/groups/前端应用.md'), 'utf8'))
}))

test('addProject (workspace:add) registers local and remote repos in one step and syncs all surfaces', async () => fixture(async (temp, root) => {
  const git = (args, cwd) => execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@t', '-c', 'commit.gpgsign=false', ...args], { cwd, encoding: 'utf8' })
  git(['init', '-q'], root)
  await writeFile(path.join(root, 'AGENTS.md'), '# Hub\n<!-- BEGIN ai-workspace managed projects -->\n<!-- END ai-workspace managed projects -->\n')
  await writeFile(path.join(root, 'code/projects.example.json'), JSON.stringify({
    version: 1, workspace: { name: 'Hub' }, roles: [], projects: [],
  }, null, 2))

  // Local git repo with embedded token in origin URL -> stripped automatically
  const orderDir = path.join(temp, 'order-api')
  await mkdir(path.join(orderDir, 'docs'), { recursive: true })
  git(['init', '-q'], orderDir)
  git(['remote', 'add', 'origin', 'https://alice:secret@gitee.com/acme/order-api.git'], orderDir)
  await writeFile(path.join(orderDir, 'docs/guide.md'), '# legacy doc\n')

  const logs = []
  const added = await addProject(root, '../order-api', { group: '后端', note: '订单接口，改后跑 npm test' }, { log: l => logs.push(l) })
  assert.equal(added.id, 'order-api')
  assert.ok(added.legacyAssets.includes('docs/'))
  assert.match(logs.join('\n'), /repo-onboard/)

  const exampleCfg = JSON.parse(await readFile(path.join(root, 'code/projects.example.json'), 'utf8'))
  assert.equal(exampleCfg.projects[0].repo, 'https://gitee.com/acme/order-api.git')
  assert.equal(exampleCfg.projects[0].path, '../order-api')
  assert.equal(exampleCfg.projects[0].group, '后端')
  assert.match(await readFile(path.join(root, 'AGENTS.md'), 'utf8'), /`order-api`（order-api，分组 `后端`）.*订单接口/)
  assert.match(await readFile(path.join(orderDir, 'AGENTS.md'), 'utf8'), /workspace 工作规则/)
  const claudeLocal = JSON.parse(await readFile(path.join(root, '.claude/settings.local.json'), 'utf8'))
  assert.equal(claudeLocal.permissions.additionalDirectories.length, 1)

  // Re-running addProject updates note idempotently without duplicating project entry
  await addProject(root, '../order-api', { note: '更新后的备注' }, { log: () => {} })
  const updatedExample = JSON.parse(await readFile(path.join(root, 'code/projects.example.json'), 'utf8'))
  assert.equal(updatedExample.projects.length, 1)
  assert.equal(updatedExample.projects[0].note, '更新后的备注')

  // Remote URL with --no-clone registers without cloning
  await addProject(root, 'https://gitee.com/acme/pay-web.git', { group: '前端', noClone: true }, { log: () => {} })
  const afterRemote = JSON.parse(await readFile(path.join(root, 'code/projects.example.json'), 'utf8'))
  assert.equal(afterRemote.projects.length, 2)
  assert.equal(afterRemote.projects[1].id, 'pay-web')
  assert.equal(afterRemote.projects[1].path, '../pay-web')
}))

test('discoverPersonalSkills audits personal skills vs workspace and installed symlinks', async () => fixture(async (temp, root) => {
  await mkdir(path.join(root, '.agents/skills/workspace-pm'), { recursive: true })
  await writeFile(path.join(root, '.agents/skills/workspace-pm/SKILL.md'), '---\nname: workspace-pm\ndescription: PM role\n---\nbody\n')

  const fakeHome = path.join(temp, 'home')
  const personalDir = path.join(fakeHome, '.agents/skills')
  const externalRepoSkill = path.join(temp, 'external-skill-repo/install-tool')
  await mkdir(path.join(personalDir, 'my-sql-helper'), { recursive: true })
  await mkdir(path.join(personalDir, 'workspace-pm'), { recursive: true })
  await mkdir(path.join(personalDir, '.system/hidden'), { recursive: true })
  await mkdir(externalRepoSkill, { recursive: true })

  await writeFile(path.join(personalDir, 'my-sql-helper/SKILL.md'), '---\nname: my-sql-helper\ndescription: SQL review helper\n---\nbody\n')
  await writeFile(path.join(personalDir, 'workspace-pm/SKILL.md'), '---\nname: workspace-pm\ndescription: duplicate\n---\nbody\n')
  await writeFile(path.join(personalDir, '.system/hidden/SKILL.md'), '---\nname: hidden\ndescription: sys\n---\nbody\n')
  await writeFile(path.join(externalRepoSkill, 'SKILL.md'), '---\nname: install-tool\ndescription: External installer\n---\nbody\n')
  await symlink(externalRepoSkill, path.join(personalDir, 'install-tool'), 'dir')

  const res = await discoverPersonalSkills(root, { userHome: fakeHome, silent: true })
  assert.equal(res.total, 3)
  assert.equal(res.promotable, 1)
  const byName = Object.fromEntries(res.skills.map(s => [s.name, s.status]))
  assert.deepEqual(byName, {
    'my-sql-helper': 'personal-candidate',
    'install-tool': 'installed-link',
    'workspace-pm': 'in-workspace',
  })
}))

test('installGitHooks manages pre-push gate safely without clobbering custom hooks', async () => fixture(async (_temp, root) => {
  execFileSync('git', ['init', '-q'], { cwd: root })
  const installed = await installGitHooks(root, {}, { log: () => {} })
  assert.equal(installed.installed, true)
  const hookRaw = await readFile(installed.hookPath, 'utf8')
  assert.match(hookRaw, /npm run check:workspace/)
  assert.match(hookRaw, /npm run check:content/)

  const removed = await installGitHooks(root, { remove: true }, { log: () => {} })
  assert.equal(removed.removed, true)

  // Custom hook must not be overwritten or deleted unless --force
  await writeFile(installed.hookPath, '#!/bin/sh\necho custom\n')
  await assert.rejects(() => installGitHooks(root, {}, { log: () => {} }), /自定义 pre-push/)
  await assert.rejects(() => installGitHooks(root, { remove: true }, { log: () => {} }), /并非由 ai-workspace 创建/)
  await installGitHooks(root, { force: true }, { log: () => {} })
  assert.match(await readFile(installed.hookPath, 'utf8'), /Managed by ai-workspace/)
}))


test('pre-push guard blocks history rewrite and ref deletion but lets fast-forward through', async () => fixture(async (temp) => {
  const git = (cwd, ...args) => execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@t', ...args], { cwd, encoding: 'utf8' }).trim()
  const remote = path.join(temp, 'remote.git')
  const work = path.join(temp, 'work')
  execFileSync('git', ['init', '-q', '--bare', remote])
  execFileSync('git', ['init', '-q', work])
  const commit = async (name) => { await writeFile(path.join(work, name), name); git(work, 'add', '.'); git(work, 'commit', '-q', '-m', name); return git(work, 'rev-parse', 'HEAD') }
  const zero = '0'.repeat(40)
  const run = (line, env = {}) => spawnSync('sh', ['-c', PUSH_GUARD_SCRIPT], { cwd: work, input: line, encoding: 'utf8', env: { ...process.env, ...env } })
  const first = await commit('a')
  const second = await commit('b')
  git(work, 'checkout', '-q', '-b', 'side', first)
  const forked = await commit('c')

  assert.equal(run(`refs/heads/main ${second} refs/heads/main ${zero}\n`).status, 0, 'new branch passes')
  assert.equal(run(`refs/heads/main ${second} refs/heads/main ${first}\n`).status, 0, 'fast-forward passes')
  const rewrite = run(`refs/heads/side ${forked} refs/heads/main ${second}\n`)
  assert.equal(rewrite.status, 1, 'non-fast-forward is blocked')
  assert.match(rewrite.stderr, /改写远端历史/)
  const del = run(`(delete) ${zero} refs/heads/main ${second}\n`)
  assert.equal(del.status, 1, 'deletion is blocked')
  assert.match(del.stderr, /删除远端引用 refs\/heads\/main/, 'message names the ref')
  assert.equal(run(`refs/heads/side ${forked} refs/heads/main ${'f'.repeat(40)}\n`).status, 1, 'unknown remote commit is blocked')
  assert.equal(run(`refs/heads/side ${forked} refs/heads/main ${second}\n`, { AI_WORKSPACE_ALLOW_FORCE_PUSH: '1' }).status, 0, 'explicit override passes')
}))


test('installed pre-push hook in a business repo without check scripts allows normal push and blocks force push', async () => fixture(async (temp) => {
  const git = (cwd, ...args) => execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@t', ...args], { cwd, encoding: 'utf8', stdio: 'pipe' })
  const remote = path.join(temp, 'remote.git')
  const work = path.join(temp, 'biz')
  execFileSync('git', ['init', '-q', '--bare', remote])
  execFileSync('git', ['init', '-q', '-b', 'main', work])
  git(work, 'remote', 'add', 'origin', remote)
  await installGitHooks(work, {}, { log: () => {} })
  await writeFile(path.join(work, 'package.json'), '{"scripts":{}}')
  const commit = async (name) => { await writeFile(path.join(work, name), name); git(work, 'add', '.'); git(work, 'commit', '-q', '-m', name) }
  await commit('a')
  git(work, 'push', '-q', 'origin', 'main')
  await commit('b')
  git(work, 'push', '-q', 'origin', 'main')
  git(work, 'reset', '-q', '--hard', 'HEAD~1')
  await commit('c')
  assert.throws(() => git(work, 'push', '-q', '--force', 'origin', 'main'), /改写远端历史/)
  assert.throws(() => git(work, 'push', '-q', 'origin', '--delete', 'main'), /删除远端引用/)
  assert.doesNotThrow(() => execFileSync('git', ['push', '-q', '--force', 'origin', 'main'], { cwd: work, stdio: 'pipe', env: { ...process.env, AI_WORKSPACE_ALLOW_FORCE_PUSH: '1' } }))
}))


test('ensureChildAgentEntry appends multiple parent workspaces idempotently and warns when handwritten AGENTS.md misses second workspace', async () => fixture(async (temp) => {
  const spaceA = path.join(temp, 'alpha-workspace')
  const spaceB = path.join(temp, 'beta-workspace')
  const sharedDir = path.join(temp, 'shared-svc')
  const customSharedDir = path.join(temp, 'custom-shared')
  await mkdir(path.join(spaceA, 'code'), { recursive: true })
  await mkdir(path.join(spaceB, 'code'), { recursive: true })
  await mkdir(sharedDir, { recursive: true })
  await mkdir(customSharedDir, { recursive: true })

  await writeFile(path.join(spaceA, 'AGENTS.md'), '# Alpha\n<!-- BEGIN ai-workspace managed projects -->\n<!-- END ai-workspace managed projects -->\n')
  await writeFile(path.join(spaceB, 'AGENTS.md'), '# Beta\n<!-- BEGIN ai-workspace managed projects -->\n<!-- END ai-workspace managed projects -->\n')
  await writeFile(path.join(spaceA, 'code/projects.example.json'), JSON.stringify({ version: 1, workspace: { name: 'Alpha项目' }, roles: [], projects: [] }))
  await writeFile(path.join(spaceB, 'code/projects.example.json'), JSON.stringify({ version: 1, workspace: { name: 'Beta项目' }, roles: [], projects: [] }))

  // 1. Space A binds shared-svc first -> creates managed parent-links block
  await addProject(spaceA, '../shared-svc', { note: '公共底层服务' }, { log: () => {} })
  let sharedAgents = await readFile(path.join(sharedDir, 'AGENTS.md'), 'utf8')
  assert.ok(sharedAgents.includes(CHILD_PARENTS_BEGIN) && sharedAgents.includes(CHILD_PARENTS_END))
  assert.match(sharedAgents, /- \[Alpha项目 · workspace 工作规则\]\(\.\.\/alpha-workspace\/AGENTS\.md\)/)

  // Developer adds repo-specific notes below the managed block
  await writeFile(path.join(sharedDir, 'AGENTS.md'), sharedAgents + '\n- 本仓单测：pytest\n')

  // 2. Space B also binds shared-svc -> appends Beta link while preserving repo-specific notes
  const logsB = []
  await addProject(spaceB, '../shared-svc', { note: '公共底层服务' }, { log: l => logsB.push(l) })
  sharedAgents = await readFile(path.join(sharedDir, 'AGENTS.md'), 'utf8')
  assert.match(sharedAgents, /- \[Alpha项目 · workspace 工作规则\]\(\.\.\/alpha-workspace\/AGENTS\.md\)/)
  assert.match(sharedAgents, /- \[Beta项目 · workspace 工作规则\]\(\.\.\/beta-workspace\/AGENTS\.md\)/)
  assert.match(sharedAgents, /- 本仓单测：pytest/)
  assert.match(logsB.join('\n'), /追加本空间回指入口/)

  // 3. Re-running from either workspace is strictly idempotent
  const snapshotBefore = sharedAgents
  assert.equal(await ensureChildAgentEntry(sharedDir, spaceA, { id: 'shared-svc' }, { path: '../shared-svc' }, { log: () => {} }), false)
  assert.equal(await ensureChildAgentEntry(sharedDir, spaceB, { id: 'shared-svc' }, { path: '../shared-svc' }, { log: () => {} }), false)
  assert.equal(await readFile(path.join(sharedDir, 'AGENTS.md'), 'utf8'), snapshotBefore)

  // 4. Handwritten AGENTS.md pointing only to Alpha stays untouched, silent for Alpha, but warns Beta
  const customRaw = '# 自定义入口\n先读 ../alpha-workspace/AGENTS.md 与本仓 docs/规范.md。\n'
  await writeFile(path.join(customSharedDir, 'AGENTS.md'), customRaw)
  const alphaLogs = []
  const betaLogs = []
  assert.equal(await ensureChildAgentEntry(customSharedDir, spaceA, { id: 'custom-shared' }, { path: '../custom-shared' }, { log: l => alphaLogs.push(l) }), false)
  assert.equal(alphaLogs.length, 0)
  assert.equal(await ensureChildAgentEntry(customSharedDir, spaceB, { id: 'custom-shared' }, { path: '../custom-shared' }, { log: l => betaLogs.push(l) }), false)
  assert.equal(await readFile(path.join(customSharedDir, 'AGENTS.md'), 'utf8'), customRaw)
  assert.match(betaLogs.join('\n'), /尚未包含指向 \.\.\/beta-workspace\/AGENTS\.md 的回指链接/)
}))

test('initConfig and addProject report local config changes once without asking for a session restart', async () => fixture(async (_temp, root) => {
  await mkdir(path.join(root, '.agents/skills/demo'), { recursive: true })
  await writeFile(path.join(root, '.agents/skills/demo/SKILL.md'), '---\nname: demo\ndescription: demo\n---\nbody\n')
  await writeFile(path.join(root, 'AGENTS.md'), '# Hub\n<!-- BEGIN ai-workspace managed projects -->\n<!-- END ai-workspace managed projects -->\n')
  await writeFile(path.join(root, 'code/projects.example.json'), JSON.stringify({
    version: 1,
    workspace: { name: 'ReloadHub' },
    roles: [],
    projects: [],
  }))

  // First init creates the skill link; this says nothing about live session permissions.
  const configNotice = '提示：本机 Agent 配置已更新，可以继续当前任务。'
  const firstLogs = []
  assert.equal(await initConfig(root, { log: l => firstLogs.push(l) }), true)
  assert.deepEqual(firstLogs, [configNotice])

  // Second init makes no permission/skill changes -> silent
  const secondLogs = []
  assert.equal(await initConfig(root, { log: l => secondLogs.push(l) }), false)
  assert.equal(secondLogs.length, 0)

  // Adding a new external project updates both client configs but emits only one notice.
  const addLogs = []
  await addProject(root, '../business', { note: '业务仓' }, { log: l => addLogs.push(l) })
  assert.equal(addLogs.filter(l => l === configNotice).length, 1)
  assert.doesNotMatch(addLogs.join('\n'), /重开|重启/)

  // Updating the note does not change either client config.
  const noteLogs = []
  await addProject(root, '../business', { note: '更新备注' }, { log: l => noteLogs.push(l) })
  assert.ok(!noteLogs.includes(configNotice))
}))

test('checkVerifySkills accepts compliant verify-<id> skills and rejects unregistered IDs, missing sections, broken links or personal home paths', async () => fixture(async (_temp, root) => {
  const cfg = config([{ id: 'web', name: 'Web', path: '../business' }])
  // Built-in verify-workspace is ignored even without a registered project id
  await mkdir(path.join(root, '.agents/skills/verify-workspace'), { recursive: true })
  await writeFile(path.join(root, '.agents/skills/verify-workspace/SKILL.md'), '---\nname: verify-workspace\ndescription: builtin\n---\n# Builtin\n')
  assert.deepEqual(await checkVerifySkills(cfg, root), { checked: 0, skills: [] })

  const validSkill = [
    '---',
    'name: verify-web',
    'description: 针对 web 工程的端到端复验',
    '---',
    '# 复验 web',
    '环境路径支持 `~/.local/bin` 与 `../business`。',
    '## 1. 前置体检（Doctor）',
    '检查依赖。',
    '## 2. 隔离启动与驱动方式',
    '从空白临时目录启动并在就绪后用 curl 驱动。',
    '## 3. 功能地图',
    '- [总览](features/README.md)',
    '- [冒烟](features/01-smoke.md)',
    '## 4. 证据留存（Proof）',
    '保存脱敏输出。',
    '## 5. 安全清理（Cleanup）',
    '停止临时进程，保留证据。',
    '',
  ].join('\n')
  const validFeature = [
    '# 冒烟路径',
    '## 子功能',
    '首页加载。',
    '## 用户视角入口',
    '访问本地临时端口。',
    '## 驱动与验收步骤',
    '1. 运行检查。',
    '## Gotchas',
    '勿杀未知进程。',
    '',
  ].join('\n')

  const skillDir = path.join(root, '.agents/skills/verify-web')
  await mkdir(path.join(skillDir, 'features'), { recursive: true })
  await writeFile(path.join(skillDir, 'SKILL.md'), validSkill)
  await writeFile(path.join(skillDir, 'features/README.md'), '# 验收索引\n\n- [冒烟](01-smoke.md)\n')
  await writeFile(path.join(skillDir, 'features/01-smoke.md'), validFeature)
  assert.deepEqual(await checkVerifySkills(cfg, root), { checked: 1, skills: ['verify-web'] })

  // 1. Unregistered project ID
  await assert.rejects(checkVerifySkills(config([]), root), /未对应已登记的业务工程 ID/)

  // 2. Missing Cleanup or Launch/Drive section in SKILL.md
  await writeFile(path.join(skillDir, 'SKILL.md'), validSkill.replace('## 5. 安全清理（Cleanup）', '## 5. 备注'))
  await assert.rejects(checkVerifySkills(cfg, root), /缺少必备二级章节「安全清理/)
  await writeFile(path.join(skillDir, 'SKILL.md'), validSkill.replace('## 2. 隔离启动与驱动方式', '## 2. 备注'))
  await assert.rejects(checkVerifySkills(cfg, root), /缺少必备二级章节「隔离启动与驱动/)
  // CLI-style Drive or Launch heading variants are accepted
  await writeFile(path.join(skillDir, 'SKILL.md'), validSkill.replace('## 2. 隔离启动与驱动方式', '## 2. 驱动方式（Drive）'))
  assert.deepEqual(await checkVerifySkills(cfg, root), { checked: 1, skills: ['verify-web'] })
  await writeFile(path.join(skillDir, 'SKILL.md'), validSkill.replace('## 2. 隔离启动与驱动方式', '## 1.1 Launch 与就绪判据'))
  assert.deepEqual(await checkVerifySkills(cfg, root), { checked: 1, skills: ['verify-web'] })
  await writeFile(path.join(skillDir, 'SKILL.md'), validSkill)

  // 3. Leaked personal home path in SKILL.md
  await writeFile(path.join(skillDir, 'SKILL.md'), validSkill + '\n脚本：/Users/alice/work/web/run.sh\n')
  await assert.rejects(checkVerifySkills(cfg, root), /不得包含本机个人绝对路径.*\/Users\/alice/)

  // 4. Broken relative link into features/
  await writeFile(path.join(skillDir, 'SKILL.md'), validSkill + '\n- [缺失](features/99-missing.md)\n')
  await assert.rejects(checkVerifySkills(cfg, root), /引用了不存在的验收文件：features\/99-missing\.md/)
  await writeFile(path.join(skillDir, 'SKILL.md'), validSkill)

  // 5. Missing one of the 4 required H2 headings in features/*.md
  await writeFile(path.join(skillDir, 'features/01-smoke.md'), validFeature.replace('## Gotchas', '## 注意'))
  await assert.rejects(checkVerifySkills(cfg, root), /缺少固定二级标题「## Gotchas」/)
  await writeFile(path.join(skillDir, 'features/01-smoke.md'), validFeature)

  // 6. Optional scripts/ directory: compliant script passes; personal path, plaintext secret or broken link fail
  await mkdir(path.join(skillDir, 'scripts'), { recursive: true })
  await writeFile(path.join(skillDir, 'scripts/doctor.sh'), '#!/usr/bin/env bash\necho "Bearer ${API_TOKEN:-}"\n')
  await writeFile(path.join(skillDir, 'SKILL.md'), validSkill + '\n- [体检脚本](scripts/doctor.sh)\n')
  assert.deepEqual(await checkVerifySkills(cfg, root), { checked: 1, skills: ['verify-web'] })

  await writeFile(path.join(skillDir, 'scripts/doctor.sh'), '#!/usr/bin/env bash\ncd /Users/alice/work/web\n')
  await assert.rejects(checkVerifySkills(cfg, root), /scripts\/doctor\.sh 不得包含本机个人绝对路径/)

  await writeFile(path.join(skillDir, 'scripts/doctor.sh'), '#!/usr/bin/env bash\ncurl -H "Authorization: Bearer abcdef1234567890xyz" http://127.0.0.1:8080\n')
  await assert.rejects(checkVerifySkills(cfg, root), /scripts\/doctor\.sh 疑似包含明文凭据/)

  await writeFile(path.join(skillDir, 'scripts/doctor.sh'), '#!/usr/bin/env bash\necho ok\n')
  await writeFile(path.join(skillDir, 'SKILL.md'), validSkill + '\n- [缺失脚本](scripts/missing.sh)\n')
  await assert.rejects(checkVerifySkills(cfg, root), /引用了不存在的验收文件：scripts\/missing\.sh/)

  await writeFile(path.join(skillDir, 'SKILL.md'), validSkill)
  assert.deepEqual(await checkVerifySkills(cfg, root), { checked: 1, skills: ['verify-web'] })

  // 7. features/README.md must stay in sync with actual features/*.md (broken links & omitted docs)
  await writeFile(path.join(skillDir, 'features/02-search.md'), validFeature)
  await writeFile(path.join(skillDir, 'features/README.md'), '# 验收索引\n\n- [冒烟](01-smoke.md)\n- [已下线](retired.md)\n')
  await assert.rejects(checkVerifySkills(cfg, root), err => {
    assert.match(err.message, /失效链接.*retired\.md/)
    assert.match(err.message, /漏列.*02-search\.md/)
    return true
  })

  await writeFile(path.join(skillDir, 'features/README.md'), '# 验收索引\n\n- [冒烟](01-smoke.md)\n- [检索](02-search.md)\n- [已下线](retired.md)\n')
  await assert.rejects(checkVerifySkills(cfg, root), /失效链接.*retired\.md/)

  await writeFile(path.join(skillDir, 'features/README.md'), '# 验收索引\n\n- [冒烟](01-smoke.md)\n')
  await assert.rejects(checkVerifySkills(cfg, root), /漏列.*02-search\.md/)

  // Valid relative link into scripts/ (including backtick label) and example links inside code fences/inline code do not false-positive
  await writeFile(path.join(skillDir, 'features/README.md'), [
    '# 验收索引',
    '脚本入口：[`scripts/doctor.sh`](../scripts/doctor.sh)，行内示例 `[假链接](ghost.md)` 不计数。',
    '- [冒烟](01-smoke.md)',
    '- [检索](02-search.md)',
    '```md',
    '- [代码块示例](code-ghost.md)',
    '```',
    '',
  ].join('\n'))
  assert.deepEqual(await checkVerifySkills(cfg, root), { checked: 1, skills: ['verify-web'] })

  // 8. features/*.md local links inside skillDir must resolve (e.g., ../scripts/*, sibling docs); external/out-of-skill/code links are ignored
  await writeFile(path.join(skillDir, 'scripts/export-smoke.sh'), '#!/usr/bin/env bash\necho ok\n')
  const featureWithLinks = [
    validFeature,
    '执行 [`export-smoke.sh`](../scripts/export-smoke.sh) 与 [检索](02-search.md)，参考 [外部正文](../../../../src/content/not-checked.md)。',
    '行内示例 `[假脚本](../scripts/inline-ghost.sh)` 不计。',
    '```md',
    '[代码块脚本](../scripts/fence-ghost.sh)',
    '```',
    '',
  ].join('\n')
  await writeFile(path.join(skillDir, 'features/01-smoke.md'), featureWithLinks)
  assert.deepEqual(await checkVerifySkills(cfg, root), { checked: 1, skills: ['verify-web'] })

  // Deleting the linked script must fail and report both the feature file and the broken link
  await rm(path.join(skillDir, 'scripts/export-smoke.sh'))
  await assert.rejects(checkVerifySkills(cfg, root), /features\/01-smoke\.md 存在失效链接：\.\.\/scripts\/export-smoke\.sh/)

  // Restoring the script passes again; a broken sibling link in another feature doc must also fail
  await writeFile(path.join(skillDir, 'scripts/export-smoke.sh'), '#!/usr/bin/env bash\necho ok\n')
  assert.deepEqual(await checkVerifySkills(cfg, root), { checked: 1, skills: ['verify-web'] })
  await writeFile(path.join(skillDir, 'features/02-search.md'), validFeature + '\n参见 [缺失页](99-gone.md)\n')
  await assert.rejects(checkVerifySkills(cfg, root), /features\/02-search\.md 存在失效链接：99-gone\.md/)
  await writeFile(path.join(skillDir, 'features/02-search.md'), validFeature)
  assert.deepEqual(await checkVerifySkills(cfg, root), { checked: 1, skills: ['verify-web'] })

  // 9. Required sections in SKILL.md and features/*.md must not be empty or placeholder-only, while honest blocker notes and concise entries pass
  await writeFile(path.join(skillDir, 'features/01-smoke.md'), validFeature.replace('1. 运行检查。', ''))
  await assert.rejects(checkVerifySkills(cfg, root), /features\/01-smoke\.md 的「## 驱动与验收步骤」内容为空/)

  for (const placeholder of ['TODO', '- TBD', '待补充。', '<填写步骤>', '<!-- 稍后补 -->', '```sh\n# TODO\n```', '无']) {
    await writeFile(path.join(skillDir, 'features/01-smoke.md'), validFeature.replace('1. 运行检查。', placeholder))
    await assert.rejects(checkVerifySkills(cfg, root), /features\/01-smoke\.md 的「## 驱动与验收步骤」(?:内容为空|仅包含占位内容)/, `placeholder should fail: ${placeholder}`)
  }

  // Honest blocker notes (even mentioning TODO) and concise 1-line entries or Gotchas "暂无" must pass
  await writeFile(path.join(skillDir, 'features/01-smoke.md'), validFeature
    .replace('1. 运行检查。', '阻塞：缺少外部测试账号 TEST_USER，暂无法跑通（TODO：待开通后补跑）。')
    .replace('勿杀未知进程。', '暂无'))
  assert.deepEqual(await checkVerifySkills(cfg, root), { checked: 1, skills: ['verify-web'] })

  // Gotchas still rejects empty or pure TODO
  await writeFile(path.join(skillDir, 'features/01-smoke.md'), validFeature.replace('勿杀未知进程。', 'TODO'))
  await assert.rejects(checkVerifySkills(cfg, root), /features\/01-smoke\.md 的「## Gotchas」仅包含占位内容/)
  await writeFile(path.join(skillDir, 'features/01-smoke.md'), validFeature)

  // SKILL.md required sections also reject empty or placeholder-only bodies
  await writeFile(path.join(skillDir, 'SKILL.md'), validSkill.replace('检查依赖。', '待补充'))
  await assert.rejects(checkVerifySkills(cfg, root), /SKILL\.md 的必备二级章节「前置体检（Doctor）」仅包含占位内容/)
  await writeFile(path.join(skillDir, 'SKILL.md'), validSkill.replace('停止临时进程，保留证据。', ''))
  await assert.rejects(checkVerifySkills(cfg, root), /SKILL\.md 的必备二级章节「安全清理（Cleanup）」内容为空/)
  await writeFile(path.join(skillDir, 'SKILL.md'), validSkill)
  assert.deepEqual(await checkVerifySkills(cfg, root), { checked: 1, skills: ['verify-web'] })
}))

test('startCommand surfaces child worktree leftovers, lagging verify-<id> skills and stale unfinished task cards', async () => fixture(async (temp, root) => {
  const git = (args, cwd, env = {}) => execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@t', '-c', 'commit.gpgsign=false', ...args], {
    cwd,
    encoding: 'utf8',
    env: { ...process.env, ...env },
  })
  git(['init', '-q'], root)
  await writeFile(path.join(root, '.gitignore'), '/code/projects.local.json\n')
  await writeFile(path.join(root, 'README.md'), '# Space\n')

  const bizDir = path.join(temp, 'business')
  git(['init', '-q', '-b', 'master'], bizDir)
  await writeFile(path.join(bizDir, 'index.js'), 'export const ok = true\n')
  git(['add', '.'], bizDir)
  git(['commit', '-qm', 'latest commit'], bizDir)

  // Create an isolated linked worktree inside child repo
  const childWt = path.join(temp, 'business-wt')
  git(['worktree', 'add', '-q', '-b', 'feat/old', childWt], bizDir)

  // Commit a verify-web skill and task cards with a 20-day-old Git commit date
  const verifyDir = path.join(root, '.agents/skills/verify-web/features')
  await mkdir(verifyDir, { recursive: true })
  const skillFile = path.join(root, '.agents/skills/verify-web/SKILL.md')
  const featFile = path.join(verifyDir, 'README.md')
  await writeFile(skillFile, '---\nname: verify-web\ndescription: test\n---\n## 前置体检\n## 证据留存\n## 安全清理\n')
  await writeFile(featFile, '# README\n')

  await mkdir(path.join(root, 'harness/tasks'), { recursive: true })
  const staleCard = path.join(root, 'harness/tasks/2026-10-01-half-done.md')
  const doneCard = path.join(root, 'harness/tasks/2026-10-01-finished.md')
  await writeFile(staleCard, '# 任务：半截功能\n- [x] 第一步\n- [ ] 第二步待办\n')
  await writeFile(doneCard, '# 任务：已结单\n- [x] 全部完成\n')

  await writeFile(path.join(root, 'code/projects.local.json'), JSON.stringify({
    version: 1,
    workspace: { name: 'HygieneSpace' },
    roles: ['RD'],
    projects: [{ id: 'web', name: 'Web', path: '../business' }],
  }))
  const twentyDaysAgoIso = new Date(Date.now() - 20 * 86_400_000).toISOString()
  git(['add', '.'], root)
  git(['commit', '-qm', 'init'], root, { GIT_AUTHOR_DATE: twentyDaysAgoIso, GIT_COMMITTER_DATE: twentyDaysAgoIso })

  const logs = []
  await startCommand(root, { log: line => logs.push(line) })
  const out = logs.join('\n')
  assert.match(out, /检测到关联仓残留 Worktree 分身：web（1 个分身）/)
  assert.match(out, /复验手册待校准：verify-web（落后代码提交 (?:19|20) 天）/)
  assert.match(out, /发现 1 张超过 14 天未更新的未结任务卡（harness\/tasks\/2026-10-01-half-done\.md/)
  assert.doesNotMatch(out, /未结任务卡[^\n]*2026-10-01-finished\.md/)
  assert.match(out, /有 1 张任务卡已勾完或标为完成，待归档（2026-10-01-finished\.md）/)

  // A fresh git clone resets all filesystem mtimes to now, but stale warnings must survive via Git commit history.
  const cloned = path.join(temp, 'cloned-space')
  git(['clone', '-q', root, cloned], temp)
  await mkdir(path.join(cloned, 'code'), { recursive: true })
  await writeFile(path.join(cloned, 'code/projects.local.json'), JSON.stringify({
    version: 1,
    workspace: { name: 'HygieneSpace' },
    roles: ['RD'],
    projects: [{ id: 'web', name: 'Web', path: '../business' }],
  }))
  const cloneLogs = []
  await startCommand(cloned, { log: line => cloneLogs.push(line) })
  const cloneOut = cloneLogs.join('\n')
  assert.match(cloneOut, /复验手册待校准：verify-web（落后代码提交 (?:19|20) 天）/)
  assert.match(cloneOut, /发现 1 张超过 14 天未更新的未结任务卡（harness\/tasks\/2026-10-01-half-done\.md/)

  // Uncommitted local edits inside verify-web (including scripts/) immediately clear the stale warning without requiring commit.
  await mkdir(path.join(cloned, '.agents/skills/verify-web/scripts'), { recursive: true })
  await writeFile(path.join(cloned, '.agents/skills/verify-web/scripts/doctor.sh'), '#!/usr/bin/env sh\necho ok\n')
  const editedLogs = []
  await startCommand(cloned, { log: line => editedLogs.push(line) })
  const editedOut = editedLogs.join('\n')
  assert.doesNotMatch(editedOut, /复验手册待校准：verify-web/)
  assert.match(editedOut, /发现 1 张超过 14 天未更新的未结任务卡（harness\/tasks\/2026-10-01-half-done\.md/)

  // Non-Git workspace falls back to file mtime gracefully.
  const plain = path.join(temp, 'plain-space')
  await mkdir(path.join(plain, '.agents/skills/verify-web/features'), { recursive: true })
  await mkdir(path.join(plain, 'harness/tasks'), { recursive: true })
  await mkdir(path.join(plain, 'code'), { recursive: true })
  const plainSkill = path.join(plain, '.agents/skills/verify-web/SKILL.md')
  const plainCard = path.join(plain, 'harness/tasks/2026-10-01-half-done.md')
  await writeFile(plainSkill, '---\nname: verify-web\ndescription: test\n---\n## 前置体检\n## 证据留存\n## 安全清理\n')
  await writeFile(plainCard, '# 任务：半截功能\n- [ ] 待办\n')
  const twentyDaysAgo = new Date(Date.now() - 20 * 86_400_000)
  await utimes(plainSkill, twentyDaysAgo, twentyDaysAgo)
  await utimes(plainCard, twentyDaysAgo, twentyDaysAgo)
  await writeFile(path.join(plain, 'code/projects.local.json'), JSON.stringify({
    version: 1,
    workspace: { name: 'PlainSpace' },
    roles: ['RD'],
    projects: [{ id: 'web', name: 'Web', path: '../business' }],
  }))
  const plainLogs = []
  await startCommand(plain, { log: line => plainLogs.push(line) })
  const plainOut = plainLogs.join('\n')
  assert.match(plainOut, /复验手册待校准：verify-web（落后代码提交 (?:19|20) 天）/)
  assert.match(plainOut, /发现 1 张超过 14 天未更新的未结任务卡（harness\/tasks\/2026-10-01-half-done\.md/)
}))

// Build markers at runtime so this test file is not itself counted as shortcut debt.
const MARK = 'short' + 'cut'
test('parseShortcutMarker reads limit/trigger and flags markers without an upgrade trigger', () => {
  assert.deepEqual(parseShortcutMarker(`  // ${MARK}: in-memory cache, move to redis above 2 nodes`), { limit: 'in-memory cache', trigger: 'move to redis above 2 nodes', noTrigger: false })
  assert.deepEqual(parseShortcutMarker(`x = 1  # ${MARK}: 单机锁，多实例部署时换分布式锁`), { limit: '单机锁', trigger: '多实例部署时换分布式锁', noTrigger: false })
  assert.equal(parseShortcutMarker(`/* ${MARK}: polling only */`).noTrigger, true)
  assert.equal(parseShortcutMarker(`-- ${MARK}: full scan`).noTrigger, true)
  // Mentions without a comment prefix are prose or strings, not deferred debt.
  for (const line of ['shortcut: plain text', 'const s = "shortcut: x, y"', 'keyboard shortcut: ctrl+k', 'url//shortcut: a, b']) {
    assert.equal(parseShortcutMarker(line), null, line)
  }
})

test('workspace:debt scans the space and linked repos, honours .gitignore and skips Markdown', async () => fixture(async (temp, root) => {
  const git = (args, cwd) => execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@t', '-c', 'commit.gpgsign=false', ...args], { cwd, encoding: 'utf8' })
  git(['init', '-q'], root)
  await writeFile(path.join(root, 'tool.mjs'), `export const a = 1 // ${MARK}: sync read, stream when files exceed 50MB\n`)
  await writeFile(path.join(root, 'notes.md'), `# ${MARK}: documented convention, not debt\n`)
  const business = path.join(temp, 'business')
  git(['init', '-q'], business)
  await writeFile(path.join(business, '.gitignore'), 'dist/\n')
  await mkdir(path.join(business, 'dist'))
  await writeFile(path.join(business, 'dist/bundle.js'), `// ${MARK}: generated, ignored\n`)
  await writeFile(path.join(business, 'worker.py'), `def run():\n    pass  # ${MARK}: no retry\n`)
  await writeFile(path.join(root, 'code/projects.local.json'), JSON.stringify(config([
    { id: 'api', name: 'API', path: '../business' },
    { id: 'gone', name: 'Gone', path: '../missing' },
  ])))
  const logs = []
  const result = await debtCommand(root, { log: line => logs.push(line) })
  assert.equal(result.total, 2)
  assert.equal(result.noTrigger, 1)
  const out = logs.join('\n')
  assert.match(out, /tool\.mjs:1 上限：sync read；升级条件：stream when files exceed 50MB/)
  assert.match(out, /worker\.py:2 \[no-trigger\] 上限：no retry/)
  assert.match(out, /gone：跳过（目录不存在）/)
  assert.doesNotMatch(out, /notes\.md|bundle\.js/)
  assert.equal(scanShortcutDebt(path.join(temp, 'not-a-repo')).ok, false)
  const startLogs = []
  await startCommand(root, { log: line => startLogs.push(line) })
  assert.match(startLogs.join('\n'), /2 条 shortcut 捷径债（1 条未写升级触发条件）/)
}))

test('initConfig generates missing media-dimensions manifest without overwriting stale ones', async () => fixture(async (_temp, root) => {
  await mkdir(path.join(root, 'public/media'), { recursive: true })
  await writeFile(path.join(root, 'public/media/sample.svg'), '<svg width="120" height="60"></svg>\n')
  await writeFile(path.join(root, 'code/projects.example.json'), JSON.stringify(config([])))
  const manifestPath = path.join(root, 'src/generated/media-dimensions.json')
  const scriptPath = fileURLToPath(new URL('./media-dimensions.mjs', import.meta.url))

  // Missing manifest before init must give an actionable error on --check
  const missingCheck = spawnSync(process.execPath, [scriptPath, '--check'], { cwd: root, encoding: 'utf8' })
  assert.notEqual(missingCheck.status, 0)
  assert.match(missingCheck.stderr, /missing|workspace:init|media:manifest/i)

  // First init creates the missing manifest
  assert.equal(await initConfig(root), true)
  const generated = JSON.parse(await readFile(manifestPath, 'utf8'))
  assert.deepEqual(generated, { './media/sample.svg': { width: 120, height: 60 } })
  const freshCheck = spawnSync(process.execPath, [scriptPath, '--check'], { cwd: root, encoding: 'utf8' })
  assert.equal(freshCheck.status, 0, freshCheck.stderr)

  // Existing stale manifest must NOT be silently overwritten by re-running initConfig
  await writeFile(manifestPath, '{}\n')
  assert.equal(await initConfig(root), false)
  assert.equal(await readFile(manifestPath, 'utf8'), '{}\n')
  const staleCheck = spawnSync(process.execPath, [scriptPath, '--check'], { cwd: root, encoding: 'utf8' })
  assert.notEqual(staleCheck.status, 0)
  assert.match(staleCheck.stderr, /stale/i)
}))

test('checkVerifySkills enforces execute permission only when manuals invoke scripts directly', { skip: process.platform === 'win32' }, async () => fixture(async (_temp, root) => {
  const cfg = config([{ id: 'web', name: 'Web', path: '../business' }])
  const skillDir = path.join(root, '.agents/skills/verify-web')
  await mkdir(path.join(skillDir, 'features'), { recursive: true })
  await mkdir(path.join(skillDir, 'scripts'), { recursive: true })
  const baseSkill = [
    '---',
    'name: verify-web',
    'description: Web 复验',
    '---',
    '# verify-web',
    '## 前置体检（Doctor）',
    '核对依赖与端口归属。',
    '## 隔离启动与驱动方式（Launch/Drive）',
    '从空白临时目录启动并驱动。',
    '## 证据留存（Proof）',
    '保留脱敏输出。',
    '## 安全清理（Cleanup）',
    '停止本次进程并保留证据。',
  ].join('\n') + '\n'
  const baseFeature = '## 子功能\n- a\n## 用户视角入口\n- /\n## 驱动与验收步骤\n- ok\n## Gotchas\n- 无\n'
  await writeFile(path.join(skillDir, 'features/README.md'), '- [冒烟](01-smoke.md)\n')
  await writeFile(path.join(skillDir, 'scripts/doctor.sh'), '#!/bin/sh\necho ok\n')
  await writeFile(path.join(skillDir, 'scripts/smoke.sh'), '#!/bin/sh\necho ok\n')
  await chmod(path.join(skillDir, 'scripts/doctor.sh'), 0o644)
  await chmod(path.join(skillDir, 'scripts/smoke.sh'), 0o644)

  // Interpreter invocations and prose mentions do not require +x
  await writeFile(path.join(skillDir, 'SKILL.md'), baseSkill + '- 运行 `sh scripts/doctor.sh` 与 `PORT=2107 bash .agents/skills/verify-web/scripts/smoke.sh`，产物见 `scripts/smoke.sh`。\n')
  await writeFile(path.join(skillDir, 'features/01-smoke.md'), baseFeature + '- 执行 `bash ../scripts/smoke.sh`\n')
  assert.deepEqual(await checkVerifySkills(cfg, root), { checked: 1, skills: ['verify-web'] })

  // Direct execution ./scripts/doctor.sh without +x must fail
  await writeFile(path.join(skillDir, 'SKILL.md'), baseSkill + '- 运行 `./scripts/doctor.sh`\n')
  await assert.rejects(checkVerifySkills(cfg, root), /SKILL\.md.*scripts\/doctor\.sh.*缺少可执行权限/)

  // Adding +x makes direct execution pass
  await chmod(path.join(skillDir, 'scripts/doctor.sh'), 0o755)
  assert.deepEqual(await checkVerifySkills(cfg, root), { checked: 1, skills: ['verify-web'] })

  // Direct execution inside features/*.md (../scripts/smoke.sh or fenced scripts/smoke.sh) without +x must fail
  await writeFile(path.join(skillDir, 'features/01-smoke.md'), baseFeature + '- 执行 `../scripts/smoke.sh`\n')
  await assert.rejects(checkVerifySkills(cfg, root), /features\/01-smoke\.md.*scripts\/smoke\.sh.*缺少可执行权限/)

  await writeFile(path.join(skillDir, 'features/01-smoke.md'), baseFeature + '```sh\nscripts/smoke.sh\n```\n')
  await assert.rejects(checkVerifySkills(cfg, root), /features\/01-smoke\.md.*scripts\/smoke\.sh.*缺少可执行权限/)

  // Switching back to sh scripts/smoke.sh passes without +x
  await writeFile(path.join(skillDir, 'features/01-smoke.md'), baseFeature + '```sh\nsh scripts/smoke.sh\n```\n')
  assert.deepEqual(await checkVerifySkills(cfg, root), { checked: 1, skills: ['verify-web'] })
}))

test('media-dimensions --ensure creates missing manifest without overwriting stale ones', async () => fixture(async (_temp, root) => {
  await mkdir(path.join(root, 'public/media'), { recursive: true })
  await writeFile(path.join(root, 'public/media/sample.svg'), '<svg width="80" height="40"></svg>\n')
  const manifestPath = path.join(root, 'src/generated/media-dimensions.json')
  const scriptPath = fileURLToPath(new URL('./media-dimensions.mjs', import.meta.url))

  const ensureCreated = spawnSync(process.execPath, [scriptPath, '--ensure'], { cwd: root, encoding: 'utf8' })
  assert.equal(ensureCreated.status, 0, ensureCreated.stderr)
  assert.deepEqual(JSON.parse(await readFile(manifestPath, 'utf8')), { './media/sample.svg': { width: 80, height: 40 } })
  const checkFresh = spawnSync(process.execPath, [scriptPath, '--check'], { cwd: root, encoding: 'utf8' })
  assert.equal(checkFresh.status, 0, checkFresh.stderr)

  await writeFile(manifestPath, '{}\n')
  const ensureExisting = spawnSync(process.execPath, [scriptPath, '--ensure'], { cwd: root, encoding: 'utf8' })
  assert.equal(ensureExisting.status, 0, ensureExisting.stderr)
  assert.equal(await readFile(manifestPath, 'utf8'), '{}\n')
  const checkStale = spawnSync(process.execPath, [scriptPath, '--check'], { cwd: root, encoding: 'utf8' })
  assert.notEqual(checkStale.status, 0)
  assert.match(checkStale.stderr, /stale/i)

  const badFlag = spawnSync(process.execPath, [scriptPath, '--chek'], { cwd: root, encoding: 'utf8' })
  assert.notEqual(badFlag.status, 0)
  assert.match(badFlag.stderr, /不支持的参数/)
  assert.equal(await readFile(manifestPath, 'utf8'), '{}\n')
}))

test('checkVerifySkills rejects missing or misspelled invoked scripts without false-positiving business repo scripts', async () => fixture(async (_temp, root) => {
  const cfg = config([{ id: 'web', name: 'Web', path: '../business' }])
  const skillDir = path.join(root, '.agents/skills/verify-web')
  await mkdir(path.join(skillDir, 'features'), { recursive: true })
  const baseSkill = [
    '---',
    'name: verify-web',
    'description: Web 复验',
    '---',
    '# verify-web',
    '## 前置体检（Doctor）',
    '核对依赖与端口归属。',
    '## 隔离启动与驱动方式（Launch/Drive）',
    '从空白临时目录启动并驱动。',
    '## 证据留存（Proof）',
    '保留脱敏输出。',
    '## 安全清理（Cleanup）',
    '停止本次进程并保留证据。',
  ].join('\n') + '\n'
  const baseFeature = '## 子功能\n- a\n## 用户视角入口\n- /\n## 驱动与验收步骤\n- ok\n## Gotchas\n- 无\n'
  await writeFile(path.join(skillDir, 'features/README.md'), '- [冒烟](01-smoke.md)\n')

  // Even when scripts/ directory does not exist at all, explicit invocation must fail
  await writeFile(path.join(skillDir, 'SKILL.md'), baseSkill + '- 运行 `bash .agents/skills/verify-web/scripts/missing.sh`\n')
  await writeFile(path.join(skillDir, 'features/01-smoke.md'), baseFeature)
  await assert.rejects(checkVerifySkills(cfg, root), /SKILL\.md.*不存在.*missing\.sh/)

  await mkdir(path.join(skillDir, 'scripts'), { recursive: true })
  await writeFile(path.join(skillDir, 'scripts/doctor.sh'), '#!/bin/sh\necho ok\n')
  await chmod(path.join(skillDir, 'scripts/doctor.sh'), 0o755)

  // Misspelled direct execution ./scripts/doctro.sh must fail
  await writeFile(path.join(skillDir, 'SKILL.md'), baseSkill + '- 运行 `./scripts/doctro.sh`\n')
  await assert.rejects(checkVerifySkills(cfg, root), /SKILL\.md.*不存在.*doctro\.sh/)

  // Misspelled interpreter invocation sh scripts/doctro.sh in SKILL.md must fail
  await writeFile(path.join(skillDir, 'SKILL.md'), baseSkill + '- 运行 `sh scripts/doctro.sh`\n')
  await assert.rejects(checkVerifySkills(cfg, root), /SKILL\.md.*不存在.*doctro\.sh/)

  // Misspelled interpreter invocation in features/*.md must fail for ../scripts/ and .agents/skills/verify-web/scripts/
  await writeFile(path.join(skillDir, 'SKILL.md'), baseSkill + '- 运行 `sh scripts/doctor.sh`\n')
  await writeFile(path.join(skillDir, 'features/01-smoke.md'), baseFeature + '- 执行 `bash -e ../scripts/missing.sh`\n')
  await assert.rejects(checkVerifySkills(cfg, root), /features\/01-smoke\.md.*不存在.*missing\.sh/)

  await writeFile(path.join(skillDir, 'features/01-smoke.md'), baseFeature + '- 执行 `../repo/.venv/bin/python .agents/skills/verify-web/scripts/missing.py`\n')
  await assert.rejects(checkVerifySkills(cfg, root), /features\/01-smoke\.md.*不存在.*missing\.py/)

  // Business-repo bare script invocation, placeholder examples, and plain prose mentions must NOT false-positive
  await writeFile(path.join(skillDir, 'features/01-smoke.md'), baseFeature + [
    '- 业务仓脚本：`PUB_API_BASE=http://127.0.0.1:2104 .venv/bin/python scripts/workbench_smoke.py`',
    '- 占位示例：`./scripts/<脚本名>.sh`',
    '- 普通说明：日志输出见 scripts/output.log。',
  ].join('\n') + '\n')
  assert.deepEqual(await checkVerifySkills(cfg, root), { checked: 1, skills: ['verify-web'] })
}))

test('task:archive moves completed and --partial tasks into archive/YYYY-MM, guards unsafe paths, and clears task:start noise', async () => fixture(async (_temp, root) => {
  const git = (args, cwd = root, env = {}) => execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@t', '-c', 'commit.gpgsign=false', ...args], {
    cwd,
    encoding: 'utf8',
    env: { ...process.env, ...env },
  })
  git(['init', '-q', '-b', 'master'])
  await mkdir(path.join(root, 'harness/tasks/2026-10-31-partial-feature'), { recursive: true })
  await writeFile(path.join(root, 'harness/tasks/README.md'), '# 任务记录\n')
  await writeFile(path.join(root, 'harness/tasks/2026-09-20-finished.md'), '# 任务：完成项\n- [x] 已完成\n')
  await writeFile(path.join(root, 'harness/tasks/2026-10-31-partial-feature/task.md'), '# 任务：部分交付\n- [x] 核心开发\n- [ ] 额外手工验收（用户叫停）\n')
  await writeFile(path.join(root, 'harness/tasks/2026-10-31-partial-feature/big.bin'), Buffer.alloc(600 * 1024, 1))
  await writeFile(path.join(root, 'harness/tasks/2026-11-01-open-still.md'), '# 任务：进行中\n- [ ] 待开发\n')
  const twentyDaysAgoIso = new Date(Date.now() - 20 * 86_400_000).toISOString()
  git(['add', '.'])
  git(['commit', '-qm', 'seed tasks'], root, { GIT_AUTHOR_DATE: twentyDaysAgoIso, GIT_COMMITTER_DATE: twentyDaysAgoIso })

  // Guardrails: missing args, reserved entries, traversal, invalid month, and open checkbox without --partial
  await assert.rejects(archiveTaskCommand(root, []), /用法/)
  await assert.rejects(archiveTaskCommand(root, ['README.md']), /保留项/)
  await assert.rejects(archiveTaskCommand(root, ['archive']), /保留项/)
  await assert.rejects(archiveTaskCommand(root, ['../config.mjs']), /非法任务路径/)
  await assert.rejects(archiveTaskCommand(root, ['2026-09-20-finished.md'], { month: '2026-13' }), /无效的归档月份/)
  await assert.rejects(archiveTaskCommand(root, ['harness/tasks/2026-10-31-partial-feature/task.md']), /--partial/)

  // --list summarizes root cards without mutating
  const listLogs = []
  const listRes = await archiveTaskCommand(root, [], { list: true }, { log: line => listLogs.push(line) })
  assert.equal(listRes.ready.length, 1)
  assert.equal(listRes.open.length, 2)
  assert.match(listLogs.join('\n'), /2026-09-20-finished\.md/)
  assert.match(listLogs.join('\n'), /≥500KB/)

  // --dry-run reports target path without creating archive directory
  const dryLogs = []
  const dryRes = await archiveTaskCommand(root, ['2026-09-20-finished.md'], { dryRun: true }, { log: line => dryLogs.push(line) })
  assert.equal(dryRes.dryRun, true)
  assert.match(dryLogs.join('\n'), /\[dry-run\] harness\/tasks\/2026-09-20-finished\.md -> harness\/tasks\/archive\/2026-09\/2026-09-20-finished\.md/)
  assert.equal(await readFile(path.join(root, 'harness/tasks/2026-09-20-finished.md'), 'utf8').then(() => true), true)

  // Archive completed file (uses git mv) and partial directory (via task.md shorthand + --partial)
  const runLogs = []
  const moved = await archiveTaskCommand(root, [
    '2026-09-20-finished.md',
    'harness/tasks/2026-10-31-partial-feature/task.md',
  ], { partial: true }, { log: line => runLogs.push(line) })
  assert.equal(moved.moved.length, 2)
  assert.match(runLogs.join('\n'), /harness\/tasks\/archive\/2026-09\/2026-09-20-finished\.md/)
  assert.match(runLogs.join('\n'), /harness\/tasks\/archive\/2026-10\/2026-10-31-partial-feature（部分交付\/保留未验项）/)
  assert.match(runLogs.join('\n'), /git ls-files --others --exclude-standard/)
  // Archived partial card retains honest unchecked box on disk
  const archivedContent = await readFile(path.join(root, 'harness/tasks/archive/2026-10/2026-10-31-partial-feature/task.md'), 'utf8')
  assert.match(archivedContent, /- \[ \] 额外手工验收/)

  // Symlink inside harness/tasks must be refused
  await symlink(path.join(root, 'harness/tasks/README.md'), path.join(root, 'harness/tasks/2026-11-02-link.md'))
  await assert.rejects(archiveTaskCommand(root, ['2026-11-02-link.md']), /符号链接/)
  await rm(path.join(root, 'harness/tasks/2026-11-02-link.md'))

  // Duplicate destination is refused without overwriting
  await writeFile(path.join(root, 'harness/tasks/2026-09-20-finished.md'), '# duplicate\n- [x] ok\n')
  await assert.rejects(archiveTaskCommand(root, ['2026-09-20-finished.md']), /目标归档路径已存在/)
  await rm(path.join(root, 'harness/tasks/2026-09-20-finished.md'))

  // Verify git mv preserved rename history in Git index, then commit before checking startCommand
  const porcelain = git(['status', '--porcelain'])
  assert.match(porcelain, /R\s+harness\/tasks\/2026-09-20-finished\.md -> harness\/tasks\/archive\/2026-09\/2026-09-20-finished\.md/)
  assert.match(porcelain, /R\s+harness\/tasks\/2026-10-31-partial-feature\/task\.md -> harness\/tasks\/archive\/2026-10\/2026-10-31-partial-feature\/task\.md/)
  git(['commit', '-qm', 'archive tasks'])

  // Untracked task card falls back to fs rename and honors explicit --month
  await writeFile(path.join(root, 'harness/tasks/ad-hoc-note.md'), '# 临时专项\n- [x] 已完成\n')
  const untrackedRes = await archiveTaskCommand(root, ['ad-hoc-note.md'], { month: '2026-08' }, { log: () => {} })
  assert.equal(untrackedRes.moved[0].destRel, 'harness/tasks/archive/2026-08/ad-hoc-note.md')
  await readFile(path.join(root, 'harness/tasks/archive/2026-08/ad-hoc-note.md'), 'utf8')
  git(['add', 'harness/tasks/archive/2026-08/ad-hoc-note.md'])
  git(['commit', '-qm', 'commit untracked archive'])

  // startCommand ignores archived partial card, flags only remaining open stale card, and warns when activeCount > activeTaskLimit
  const startLogs = []
  await startCommand(root, { log: line => startLogs.push(line) }, { activeTaskLimit: 1 })
  const startOut = startLogs.join('\n')
  assert.match(startOut, /发现 1 张超过 14 天未更新的未结任务卡（harness\/tasks\/2026-11-01-open-still\.md/)
  assert.doesNotMatch(startOut, /2026-10-31-partial-feature/)
  assert.doesNotMatch(startOut, /已有 \d+ 张活跃任务卡/)

  // Adding a second root card pushes activeCount (2) over activeTaskLimit (1)
  await writeFile(path.join(root, 'harness/tasks/2026-11-05-done.md'), '# done\n状态：已完成，2026-11-05。\n')
  const clutterLogs = []
  await startCommand(root, { log: line => clutterLogs.push(line) }, { activeTaskLimit: 1 })
  const clutterOut = clutterLogs.join('\n')
  assert.match(clutterOut, /harness\/tasks\/ 根目录已有 2 张活跃任务卡（其中 1 张已勾完或标为完成）/)
  assert.doesNotMatch(clutterOut, /待归档（/)

  // When activeCount <= activeTaskLimit, ready cards and stale review cards (>14d) still get gentle reminders, while fresh review cards stay quiet
  await writeFile(path.join(root, 'harness/tasks/2026-10-05-freeform-old.md'), '# 自由格式历史卡\n已发布并复验。\n')
  git(['add', 'harness/tasks/2026-10-05-freeform-old.md'])
  git(['commit', '-qm', 'add old freeform review card'], root, { GIT_AUTHOR_DATE: twentyDaysAgoIso, GIT_COMMITTER_DATE: twentyDaysAgoIso })
  await writeFile(path.join(root, 'harness/tasks/2026-11-24-live-ledger.md'), '# 持续发版台账\n今日刚更新。\n')
  git(['add', 'harness/tasks/2026-11-24-live-ledger.md'])
  git(['commit', '-qm', 'add fresh review ledger'])

  const gentleLogs = []
  await startCommand(root, { log: line => gentleLogs.push(line) }, { activeTaskLimit: 15 })
  const gentleOut = gentleLogs.join('\n')
  assert.match(gentleOut, /有 1 张任务卡已勾完或标为完成，待归档（2026-11-05-done\.md）/)
  assert.match(gentleOut, /发现 1 张无完成标记的任务卡超过 14 天未更新（harness\/tasks\/2026-10-05-freeform-old\.md/)
  assert.doesNotMatch(gentleOut, /2026-11-24-live-ledger\.md/)

  // Archiving the ready and stale review cards clears both gentle reminders
  await archiveTaskCommand(root, ['2026-11-05-done.md', '2026-10-05-freeform-old.md'], {}, { log: () => {} })
  const clearedLogs = []
  await startCommand(root, { log: line => clearedLogs.push(line) }, { activeTaskLimit: 15 })
  const clearedOut = clearedLogs.join('\n')
  assert.doesNotMatch(clearedOut, /待归档（/)
  assert.doesNotMatch(clearedOut, /无完成标记的任务卡超过 14 天未更新/)
  assert.doesNotMatch(clearedOut, /2026-11-24-live-ledger\.md/)
}))

test('task:archive rewrites resolvable relative links, preserves local attachments/code, and warns on uncertain targets', async () => fixture(async (_temp, root) => {
  const git = (args, cwd = root) => execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@t', '-c', 'commit.gpgsign=false', ...args], {
    cwd,
    encoding: 'utf8',
  })
  git(['init', '-q', '-b', 'master'])

  await mkdir(path.join(root, 'harness/templates'), { recursive: true })
  await mkdir(path.join(root, 'harness/tasks/archive/2026-11/2026-11-10-prior'), { recursive: true })
  await mkdir(path.join(root, 'harness/tasks/2026-11-22-dir-card/evidence'), { recursive: true })
  await mkdir(path.join(root, 'src/content/01-指南'), { recursive: true })

  await writeFile(path.join(root, 'harness/templates/task.md'), '# 模板\n')
  await writeFile(path.join(root, 'src/content/01-指南/设计 规范.md'), '# 设计规范\n')
  await writeFile(path.join(root, 'harness/tasks/archive/2026-11/2026-11-10-prior/task.md'), '# 旧卡\n')
  await writeFile(path.join(root, 'harness/tasks/2026-11-22-dir-card/evidence/shot.png'), 'png')
  await writeFile(path.join(root, 'harness/tasks/2026-11-25-active-peer.md'), '# 活跃卡\n- [ ] 进行中\n')
  await writeFile(path.join(root, 'harness/tasks/2026-11-22-peer-done.md'), '# 同批同月完成卡\n- [x] 完成\n')
  await writeFile(path.join(root, 'harness/tasks/2026-10-20-peer-old.md'), '# 同批跨月完成卡\n- [x] 完成\n')

  const singleCardOriginal = [
    '# 任务：单文件链接归档测试',
    '- [x] 完成',
    '- 模板：[任务模板](../templates/task.md "原模板")',
    '- 权威正文：[设计规范](<../../src/content/01-指南/设计 规范.md#章节一>)',
    '- 编码空格：[设计规范编码](../../src/content/01-指南/设计%20规范.md#章节二)',
    '- 已归档同月卡：[前序卡](archive/2026-11/2026-11-10-prior/task.md#续接点)',
    '- 同批同月归档：[同月卡](2026-11-22-peer-done.md)',
    '- 同批跨月归档：[跨月卡](2026-10-20-peer-old.md)',
    '- 仍活跃同级卡：[活跃卡](./2026-11-25-active-peer.md)',
    '- 引用式链接：[参考][tpl-ref]',
    '- 外链与锚点：[官网](https://example.com/a) / [本节](#任务单文件链接归档测试)',
    '- 行内代码保留：`[示例](../templates/task.md)`',
    '- 跨行行内代码：`第一行',
    '[跨行代码不改](../templates/task.md)',
    '[code-ref]: ../templates/task.md`',
    '```[行首三反引号代码](../templates/task.md)```',
    '- 紧接正常链接：[模板后置](../templates/task.md)',
    '- 缺失目标：[坏链](../templates/missing.md)',
    '- 越界路径：[外部](../../../outside-repo/doc.md)',
    '',
    '```markdown',
    '[代码块内不改](../templates/task.md)',
    '[tpl-ref]: ../templates/task.md',
    '```',
    '',
    '[tpl-ref]: ../templates/task.md#节',
    '',
  ].join('\n')

  const dirCardOriginal = [
    '# 任务：目录卡链接归档测试',
    '- [x] 完成',
    '- 正文：[设计规范](../../../src/content/01-指南/设计%20规范.md)',
    '- 随目录同移附件：![截图](evidence/shot.png)',
    '- 相对点斜杠附件：[截图2](./evidence/shot.png)',
    '',
  ].join('\n')

  await writeFile(path.join(root, 'harness/tasks/2026-11-22-single-card.md'), singleCardOriginal)
  await writeFile(path.join(root, 'harness/tasks/2026-11-22-dir-card/task.md'), dirCardOriginal)
  git(['add', '.'])
  git(['commit', '-qm', 'seed link rewrite tasks'])

  // --dry-run previews rewrites and warnings without mutating source files
  const dryLogs = []
  const dryRes = await archiveTaskCommand(
    root,
    ['2026-11-22-single-card.md', '2026-11-22-peer-done.md', '2026-10-20-peer-old.md', '2026-11-22-dir-card'],
    { dryRun: true },
    { log: line => dryLogs.push(line) },
  )
  assert.equal(dryRes.dryRun, true)
  assert.equal(dryRes.moved[0].rewrittenLinks, 8)
  assert.equal(dryRes.moved[3].rewrittenLinks, 1)
  assert.ok(dryRes.moved[0].linkWarnings.some(w => w.href === '../templates/missing.md'))
  assert.ok(dryRes.moved[0].linkWarnings.some(w => w.href === '../../../outside-repo/doc.md'))
  assert.ok(dryRes.moved[0].linkWarnings.some(w => w.href === './2026-11-25-active-peer.md'))
  assert.match(dryLogs.join('\n'), /自动修正 8 条相对链接/)
  assert.match(dryLogs.join('\n'), /\.\.\/templates\/missing\.md/)
  assert.equal(await readFile(path.join(root, 'harness/tasks/2026-11-22-single-card.md'), 'utf8'), singleCardOriginal)

  // Real archive rewrites resolvable links, leaves internal/code/uncertain links intact, and stages clean rewrites
  const runLogs = []
  const res = await archiveTaskCommand(
    root,
    ['2026-11-22-single-card.md', '2026-11-22-peer-done.md', '2026-10-20-peer-old.md', '2026-11-22-dir-card'],
    {},
    { log: line => runLogs.push(line) },
  )
  assert.equal(res.moved[0].rewrittenLinks, 8)
  assert.equal(res.moved[3].rewrittenLinks, 1)

  const archivedSinglePath = path.join(root, 'harness/tasks/archive/2026-11/2026-11-22-single-card.md')
  const archivedSingle = await readFile(archivedSinglePath, 'utf8')
  assert.match(archivedSingle, /\[任务模板\]\(\.\.\/\.\.\/\.\.\/templates\/task\.md "原模板"\)/)
  assert.match(archivedSingle, /\[设计规范\]\(<\.\.\/\.\.\/\.\.\/\.\.\/src\/content\/01-指南\/设计 规范\.md#章节一>\)/)
  assert.match(archivedSingle, /\[设计规范编码\]\(\.\.\/\.\.\/\.\.\/\.\.\/src\/content\/01-指南\/设计%20规范\.md#章节二\)/)
  assert.match(archivedSingle, /\[前序卡\]\(2026-11-10-prior\/task\.md#续接点\)/)
  assert.match(archivedSingle, /\[同月卡\]\(2026-11-22-peer-done\.md\)/)
  assert.match(archivedSingle, /\[跨月卡\]\(\.\.\/2026-10\/2026-10-20-peer-old\.md\)/)
  assert.match(archivedSingle, /\[活跃卡\]\(\.\.\/\.\.\/2026-11-25-active-peer\.md\)/)
  assert.match(archivedSingle, /\[tpl-ref\]: \.\.\/\.\.\/\.\.\/templates\/task\.md#节/)
  assert.match(archivedSingle, /\[模板后置\]\(\.\.\/\.\.\/\.\.\/templates\/task\.md\)/)
  // External, anchor, inline code, multi-line code, line-start backtick code, fenced code, missing target, and out-of-workspace links stay untouched
  assert.match(archivedSingle, /\[官网\]\(https:\/\/example\.com\/a\) \/ \[本节\]\(#任务单文件链接归档测试\)/)
  assert.match(archivedSingle, /`\[示例\]\(\.\.\/templates\/task\.md\)`/)
  assert.match(archivedSingle, /`第一行\n\[跨行代码不改\]\(\.\.\/templates\/task\.md\)\n\[code-ref\]: \.\.\/templates\/task\.md`/)
  assert.match(archivedSingle, /```\[行首三反引号代码\]\(\.\.\/templates\/task\.md\)```/)
  assert.match(archivedSingle, /```markdown\n\[代码块内不改\]\(\.\.\/templates\/task\.md\)\n\[tpl-ref\]: \.\.\/templates\/task\.md\n```/)
  assert.match(archivedSingle, /\[坏链\]\(\.\.\/templates\/missing\.md\)/)
  assert.match(archivedSingle, /\[外部\]\(\.\.\/\.\.\/\.\.\/outside-repo\/doc\.md\)/)

  // Verify every rewritten target actually exists on disk from archivedSinglePath
  for (const rel of [
    '../../../templates/task.md',
    '../../../../src/content/01-指南/设计 规范.md',
    '2026-11-10-prior/task.md',
    '2026-11-22-peer-done.md',
    '../2026-10/2026-10-20-peer-old.md',
    '../../2026-11-25-active-peer.md',
  ]) {
    await stat(path.resolve(path.dirname(archivedSinglePath), rel))
  }

  // Directory card: external link rewritten (+2 levels), internal attachments untouched
  const archivedDirCard = await readFile(path.join(root, 'harness/tasks/archive/2026-11/2026-11-22-dir-card/task.md'), 'utf8')
  assert.match(archivedDirCard, /\[设计规范\]\(\.\.\/\.\.\/\.\.\/\.\.\/\.\.\/src\/content\/01-指南\/设计%20规范\.md\)/)
  assert.match(archivedDirCard, /!\[截图\]\(evidence\/shot\.png\)/)
  assert.match(archivedDirCard, /\[截图2\]\(\.\/evidence\/shot\.png\)/)

  // Clean tracked file rewrite is staged cleanly (no unstaged M left behind on renamed file)
  const porcelain = git(['status', '--porcelain'])
  assert.doesNotMatch(porcelain, /^RM .*2026-11-22-single-card\.md/m)

  // Tracked file with pre-existing unstaged edits & untracked extra md inside a tracked dir are rewritten on disk without being silently staged
  await mkdir(path.join(root, 'harness/tasks/2026-11-23-mixed-dir'), { recursive: true })
  await writeFile(path.join(root, 'harness/tasks/2026-11-23-mixed-dir/task.md'), '# 混合目录卡\n- [ ] 待收尾\n- 模板：[卡](../../templates/task.md)\n')
  git(['add', 'harness/tasks/2026-11-23-mixed-dir/task.md'])
  git(['commit', '-qm', 'seed mixed dir task'])
  await writeFile(path.join(root, 'harness/tasks/2026-11-23-mixed-dir/task.md'), '# 混合目录卡\n- [x] 已收尾\n- 模板：[卡](../../templates/task.md)\n')
  await writeFile(path.join(root, 'harness/tasks/2026-11-23-mixed-dir/notes.md'), '- 未跟踪附记：[卡](../../templates/task.md)\n')
  await archiveTaskCommand(root, ['2026-11-23-mixed-dir'], {}, { log: () => {} })
  const mixedTask = await readFile(path.join(root, 'harness/tasks/archive/2026-11/2026-11-23-mixed-dir/task.md'), 'utf8')
  const mixedNotes = await readFile(path.join(root, 'harness/tasks/archive/2026-11/2026-11-23-mixed-dir/notes.md'), 'utf8')
  assert.match(mixedTask, /\[卡\]\(\.\.\/\.\.\/\.\.\/\.\.\/templates\/task\.md\)/)
  assert.match(mixedNotes, /\[卡\]\(\.\.\/\.\.\/\.\.\/\.\.\/templates\/task\.md\)/)
  const mixedStatus = git(['status', '--porcelain'])
  assert.match(mixedStatus, /^\?\? harness\/tasks\/archive\/2026-11\/2026-11-23-mixed-dir\/notes\.md$/m)
  assert.match(mixedStatus, /^RM .*2026-11-23-mixed-dir\/task\.md$/m)
}))

test('task:archive preflights read-only link-rewrite cards and rolls back mid-flight rewrite failures so retries succeed', async () => fixture(async (_temp, root) => {
  const git = (args, cwd = root) => execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@t', '-c', 'commit.gpgsign=false', ...args], {
    cwd,
    encoding: 'utf8',
  })
  git(['init', '-q', '-b', 'master'])
  await mkdir(path.join(root, 'harness/templates'), { recursive: true })
  await mkdir(path.join(root, 'harness/tasks'), { recursive: true })
  await writeFile(path.join(root, 'harness/templates/task.md'), '# 模板\n')
  const okPath = path.join(root, 'harness/tasks/2026-11-24-ok.md')
  const roPath = path.join(root, 'harness/tasks/2026-11-24-readonly.md')
  await writeFile(okPath, '# 正常卡\n- [x] 完成\n- [模板](../templates/task.md)\n')
  await writeFile(roPath, '# 只读卡\n- [x] 完成\n- [模板](../templates/task.md)\n')
  git(['add', 'harness'])
  git(['commit', '-qm', 'seed preflight archive cards'])

  await chmod(roPath, 0o444)
  try {
    await assert.rejects(
      archiveTaskCommand(root, ['2026-11-24-ok.md', '2026-11-24-readonly.md'], {}, { log: () => {} }),
      /只读|不可写/,
    )
    assert.equal(existsSync(okPath), true)
    assert.equal(existsSync(roPath), true)
    assert.equal(existsSync(path.join(root, 'harness/tasks/archive')), false)
    assert.equal(git(['status', '--porcelain']), '')
  } finally {
    await chmod(roPath, 0o644)
  }

  const retryRes = await archiveTaskCommand(root, ['2026-11-24-ok.md', '2026-11-24-readonly.md'], {}, { log: () => {} })
  assert.equal(retryRes.moved.length, 2)
  assert.match(await readFile(path.join(root, 'harness/tasks/archive/2026-11/2026-11-24-ok.md'), 'utf8'), /\[模板\]\(\.\.\/\.\.\/\.\.\/templates\/task\.md\)/)
  assert.match(await readFile(path.join(root, 'harness/tasks/archive/2026-11/2026-11-24-readonly.md'), 'utf8'), /\[模板\]\(\.\.\/\.\.\/\.\.\/templates\/task\.md\)/)
  git(['commit', '-qm', 'commit retried archive'])

  // Mid-flight rewrite failure rolls back prior file writes, staging, git mv, and newly created dir
  const dirCard = path.join(root, 'harness/tasks/2026-11-25-rollback-dir')
  await mkdir(dirCard, { recursive: true })
  const taskOriginal = '# 目录卡\n- [x] 完成\n- [模板](../../templates/task.md)\n'
  const notesOriginal = '- [模板](../../templates/task.md)\n'
  await writeFile(path.join(dirCard, 'task.md'), taskOriginal)
  await writeFile(path.join(dirCard, 'notes.md'), notesOriginal)
  git(['add', 'harness/tasks/2026-11-25-rollback-dir'])
  git(['commit', '-qm', 'seed rollback dir card'])

  await assert.rejects(
    archiveTaskCommand(
      root,
      ['2026-11-25-rollback-dir'],
      { _beforeRewrite: rw => { if (rw.srcRel.endsWith('notes.md')) throw new Error('模拟中途改写失败') } },
      { log: () => {} },
    ),
    /模拟中途改写失败/,
  )
  assert.equal(await readFile(path.join(dirCard, 'task.md'), 'utf8'), taskOriginal)
  assert.equal(await readFile(path.join(dirCard, 'notes.md'), 'utf8'), notesOriginal)
  assert.equal(existsSync(path.join(root, 'harness/tasks/archive/2026-11/2026-11-25-rollback-dir')), false)
  assert.equal(git(['status', '--porcelain']), '')

  const dirRes = await archiveTaskCommand(root, ['2026-11-25-rollback-dir'], {}, { log: () => {} })
  assert.equal(dirRes.moved[0].rewrittenLinks, 2)
  assert.match(await readFile(path.join(root, 'harness/tasks/archive/2026-11/2026-11-25-rollback-dir/task.md'), 'utf8'), /\[模板\]\(\.\.\/\.\.\/\.\.\/\.\.\/templates\/task\.md\)/)
  assert.match(await readFile(path.join(root, 'harness/tasks/archive/2026-11/2026-11-25-rollback-dir/notes.md'), 'utf8'), /\[模板\]\(\.\.\/\.\.\/\.\.\/\.\.\/templates\/task\.md\)/)
}))

test('startCommand --no-pull skips git pull when origin is ahead and CLI rejects unknown start flags', async () => fixture(async (temp) => {
  const git = (args, cwd) => execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@t', '-c', 'commit.gpgsign=false', ...args], {
    cwd,
    encoding: 'utf8',
  })
  const originBare = path.join(temp, 'origin.git')
  const seedRepo = path.join(temp, 'seed')
  const mainRepo = path.join(temp, 'main')
  const peerRepo = path.join(temp, 'peer')
  const workspaceScriptPath = fileURLToPath(new URL('./workspace.mjs', import.meta.url))
  const cliArgsScriptPath = fileURLToPath(new URL('./cli-args.mjs', import.meta.url))
  const harnessConfigPath = fileURLToPath(new URL('../harness/config.mjs', import.meta.url))
  const harnessRolesPath = fileURLToPath(new URL('../harness/roles.json', import.meta.url))

  git(['init', '--bare', '-q', '-b', 'master', originBare], temp)
  git(['clone', '-q', originBare, seedRepo], temp)
  await mkdir(path.join(seedRepo, 'code'), { recursive: true })
  await mkdir(path.join(seedRepo, 'scripts'), { recursive: true })
  await mkdir(path.join(seedRepo, 'harness'), { recursive: true })
  await copyFile(workspaceScriptPath, path.join(seedRepo, 'scripts/workspace.mjs'))
  await copyFile(cliArgsScriptPath, path.join(seedRepo, 'scripts/cli-args.mjs'))
  await copyFile(harnessConfigPath, path.join(seedRepo, 'harness/config.mjs'))
  await copyFile(harnessRolesPath, path.join(seedRepo, 'harness/roles.json'))
  await writeFile(path.join(seedRepo, 'README.md'), '# Space\n')
  await writeFile(path.join(seedRepo, 'code/projects.example.json'), JSON.stringify(config([])))
  git(['add', '.'], seedRepo)
  git(['commit', '-qm', 'init'], seedRepo)
  git(['push', '-q', 'origin', 'master'], seedRepo)

  git(['clone', '-q', originBare, mainRepo], temp)
  await writeFile(path.join(mainRepo, 'code/projects.local.json'), JSON.stringify({ ...config([]), role: undefined, roles: ['POM'] }))
  const initialHead = git(['rev-parse', 'HEAD'], mainRepo).trim()

  git(['clone', '-q', originBare, peerRepo], temp)
  await writeFile(path.join(peerRepo, 'remote-new.md'), '远端新提交\n')
  git(['add', 'remote-new.md'], peerRepo)
  git(['commit', '-qm', 'ahead on origin'], peerRepo)
  git(['push', '-q', 'origin', 'master'], peerRepo)

  const noPullLogs = []
  await startCommand(mainRepo, { log: line => noPullLogs.push(line) }, { noPull: true })
  assert.match(noPullLogs.join('\n'), /--no-pull/)
  assert.equal(git(['rev-parse', 'HEAD'], mainRepo).trim(), initialHead)
  assert.equal(existsSync(path.join(mainRepo, 'remote-new.md')), false)

  const mainCliPath = path.join(mainRepo, 'scripts/workspace.mjs')
  const cliNoPull = spawnSync(process.execPath, [mainCliPath, 'start', '--no-pull'], {
    cwd: mainRepo,
    encoding: 'utf8',
  })
  assert.equal(cliNoPull.status, 0, cliNoPull.stderr)
  assert.match(cliNoPull.stdout, /--no-pull/)
  assert.equal(git(['rev-parse', 'HEAD'], mainRepo).trim(), initialHead)
  assert.equal(existsSync(path.join(mainRepo, 'remote-new.md')), false)

  for (const badArgs of [['start', '--no-pul'], ['start', 'extra']]) {
    const badRes = spawnSync(process.execPath, [mainCliPath, ...badArgs], {
      cwd: mainRepo,
      encoding: 'utf8',
    })
    assert.notEqual(badRes.status, 0, `expected failure for ${badArgs.join(' ')}`)
    assert.match(badRes.stderr, /task:start 不支持的参数/)
    assert.equal(git(['rev-parse', 'HEAD'], mainRepo).trim(), initialHead)
    assert.equal(existsSync(path.join(mainRepo, 'remote-new.md')), false)
  }

  const pullLogs = []
  await startCommand(mainRepo, { log: line => pullLogs.push(line) })
  assert.match(pullLogs.join('\n'), /已同步远端/)
  assert.notEqual(git(['rev-parse', 'HEAD'], mainRepo).trim(), initialHead)
  assert.equal(existsSync(path.join(mainRepo, 'remote-new.md')), true)
}))

test('workspace CLI rejects misspelled flags, missing/flag-swallowed values, and empty --projects before mutating files', async () => fixture(async (_temp, root) => {
  const git = (args, cwd) => execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@t', '-c', 'commit.gpgsign=false', ...args], {
    cwd,
    encoding: 'utf8',
  })
  for (const dir of ['scripts', 'harness/tasks', 'code']) {
    await mkdir(path.join(root, dir), { recursive: true })
  }
  for (const file of ['scripts/workspace.mjs', 'scripts/cli-args.mjs', 'harness/config.mjs', 'harness/roles.json']) {
    await copyFile(new URL(`../${file}`, import.meta.url), path.join(root, file))
  }
  await writeFile(path.join(root, 'code/projects.example.json'), JSON.stringify(config([{ id: 'web', name: 'Web', path: '../web', repo: 'https://example.com/web.git' }])))
  const taskPath = path.join(root, 'harness/tasks/2026-12-08-demo.md')
  await writeFile(taskPath, '# 任务：演示\n\n## 待办\n- [x] 完成\n')
  git(['init', '-q'], root)
  git(['add', '.'], root)
  git(['commit', '-qm', 'init'], root)

  const cli = path.join(root, 'scripts/workspace.mjs')
  for (const args of [
    ['archive', '2026-12-08-demo.md', '--dryrun'],
    ['archive', '2026-12-08-demo.md', '--months=2026-12'],
    ['archive', '2026-12-08-demo.md', '-n'],
    ['start', '--dir'],
    ['add', '../repo', '--note', '--no-clone'],
    ['add', '../repo', '--noclone'],
    ['clone', '--projects='],
    ['clone', '--project', 'web'],
    ['init', '--projects', 'web'],
    ['hooks', '--dir'],
    ['discover', '--skill'],
    ['check', '--dry-run'],
  ]) {
    const res = spawnSync(process.execPath, [cli, ...args], { cwd: root, encoding: 'utf8' })
    assert.notEqual(res.status, 0, `expected non-zero exit for ${args.join(' ')}`)
    assert.match(res.stderr, /不支持|需要参数值/)
    assert.equal(existsSync(taskPath), true, `task card must not be moved on rejected args: ${args.join(' ')}`)
  }

  const helpArchive = spawnSync(process.execPath, [cli, 'archive', '2026-12-08-demo.md', '--help'], { cwd: root, encoding: 'utf8' })
  assert.equal(helpArchive.status, 0, helpArchive.stderr)
  assert.match(helpArchive.stdout, /task:archive/)
  assert.equal(existsSync(taskPath), true)
}))
