import assert from 'node:assert/strict'
import { test } from 'node:test'
import { execFileSync } from 'node:child_process'
import { mkdtemp, mkdir, writeFile, readFile, realpath, rm, symlink } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { startCommand, validateConfig, resolveProjectPath, checkPaths, initConfig, selectRole, cloneProjects, loadInheritedConfig, syncClaudeLocalSettings } from './workspace.mjs'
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
