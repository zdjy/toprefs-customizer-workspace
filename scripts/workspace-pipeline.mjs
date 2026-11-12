import { createHash, randomUUID } from 'node:crypto'
import { constants } from 'node:fs'
import { lstat, mkdtemp, open, readFile, realpath, rename, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { failDeployment as fail, fingerprint, validateTarget } from './deploy-config.mjs'
import { runProcess, sshConnection } from './deploy-ssh.mjs'

const stages = ['connect', 'source', 'build', 'scan', 'deploy', 'verify']
const labels = ['连接与检查', '拉取源码', '编译构建', '安全扫描', '切换发布', '健康验证']
const slug = /^[a-z0-9][a-z0-9-]{0,47}$/
const commitPattern = /^(?:[a-f0-9]{40}|[a-f0-9]{64})$/
const version = raw => raw === null ? null : createHash('sha256').update(raw).digest('hex')
const text = (value, max) => typeof value === 'string' && value.trim() === value && value.length <= max && !/[\p{C}]/u.test(value)
const name = value => text(value, 64) && value.length > 0
const object = (value, fields) => value && typeof value === 'object' && !Array.isArray(value) && Object.keys(value).every(key => fields.includes(key))
const emptyConfig = () => ({ version: 1, repositories: { frontend: '', backend: '' }, machines: [], targets: [] })
const targetId = target => `${target.machineId}/${target.service}`
const trafficAction = action => ['drain', 'restore'].includes(action)
const mutates = action => action === 'publish' || trafficAction(action)
const needsReview = job => mutates(job.action) && !job.reconciledAt && (job.status === 'unknown' ||
  (job.status === 'failed' && ['deploy', 'verify'].includes(job.stage)))
const scriptPath = /^(?:\/[a-zA-Z0-9_-][a-zA-Z0-9_.-]*)+\.sh$/

function repository(value) {
  if (value === '') return value
  if (text(value, 500)) {
    if (/^[a-zA-Z0-9_][a-zA-Z0-9_.-]*@[a-zA-Z0-9][a-zA-Z0-9.-]*:[a-zA-Z0-9_~./-]+$/.test(value)) return value
    try {
      const url = new URL(value)
      if (['https:', 'ssh:'].includes(url.protocol) && url.hostname && !url.password && !url.search && !url.hash &&
        (url.protocol === 'ssh:' ? /^[a-zA-Z0-9_.-]*$/.test(url.username) : !url.username) &&
        /^\/[a-zA-Z0-9_~./-]+$/.test(url.pathname) &&
        /^(?:https|ssh):\/\/[a-zA-Z0-9_@.:[\]-]+\/[a-zA-Z0-9_~./-]+$/.test(value)) return value
    } catch { /* Reject malformed repository addresses. */ }
  }
  fail(400, 'Git 地址只接受不含凭据的 HTTPS、SSH 或 user@host:仓库路径。')
}

function validate(config) {
  if (!object(config, ['version', 'repositories', 'machines', 'targets']) || config.version !== 1 ||
    !object(config.repositories, ['frontend', 'backend']) || !Array.isArray(config.machines) || config.machines.length > 32 ||
    !Array.isArray(config.targets) || config.targets.length > 128) fail(400, '流水线配置无效，最多支持 32 台机器和 128 个发布节点。')
  const repositories = { frontend: repository(config.repositories.frontend), backend: repository(config.repositories.backend) }
  const machines = config.machines.map(machine => {
    if (!object(machine, ['id', 'name', 'zone', 'environment', 'host', 'port', 'username', 'hostKey']) ||
      typeof machine.id !== 'string' || !slug.test(machine.id) || !name(machine.name) || !name(machine.zone) ||
      !['staging', 'production'].includes(machine.environment) || typeof machine.username !== 'string' ||
      !/^[a-zA-Z_][a-zA-Z0-9_.-]{0,63}$/.test(machine.username) || machine.username === 'root' ||
      !text(machine.hostKey, 4200)) fail(400, '请填写有效的机器编号、可用区、环境、非 root 账号及已核对的 SSH 主机公钥。')
    const { host, port } = validateTarget(machine)
    const [type, key, ...extra] = machine.hostKey.split(/\s+/)
    if (extra.length) fail(400, '主机公钥仅填写算法和公钥内容，不含主机名或备注。')
    fingerprint(type, key)
    return { id: machine.id, name: machine.name, zone: machine.zone, environment: machine.environment, host, port, username: machine.username, hostKey: `${type} ${key}` }
  })
  if (new Set(machines.map(machine => machine.id)).size !== machines.length ||
    new Set(machines.map(machine => `${machine.host.toLowerCase()}:${machine.port}`)).size !== machines.length) fail(400, '机器编号及 SSH 地址与端口组合不能重复。')
  const targets = config.targets.map(target => {
    if (!object(target, ['machineId', 'service', 'name', 'kind', 'script', 'trafficControl']) ||
      !machines.some(machine => machine.id === target.machineId) || typeof target.service !== 'string' || !slug.test(target.service) ||
      !name(target.name) || (target.trafficControl !== undefined && typeof target.trafficControl !== 'boolean') || !['frontend', 'backend'].includes(target.kind) || !text(target.script, 240) || !scriptPath.test(target.script)) {
      fail(400, '每个发布节点须关联一台机器，填写服务编号、名称、类型与远程 Shell 脚本绝对路径。')
    }
    return { machineId: target.machineId, service: target.service, name: target.name, kind: target.kind, script: target.script, trafficControl: target.trafficControl === true }
  })
  if (new Set(targets.map(targetId)).size !== targets.length) fail(400, '同一台机器上的服务编号不能重复。')
  if (targets.some(target => targets.some(other => other.service === target.service && other.kind !== target.kind))) fail(400, '同一服务编号在不同机器上的类型必须一致。')
  return { version: 1, repositories, machines, targets }
}

const same = (a, b) => a.dev === b.dev && a.ino === b.ino
async function privateFiles(root) {
  const dir = path.join(root, 'code'), rootStat = await lstat(root)
  async function directory() {
    if (await realpath(root) !== root || !same(rootStat, await lstat(root))) fail(409, '空间目录已变化，请重启服务。')
    const info = await lstat(dir).catch(error => { if (error.code === 'ENOENT') return null; throw error })
    if (info && (!info.isDirectory() || await realpath(dir) !== dir)) fail(409, 'code 必须是空间内的真实目录。')
    return info
  }
  async function read(file, limit) {
    const before = await directory()
    if (!before) return null
    const handle = await open(path.join(dir, file), constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK).catch(error => {
      if (error.code === 'ENOENT') return null
      if (error.code === 'ELOOP') fail(409, '流水线本地文件不能是符号链接。')
      throw error
    })
    if (!handle) return null
    try {
      const info = await handle.stat()
      // An atomic replacement can unlink the old inode after it was opened.
      if (!info.isFile() || info.nlink > 1 || (info.mode & 0o077)) fail(409, '流水线本地文件必须是权限为 0600 的独立普通文件。')
      if (info.size > limit) fail(413, '流水线本地文件超过大小限制。')
      const buffer = Buffer.alloc(limit + 1)
      let used = 0
      while (used < buffer.length) {
        const { bytesRead } = await handle.read(buffer, used, buffer.length - used, used)
        if (!bytesRead) break
        used += bytesRead
      }
      const after = await directory()
      if (!after || !same(before, after)) fail(409, '本地配置目录已变化。')
      if (used > limit) fail(413, '流水线本地文件超过大小限制。')
      return buffer.subarray(0, used).toString('utf8')
    } finally { await handle.close() }
  }
  async function write(file, raw, expected, limit, check = () => {}) {
    const before = await directory()
    if (!before) fail(409, '缺少 workspace 的 code 目录。')
    const temporary = path.join(dir, `.pipeline.${randomUUID()}.tmp`)
    const handle = await open(temporary, 'wx', 0o600)
    try {
      try { await handle.writeFile(raw, 'utf8'); await handle.sync() } finally { await handle.close() }
      if (await read(file, limit) !== expected) fail(409, '流水线数据已变化，请重新读取。')
      const after = await directory()
      if (!after || !same(before, after)) fail(409, '本地配置目录已变化。')
      check()
      await rename(temporary, path.join(dir, file))
    } finally {
      const after = await directory().catch(() => null)
      if (after && same(before, after)) await rm(temporary, { force: true })
    }
  }
  return { read, write }
}

// Only explicit operator-authored status lines enter the browser. Suppress
// common credential forms as a second line of defense, never relay raw stderr.
function logText(line) {
  const safe = line.replace(/[\p{C}]/gu, '').trim()
  if (/(?:password|passwd|passphrase|secret|token|authorization|cookie|api[_ -]?key|private[_ -]?key|access[_ -]?key|密码|密钥|令牌)|(?:[\w+.-]+:\/\/\S+@)|-----BEGIN/i.test(safe)) return '[已隐藏可能含凭证的日志]'
  return safe.slice(0, 500)
}

export async function createPipelineManager(root, { connect = sshConnection, run = runProcess } = {}) {
  const files = await privateFiles(root)
  const configName = 'pipeline.local.json', historyName = 'pipeline-runs.local.json'
  const configLimit = 256 * 1024, historyLimit = 5 * 1024 * 1024
  let queue = Promise.resolve(), active = null, demos = [], finalized = null, historyError = false
  function serial(task) {
    const pending = queue.then(task)
    queue = pending.catch(() => {})
    return pending
  }
  async function load() {
    const raw = await files.read(configName, configLimit)
    let config
    try { config = raw === null ? emptyConfig() : validate(JSON.parse(raw)) }
    catch (error) { fail(400, error.status ? error.message : '本地流水线配置不是有效的 JSON。') }
    return { raw, config, revision: version(raw) }
  }
  async function readHistory() {
    const raw = await files.read(historyName, historyLimit)
    let jobs
    try {
      jobs = raw === null ? [] : JSON.parse(raw)
      if (!Array.isArray(jobs) || jobs.length > 20 || jobs.some(job => !job || !/^[a-f0-9-]{36}$/.test(job.id) ||
        !['queued', 'running', 'success', 'failed', 'unknown', 'skipped'].includes(job.status) || !Array.isArray(job.logs))) throw new Error()
    } catch { fail(409, '本地发布记录无法读取，请先核对记录文件。') }
    return { raw, jobs }
  }
  async function storeHistory(raw, jobs, check) {
    await files.write(historyName, JSON.stringify(jobs.slice(0, 20)) + '\n', raw, historyLimit, check)
  }
  function safeStatus(job) {
    if (active?.id === job.id) return active
    if (finalized?.id === job.id) return finalized
    if (job.status === 'queued' && !active) return { ...job, status: 'skipped', note: 'Workspace 已中断，此副本未执行。' }
    if (job.status !== 'running') return job
    return { ...job, status: 'unknown', note: 'Workspace 已中断，请先检查远程进程、版本和流量状态。' }
  }
  function skipped(job, note) {
    return { ...job, status: 'skipped', note, finishedAt: new Date().toISOString() }
  }
  function createJob(target, action, commit = '', batchId = null, machine = null) {
    return { id: randomUUID(), targetId: targetId(target), targetName: target.name, machineName: machine?.name ?? target.machineId, environment: machine?.environment ?? null,
      batchId, action, commit, status: 'queued', stage: null,
      progress: 0, note: '', logs: [], startedAt: new Date().toISOString(), finishedAt: null, reconciledAt: null }
  }
  function consume(job) {
    let stageIndex = -1, result = null
    const sequence = job.action === 'check' ? ['connect'] : trafficAction(job.action) ? ['connect', 'deploy'] : stages
    function record(message) {
      const safe = logText(message)
      if (!safe) return
      job.logs.push({ time: new Date().toISOString(), message: safe })
      if (job.logs.length > 140) job.logs.shift()
    }
    const line = value => {
      if (result !== null) return
      const stage = sequence[stageIndex + 1]
      if (stage && value === `WORKSPACE_STAGE ${job.id} ${stage}`) {
        stageIndex++
        job.stage = stage
        job.progress = Math.round(100 * stageIndex / sequence.length)
        record(trafficAction(job.action) && stage === 'deploy' ? (job.action === 'drain' ? '执行摘流' : '恢复流量') : labels[stages.indexOf(stage)])
      } else if (value.startsWith(`WORKSPACE_RESULT ${job.id} `)) {
        const code = value.split(' ')[2]
        if (/^\d{1,3}$/.test(code)) result = Number(code)
      } else if (value.startsWith('WORKSPACE_LOG ')) record(value.slice(10))
    }
    return { line, finish(error) {
      if (result === 0 && !error && stageIndex === sequence.length - 1) {
        job.status = 'success'; job.progress = 100
        job.note = job.action === 'check' ? '连接和脚本检查通过。' : '所有阶段已完成。'
      } else if ((result !== null && result > 0) || !mutates(job.action)) {
        job.status = 'failed'; job.note = job.stage ? '当前阶段未通过，后续步骤未继续。' : '未能启动执行，请检查连接或本机运行环境。'
      } else {
        job.status = 'unknown'; job.note = '未收到完整的远程回执，请核对主机上的脚本、版本和流量状态。'
      }
      if (!job.stage && job.action !== 'demo') {
        const message = String(error?.message ?? '')
        if (/Host key verification failed|REMOTE HOST IDENTIFICATION HAS CHANGED/.test(message)) record('SSH 主机公钥核验失败，请重新核对节点公钥。')
        else if (/Permission denied \(publickey/.test(message)) record('SSH 公钥认证失败，请核对发布账号与本机 SSH agent。')
        else if (/Could not resolve hostname|Connection refused|No route to host|Connection timed out/.test(message)) record('SSH 连接失败，请核对地址、端口和私网连通性。')
      }
      record(job.note)
      job.finishedAt = new Date().toISOString()
    } }
  }
  async function execute(job, target, machine, repo) {
    const events = consume(job)
    let connection, temporary, error
    try {
      if (job.action === 'demo') {
        temporary = await mkdtemp(path.join(tmpdir(), 'workspace-pipeline-demo-'))
        await run('sh', ['-s', '--', job.id, temporary], { input: await readFile(new URL('./pipeline/demo.sh', import.meta.url), 'utf8'), timeout: 15000, log: events.line })
      } else {
        const [type, key] = machine.hostKey.split(' ')
        connection = await connect({ ...machine, auth: 'key', privateKeyPath: '', hostKey: { type, key } }, '')
        const runner = await readFile(new URL('./pipeline/runner.sh', import.meta.url), 'utf8')
        await connection.execute(runner, [job.id, job.action, target.script, repo, job.commit, target.service, machine.id, machine.environment],
          { timeout: job.action === 'check' ? 30000 : job.action === 'publish' ? 2870000 : 660000, log: events.line })
      }
    } catch (caught) { error = caught }
    finally {
      await connection?.close().catch(() => {})
      if (temporary) await rm(temporary, { force: true, recursive: true }).catch(() => {})
    }
    events.finish(error)
  }
  async function runBatch(entries) {
    for (let i = 0; i < entries.length; i++) {
      const { job, target, machine, repo } = entries[i]
      await execute(job, target, machine, repo)
      const next = job.status === 'success' ? entries[i + 1]?.job : null
      const remaining = new Set(entries.slice(i + 1).map(entry => entry.job.id))
      const proceed = await serial(async () => {
        try {
          const history = await readHistory()
          if (!history.jobs.some(item => item.id === job.id && item.status === 'running')) fail(409, '发布记录已变化。')
          if (next) { next.status = 'running'; next.startedAt = new Date().toISOString() }
          await storeHistory(history.raw, history.jobs.map(item => {
            if (item.id === job.id) return job
            if (next?.id === item.id) return next
            return !next && remaining.has(item.id) ? skipped(item, '前一副本未通过，本副本未执行。') : item
          }))
          active = next ?? null
          return !!next
        } catch {
          finalized = job
          historyError = true
          active = null
          return false
        }
      })
      if (!proceed) break
    }
  }
  async function runDemos() {
    for (const job of demos) {
      job.status = 'running'; job.startedAt = new Date().toISOString()
      await execute(job)
      if (job.status !== 'success') {
        demos = demos.map(item => item.status === 'queued' ? skipped(item, '前一副本未通过。') : item)
        break
      }
    }
  }
  function selectedIds(body) {
    const ids = body.targetIds ?? [body.targetId]
    if ((body.targetIds !== undefined && body.targetId !== undefined) || !Array.isArray(ids) || !ids.length || ids.length > 10 ||
      new Set(ids).size !== ids.length || ids.some(id => typeof id !== 'string' || id.split('/').length !== 2 || !id.split('/').every(part => slug.test(part)))) {
      fail(400, '请选择 1 至 10 个不同的服务副本。')
    }
    if (new Set(ids.map(id => id.split('/')[1])).size !== 1) fail(400, '滚动发布只接受同一服务的副本。')
    return ids
  }
  return {
    async load() { const { config, revision } = await load(); return { config, revision } },
    save(body, check) { return serial(async () => {
      if (!object(body, ['config', 'revision'])) fail(400, '配置请求无效。')
      check()
      if (active) fail(409, '远程任务进行中，暂时无法修改配置。')
      const snapshot = await load()
      if (snapshot.revision !== body.revision) fail(409, '本地配置已变化，请重新读取后保存。')
      const config = validate(body.config), raw = JSON.stringify(config, null, 2) + '\n'
      if (Buffer.byteLength(raw) > configLimit) fail(413, '本地配置超过大小限制。')
      await files.write(configName, raw, snapshot.raw, configLimit, check)
      return { config, revision: version(raw) }
    }) },
    status() { return serial(async () => {
      const { jobs } = await readHistory()
      return { jobs: jobs.map(safeStatus), historyError, running: !!active }
    }) },
    demo: () => ({ job: demos[0] ?? null, jobs: demos }),
    start(body, check) { return serial(async () => {
      if (!object(body, ['action', 'targetId', 'targetIds', 'commit', 'revision', 'confirmed']) ||
        !['demo', 'check', 'publish', 'drain', 'restore'].includes(body.action)) fail(400, '发布请求无效。')
      const ids = selectedIds(body)
      check()
      if (body.action === 'demo') {
        if (demos.some(job => ['running', 'queued'].includes(job.status))) fail(409, '已有演练正在执行。')
        const batchId = ids.length > 1 ? randomUUID() : null
        demos = ids.map(id => {
          const [machineId, service] = id.split('/')
          return createJob({ machineId, service, name: service }, 'demo', '', batchId)
        })
        void runDemos()
        return { job: demos[0], jobs: demos }
      }
      if (active || historyError) fail(409, historyError ? '发布记录写入失败，请先处理记录文件并重启本地服务。' : '已有远程任务，请等当前任务结束。')
      if (body.action !== 'publish' && ids.length !== 1) fail(400, '此操作只能执行一个副本。')
      const snapshot = await load()
      if (!snapshot.revision || body.revision !== snapshot.revision) fail(409, '请保存或重新读取节点配置。')
      const entries = ids.map(id => {
        const target = snapshot.config.targets.find(item => targetId(item) === id)
        if (!target) fail(404, '没有找到已配置的发布节点。')
        return { target, machine: snapshot.config.machines.find(item => item.id === target.machineId), repo: snapshot.config.repositories[target.kind] }
      })
      if (new Set(entries.map(entry => entry.machine.environment)).size > 1) fail(400, '同一批次只能选择一个发布环境。')
      if (body.action === 'publish' && (!entries[0].repo || typeof body.commit !== 'string' || !commitPattern.test(body.commit) || body.confirmed !== true)) {
        fail(400, '发布需要 Git 地址、完整提交 SHA 及明确确认。')
      }
      if (trafficAction(body.action) && (!entries[0].target.trafficControl || body.confirmed !== true)) {
        fail(400, '此副本未启用流量管理，或尚未确认本次操作。')
      }
      if (body.action === 'drain' && !snapshot.config.targets.some(other => other.service === entries[0].target.service &&
        other.machineId !== entries[0].machine.id && snapshot.config.machines.find(host => host.id === other.machineId)?.environment === entries[0].machine.environment)) {
        fail(409, '该环境没有其他已配置的服务副本，不能从发布台摘流。')
      }
      const history = await readHistory()
      if (mutates(body.action) && history.jobs.map(safeStatus).some(needsReview)) fail(409, '存在待核对的发布记录，请先核对远程状态。')
      if (history.jobs.slice(20 - entries.length).map(safeStatus).some(needsReview)) {
        fail(409, '请先核对较早的发布任务，避免它被新记录覆盖。')
      }
      const batchId = entries.length > 1 ? randomUUID() : null
      const runs = entries.map(entry => ({ ...entry, job: createJob(entry.target, body.action, body.action === 'publish' ? body.commit : '', batchId, entry.machine) }))
      const jobs = runs.map(entry => entry.job)
      jobs[0].status = 'running'
      await storeHistory(history.raw, [...jobs, ...history.jobs], check)
      active = jobs[0]
      void runBatch(runs)
      return { job: jobs[0], jobs }
    }) },
    reconcile(body, check) { return serial(async () => {
      if (!object(body, ['id', 'confirmed']) || typeof body.id !== 'string' || body.confirmed !== true) fail(400, '请在核对远程状态后确认。')
      if (active || historyError) fail(409, '当前无法确认记录，请先等待任务结束或处理记录文件。')
      const history = await readHistory()
      const item = history.jobs.find(job => job.id === body.id)
      if (!item || !needsReview(safeStatus(item))) fail(409, '该记录不需要核对。')
      const job = { ...safeStatus(item), reconciledAt: new Date().toISOString() }
      await storeHistory(history.raw, history.jobs.map(old => old.id === job.id ? job : old), check)
      return { job }
    }) },
  }
}
