export type RepoKind = 'frontend' | 'backend'
export interface Machine {
  id: string
  name: string
  zone: string
  environment: 'staging' | 'production'
  host: string
  port: number
  username: string
  hostKey: string
}
export interface Target { machineId: string; service: string; name: string; kind: RepoKind; script: string; trafficControl?: boolean }
export interface PipelineConfig { version: 1; repositories: Record<RepoKind, string>; machines: Machine[]; targets: Target[] }
export interface Snapshot { config: PipelineConfig; revision: string | null }
export type RunAction = 'demo' | 'check' | 'publish' | 'drain' | 'restore'
export type RunStatus = 'queued' | 'running' | 'success' | 'failed' | 'unknown' | 'skipped'
export type Stage = 'connect' | 'source' | 'build' | 'scan' | 'deploy' | 'verify'
export interface Job {
  id: string
  targetId: string
  targetName: string
  machineName?: string
  environment?: Machine['environment'] | null
  batchId?: string | null
  action: RunAction
  commit: string
  status: RunStatus
  stage: Stage | null
  progress: number
  note: string
  logs: { time: string; message: string }[]
  startedAt: string
  finishedAt: string | null
  reconciledAt: string | null
}
export const stages: { id: Stage; title: string }[] = [
  { id: 'connect', title: '连接检查' }, { id: 'source', title: '拉取源码' }, { id: 'build', title: '编译构建' }, { id: 'scan', title: '安全扫描' },
  { id: 'deploy', title: '切换发布' }, { id: 'verify', title: '健康验证' },
]
export const statusText: Record<RunStatus, string> = { queued: '待执行', running: '执行中', success: '已完成', failed: '执行失败', unknown: '结果待核对', skipped: '未执行' }
export const actionText: Record<RunAction, string> = { demo: '本机演练', check: '连接检查', publish: '节点发布', drain: '摘流', restore: '恢复流量' }
export const kindText: Record<RepoKind, string> = { frontend: '前端', backend: '后端' }
export const environmentText: Record<Machine['environment'], string> = { staging: '预发', production: '生产' }
export const idFor = (target: Target) => `${target.machineId}/${target.service}`
export const emptyConfig = (): PipelineConfig => ({ version: 1, repositories: { frontend: '', backend: '' }, machines: [], targets: [] })
export const emptyMachine = (): Machine => ({ id: '', name: '', zone: '', host: '', port: 22, username: 'deploy', hostKey: '', environment: 'staging' })
export const emptyTarget = (machineId: string): Target => ({ machineId, service: '', name: '', kind: 'backend', script: '' })
export const validCommit = (value: string) => /^(?:[a-f0-9]{40}|[a-f0-9]{64})$/.test(value)
export const needsReview = (job: Job) => ['publish', 'drain', 'restore'].includes(job.action) && !job.reconciledAt && (job.status === 'unknown' ||
  (job.status === 'failed' && ['deploy', 'verify'].includes(job.stage ?? '')))

interface CloudPlan {
  hosts: { id: string; name: string; zone: string; cpu: number; memory: number; services: [string, string][] }[]
  frontends: { name: string; title: string; hosts: string[] }[]
}
export async function loadReference(signal: AbortSignal): Promise<PipelineConfig> {
  const response = await fetch(`${import.meta.env.BASE_URL}media/op/production-deployment/sources/cloud-plan.json`, { signal })
  if (!response.ok) throw new Error('无法载入容量规划参考拓扑。')
  const plan = await response.json() as CloudPlan
  const targets: Target[] = plan.hosts.flatMap(host => host.services
    .filter(([service]) => service.startsWith('ai2cc-'))
    .map(([service, name]) => ({ service, name, machineId: host.id, kind: 'backend', script: '' })))
  const machines = plan.hosts.map(host => ({ ...emptyMachine(), id: host.id, name: host.name, zone: host.zone }))
  return { ...emptyConfig(), machines, targets: [
    ...plan.frontends.flatMap(site => site.hosts.map(machineId => ({ service: site.name, name: site.title, machineId, kind: 'frontend' as const, script: '' }))),
    ...targets,
  ] }
}

export class PipelineRequestError extends Error {
  constructor(message: string, readonly status: number) { super(message) }
}
export function pipelineClient(signal: AbortSignal) {
  let token = ''
  async function request<T>(route: string, method = 'GET', body?: unknown, protectedRequest = false): Promise<T> {
    const response = await fetch(`${import.meta.env.BASE_URL}__workspace-config/${route}`, {
      method, cache: 'no-store', credentials: 'omit', keepalive: route === 'revoke',
      signal: route === 'revoke' ? AbortSignal.timeout(10000) : AbortSignal.any([signal, AbortSignal.timeout(10000)]),
      headers: { 'X-Workspace-Request': '1', ...(protectedRequest && token ? { Authorization: `Bearer ${token}` } : {}), ...(body === undefined ? {} : { 'Content-Type': 'application/json' }) },
      body: body === undefined ? undefined : JSON.stringify(body),
    })
    if (!response.headers.get('content-type')?.includes('application/json')) throw new PipelineRequestError('请使用本机运行的 Workspace 开发服务。', response.status)
    const data = await response.json()
    if (!response.ok) throw new PipelineRequestError(data.error || '无法完成流水线请求。', response.status)
    return data as T
  }
  return {
    info: () => request<{ instanceId: string; name: string; path: string; capabilities: string[] }>('info'),
    async authorize(instanceId: string) {
      token = (await request<{ token: string }>('authorize', 'POST', { approved: true, instanceId, scope: 'pipeline' })).token
    },
    async revoke() {
      try { if (token) await request('revoke', 'POST', undefined, true) }
      finally { token = '' }
    },
    demo: () => request<{ job: Job | null; jobs: Job[] }>('pipeline/demo'),
    startDemo: (targetIds: string[]) => request<{ job: Job; jobs: Job[] }>('pipeline/demo', 'POST', { targetIds }),
    config: () => request<Snapshot>('pipeline/config', 'GET', undefined, true),
    save: (snapshot: Snapshot) => request<Snapshot>('pipeline/config', 'PUT', snapshot, true),
    jobs: () => request<{ jobs: Job[]; historyError: boolean; running: boolean }>('pipeline/jobs', 'GET', undefined, true),
    start: (body: { action: Exclude<RunAction, 'demo'>; targetIds: string[]; revision: string | null; commit?: string; confirmed?: boolean }) =>
      request<{ job: Job; jobs: Job[] }>('pipeline/jobs', 'POST', body, true),
    reconcile: (id: string) => request<{ job: Job }>('pipeline/reconcile', 'POST', { id, confirmed: true }, true),
  }
}
