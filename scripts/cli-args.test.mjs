import test from 'node:test'
import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { mkdtempSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { isCliEntrypoint, parseStrictCliArgs } from './cli-args.mjs'

const repoRoot = fileURLToPath(new URL('../', import.meta.url))

test('parseStrictCliArgs accepts declared bool, value, repeatable, short alias, and positional flags', () => {
  const parsed = parseStrictCliArgs(
    ['target-item', '--dry-run', '-p', 'api', '--dir=one', '--dir', 'two'],
    {
      label: 'demo',
      boolFlags: ['dry-run'],
      valueFlags: ['projects'],
      repeatableFlags: ['dir'],
      shortAliases: { p: 'projects', d: 'dir' },
      positionals: 'optional',
    },
  )
  assert.equal(parsed.help, false)
  assert.equal(parsed.bools['dry-run'], true)
  assert.equal(parsed.values.projects, 'api')
  assert.deepEqual(parsed.lists.dir, ['one', 'two'])
  assert.deepEqual(parsed.positionals, ['target-item'])
})

test('parseStrictCliArgs handles --help/-h cleanly when allowed and rejects when disallowed', () => {
  const helpRes = parseStrictCliArgs(['--help'], { boolFlags: ['check'] })
  assert.equal(helpRes.help, true)
  assert.deepEqual(helpRes.positionals, [])

  const shortHelp = parseStrictCliArgs(['-h'], { boolFlags: ['check'] })
  assert.equal(shortHelp.help, true)

  assert.throws(
    () => parseStrictCliArgs(['--help'], { allowHelp: false, boolFlags: ['check'] }),
    /不支持的参数：--help/,
  )
})

test('parseStrictCliArgs fails closed on unknown flags, missing/flag-like values, empty =, and extra positionals', () => {
  const spec = {
    label: 'task:archive',
    usage: '用法：demo',
    boolFlags: ['dry-run'],
    valueFlags: ['month', 'projects'],
    repeatableFlags: ['dir'],
    shortAliases: { d: 'dir' },
    positionals: 'optional',
  }

  for (const args of [
    ['--dryrun'],
    ['-n'],
    ['--dry-run=true'],
    ['--month'],
    ['--month='],
    ['--month', '--dry-run'],
    ['--projects='],
    ['-d'],
    ['-d', '--dry-run'],
    ['--dir='],
    ['--month', '2026-11', '--month', '2026-12'],
    ['one', 'two'],
    ['--unknown=1'],
    ['--'],
  ]) {
    if (args.length === 1 && args[0] === '--') {
      const noPosSpec = { ...spec, positionals: 'none' }
      assert.throws(() => parseStrictCliArgs(args, noPosSpec), /不支持的参数/)
    } else {
      assert.throws(() => parseStrictCliArgs(args, spec), /不支持|需要参数值|不接受等号赋值|不一致/)
    }
  }

  assert.throws(
    () => parseStrictCliArgs(['extra'], { label: 'task:start', positionals: 'none' }),
    /task:start 不支持的参数：extra/,
  )
  assert.throws(
    () => parseStrictCliArgs(['--', 'extra'], { label: 'task:start', positionals: 'none' }),
    /task:start 不支持的参数：extra/,
  )
  const doubleDashAllowed = parseStrictCliArgs(['--', '-j', '--not-a-flag'], {
    positionals: 'many',
    allowDoubleDashTerms: true,
  })
  assert.deepEqual(doubleDashAllowed.positionals, ['-j', '--not-a-flag'])
})

test('isCliEntrypoint resolves symlinked paths reliably', () => {
  const temp = mkdtempSync(path.join(tmpdir(), 'cli-entrypoint-'))
  try {
    const target = path.join(temp, 'real.mjs')
    const link = path.join(temp, 'link.mjs')
    writeFileSync(
      target,
      `import { isCliEntrypoint } from ${JSON.stringify(path.join(repoRoot, 'scripts/cli-args.mjs'))};\n` +
      'console.log(isCliEntrypoint(import.meta.url));\n',
    )
    symlinkSync(target, link)
    const res = spawnSync(process.execPath, [link], { encoding: 'utf8' })
    assert.equal(res.status, 0, res.stderr)
    assert.equal(res.stdout.trim(), 'true')
    assert.equal(isCliEntrypoint(import.meta.url, ''), false)
  } finally {
    rmSync(temp, { recursive: true, force: true })
  }
})

test('built-in skill helper scripts reject unknown flags and extra args before mutating files', () => {
  const badProto = spawnSync(
    process.execPath,
    ['.agents/skills/workspace-pm-prototype/scripts/build-prototype.mjs', '--chek'],
    { cwd: repoRoot, encoding: 'utf8' },
  )
  assert.notEqual(badProto.status, 0)

  const extraProto = spawnSync(
    process.execPath,
    ['.agents/skills/workspace-pm-prototype/scripts/build-prototype.mjs', 'dir-a', 'dir-b'],
    { cwd: repoRoot, encoding: 'utf8' },
  )
  assert.notEqual(extraProto.status, 0)

  const helpProto = spawnSync(
    process.execPath,
    ['.agents/skills/workspace-pm-prototype/scripts/build-prototype.mjs', '--help'],
    { cwd: repoRoot, encoding: 'utf8' },
  )
  assert.equal(helpProto.status, 0, helpProto.stderr)

  const badVisual = spawnSync(
    process.execPath,
    ['.agents/skills/workspace-pm/scripts/render-visuals.mjs', 'a.json', 'out', '--chek'],
    { cwd: repoRoot, encoding: 'utf8' },
  )
  assert.notEqual(badVisual.status, 0)

  const helpVisual = spawnSync(
    process.execPath,
    ['.agents/skills/workspace-pm/scripts/render-visuals.mjs', '--help'],
    { cwd: repoRoot, encoding: 'utf8' },
  )
  assert.equal(helpVisual.status, 0, helpVisual.stderr)

  const badStartSh = spawnSync(
    'sh',
    ['.agents/skills/verify-workspace/scripts/start.sh', '--dry-run'],
    { cwd: repoRoot, encoding: 'utf8' },
  )
  assert.notEqual(badStartSh.status, 0)
  assert.match(badStartSh.stderr, /VERIFY_PORT|不支持/)

  const helpStartSh = spawnSync(
    'sh',
    ['.agents/skills/verify-workspace/scripts/start.sh', '--help'],
    { cwd: repoRoot, encoding: 'utf8' },
  )
  assert.equal(helpStartSh.status, 0, helpStartSh.stderr)
})
