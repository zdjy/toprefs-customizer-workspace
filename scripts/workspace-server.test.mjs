import assert from 'node:assert/strict'
import { EventEmitter } from 'node:events'
import { test } from 'node:test'
import { mkdtemp, mkdir, writeFile, readFile, rm, symlink, link, readdir, stat, realpath } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { Readable } from 'node:stream'
import { resolveConfig, isFileServingAllowed } from 'vite'
import { workspaceConfigServer } from './workspace-server.mjs'
import { runProcess } from './deploy-ssh.mjs'

const config = name => JSON.stringify({ version: 1, workspace: { name }, roles: ['PM'], projects: [] })
async function client(root, overrides = {}, pluginOptions = {}) {
  let middleware
  await workspaceConfigServer(pluginOptions).configureServer({ config: { root }, middlewares: { use(value) { middleware = value } }, ...overrides })
  return async (route, { method = 'GET', body, token, headers = {}, remoteAddress = '127.0.0.1', chunks, backpressureAt = 0 } = {}) => {
    const raw = body === undefined ? '' : typeof body === 'string' ? body : JSON.stringify(body)
    const req = Readable.from(chunks || (raw ? [Buffer.from(raw)] : []))
    req.url = route.startsWith('/') ? route : `/__workspace-config/${route}`
    req.method = method
    req.headers = {
      host: '127.0.0.1:5173', 'x-workspace-request': '1',
      ...(body === undefined ? {} : { 'content-type': 'application/json' }),
      ...(token ? { authorization: `Bearer ${token}` } : {}), ...headers,
    }
    req.socket = { remoteAddress }
    const result = { status: null, headers: {}, body: null, passed: false }
    const streamed = []
    let writes = 0
    const res = Object.assign(new EventEmitter(), {
      writableEnded: false,
      destroyed: false,
      setHeader(key, value) { result.headers[key.toLowerCase()] = value },
      write(text) {
        streamed.push(text); writes++
        if (backpressureAt === writes) {
          queueMicrotask(() => { this.destroyed = true; this.emit('close') })
          return false
        }
        return true
      },
      end(text) {
        this.writableEnded = true; result.status = this.statusCode
        const rawResponse = text === undefined ? streamed.join('') : text
        result.body = result.headers['content-type']?.includes('application/x-ndjson')
          ? rawResponse.trim().split('\n').filter(Boolean).map(line => JSON.parse(line))
          : JSON.parse(rawResponse)
      },
    })
    await middleware(req, res, () => { result.passed = true })
    return result
  }
}
async function fixture(run) {
  const temp = await mkdtemp(path.join(tmpdir(), 'workspace-server-test-'))
  const root = path.join(temp, 'space')
  await mkdir(path.join(root, 'code'), { recursive: true })
  try { await run({ temp, root, filename: path.join(root, 'code/projects.local.json'), request: await client(root) }) }
  finally { await rm(temp, { recursive: true, force: true }) }
}
async function authorize(request, scope) {
  const info = await request('info')
  const result = await request('authorize', { method: 'POST', body: { approved: true, instanceId: info.body.instanceId, ...(scope ? { scope } : {}) } })
  assert.equal(result.status, 200)
  assert.match(result.body.token, /^[a-f0-9]{64}$/)
  return result.body.token
}

test('discovery reveals workspace identity and capabilities without authorizing file access', () => fixture(async ({ root, filename, request }) => {
  await writeFile(filename, config('Private workspace'))
  const info = await request('info')
  assert.deepEqual(Object.keys(info.body).sort(), ['capabilities', 'instanceId', 'name', 'path'])
  assert.equal(info.body.name, 'space')
  assert.equal(info.body.path, await realpath(root))
  assert.match(info.body.instanceId, /^[a-f0-9]{32}$/)
  assert.deepEqual(info.body.capabilities, ['content', 'navigation', 'deletion', 'deployment', 'pipeline'])
  assert.equal(info.headers['cache-control'], 'no-store')
  assert.equal(info.headers['access-control-allow-origin'], undefined)
  assert.equal((await request('settings')).status, 401)
  assert.equal((await request('content')).status, 401)
  assert.equal((await request('navigation', { method: 'PUT', body: { raw: JSON.stringify({ version: 1, order: {} }), expected: null } })).status, 401)
  assert.equal((await request('settings', { method: 'PUT', body: { raw: config('Overwrite'), expected: config('Private workspace') } })).status, 401)
  assert.equal(await readFile(filename, 'utf8'), config('Private workspace'))
  assert.equal((await request('/ordinary-page')).passed, true)
}))

test('binding needs affirmative approval, sessions revoke separately and do not survive another service', () => fixture(async ({ root, request }) => {
  for (const body of [{ approved: false }, {}, { approved: 'true' }, { approved: true, path: '/tmp' }]) {
    assert.equal((await request('authorize', { method: 'POST', body })).status, 400)
  }
  const first = await authorize(request), second = await authorize(request)
  assert.notEqual(first, second)
  assert.deepEqual((await request('settings', { token: first })).body, { raw: null })
  assert.equal((await (await client(root))('settings', { token: first })).status, 401)
  assert.equal((await request('revoke', { method: 'POST', token: first })).status, 200)
  assert.equal((await request('settings', { token: first })).status, 401)
  assert.equal((await request('settings', { token: second })).status, 200)
}))

test('a restarted or replaced service cannot accept approval for the previously displayed space', () => fixture(async ({ root, request }) => {
  const info = (await request('info')).body
  const replacement = await client(root)
  assert.notEqual((await replacement('info')).body.instanceId, info.instanceId)
  assert.equal((await replacement('authorize', { method: 'POST', body: { approved: true, instanceId: info.instanceId } })).status, 409)
  assert.equal((await request('authorize', { method: 'POST', body: { approved: true } })).status, 409)
}))

test('reject nonlocal clients, foreign Host, cross Origin, cross-site metadata and preflight', () => fixture(async ({ request }) => {
  const cases = [
    { remoteAddress: '192.168.1.2' }, { remoteAddress: '::ffff:192.168.1.2' },
    { headers: { host: 'attacker.example:5173' } }, { headers: { host: '127.0.0.1@attacker.example' } },
    { headers: { host: '127.0.0.1:5173/extra' } },
    { headers: { origin: 'https://attacker.example' } }, { headers: { origin: 'http://127.0.0.1:5174' } },
    { headers: { origin: 'null' } }, { headers: { 'sec-fetch-site': 'cross-site' } },
    { headers: { 'sec-fetch-site': 'same-site' } }, { headers: { 'x-workspace-request': undefined } },
    { method: 'OPTIONS', headers: { origin: 'http://127.0.0.1:5173' } },
  ]
  for (const options of cases) {
    const response = await request('info', options)
    assert.equal(response.status, 403, JSON.stringify(options))
    assert.equal(response.headers['cache-control'], 'no-store')
    assert.equal(response.headers['access-control-allow-origin'], undefined)
  }
  assert.equal((await request('info', { headers: { origin: 'http://127.0.0.1:5173', 'sec-fetch-site': 'same-origin' } })).status, 200)
  assert.equal((await request('info', { remoteAddress: '::ffff:127.0.0.1' })).status, 200)
  assert.equal((await request('info', { remoteAddress: '::1', headers: { host: '[::1]:5173', origin: 'http://[::1]:5173' } })).status, 200)
}))

test('authorized save creates only the fixed file, preserves raw text and detects external edits', () => fixture(async ({ root, filename, request }) => {
  const token = await authorize(request)
  const raw = `${config('First')}\n`
  const save = await request('settings', { method: 'PUT', token, body: { raw, expected: null } })
  assert.equal(save.status, 200)
  assert.deepEqual(save.body, { raw })
  assert.equal(await readFile(filename, 'utf8'), raw)
  assert.equal((await stat(filename)).mode & 0o777, 0o600)
  assert.deepEqual(await readdir(path.join(root, 'code')), ['projects.local.json'])
  await writeFile(filename, config('External edit'))
  assert.equal((await request('settings', { method: 'PUT', token, body: { raw: config('My edit'), expected: raw } })).status, 409)
  assert.equal(await readFile(filename, 'utf8'), config('External edit'))
  assert.equal((await request('settings', { method: 'PUT', token, body: { raw, expected: config('External edit'), path: '../AGENTS.md' } })).status, 400)
  assert.equal((await request('settings/../../AGENTS.md', { method: 'PUT', token, body: { raw, expected: null } })).status, 404)
}))

test('simultaneous saves with the same expected content cannot overwrite each other', () => fixture(async ({ filename, request }) => {
  const token = await authorize(request)
  const results = await Promise.all(['First', 'Second'].map(name => request('settings', { method: 'PUT', token, body: { raw: config(name), expected: null } })))
  assert.deepEqual(results.map(result => result.status).sort(), [200, 409])
  assert.equal(await readFile(filename, 'utf8'), results.find(result => result.status === 200).body.raw)
}))

test('invalid JSON, invalid settings and wrong content type never replace a valid file', () => fixture(async ({ filename, request }) => {
  const token = await authorize(request), before = config('Original')
  await writeFile(filename, before)
  for (const raw of ['{', JSON.stringify({ version: 2 }), JSON.stringify({ version: 1, workspace: { name: '' }, projects: [] }), JSON.stringify({ version: 1, workspace: { name: 'Test' }, roles: ['UNKNOWN'], projects: [] })]) {
    assert.equal((await request('settings', { method: 'PUT', token, body: { raw, expected: before } })).status, 400)
  }
  assert.equal((await request('settings', { method: 'PUT', token, body: '{' })).status, 400)
  assert.equal((await request('settings', { method: 'PUT', token, body: { raw: before } })).status, 400)
  assert.equal((await request('settings', { method: 'PUT', token, body: { raw: before, expected: before }, headers: { 'content-type': 'text/plain' } })).status, 415)
  assert.equal(await readFile(filename, 'utf8'), before)
}))

test('body and file size limits reject oversized content without a write', () => fixture(async ({ filename, request }) => {
  const token = await authorize(request), before = config('Original')
  await writeFile(filename, before)
  assert.equal((await request('settings', { method: 'PUT', token, body: { raw: config('x'.repeat(256 * 1024)), expected: before } })).status, 413)
  assert.equal((await request('settings', { method: 'PUT', token, headers: { 'content-type': 'application/json' }, chunks: [Buffer.alloc(2 * 1024 * 1024), Buffer.from('a')] })).status, 413)
  assert.equal(await readFile(filename, 'utf8'), before)
  await writeFile(filename, 'x'.repeat(256 * 1024 + 1))
  assert.equal((await request('settings', { token })).status, 413)
}))

test('reject symlinked directories, file symlinks, hardlinks and non-file targets', () => fixture(async ({ temp, root, filename, request }) => {
  const token = await authorize(request)
  const outside = path.join(temp, 'outside')
  await mkdir(outside)
  const target = path.join(outside, 'projects.local.json')
  await writeFile(target, config('Outside'))
  const check = async () => {
    assert.equal((await request('settings', { token })).status, 409)
    assert.equal((await request('settings', { method: 'PUT', token, body: { raw: config('Changed'), expected: config('Outside') } })).status, 409)
    assert.equal(await readFile(target, 'utf8'), config('Outside'))
  }
  await rm(path.join(root, 'code'), { recursive: true })
  await symlink(outside, path.join(root, 'code'), 'dir')
  await check()
  await rm(path.join(root, 'code'))
  await mkdir(path.join(root, 'code'))
  await symlink(target, filename)
  await check()
  await rm(filename)
  await link(target, filename)
  await check()
  await rm(filename)
  await mkdir(filename)
  await check()
}))

test('first save initializes a missing code directory', () => fixture(async ({ root, filename, request }) => {
  await rm(path.join(root, 'code'), { recursive: true })
  const token = await authorize(request)
  assert.deepEqual((await request('settings', { token })).body, { raw: null })
  assert.equal((await request('settings', { method: 'PUT', token, body: { raw: config('New'), expected: null } })).status, 200)
  assert.equal(await readFile(filename, 'utf8'), config('New'))
}))

test('Vite build excludes the dev-only plugin; preview has no service hook', async () => {
  const plugin = workspaceConfigServer()
  const build = await resolveConfig({ configFile: false, plugins: [plugin] }, 'build')
  assert.equal(build.plugins.some(entry => entry.name === plugin.name), false)
  assert.equal(plugin.configurePreviewServer, undefined)
})

test('Vite cannot serve personal configuration directly, retaining default and user deny patterns', async () => {
  const root = process.cwd()
  const resolved = await resolveConfig({ configFile: false, root, plugins: [workspaceConfigServer()], server: { fs: { strict: false, deny: ['**/custom-private.txt'] } } }, 'serve')
  for (const file of ['code/projects.local.json', 'code/deploy.local.json', 'code/.deploy.local.123.tmp', 'code/pipeline.local.json', 'code/pipeline-runs.local.json', 'code/.pipeline.123.tmp', '.env', '.env.local', 'server.pem', '.git/config', '.workspace-trash/123/deleted-secret.md', '.workspace-trash/123/deletion.json', '.claude/worktrees/feat/secret.md', '.claude/settings.local.json', '.codex/config.toml', 'workspace.code-workspace', 'custom-private.txt']) {
    assert.equal(isFileServingAllowed(resolved, path.join(root, file)), false, file)
  }
  assert.equal(isFileServingAllowed(resolved, path.join(root, 'code/projects.example.json')), true)
  for (const query of ['', '?raw', '?import', '?url']) {
    for (const name of ['projects.local.json', 'deploy.local.json', 'pipeline.local.json', 'pipeline-runs.local.json']) assert.equal(isFileServingAllowed(resolved, `/@fs/${path.join(root, 'code', name)}${query}`), false)
  }
  assert.ok(resolved.server.watch.ignored.includes('**/code/projects.local.json'))
  assert.ok(resolved.server.watch.ignored.includes('**/code/.projects.local.*.tmp'))
  assert.ok(resolved.server.watch.ignored.includes('**/code/deploy.local.json'))
})

test('deployment has independent authorization and never implicitly starts jobs', () => fixture(async ({ request, root }) => {
  for (const route of ['deployment/config', 'deployment/jobs', 'deployment/host-key']) assert.equal((await request(route)).status, 401)
  const settings = await authorize(request), content = await authorize(request, 'content'), deploy = await authorize(request, 'deploy')
  for (const token of [settings, content]) for (const route of ['deployment/config', 'deployment/jobs', 'deployment/host-key']) assert.equal((await request(route, { token })).status, 403)
  for (const route of ['settings', 'content']) assert.equal((await request(route, { token: deploy })).status, 403)
  const config = await request('deployment/config', { token: deploy })
  assert.equal(config.status, 200); assert.equal(config.body.raw, null); assert.equal(config.body.config.hostKey, null)
  assert.deepEqual((await request('deployment/jobs', { token: deploy })).body, { job: null })
  assert.deepEqual(await readdir(path.join(root, 'code')), [])
  assert.equal((await request('deployment/jobs', { token: deploy, method: 'POST', body: { action: 'publish', password: '', expected: null } })).status, 409)
  await request('revoke', { token: deploy, method: 'POST' })
  assert.equal((await request('deployment/config', { token: deploy })).status, 401)
  assert.equal((await request('settings', { token: settings })).status, 200)
}))

test('content and settings authorizations have separate scopes and revocation', () => fixture(async ({ root }) => {
  await mkdir(path.join(root, 'src/content'), { recursive: true })
  const request = await client(root)
  const settingsToken = await authorize(request)
  const contentToken = await authorize(request, 'content')
  for (const route of ['content', 'document', 'folder', 'navigation']) {
    assert.equal((await request(route, { token: settingsToken, method: route === 'content' ? 'GET' : route === 'folder' ? 'POST' : 'PUT', body: route === 'content' ? undefined : {} })).status, 403)
  }
  assert.equal((await request('settings', { token: contentToken })).status, 403)
  assert.equal((await request('settings', { token: contentToken, method: 'PUT', body: {} })).status, 403)
  assert.deepEqual((await request('content', { token: contentToken })).body, { files: {}, folders: [], navigationRaw: null })
  assert.equal((await request('revoke', { token: contentToken, method: 'POST' })).status, 200)
  assert.equal((await request('content', { token: contentToken })).status, 401)
  assert.equal((await request('settings', { token: settingsToken })).status, 200)
}))

test('document route invokes the shared knowledge validator and rejects invalid content before writing', () => fixture(async ({ root }) => {
  await mkdir(path.join(root, 'src/content'), { recursive: true })
  let validations = 0
  const request = await client(root, { async ssrLoadModule(module) {
    if (module === '/scripts/knowledge-schema.mjs') return import('./knowledge-schema.mjs')
    assert.equal(module, '/src/lib/content.ts')
    return { buildKnowledge(files) {
      validations++
      if (Object.values(files).includes('invalid')) throw new Error('duplicate slug')
    } }
  } })
  const token = await authorize(request, 'content')
  const validDocument = '---\ntitle: 保存校验\nslug: stable-note\ndescription: 服务端治理校验\ndate: \"2026-09-21\"\nupdated: \"2026-09-21\"\nstatus: 草稿\nlifecycle: current\nkind: spec\nowner: PM\ntopic: stable-note\ntags: []\n---\n## Test'
  assert.equal((await request('document', { token, method: 'PUT', body: { path: 'note.md', raw: 'invalid', expected: null, assets: [] } })).status, 400)
  assert.deepEqual(await readdir(path.join(root, 'src/content')), [])
  assert.equal((await request('document', { token, method: 'PUT', body: { path: 'note.md', raw: validDocument, expected: null, assets: [] } })).status, 200)
  assert.equal(await readFile(path.join(root, 'src/content/note.md'), 'utf8'), validDocument)
  const renamed = validDocument.replace('slug: stable-note', 'slug: renamed-note')
  assert.equal((await request('document', { token, method: 'PUT', body: { path: 'note.md', raw: renamed, expected: validDocument, assets: [] } })).status, 400)
  assert.equal(await readFile(path.join(root, 'src/content/note.md'), 'utf8'), validDocument)
  assert.ok(validations >= 2)
  assert.equal((await request('folder', { token, method: 'POST', body: { parent: '', name: 'New folder' } })).status, 200)
  assert.equal(await readFile(path.join(root, 'src/content/New folder/.gitkeep'), 'utf8'), '')
  assert.equal((await request('document', { token, method: 'PUT', body: {}, headers: { 'content-length': String(64 * 1024 * 1024 + 1) } })).status, 413)
}))

test('new media keeps Vite file discovery while its HMR cannot discard editor drafts', () => {
  const plugin = workspaceConfigServer()
  const media = '/workspace/public/media/12345678-1234-4234-8234-123456789abc.png'
  assert.deepEqual(plugin.hotUpdate.handler({ file: media }), [])
  assert.equal(plugin.hotUpdate.handler({ file: '/workspace/src/content/notes.md' }), undefined)
  assert.equal(plugin.hotUpdate.handler({ file: '/workspace/public/logo.png' }), undefined)
  assert.equal(plugin.config().server.watch.ignored.some(pattern => pattern.includes('public')), false)
})

test('navigation uses content authorization, persists on disk and rejects stale writes', () => fixture(async ({ root }) => {
  const content = path.join(root, 'src/content')
  await mkdir(content, { recursive: true })
  await writeFile(path.join(content, 'one.md'), '## One')
  await writeFile(path.join(content, 'two.md'), '## Two')
  const request = await client(root)
  const token = await authorize(request, 'content')
  const raw = JSON.stringify({ version: 1, order: { '': ['two.md', 'one.md'] } })
  assert.deepEqual((await request('navigation', { token, method: 'PUT', body: { raw, expected: null } })).body, { raw })
  assert.equal(await readFile(path.join(content, '.navigation.json'), 'utf8'), raw)
  assert.equal((await request('content', { token })).body.navigationRaw, raw)
  assert.equal((await request('navigation', { token, method: 'PUT', body: { raw, expected: null } })).status, 409)
  assert.equal((await request('navigation', { token, method: 'PUT', body: { raw: '{', expected: raw } })).status, 400)
  await request('revoke', { token, method: 'POST' })
  assert.equal((await request('navigation', { token, method: 'PUT', body: { raw, expected: raw } })).status, 401)
}))

test('content deletion needs content authorization, an unchanged preview and explicit confirmation', () => fixture(async ({ root, request }) => {
  await mkdir(path.join(root, 'src/content'), { recursive: true })
  const filename = path.join(root, 'src/content/目标.md')
  await writeFile(filename, 'test content')
  const target = { path: '目标.md', kind: 'document' }
  assert.equal((await request('deletion/preview', { method: 'POST', body: target })).status, 401)
  const settings = await authorize(request)
  assert.equal((await request('deletion/preview', { method: 'POST', token: settings, body: target })).status, 403)
  const token = await authorize(request, 'content')
  const preview = await request('deletion/preview', { method: 'POST', token, body: target })
  assert.equal(preview.status, 200)
  const body = { ...target, revision: preview.body.revision, confirmed: true }
  assert.equal((await request('deletion', { method: 'POST', token, body: { ...body, confirmed: false } })).status, 400)
  assert.equal((await request('deletion', { method: 'POST', token: settings, body })).status, 403)
  assert.equal((await request('deletion', { method: 'POST', token, headers: { origin: 'https://example.com' }, body })).status, 403)
  assert.equal(await readFile(filename, 'utf8'), 'test content')
  const result = await request('deletion', { method: 'POST', token, body })
  assert.equal(result.status, 200)
  assert.equal(await readFile(path.join(root, result.body.backupPath), 'utf8'), 'test content')
  await assert.rejects(readFile(filename), { code: 'ENOENT' })
  assert.equal((await request('revoke', { method: 'POST', token })).status, 200)
  assert.equal((await request('deletion', { method: 'POST', token, body })).status, 401)
}))

const pipelineKey = 'ssh-ed25519 ' + Buffer.concat([
  Buffer.from([0, 0, 0, 11]), Buffer.from('ssh-ed25519'), Buffer.from([0, 0, 0, 32]), Buffer.alloc(32, 7),
]).toString('base64')
const pipelineConfig = () => ({
  version: 1, repositories: { frontend: 'git@git.example.invalid:team/frontend.git', backend: 'https://git.example.invalid/team/backend.git' },
  machines: ['a', 'b'].map(id => ({ id, name: '预发 ' + id, host: id + '.example.invalid', port: 22, environment: 'staging', zone: id, username: 'deploy', hostKey: pipelineKey })),
  targets: ['a', 'b'].map(machineId => ({ machineId, service: 'portal', name: '门户', script: '/opt/workspace/deploy/portal.sh', kind: 'frontend', trafficControl: true })),
})
async function waitForPipeline(read, id) {
  const deadline = Date.now() + 10000
  let job
  while (Date.now() < deadline) {
    job = await read()
    if (job?.id === id && job.status !== 'running' && job.finishedAt) return job
    await new Promise(resolve => setTimeout(resolve, 20))
  }
  assert.fail('pipeline did not finish: ' + JSON.stringify(job))
}
test('workspace pipeline isolates scopes, rejects stale or unsafe input, and runs a credential-free local demo', () => fixture(async ({ root, request }) => {
  const deployment = await authorize(request, 'deploy')
  const token = await authorize(request, 'pipeline')
  const config = pipelineConfig()
  const write = (body, auth = token) => request('pipeline/config', { method: 'PUT', token: auth, body })
  assert.equal((await request('pipeline/jobs')).status, 401)
  assert.equal((await request('pipeline/config', { token: deployment })).status, 403)
  assert.equal((await write({ config, revision: null }, deployment)).status, 403)
  assert.equal((await request('pipeline/demo', { method: 'POST', headers: { origin: 'https://foreign.invalid' }, body: { targetId: 'ecs01/portal' } })).status, 403)
  assert.equal((await request('pipeline/demo', { method: 'POST', body: { targetId: 'ecs01/portal', action: 'publish' } })).status, 400)
  assert.equal((await write({ config: { ...config, repositories: { frontend: 'https://secret@git.example.invalid/repo', backend: '' } }, revision: null })).status, 400)
  assert.equal((await write({ config: { ...config, targets: [{ ...config.targets[0], script: '/opt/../unsafe;id.sh' }] }, revision: null })).status, 400)
  assert.equal((await write({ config: { ...config, machines: [{ ...config.machines[0], hostKey: '' }] }, revision: null })).status, 400)
  const saved = await write({ config, revision: null })
  assert.equal(saved.status, 200)
  assert.equal((await stat(path.join(root, 'code/pipeline.local.json'))).mode & 0o777, 0o600)
  assert.equal((await write({ config, revision: null })).status, 409)
  const start = (body) => request('pipeline/jobs', { method: 'POST', token, body })
  const input = { action: 'publish', targetId: 'a/portal', revision: saved.body.revision, commit: 'a'.repeat(40) }
  assert.equal((await start(input)).status, 400)
  assert.equal((await start({ ...input, confirmed: true, revision: 'stale' })).status, 409)
  assert.equal((await start({ ...input, confirmed: true, targetId: 'missing/portal' })).status, 404)
  assert.equal((await start({ ...input, confirmed: true, targetId: undefined, targetIds: ['a/portal', 'a/portal'] })).status, 400)
  const mixed = pipelineConfig()
  mixed.machines[1].environment = 'production'
  const updated = await write({ config: mixed, revision: saved.body.revision })
  assert.equal(updated.status, 200)
  assert.equal((await start({ ...input, confirmed: true, revision: updated.body.revision, targetId: undefined, targetIds: ['a/portal', 'b/portal'] })).status, 400)
  const demo = await request('pipeline/demo', { method: 'POST', body: { targetId: 'ecs01/portal' } })
  assert.equal(demo.status, 202)
  const done = await waitForPipeline(async () => (await request('pipeline/demo')).body.job, demo.body.job.id)
  assert.equal(done.status, 'success')
  assert.equal(done.progress, 100)
  assert.match(JSON.stringify(done.logs), /已读回并验证演练产物/)
  assert.deepEqual((await request('pipeline/jobs', { token })).body.jobs, [])
}))

test('pipeline runs the real Shell stages on one selected target; verifies Git, filters logs and stops on failure or lost receipt', { skip: process.platform === 'darwin' ? '依赖 Linux 的 flock/timeout 语义，macOS 收不到完整回执（上游仓库同样失败），Linux 覆盖不受影响。' : undefined }, () => fixture(async ({ root }) => {
  const repoDir = path.join(root, 'repository'), bin = path.join(root, 'bin'), state = path.join(root, 'remote-state'), nodeScript = path.join(root, 'node.sh')
  await mkdir(repoDir); await mkdir(bin); await mkdir(state, { mode: 0o700 })
  // Portable transport harness: use real Git and Bash; macOS lacks these two Linux utilities.
  await writeFile(path.join(bin, 'flock'), '#!/bin/sh\n[ "$1" = -n ] && [ "$2" = 9 ]\n', { mode: 0o700 })
  await writeFile(path.join(bin, 'timeout'), '#!/bin/sh\nif [ "$1" = --kill-after=15 ]; then shift; fi\nshift\nexec "$@"\n', { mode: 0o700 })
  await runProcess('git', ['init', '--quiet', repoDir])
  await writeFile(path.join(repoDir, 'source.txt'), 'fixture source\n')
  await runProcess('git', ['-C', repoDir, 'add', 'source.txt'])
  await runProcess('git', ['-C', repoDir, '-c', 'user.name=Test', '-c', 'user.email=test@example.invalid', 'commit', '--quiet', '-m', 'fixture'])
  const commit = (await runProcess('git', ['-C', repoDir, 'rev-parse', 'HEAD'])).stdout.trim()
  const calls = []
  let failAt = '', disconnect = false
  const request = await client(root, {}, { pipelineDependencies: { async connect(config) {
    calls.push(config.host)
    assert.equal(config.hostKey.type, 'ssh-ed25519')
    return {
      async execute(script, args, options) {
        if (disconnect) throw new Error('connection closed without remote receipt')
        const parameters = [...args]
        parameters[2] = nodeScript
        parameters[3] = repoDir
        return runProcess('sh', ['-s', '--', ...parameters], {
          ...options, input: script.replace('state=/var/lib/workspace-deploy', `state='${state}'`),
          env: { ...process.env, PATH: bin + path.delimiter + process.env.PATH, PIPELINE_TEST_FAIL_AT: failAt, PIPELINE_TEST_MACHINE: config.host.split('.')[0] },
        })
      },
      async close() {},
    }
  } } })
  await writeFile(nodeScript, `#!/usr/bin/env bash
set -eu
test "$WORKSPACE_MACHINE" = "$PIPELINE_TEST_MACHINE"
test "$WORKSPACE_SERVICE" = portal
case "$1" in drain|restore) printf 'WORKSPACE_LOG 流量操作已确认\\n'; exit 0 ;; esac
test "$WORKSPACE_COMMIT" = ${commit}
test "$PWD" = "$WORKSPACE_SOURCE_DIR"
echo 'raw sensitive test string'
printf 'WORKSPACE_LOG password=synthetic-example\\n'
printf 'WORKSPACE_LOG phase ran: %s\\n' "$1"
if [[ "\${PIPELINE_TEST_FAIL_AT:-}" == "$1" ]]; then exit 32; fi
case "$1" in
 build) grep -qx 'fixture source' source.txt; cp source.txt "$WORKSPACE_RELEASE_DIR/built" ;;
 scan) grep -qx 'fixture source' "$WORKSPACE_RELEASE_DIR/built" ;;
 deploy) cp "$WORKSPACE_RELEASE_DIR/built" "$WORKSPACE_RELEASE_DIR/current" ;;
 verify) grep -qx 'fixture source' "$WORKSPACE_RELEASE_DIR/current" ;;
esac
`)
  const token = await authorize(request, 'pipeline')
  const { body: saved } = await request('pipeline/config', { method: 'PUT', token, body: { config: pipelineConfig(), revision: null } })
  const body = { action: 'publish', targetId: 'a/portal', commit, revision: saved.revision, confirmed: true }
  const start = patch => request('pipeline/jobs', { method: 'POST', token, body: { ...body, ...patch } })
  const list = async () => {
    const result = await request('pipeline/jobs', { token })
    assert.equal(result.status, 200, JSON.stringify(result.body))
    return result.body
  }
  const settled = async id => {
    const state = await list()
    return state.running ? null : state.jobs.find(job => job.id === id)
  }
  const done = async result => {
    assert.equal(result.status, 202, JSON.stringify(result.body))
    return waitForPipeline(() => settled(result.body.job.id), result.body.job.id)
  }
  const first = await start({})
  assert.equal((await start({ targetId: 'b/portal' })).status, 409)
  const successful = await done(first)
  assert.deepEqual(calls, ['a.example.invalid'])
  assert.equal(successful.status, 'success')
  assert.equal(successful.progress, 100)
  assert.match(JSON.stringify(successful.logs), /phase ran: verify/)
  assert.doesNotMatch(JSON.stringify(successful), /raw sensitive test string|synthetic-example/)
  assert.equal((await stat(path.join(root, 'code/pipeline-runs.local.json'))).mode & 0o777, 0o600)
  assert.deepEqual(await readdir(state), ['release.lock'])

  failAt = 'build'
  const failedBuild = await done(await start({}))
  assert.equal(failedBuild.status, 'failed')
  assert.equal(failedBuild.stage, 'build')
  assert.doesNotMatch(JSON.stringify(failedBuild.logs), /phase ran: deploy/)
  failAt = 'verify'
  const failedVerify = await done(await start({}))
  assert.equal(failedVerify.status, 'failed')
  assert.equal(failedVerify.stage, 'verify')
  assert.equal((await start({ targetId: 'b/portal' })).status, 409)
  const reconcile = id => request('pipeline/reconcile', { method: 'POST', token, body: { id, confirmed: true } })
  assert.equal((await reconcile(failedVerify.id)).status, 200)

  disconnect = true
  const unknown = await done(await start({}))
  assert.equal(unknown.status, 'unknown')
  assert.equal((await start({})).status, 409)
  const restarted = await client(root)
  const newToken = await authorize(restarted, 'pipeline')
  const savedJob = (await restarted('pipeline/jobs', { token: newToken })).body.jobs[0]
  assert.equal(savedJob.id, unknown.id)
  assert.equal(savedJob.status, 'unknown')
  assert.equal((await reconcile(unknown.id)).status, 200)
  disconnect = false
  failAt = ''
  async function batch() {
    const result = await start({ targetId: undefined, targetIds: ['a/portal', 'b/portal'] })
    assert.equal(result.status, 202, JSON.stringify(result.body))
    assert.equal(result.body.jobs[1].status, 'queued')
    const last = result.body.jobs[1].id
    await waitForPipeline(() => settled(last), last)
    return (await list()).jobs.filter(job => job.batchId === result.body.job.batchId)
  }
  let before = calls.length
  assert.deepEqual((await batch()).map(job => job.status), ['success', 'success'])
  assert.deepEqual(calls.slice(before), ['a.example.invalid', 'b.example.invalid'])
  failAt = 'scan'
  before = calls.length
  const stopped = await batch()
  assert.deepEqual(stopped.map(job => job.status), ['failed', 'skipped'])
  assert.equal(stopped[0].stage, 'scan')
  assert.deepEqual(calls.slice(before), ['a.example.invalid'])
  const drained = await done(await start({ action: 'drain', commit: undefined }))
  assert.equal(drained.status, 'success')
  assert.match(JSON.stringify(drained.logs), /流量操作已确认/)
}))

test('saving settings via local service syncs Claude, Codex and VS Code cross-repo files', () => fixture(async ({ temp, root, request }) => {
  const extRepo = path.join(temp, 'ext-api')
  await mkdir(extRepo, { recursive: true })
  const token = await authorize(request)
  const withRepo = JSON.stringify({
    version: 1,
    workspace: { name: 'Studio' },
    roles: ['RD'],
    projects: [{ id: 'ext-api', name: 'External API', path: '../ext-api', repo: 'https://example.com/org/ext-api.git', note: '核心接口' }],
  }, null, 2) + '\n'

  const saved = await request('settings', { method: 'PUT', token, body: { raw: withRepo, expected: null } })
  assert.equal(saved.status, 200)
  assert.deepEqual(saved.body, { raw: withRepo })

  const canonicalExt = await realpath(extRepo)
  const claudeLocal = JSON.parse(await readFile(path.join(root, '.claude/settings.local.json'), 'utf8'))
  assert.deepEqual(claudeLocal.permissions.additionalDirectories, [canonicalExt])
  const codexToml = await readFile(path.join(root, '.codex/config.toml'), 'utf8')
  assert.match(codexToml, /writable_roots/)
  assert.ok(codexToml.includes(canonicalExt))
  const codeWs = JSON.parse(await readFile(path.join(root, 'workspace.code-workspace'), 'utf8'))
  assert.equal(codeWs.folders.length, 2)
  assert.equal(codeWs.folders[1].path, canonicalExt)

  // Clearing projects removes auto-created local sync files when no custom settings exist
  const cleared = JSON.stringify({ version: 1, workspace: { name: 'Studio' }, roles: ['RD'], projects: [] }, null, 2) + '\n'
  const res2 = await request('settings', { method: 'PUT', token, body: { raw: cleared, expected: withRepo } })
  assert.equal(res2.status, 200)
  await assert.rejects(readFile(path.join(root, '.claude/settings.local.json'), 'utf8'))
  await assert.rejects(readFile(path.join(root, '.codex/config.toml'), 'utf8'))
  await assert.rejects(readFile(path.join(root, 'workspace.code-workspace'), 'utf8'))
}))

test('GET settings returns exampleRaw fallback and PUT syncShared sanitizes personal paths into projects.example.json and AGENTS.md', () => fixture(async ({ temp, root, filename, request }) => {
  const extUnity = path.join(temp, 'unity-api')
  await mkdir(extUnity, { recursive: true })
  const initialExample = JSON.stringify({
    $schema: './projects.schema.json',
    version: 1,
    workspace: { name: 'InitialHub' },
    projects: [{ id: 'web', name: 'Web', path: '../web', repo: 'https://example.com/org/web.git' }],
    roles: [],
  }, null, 2) + '\n'
  await writeFile(path.join(root, 'code/projects.example.json'), initialExample)
  await writeFile(path.join(root, 'AGENTS.md'), [
    '# Hub',
    '<!-- BEGIN ai-workspace managed projects -->',
    'stale',
    '<!-- END ai-workspace managed projects -->',
    '',
  ].join('\n'))

  const token = await authorize(request)
  const initialGet = await request('settings', { token })
  assert.equal(initialGet.status, 200)
  assert.deepEqual(initialGet.body, { raw: null, exampleRaw: initialExample })

  assert.equal((await request('settings', { method: 'PUT', token, body: { raw: initialExample, expected: null, syncShared: 'yes' } })).status, 400)

  const localPayload = JSON.stringify({
    $schema: './projects.schema.json',
    version: 1,
    workspace: { name: 'CreativeHub' },
    roles: ['RD', 'FE'],
    projects: [
      { id: 'unity-api', name: 'Unity API', path: extUnity, repo: 'https://example.com/org/unity-api.git', note: '独立 Python 服务' },
    ],
  }, null, 2) + '\n'

  const saved = await request('settings', { method: 'PUT', token, body: { raw: localPayload, expected: null, syncShared: true } })
  assert.equal(saved.status, 200)
  assert.equal(saved.body.sharedSynced, true)
  assert.equal(await readFile(filename, 'utf8'), localPayload)
  assert.equal((await stat(filename)).mode & 0o777, 0o600)

  const savedExample = JSON.parse(await readFile(path.join(root, 'code/projects.example.json'), 'utf8'))
  assert.deepEqual(savedExample, {
    $schema: './projects.schema.json',
    version: 1,
    workspace: { name: 'CreativeHub' },
    projects: [
      { id: 'unity-api', name: 'Unity API', path: '../unity-api', repo: 'https://example.com/org/unity-api.git', note: '独立 Python 服务' },
    ],
    roles: [],
  })
  assert.equal((await stat(path.join(root, 'code/projects.example.json'))).mode & 0o777, 0o644)

  const updatedAgents = await readFile(path.join(root, 'AGENTS.md'), 'utf8')
  assert.match(updatedAgents, /`unity-api`（Unity API）：默认路径 `\.\.\/unity-api`/)
  assert.equal(updatedAgents.includes(extUnity), false)
}))
