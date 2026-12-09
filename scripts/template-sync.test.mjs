import assert from 'node:assert/strict'
import { existsSync } from 'node:fs'
import { test } from 'node:test'
import { cp, mkdtemp, mkdir, readdir, readFile, rm, symlink, writeFile } from 'node:fs/promises'
import { fileURLToPath } from 'node:url'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { execFileSync } from 'node:child_process'
import { BUILTIN_SKILLS, VERSION_FILE, checkCommand, fetchSnapshot, initCommand, isTemplateOwned, parseTemplateCliArgs, pullCommand, runTemplateCli, writeVersionFile } from './template-sync.mjs'

const git = (args, cwd) => execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@t', '-c', 'commit.gpgsign=false', ...args], { cwd, encoding: 'utf8' })

async function makeTemplate() {
  const dir = await mkdtemp(path.join(tmpdir(), 'tpl-sync-'))
  git(['init', '-q'], dir)
  for (const dirPath of ['src/content', 'scripts', 'harness/rules', 'harness/tasks', '.agents/skills/workspace-pm', '.claude', 'public/brand', 'public/media', 'code']) {
    await mkdir(path.join(dir, dirPath), { recursive: true })
  }
  const files = {
    'src/site.config.ts': 'template identity\n',
    'index.html': '<title>template</title>',
    'src/main.ts': 'v1\n',
    'src/content/intro.md': '模板介绍\n',
    'scripts/run.mjs': 'v1\n',
    'harness/roles.json': '{}\n',
    'harness/rules/data-security.md': 'v1\n',
    'harness/rules/my-project.md': '项目自定规则\n',
    'harness/tasks/t1.md': '任务记录\n',
    '.agents/skills/workspace-pm/SKILL.md': 'v1\n',
    '.claude/settings.json': JSON.stringify({ permissions: { allow: ['Bash(npm run check)'] } }, null, 2) + '\n',
    'public/brand/logo.png': 'brand\n',
    'public/media/.gitkeep': '',
    'public/fonts.txt': 'v1\n',
    'README.md': '模板\n',
    'code/projects.example.json': '{}\n',
  }
  for (const [file, content] of Object.entries(files)) await writeFile(path.join(dir, file), content)
  git(['add', '.'], dir)
  git(['commit', '-qm', 'v1'], dir)
  git(['tag', 'v1'], dir)
  return dir
}

async function makeSpace(template) {
  const dir = await mkdtemp(path.join(tmpdir(), 'tpl-space-'))
  git(['init', '-q'], dir)
  const snapshot = await fetchSnapshot(template, 'v1')
  await cp(snapshot, dir, { recursive: true })
  await rm(snapshot, { recursive: true, force: true })
  await writeFile(path.join(dir, 'src/content/intro.md'), '业务介绍\n')
  git(['add', '.'], dir)
  git(['commit', '-qm', 'init space'], dir)
  await writeVersionFile({ version: 1, repo: template, base: 'v1', exclude: [] }, dir)
  return dir
}

async function withFixture(run) {
  const prevTemplateRepo = process.env.AI_WORKSPACE_TEMPLATE_REPO
  delete process.env.AI_WORKSPACE_TEMPLATE_REPO
  try {
    const template = await makeTemplate()
    try {
      const space = await makeSpace(template)
      try { await run(template, space) } finally { await rm(space, { recursive: true, force: true }) }
    } finally { await rm(template, { recursive: true, force: true }) }
  } finally {
    if (prevTemplateRepo === undefined) delete process.env.AI_WORKSPACE_TEMPLATE_REPO
    else process.env.AI_WORKSPACE_TEMPLATE_REPO = prevTemplateRepo
  }
}

test('template ownership follows spec, project layers excluded', () => {
  assert.equal(isTemplateOwned('src/main.ts'), true)
  assert.equal(isTemplateOwned('public/fonts.txt'), true)
  assert.equal(isTemplateOwned('harness/roles.json'), true)
  assert.equal(isTemplateOwned('harness/rules/data-security.md'), true)
  assert.equal(isTemplateOwned('harness/rules/coding-standards.md'), true)
  assert.equal(isTemplateOwned('.github/workflows/workspace-check.yml'), true)
  assert.equal(isTemplateOwned('.agents/skills/workspace-pm/SKILL.md'), true)
  assert.equal(isTemplateOwned('.agents/skills/repo-onboard/SKILL.md'), true)
  for (const builtin of ['create-verify-skill', 'grill', 'knowledge-lint', 'learn-rule']) {
    assert.equal(isTemplateOwned(`.agents/skills/${builtin}/SKILL.md`), true, builtin)
  }
  for (const owned of ['CLAUDE.md', '.claude/settings.json', 'code/projects.schema.json', 'harness/config.mjs', 'harness/config.d.mts', '.gitignore']) {
    assert.equal(isTemplateOwned(owned), true, owned)
  }
  for (const excluded of ['src/content/intro.md', 'src/generated/x.ts', 'public/media/a.png', 'public/brand/logo.png', 'public/favicon.svg', 'harness/tasks/t1.md', 'harness/rules/my-project.md', 'README.md', 'AGENTS.md', 'code/projects.local.json', 'code/projects.example.json', 'code/groups/后端.md', 'src/content/00-开始阅读/05-项目术语表.md', '.claude/skills', '.claude/skills/workspace-pm/SKILL.md', '.claude/worktrees', '.claude/worktrees/feat/AGENTS.md', '.claude/settings.local.json', '.codex/config.toml', 'workspace.code-workspace', '.mcp.json', '.env.example', '.agents/skills/my-biz-skill/SKILL.md', '.agents/skills/verify-creative-center/SKILL.md', 'tools/ops-sync.mjs']) {
    assert.equal(isTemplateOwned(excluded), false)
  }
})

test('clean space passes check; project layers and local .claude/skills link never drift', () => withFixture(async (_template, space) => {
  await mkdir(path.join(space, '.claude'), { recursive: true })
  await symlink('../.agents/skills', path.join(space, '.claude/skills'), 'dir')
  const result = await checkCommand(space)
  assert.equal(result.skipped, undefined)
  assert.deepEqual(result.plan, { modified: [], missing: [], extra: [] })
}))

test('modified template file is reported as drift', () => withFixture(async (_template, space) => {
  await writeFile(path.join(space, 'scripts/run.mjs'), '私改\n')
  await writeFile(path.join(space, 'src/content/intro.md'), '再改业务内容也不算漂移\n')
  const { plan } = await checkCommand(space)
  assert.deepEqual(plan.modified, ['scripts/run.mjs'])
  assert.equal(plan.missing.length, 0)
}))

test('exclude entries silence owned-path drift', () => withFixture(async (template, space) => {
  await writeVersionFile({ version: 1, repo: template, base: 'v1', exclude: ['harness/roles.json'] }, space)
  await writeFile(path.join(space, 'harness/roles.json'), '{"local":true}\n')
  const { plan } = await checkCommand(space)
  assert.deepEqual(plan.modified, [])
}))

test('pull updates template files, records version, keeps project layers', () => withFixture(async (template, space) => {
  await writeFile(path.join(template, 'scripts/run.mjs'), 'v2\n')
  await writeFile(path.join(template, 'src/extra.ts'), '新增\n')
  git(['add', '.'], template)
  git(['commit', '-qm', 'v2'], template)
  git(['tag', 'v2'], template)
  const branding = { 'index.html': '<title>项目</title>', 'src/site.config.ts': '项目品牌配置' }
  for (const [file, value] of Object.entries(branding)) await writeFile(path.join(space, file), value)
  const result = await pullCommand(space, 'v2')
  for (const [file, value] of Object.entries(branding)) assert.equal(await readFile(path.join(space, file), 'utf8'), value)
  assert.equal(result.applied, 2)
  assert.equal(await readFile(path.join(space, 'scripts/run.mjs'), 'utf8'), 'v2\n')
  assert.equal(await readFile(path.join(space, 'src/extra.ts'), 'utf8'), '新增\n')
  assert.equal(JSON.parse(await readFile(path.join(space, '.template-version.json'), 'utf8')).base, 'v2')
  git(['add', '.'], space)
  git(['commit', '-qm', 'sync v2'], space)
  assert.equal(await readFile(path.join(space, 'src/content/intro.md'), 'utf8'), '业务介绍\n')
  assert.equal(await readFile(path.join(space, 'harness/rules/my-project.md'), 'utf8'), '项目自定规则\n')
  const check = await checkCommand(space)
  assert.deepEqual(check.plan, { modified: [], missing: [], extra: [] })
}))

test('pull refuses uncommitted changes on template-owned paths only', () => withFixture(async (template, space) => {
  await writeFile(path.join(space, 'scripts/run.mjs'), '未提交\n')
  await assert.rejects(pullCommand(space, 'v1'), /未提交/)
  git(['checkout', '--', 'scripts/run.mjs'], space)
  await writeFile(path.join(space, 'src/content/intro.md'), '业务层未提交可继续\n')
  await writeFile(path.join(template, 'scripts/run.mjs'), 'v2\n')
  git(['add', '.'], template)
  git(['commit', '-qm', 'v2'], template)
  git(['tag', 'v2'], template)
  await pullCommand(space, 'v2')
}))

test('pull never deletes project files removed by template', () => withFixture(async (template, space) => {
  await writeFile(path.join(template, 'scripts/run.mjs'), 'v2\n')
  git(['add', '.'], template)
  git(['commit', '-qm', 'v2'], template)
  git(['tag', 'v2'], template)
  await pullCommand(space, 'v2')
  git(['add', '.'], space)
  git(['commit', '-qm', 'sync v2'], space)
  git(['rm', '-q', 'src/main.ts'], template)
  git(['commit', '-qm', 'v3'], template)
  git(['tag', 'v3'], template)
  const result = await pullCommand(space, 'v3')
  assert.equal(result.applied, 0)
  assert.ok(result.plan.extra.includes('src/main.ts'))
  assert.equal(await readFile(path.join(space, 'src/main.ts'), 'utf8'), 'v1\n')
}))

test('init keeps existing version file', () => withFixture(async (template, space) => {
  const message = await initCommand(space, template, 'v2')
  assert.match(message, /已存在/)
  assert.equal(JSON.parse(await readFile(path.join(space, '.template-version.json'), 'utf8')).base, 'v1')
}))

test('pull and check support repo override without mutating recorded remote repo', () => withFixture(async (template, space) => {
  await writeVersionFile({ version: 1, repo: 'https://invalid.example.invalid/tpl.git', base: 'v1', exclude: [] }, space)
  await writeFile(path.join(space, '.mcp.json'), '{"mcpServers":{"gitee":{"command":"npx","env":{"GITEE_TOKEN":"${GITEE_TOKEN}"}}}}\n')
  await writeFile(path.join(template, 'scripts/run.mjs'), 'v2\n')
  git(['add', '.'], template)
  git(['commit', '-qm', 'v2'], template)
  git(['tag', 'v2'], template)

  const pulled = await pullCommand(space, 'v2', { repo: template })
  assert.equal(pulled.applied, 1)
  const savedVersion = JSON.parse(await readFile(path.join(space, '.template-version.json'), 'utf8'))
  assert.equal(savedVersion.repo, 'https://invalid.example.invalid/tpl.git')
  assert.equal(savedVersion.base, 'v2')
  assert.match(await readFile(path.join(space, '.mcp.json'), 'utf8'), /GITEE_TOKEN/)

  const checked = await checkCommand(space, { repo: template })
  assert.deepEqual(checked.plan, { modified: [], missing: [], extra: [] })
}))

test('.claude/settings.json allows project extensions without drift and merges template baseline on pull', () => withFixture(async (template, space) => {
  const customSettings = {
    permissions: {
      allow: [
        'Bash(npm run check)',
        'Bash(npm --prefix * test*)',
        'Bash(*/.venv/bin/python -m unittest*)',
      ],
    },
    hooks: {
      PostToolUse: [{ matcher: 'Edit', hooks: [{ type: 'command', command: 'echo ok' }] }],
    },
  }
  await writeFile(path.join(space, '.claude/settings.json'), JSON.stringify(customSettings, null, 2) + '\n')
  git(['add', '.claude/settings.json'], space)
  git(['commit', '-qm', 'project claude settings'], space)

  const check1 = await checkCommand(space)
  assert.deepEqual(check1.plan, { modified: [], missing: [], extra: [] })

  // Template v2 adds a new baseline allow entry
  await writeFile(
    path.join(template, '.claude/settings.json'),
    JSON.stringify({ permissions: { allow: ['Bash(npm run check)', 'Bash(npm run task:start*)'] } }, null, 2) + '\n'
  )
  git(['add', '.claude/settings.json'], template)
  git(['commit', '-qm', 'v2'], template)
  git(['tag', 'v2'], template)

  const pulled = await pullCommand(space, 'v2')
  assert.equal(pulled.applied, 1)
  const merged = JSON.parse(await readFile(path.join(space, '.claude/settings.json'), 'utf8'))
  assert.deepEqual(merged.permissions.allow, [
    'Bash(npm run check)',
    'Bash(npm --prefix * test*)',
    'Bash(*/.venv/bin/python -m unittest*)',
    'Bash(npm run task:start*)',
  ])
  assert.deepEqual(merged.hooks, customSettings.hooks)

  const check2 = await checkCommand(space)
  assert.deepEqual(check2.plan, { modified: [], missing: [], extra: [] })

  // Removing a required template baseline entry or breaking JSON is flagged as drift
  await writeFile(
    path.join(space, '.claude/settings.json'),
    JSON.stringify({ permissions: { allow: ['Bash(npm --prefix * test*)'] } }, null, 2) + '\n'
  )
  const check3 = await checkCommand(space)
  assert.deepEqual(check3.plan.modified, ['.claude/settings.json'])

  await writeFile(path.join(space, '.claude/settings.json'), '{bad json')
  const check4 = await checkCommand(space)
  assert.deepEqual(check4.plan.modified, ['.claude/settings.json'])
}))

test('BUILTIN_SKILLS matches actual skill directories in template repo (and is present in project spaces)', async () => {
  const repoRoot = fileURLToPath(new URL('../', import.meta.url))
  const entries = await readdir(path.join(repoRoot, '.agents/skills'), { withFileTypes: true })
  const actual = entries.filter(e => e.isDirectory() && e.name !== '.DS_Store').map(e => e.name).sort()
  if (existsSync(path.join(repoRoot, VERSION_FILE))) {
    for (const skill of BUILTIN_SKILLS) assert.ok(actual.includes(skill), `项目空间缺少内置技能：${skill}`)
  } else {
    assert.deepEqual([...BUILTIN_SKILLS].sort(), actual)
  }
})

test('project-owned skills (.agents/skills/<custom>) and tools/ never drift or block pull, while new template skills sync cleanly', () => withFixture(async (template, space) => {
  await mkdir(path.join(space, '.agents/skills/creative-audit'), { recursive: true })
  await mkdir(path.join(space, 'tools'), { recursive: true })
  await writeFile(path.join(space, '.agents/skills/creative-audit/SKILL.md'), '---\nname: creative-audit\ndescription: 业务自建技能\n---\n# Audit\n')
  await writeFile(path.join(space, 'tools/sync-ledger.mjs'), 'console.log("ok")\n')

  // Even uncommitted project-owned skills and tools/ neither report drift nor block template:pull
  const check1 = await checkCommand(space)
  assert.deepEqual(check1.plan, { modified: [], missing: [], extra: [] })

  // Template v2 updates built-in skill and adds a brand-new built-in skill
  await writeFile(path.join(template, '.agents/skills/workspace-pm/SKILL.md'), 'v2-pm\n')
  await mkdir(path.join(template, '.agents/skills/new-builtin-skill'), { recursive: true })
  await writeFile(path.join(template, '.agents/skills/new-builtin-skill/SKILL.md'), 'v2-new\n')
  git(['add', '.'], template)
  git(['commit', '-qm', 'v2 skills'], template)
  git(['tag', 'v2'], template)

  const pulled = await pullCommand(space, 'v2')
  assert.equal(pulled.applied, 2)
  assert.deepEqual(pulled.plan.extra, [])
  assert.equal(await readFile(path.join(space, '.agents/skills/workspace-pm/SKILL.md'), 'utf8'), 'v2-pm\n')
  assert.equal(await readFile(path.join(space, '.agents/skills/new-builtin-skill/SKILL.md'), 'utf8'), 'v2-new\n')
  assert.match(await readFile(path.join(space, '.agents/skills/creative-audit/SKILL.md'), 'utf8'), /业务自建技能/)
  assert.equal(await readFile(path.join(space, 'tools/sync-ledger.mjs'), 'utf8'), 'console.log("ok")\n')
}))

test('pull stops before writing when a newly added template skill collides with an existing project skill', () => withFixture(async (template, space) => {
  await writeFile(path.join(template, 'scripts/run.mjs'), 'v2\n')
  await mkdir(path.join(template, '.agents/skills/new-builtin-skill'), { recursive: true })
  await writeFile(path.join(template, '.agents/skills/new-builtin-skill/SKILL.md'), 'v2-template-skill\n')
  git(['add', '.'], template)
  git(['commit', '-qm', 'v2 adds colliding skill'], template)
  git(['tag', 'v2'], template)

  // 1. Uncommitted project-owned skill with same name & differing content must not be overwritten
  await mkdir(path.join(space, '.agents/skills/new-builtin-skill'), { recursive: true })
  await writeFile(path.join(space, '.agents/skills/new-builtin-skill/SKILL.md'), '项目未提交自建技能\n')
  await writeFile(path.join(space, 'src/content/intro.md'), '无关业务未提交改动\n')
  await assert.rejects(pullCommand(space, 'v2'), /撞名|冲突/)
  assert.equal(await readFile(path.join(space, '.agents/skills/new-builtin-skill/SKILL.md'), 'utf8'), '项目未提交自建技能\n')
  assert.equal(await readFile(path.join(space, 'scripts/run.mjs'), 'utf8'), 'v1\n')
  assert.equal(JSON.parse(await readFile(path.join(space, '.template-version.json'), 'utf8')).base, 'v1')

  // 2. Committed project-owned skill with same name & differing content must also stop before writing
  git(['add', '.agents/skills/new-builtin-skill'], space)
  git(['commit', '-qm', 'project custom skill'], space)
  await assert.rejects(pullCommand(space, 'v2'), /撞名|冲突/)
  assert.equal(await readFile(path.join(space, '.agents/skills/new-builtin-skill/SKILL.md'), 'utf8'), '项目未提交自建技能\n')
  assert.equal(await readFile(path.join(space, 'scripts/run.mjs'), 'utf8'), 'v1\n')

  // 3. Excluding the colliding skill in .template-version.json lets pull proceed while preserving project skill and dirty business docs
  await writeVersionFile({ version: 1, repo: template, base: 'v1', exclude: ['.agents/skills/new-builtin-skill'] }, space)
  const pulled = await pullCommand(space, 'v2')
  assert.equal(pulled.applied, 1)
  assert.equal(await readFile(path.join(space, 'scripts/run.mjs'), 'utf8'), 'v2\n')
  assert.equal(await readFile(path.join(space, '.agents/skills/new-builtin-skill/SKILL.md'), 'utf8'), '项目未提交自建技能\n')
  assert.equal(await readFile(path.join(space, 'src/content/intro.md'), 'utf8'), '无关业务未提交改动\n')
}))

test('pull stops when project skill dir has extra files under a newly added template skill name, and succeeds when content is identical', () => withFixture(async (template, space) => {
  await mkdir(path.join(template, '.agents/skills/new-builtin-skill'), { recursive: true })
  await writeFile(path.join(template, '.agents/skills/new-builtin-skill/SKILL.md'), 'v2-same\n')
  git(['add', '.'], template)
  git(['commit', '-qm', 'v2 skill'], template)
  git(['tag', 'v2'], template)

  // Identical content with an extra custom file in the same directory still collides
  await mkdir(path.join(space, '.agents/skills/new-builtin-skill'), { recursive: true })
  await writeFile(path.join(space, '.agents/skills/new-builtin-skill/SKILL.md'), 'v2-same\n')
  await writeFile(path.join(space, '.agents/skills/new-builtin-skill/local-notes.md'), '私货\n')
  await assert.rejects(pullCommand(space, 'v2'), /撞名|冲突/)

  // Removing the extra file leaves identical content, so pull succeeds cleanly
  await rm(path.join(space, '.agents/skills/new-builtin-skill/local-notes.md'))
  const pulled = await pullCommand(space, 'v2')
  assert.equal(pulled.applied, 0)
  assert.equal(JSON.parse(await readFile(path.join(space, '.template-version.json'), 'utf8')).base, 'v2')
}))

test('pull --dry-run previews changes without writing files or bumping version, and still checks collisions/JSON', () => withFixture(async (template, space) => {
  await writeFile(path.join(template, 'scripts/run.mjs'), 'v2\n')
  await writeFile(path.join(template, 'src/extra.ts'), '新增\n')
  git(['add', '.'], template)
  git(['commit', '-qm', 'v2'], template)
  git(['tag', 'v2'], template)

  // Dirty template-owned path should still allow --dry-run preview with a reminder, without mutating disk
  await writeFile(path.join(space, 'scripts/run.mjs'), '本地未提交修改\n')
  const logs = []
  const io = { log: msg => logs.push(msg), error: msg => logs.push(msg) }

  const previewRes = await pullCommand(space, 'v2', { dryRun: true })
  assert.equal(previewRes.dryRun, true)
  assert.equal(previewRes.applied, 0)
  assert.deepEqual(previewRes.plan.modified, ['scripts/run.mjs'])
  assert.deepEqual(previewRes.plan.missing, ['src/extra.ts'])
  assert.match(previewRes.dirtyMirror, /scripts\/run\.mjs/)

  await runTemplateCli(['pull', '--root', space, '--to', 'v2', '--dry-run'], io)
  const output = logs.join('\n')
  assert.match(output, /\[预览\] 从 v1 → v2 将同步 2 个模板文件/)
  assert.match(output, /将更新 1 个模板文件/)
  assert.match(output, /将新增 1 个模板文件/)
  assert.match(output, /存在未提交变更/)
  assert.equal(await readFile(path.join(space, 'scripts/run.mjs'), 'utf8'), '本地未提交修改\n')
  assert.equal(existsSync(path.join(space, 'src/extra.ts')), false)
  assert.equal(JSON.parse(await readFile(path.join(space, '.template-version.json'), 'utf8')).base, 'v1')

  // Broken local baseline JSON still fails during --dry-run
  await writeFile(path.join(template, '.claude/settings.json'), JSON.stringify({ permissions: { allow: ['Bash(npm run check)', 'Bash(npm run task:start*)'] } }, null, 2) + '\n')
  git(['add', '.claude/settings.json'], template)
  git(['commit', '-qm', 'v3'], template)
  git(['tag', 'v3'], template)
  await writeFile(path.join(space, '.claude/settings.json'), '{bad json')
  await assert.rejects(pullCommand(space, 'v3', { dryRun: true }), /有效的 JSON/)

  // Skill name collision still fails during --dry-run before writing anything
  git(['checkout', '--', '.claude/settings.json'], space)
  await mkdir(path.join(template, '.agents/skills/new-builtin-skill'), { recursive: true })
  await writeFile(path.join(template, '.agents/skills/new-builtin-skill/SKILL.md'), 'v4-tpl\n')
  git(['add', '.'], template)
  git(['commit', '-qm', 'v4'], template)
  git(['tag', 'v4'], template)
  await mkdir(path.join(space, '.agents/skills/new-builtin-skill'), { recursive: true })
  await writeFile(path.join(space, '.agents/skills/new-builtin-skill/SKILL.md'), '项目自有\n')
  await assert.rejects(pullCommand(space, 'v4', { dryRun: true }), /撞名|冲突/)
  assert.equal(await readFile(path.join(space, 'scripts/run.mjs'), 'utf8'), '本地未提交修改\n')
  assert.equal(JSON.parse(await readFile(path.join(space, '.template-version.json'), 'utf8')).base, 'v1')
}))

test('CLI rejects unknown flags, missing flag values, and positional args before touching disk', () => withFixture(async (template, space) => {
  await writeFile(path.join(template, 'scripts/run.mjs'), 'v2\n')
  git(['add', '.'], template)
  git(['commit', '-qm', 'v2'], template)
  git(['tag', 'v2'], template)

  const scriptPath = fileURLToPath(new URL('./template-sync.mjs', import.meta.url))
  const invalidInvocations = [
    ['pull', '--root', space, '--to', 'v2', '--unknown'],
    ['pull', '--root', space, '--to', 'v2', '--dryrun'],
    ['check', '--root', space, '--dry-run'],
    ['init', '--root', space, '--repo', template, '--base', 'v1', '--extra'],
    ['pull', '--root', space, '--to', '--dry-run'],
    ['pull', '--root', space, '--to', 'v2', '--repo'],
    ['pull', 'v2', '--root', space, '--to', 'v2'],
  ]
  for (const args of invalidInvocations) {
    assert.throws(() => parseTemplateCliArgs(args), /不支持|用法|参数|缺少/)
    await assert.rejects(runTemplateCli(args, { log() {}, error() {} }), /不支持|用法|参数|缺少/)
    assert.throws(
      () => execFileSync('node', [scriptPath, ...args], { cwd: space, encoding: 'utf8', stdio: 'pipe' }),
      err => err.status !== 0,
    )
  }
  assert.equal(await readFile(path.join(space, 'scripts/run.mjs'), 'utf8'), 'v1\n')
  assert.equal(JSON.parse(await readFile(path.join(space, '.template-version.json'), 'utf8')).base, 'v1')

  // --root check also targets <space> directly
  const logs = []
  await runTemplateCli(['check', '--root', space], { log: msg => logs.push(msg), error: msg => logs.push(msg) })
  assert.match(logs.join('\n'), /一致/)

  // subcommand --help returns usage without touching disk
  const helpLogs = []
  await runTemplateCli(['pull', '--help'], { log: msg => helpLogs.push(msg), error: msg => helpLogs.push(msg) })
  assert.match(helpLogs.join('\n'), /npm run template:pull -- --to <tag>.*--root/)
}))
