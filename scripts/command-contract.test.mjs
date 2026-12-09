import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import path from 'node:path'
import test from 'node:test'
import { fileURLToPath } from 'node:url'
import { checkSkillDocsCommandArgs, collectCliHelpContractErrors, collectGuideCommandArgErrors, createWorkspaceCommandContract } from './command-contract.mjs'

const rootDir = fileURLToPath(new URL('../', import.meta.url))

test('createWorkspaceCommandContract classifies package.json scripts into node-script, composite, and passthrough', () => {
  const contract = createWorkspaceCommandContract({ rootDir })
  assert.equal(contract.npmScripts.get('task:start')?.kind, 'node-script')
  assert.equal(contract.npmScripts.get('task:start')?.scriptRel, 'scripts/workspace.mjs')
  assert.deepEqual(contract.npmScripts.get('task:start')?.presetArgs, ['start'])
  assert.equal(contract.npmScripts.get('check:media')?.kind, 'node-script')
  assert.deepEqual(contract.npmScripts.get('check:media')?.presetArgs, ['--check'])
  assert.equal(contract.npmScripts.get('check:content')?.kind, 'composite')
  assert.equal(contract.npmScripts.get('build')?.kind, 'composite')
  assert.equal(contract.npmScripts.get('check')?.kind, 'composite')
  assert.equal(contract.npmScripts.get('dev')?.kind, 'passthrough')
  assert.equal(contract.npmScripts.get('preview')?.kind, 'passthrough')
  assert.equal(contract.npmScripts.get('test:harness')?.kind, 'passthrough')
})

test('createWorkspaceCommandContract fails closed on unregistered scripts/* and handles node runtime flags', () => {
  assert.throws(
    () => createWorkspaceCommandContract({
      packageJson: {
        scripts: {
          'demo:new': 'node scripts/demo-new.mjs',
          'demo:flagged': 'node --no-warnings scripts/demo-flagged.mjs --json',
        },
      },
    }),
    err => /demo:new -> scripts\/demo-new\.mjs/.test(err.message)
      && /demo:flagged -> scripts\/demo-flagged\.mjs/.test(err.message)
      && /SCRIPT_VALIDATORS/.test(err.message),
  )

  const contract = createWorkspaceCommandContract({
    packageJson: {
      scripts: {
        'demo:warn': 'node --no-warnings scripts/workspace.mjs start',
        'demo:env': 'node --env-file .env scripts/workspace.mjs debt',
        'demo:test': 'node --test scripts/cli-args.test.mjs',
        'demo:vite': 'vite --port 5173',
        'demo:tool': 'node tools/custom.mjs',
      },
    },
  })
  assert.equal(contract.npmScripts.get('demo:warn')?.kind, 'node-script')
  assert.deepEqual(contract.npmScripts.get('demo:warn')?.presetArgs, ['start'])
  assert.equal(contract.npmScripts.get('demo:env')?.kind, 'node-script')
  assert.deepEqual(contract.npmScripts.get('demo:env')?.presetArgs, ['debt'])
  assert.equal(contract.npmScripts.get('demo:test')?.kind, 'passthrough')
  assert.equal(contract.npmScripts.get('demo:vite')?.kind, 'passthrough')
  assert.equal(contract.npmScripts.get('demo:tool')?.kind, 'passthrough')

  const badErrors = collectGuideCommandArgErrors('doc.md', '运行 `npm run demo:warn -- --no-pul`。', contract)
  assert.equal(badErrors.length, 1)
  assert.match(badErrors[0], /doc\.md:1.*--no-pul/)
  assert.deepEqual(collectGuideCommandArgErrors('doc.md', '运行 `npm run demo:tool -- --any-flag` 与 `npm run demo:vite -- --port 5174`。', contract), [])
})

test('collectGuideCommandArgErrors accepts valid commands, placeholders, optional bracket variants, and inline bare mentions', () => {
  const contract = createWorkspaceCommandContract({ rootDir })
  const validDoc = [
    '只读巡检：`npm run task:start -- --no-pull`（或加 `--fetch`）。',
    '切换角色：`npm run workspace:role -- FE QA` 或 `npm run workspace:role -- <角色...>`。',
    '单指称：`npm run workspace:worktree`、`npm run task:archive`、`npm run workspace:add`、`npm run template:pull`。',
    '开发服务：`npm run dev -- --port 5174` 与 `npm run workspace:init [-- --clone [--projects id1,id2]]`、`npm run task:start [-- [--fetch] [--no-pull]]` 与 `npm run workspace:discover [-- [--dir <目录>] [--skills] [--json]]`。',
    '媒体：`node scripts/media-dimensions.mjs [--check | --ensure]` 与 `npm run check:content`。',
    '脚本：`node scripts/workspace.mjs add <路径|Git地址> [--note "<一句话>"]`。',
    '忽略：`npm --prefix ../other run build -- --bad`、`git log --no-merges`、`node tools/<脚本>.mjs --bad`。',
    '散文提及分隔符与普通标志：单独说明 `--` 分隔符、Git `--no-verify`、输出 `--json` 及 Mermaid `-->>` 不应报错。',
    '```sh',
    'npm ci && npm run workspace:init',
    'npm run knowledge:lint -- --stale-days 90 --today YYYY-MM-DD --json',
    'npm run workspace:worktree -- isolate <标识> [--projects id1,id2] [--base <分支>]',
    'sh .agents/skills/verify-workspace/scripts/start.sh',
    'node .agents/skills/workspace-pm/scripts/render-visuals.mjs diagrams.json out --check',
    'node .agents/skills/workspace-pm-prototype/scripts/build-prototype.mjs --check',
    '```',
    '```text',
    'npm run task:start -- --not-a-real-flag-in-prompt-text',
    '```',
  ].join('\n')

  assert.deepEqual(collectGuideCommandArgErrors('doc.md', validDoc, contract), [])
})

test('collectGuideCommandArgErrors catches misspelled flags, missing --, composite forwarding, missing args, and conflicts with exact file:line', () => {
  const contract = createWorkspaceCommandContract({ rootDir })
  const badCases = [
    { line: '运行 `npm run task:start -- --no-pul` 巡检。', match: /doc\.md:1.*--no-pul/ },
    { line: '运行 `npm run task:start --no-pull` 巡检。', match: /doc\.md:1.*加 --/ },
    { line: '运行 `npm run workspace:debt --json` 盘点。', match: /doc\.md:1.*加 --/ },
    { line: '运行 `npm run check:content -- --root dir` 检查。', match: /doc\.md:1.*复合命令/ },
    { line: '运行 `node scripts/workspace.mjs bogus` 测试。', match: /doc\.md:1.*用法/ },
    { line: '运行 `npm run workspace:worktree -- create` 建分身。', match: /doc\.md:1.*create/ },
    { line: '```sh\nnpm run workspace:worktree\n```', match: /doc\.md:2.*isolate/s },
    { line: '运行 `npm run template:pull -- --dry-run` 预览。', match: /doc\.md:1.*--to/ },
    { line: '运行 `npm run workspace:init -- --projects a` 同步。', match: /doc\.md:1.*--clone/ },
    { line: '运行 `npm run check:media -- --ensure` 检查。', match: /doc\.md:1.*不能同时传入/ },
    { line: '运行 `node .agents/skills/workspace-pm/scripts/render-visuals.mjs only-one.json` 渲染。', match: /doc\.md:1.*Usage:/ },
    { line: '运行 `node scripts/media-dimensions.mjs [--chek | --ensure]` 校验。', match: /doc\.md:1.*--chek/ },
    { line: '运行 `npm run task:start [-- --fetch] [--no-pull]` 巡检。', match: /doc\.md:1.*加 --/ },
    { line: '运行 `npm run task:start [--]` 巡检。', match: /doc\.md:1.*缺少实际参数/ },
    { line: '先跑 `npm run task:start`（加 `-- --no-pul` 只读巡检）。', match: /doc\.md:1.*悬空的 npm 透传参数片段.*-- --no-pul/ },
    { line: '支持 `-- --dir <上级目录>` 跨层级扫描。', match: /doc\.md:1.*悬空的 npm 透传参数片段.*-- --dir <上级目录>/ },
  ]

  for (const item of badCases) {
    const errors = collectGuideCommandArgErrors('doc.md', item.line, contract)
    assert.equal(errors.length, 1, `Expected 1 error for ${item.line}, got ${JSON.stringify(errors)}`)
    assert.match(errors[0], item.match)
  }
})

test('checkSkillDocsCommandArgs validates against workspace root package.json and catches bad args', () => {
  const realPom = readFileSync(path.join(rootDir, '.agents/skills/workspace-pom/SKILL.md'), 'utf8')
  assert.deepEqual(checkSkillDocsCommandArgs([['.agents/skills/workspace-pom/SKILL.md', realPom]], rootDir), [])
  const mutated = realPom.replace('--no-pull', '--no-pul')
  const errors = checkSkillDocsCommandArgs([['.agents/skills/workspace-pom/SKILL.md', mutated]], rootDir)
  assert.equal(errors.length, 1)
  assert.match(errors[0], /\.agents\/skills\/workspace-pom\/SKILL\.md:16.*--no-pul/)
})

test('collectCliHelpContractErrors verifies all registered CLI --help outputs and fails closed on broken usage', () => {
  const contract = createWorkspaceCommandContract({ rootDir })
  assert.deepEqual(collectCliHelpContractErrors(contract, { rootDir }), [])

  const syntheticThrowContract = {
    npmScripts: new Map([['demo:cmd', { kind: 'node-script', scriptRel: 'scripts/demo.mjs', presetArgs: [] }]]),
    scriptValidators: new Map([['scripts/demo.mjs', () => { throw new Error('boom') }]]),
  }
  assert.match(collectCliHelpContractErrors(syntheticThrowContract, { includeScriptValidators: false }).join('\n'), /执行 --help 抛错/)

  const syntheticEmptyContract = {
    npmScripts: new Map([['demo:cmd', { kind: 'node-script', scriptRel: 'scripts/demo.mjs', presetArgs: [] }]]),
    scriptValidators: new Map([['scripts/demo.mjs', () => ({ help: true, usage: '仅说明无命令' })]]),
  }
  assert.match(collectCliHelpContractErrors(syntheticEmptyContract, { includeScriptValidators: false }).join('\n'), /未能解析出任何本仓受管命令/)

  const syntheticPipeContract = {
    npmScripts: new Map([['demo:cmd', { kind: 'node-script', scriptRel: 'scripts/demo.mjs', presetArgs: [] }]]),
    scriptValidators: new Map([['scripts/demo.mjs', () => ({ help: true, usage: '用法：npm run demo:cmd -- --a | --b' })]]),
  }
  assert.match(collectCliHelpContractErrors(syntheticPipeContract, { includeScriptValidators: false }).join('\n'), /未加括号的 \| 分隔/)
})
