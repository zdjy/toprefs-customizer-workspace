<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import { ArrowLeft, ArrowUpRight, Check, CircleAlert, Plus, Settings2, Terminal } from 'lucide-vue-next'
import { Button } from '@/components/ui/button'
import ReleaseConfiguration from './ReleaseConfiguration.vue'
import { readOnly } from '@/lib/runtime'
import { actionText, emptyConfig, environmentText, idFor, kindText, loadReference, needsReview, pipelineClient,
  PipelineRequestError, stages, statusText, validCommit, type Job, type Machine, type RepoKind, type RunAction, type Snapshot, type Target } from '@/lib/release-pipeline'

const emit = defineEmits<{ dirty: [value: boolean] }>()
const controller = new AbortController()
const api = pipelineClient(controller.signal)
const reference = ref(emptyConfig())
const snapshot = ref<Snapshot>({ config: emptyConfig(), revision: null })
const info = ref<Awaited<ReturnType<typeof api.info>> | null>(null)
const view = ref<'plan' | 'live' | 'config'>('plan')
const connected = ref(false), busy = ref(false), dirty = ref(false)
const notice = ref(''), error = ref(''), monitorError = ref('')
const historyError = ref(false), remoteBusy = ref(false)
const demos = ref<Job[]>([]), jobs = ref<Job[]>([])
const kind = ref<RepoKind>('frontend'), serviceId = ref(''), filter = ref('')
const focusedId = ref(''), selected = ref<string[]>([]), inspected = ref(''), followBatch = ref('')
const commit = ref('')
const replica = ref<Target>()
const dialog = ref<HTMLDialogElement>(), consoleBox = ref<HTMLElement>()
const confirmation = ref<'connect' | 'publish' | 'drain' | 'restore' | 'reconcile'>('connect')
const confirmTargets = ref<Target[]>([])
const connectTo = ref<'live' | 'config'>('live')
const acknowledged = ref(false)
let pollTimer: ReturnType<typeof setTimeout> | undefined

const planMode = computed(() => view.value === 'plan')
const inventory = computed(() => planMode.value ? reference.value : snapshot.value.config)
const groups = computed(() => {
  const byService = new Map<string, { id: string; name: string; targets: Target[] }>()
  for (const target of inventory.value.targets) {
    if (target.kind !== kind.value) continue
    if (!byService.has(target.service)) byService.set(target.service, { id: target.service, name: target.name, targets: [] })
    byService.get(target.service)!.targets.push(target)
  }
  return [...byService.values()]
})
const service = computed(() => groups.value.find(item => item.id === serviceId.value))
const filtered = computed(() => groups.value.filter(item => `${item.name} ${item.id}`.toLowerCase().includes(filter.value.trim().toLowerCase())))
const nodes = computed(() => service.value?.targets ?? [])
const machine = (target?: Target): Machine | undefined => inventory.value.machines.find(item => item.id === target?.machineId)
const focused = computed(() => nodes.value.find(target => idFor(target) === focusedId.value))
const selectedTargets = computed(() => selected.value.flatMap(id => nodes.value.find(node => idFor(node) === id) ?? []))
const selectedEnv = computed(() => machine(selectedTargets.value[0])?.environment)
const hasPeer = computed(() => focused.value && nodes.value.some(node => node !== focused.value && machine(node)?.environment === machine(focused.value)?.environment))
const repo = computed(() => snapshot.value.config.repositories[kind.value])
const pending = computed(() => jobs.value.find(needsReview))
const demoBusy = computed(() => demos.value.some(job => ['queued', 'running'].includes(job.status)))
const runs = computed(() => planMode.value ? demos.value : jobs.value)
const focusJob = computed(() => runs.value.find(job => job.id === inspected.value) || runs.value.find(job => job.targetId === focusedId.value))
const batchJobs = computed(() => focusJob.value?.batchId ? runs.value.filter(job => job.batchId === focusJob.value?.batchId) : [])
const totalDone = computed(() => batchJobs.value.filter(job => job.status === 'success').length)
const canOperate = computed(() => !busy.value && !remoteBusy.value && !historyError.value)
const canPublish = computed(() => canOperate.value && !pending.value && selectedTargets.value.length > 0 && !!repo.value && validCommit(commit.value))
const shownStages = computed(() => {
  const action = focusJob.value?.action
  if (action === 'check') return stages.slice(0, 1)
  if (action === 'drain' || action === 'restore') return [stages[0], { id: 'deploy', title: actionText[action] }]
  const environment = focusJob.value?.environment ?? machine(focused.value)?.environment
  return stages.map(stage => stage.id === 'deploy' ? { ...stage, title: planMode.value ? '部署演练' : environment === 'production' ? '部署生产' : '部署预发' } : stage)
})
const phaseIndex = computed(() => shownStages.value.findIndex(stage => stage.id === focusJob.value?.stage))
const logClock = new Intl.DateTimeFormat('zh-CN', { hour: '2-digit', minute: '2-digit', second: '2-digit', hourCycle: 'h23' })
const historyClock = new Intl.DateTimeFormat('zh-CN', { month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' })

function pickService(id: string) {
  serviceId.value = id
  const first = nodes.value[0]
  focusedId.value = first ? idFor(first) : ''
  selected.value = first ? [idFor(first)] : []
  inspected.value = ''; followBatch.value = ''; commit.value = ''
}
watch(groups, () => {
  if (!service.value || !focused.value) pickService(service.value?.id ?? groups.value[0]?.id ?? '')
  else selected.value = selected.value.filter(id => nodes.value.some(node => idFor(node) === id))
})
watch(kind, () => { filter.value = '' })
watch(runs, list => {
  if (!followBatch.value) return
  const current = list.find(job => job.batchId === followBatch.value && job.status === 'running')
  if (current && nodes.value.some(node => idFor(node) === current.targetId)) focusedId.value = current.targetId
}, { flush: 'sync' })
watch(() => focusJob.value?.logs.at(-1), async () => {
  const node = consoleBox.value
  if (!node || node.scrollHeight - node.scrollTop - node.clientHeight > 45) return
  await nextTick()
  node.scrollTop = node.scrollHeight
})
watch(() => focusJob.value?.id, async () => {
  await nextTick()
  if (consoleBox.value) consoleBox.value.scrollTop = consoleBox.value.scrollHeight
})

function canSelect(target: Target) {
  return selected.value.includes(idFor(target)) || (selected.value.length < 10 && (planMode.value || !selectedEnv.value || selectedEnv.value === machine(target)?.environment))
}
function toggleNode(target: Target) {
  const id = idFor(target)
  if (selected.value.includes(id)) selected.value = selected.value.filter(value => value !== id)
  else if (canSelect(target)) selected.value = [...selected.value, id]
}
function inspectNode(target: Target) {
  focusedId.value = idFor(target); inspected.value = ''; followBatch.value = ''
}
function inspectJob(job: Job) {
  const node = inventory.value.targets.find(target => idFor(target) === job.targetId)
  if (node) {
    kind.value = node.kind
    if (node.service !== serviceId.value) pickService(node.service)
    inspectNode(node)
  }
  followBatch.value = ''
  inspected.value = job.id
}
function recent(target: Target) {
  return runs.value.find(job => job.targetId === idFor(target) && (job.action === 'publish' || job.action === 'demo'))
}
function traffic(target: Target) {
  const last = jobs.value.find(job => job.targetId === idFor(target) && ['publish', 'drain', 'restore'].includes(job.action) && job.status !== 'skipped')
  if (last?.action === 'drain' && last.status === 'success') return '已摘流'
  if (last?.action === 'restore' && last.status === 'success') return '已恢复流量'
  return ''
}
function phaseState(index: number) {
  if (focusJob.value?.status === 'success' || index < phaseIndex.value) return 'done'
  return index === phaseIndex.value ? focusJob.value?.status : 'idle'
}
function setDirty(value: boolean) { dirty.value = value; emit('dirty', value) }
function chooseView(destination: typeof view.value) {
  if (destination === view.value) return
  if (dirty.value && !window.confirm('放弃未保存的部署配置？')) return
  setDirty(false)
  error.value = ''; notice.value = ''; view.value = destination
  if (destination !== 'config') { replica.value = undefined; pickService(service.value?.id ?? groups.value[0]?.id ?? '') }
}
function openConfirmation(value: typeof confirmation.value, targets: Target[] = []) {
  confirmation.value = value; confirmTargets.value = targets; acknowledged.value = false
  dialog.value?.showModal()
}
async function handle(task: () => Promise<void>) {
  if (busy.value) return
  busy.value = true; error.value = ''; notice.value = ''
  try { await task() }
  catch (caught) { if (!controller.signal.aborted) error.value = caught instanceof Error ? caught.message : '操作失败，请重试。' }
  finally { busy.value = false }
}
async function discover() {
  const result = await api.info()
  if (!result.capabilities.includes('pipeline')) throw new Error('当前 Workspace 尚未加载发布台，请重启开发服务。')
  info.value = result
}
async function chooseLocal(destination: 'live' | 'config', target?: Target) {
  replica.value = target
  if (connected.value) { chooseView(destination); return }
  connectTo.value = destination
  await handle(async () => { await discover(); openConfirmation('connect') })
}
async function refreshJobs() {
  const result = await api.jobs()
  jobs.value = result.jobs; historyError.value = result.historyError; remoteBusy.value = result.running
}
async function poll() {
  try {
    if (connected.value) await refreshJobs()
    if (planMode.value) demos.value = (await api.demo()).jobs
    monitorError.value = ''
  } catch (caught) {
    if (controller.signal.aborted) return
    if (caught instanceof PipelineRequestError && caught.status === 401) {
      connected.value = false; snapshot.value = { config: emptyConfig(), revision: null }; jobs.value = []; remoteBusy.value = false
      setDirty(false); view.value = 'plan'; error.value = '本机发布授权已失效，请重新连接。'
    } else if (info.value) monitorError.value = '暂时无法刷新运行状态，将自动重试。'
  } finally {
    if (!controller.signal.aborted) pollTimer = setTimeout(poll, remoteBusy.value || demoBusy.value ? 800 : 2200)
  }
}
onMounted(() => {
  void loadReference(controller.signal).then(value => { reference.value = value }).catch(caught => {
    if (!controller.signal.aborted) error.value = caught instanceof Error ? caught.message : '无法载入容量规划。'
  })
  if (!readOnly) { void discover().catch(() => {}); void poll() }
})
onBeforeUnmount(() => { clearTimeout(pollTimer); void api.revoke().catch(() => {}); controller.abort() })
const save = (input: Snapshot) => handle(async () => { snapshot.value = await api.save(input); notice.value = '部署配置已保存。' })
const reload = () => {
  if (dirty.value && !window.confirm('重新读取会放弃未保存的修改，继续吗？')) return
  void handle(async () => { snapshot.value = await api.config(); notice.value = '已重新读取部署配置。' })
}
function showStarted(job: Job) {
  focusedId.value = job.targetId; followBatch.value = job.batchId ?? ''; inspected.value = ''
}
const startDemo = () => handle(async () => {
  const result = await api.startDemo(selected.value)
  showStarted(result.job); demos.value = result.jobs
})
async function start(action: Exclude<RunAction, 'demo'>, targets: Target[]) {
  const result = await api.start({ action, targetIds: targets.map(idFor), revision: snapshot.value.revision,
    ...(action === 'publish' ? { commit: commit.value.trim(), confirmed: true } : action !== 'check' ? { confirmed: true } : {}) })
  const ids = new Set(result.jobs.map(job => job.id))
  showStarted(result.job); jobs.value = [...result.jobs, ...jobs.value.filter(job => !ids.has(job.id))].slice(0, 20); remoteBusy.value = true
}
const confirmAction = () => handle(async () => {
  if (confirmation.value === 'connect' && info.value) {
    await api.authorize(info.value.instanceId)
    try {
      snapshot.value = await api.config(); await refreshJobs()
      connected.value = true
      chooseView(snapshot.value.config.targets.length ? connectTo.value : 'config')
    } catch (caught) { await api.revoke().catch(() => {}); throw caught }
  } else if (confirmation.value === 'reconcile' && acknowledged.value && focusJob.value) {
    await api.reconcile(focusJob.value.id); await refreshJobs(); notice.value = '已记录人工核对。'
  } else if (confirmation.value !== 'connect' && confirmation.value !== 'reconcile' && acknowledged.value) await start(confirmation.value, confirmTargets.value)
  dialog.value?.close()
})
function showRelease() { chooseView(connected.value ? 'live' : 'plan') }
</script>

<template>
  <section class="release-console" aria-label="服务发布台">
    <div class="release-toolbar">
      <div class="release-modes" aria-label="发布视图">
        <button type="button" :aria-pressed="planMode" @click="chooseView('plan')">拓扑演练</button>
        <button type="button" :aria-pressed="view === 'live'" :disabled="readOnly || busy" @click="chooseLocal('live')">本机发布</button>
      </div>
      <div class="release-links">
        <a href="#/production-deployment-capacity">容量规划 <ArrowUpRight :size="12" /></a>
        <a href="#/workspace-deployment-pipeline?view=guide">接入指南 <ArrowUpRight :size="12" /></a>
        <Button v-if="!readOnly" type="button" variant="ghost" size="sm" :disabled="busy" @click="view === 'config' ? showRelease() : chooseLocal('config')">
          <ArrowLeft v-if="view === 'config'" :size="15" /><Settings2 v-else :size="15" />{{ view === 'config' ? '返回发布台' : '部署配置' }}
        </Button>
      </div>
    </div>
    <p v-if="error || monitorError || notice" class="release-message" :data-error="!!(error || monitorError)" :role="error ? 'alert' : 'status'">{{ error || monitorError || notice }}</p>
    <ReleaseConfiguration v-if="view === 'config'" :snapshot="snapshot" :reference="reference" :busy="busy" :locked="remoteBusy" :replica="replica" @dirty="setDirty" @save="save" @reload="reload" />
    <div v-else class="release-board">
      <aside class="service-pane" aria-label="应用与服务列表">
        <label class="app-select">应用<select v-model="kind"><option value="frontend">前端应用</option><option value="backend">后端服务</option></select></label>
        <div class="pane-heading"><h2>服务列表</h2><span>{{ groups.length }}</span></div>
        <input v-model="filter" class="filter-input" type="search" aria-label="筛选服务" placeholder="搜索服务" />
        <div class="service-list">
          <button v-for="item in filtered" :key="item.id" class="service-row" type="button" :aria-pressed="item.id === serviceId" @click="pickService(item.id)">
            <span><strong>{{ item.name }}</strong><small>{{ item.id }}</small></span><span class="replica-count" :title="`${item.targets.length} 个副本`">{{ item.targets.length }}</span>
          </button>
          <p v-if="!filtered.length" class="empty-text">{{ filter ? '没有匹配的服务' : '暂无服务' }}</p>
        </div>
      </aside>

      <section class="execution-pane" aria-label="发布进度与部署日志">
        <div class="execution-heading"><div><p class="service-context">{{ kindText[kind] }} / {{ planMode ? '拓扑演练' : '本机发布' }}</p>
          <h1>{{ service?.name || '服务发布台' }}</h1><code v-if="service">{{ service.id }}</code></div>
          <div class="control-actions" v-if="service">
            <Button v-if="!planMode && focused" type="button" size="sm" variant="outline" :disabled="!canOperate" @click="handle(() => start('check', [focused!]))">检查连接</Button>
            <Button v-if="planMode" class="release-primary" type="button" size="sm" :disabled="readOnly || busy || demoBusy || !selected.length" @click="startDemo">{{ selected.length > 1 ? `演练 ${selected.length} 个节点` : selected[0] === focusedId ? '演练此节点' : '演练已选节点' }}</Button>
            <Button v-else class="release-primary" type="button" size="sm" :disabled="!canPublish" @click="openConfirmation('publish', selectedTargets)">{{ selected.length > 1 ? `滚动部署 ${selected.length} 个节点` : selected[0] === focusedId ? '部署此节点' : '部署已选节点' }}</Button>
          </div>
        </div>
        <p v-if="readOnly" class="empty-text">只读预览。启动本机 Workspace 开发服务可执行演练和部署。</p>
        <p v-if="planMode && service" class="empty-text">在本机临时目录执行，不连接远程机器。</p>
        <label v-if="!planMode && service" class="commit-input">Git 提交 SHA<input v-model.trim="commit" maxlength="64" spellcheck="false" autocomplete="off" placeholder="输入完整提交 SHA" /><span v-if="!repo">请先配置{{ kindText[kind] }} Git 地址。</span></label>
        <div v-if="!planMode && pending" class="release-message" data-error="true">有远程结果待核对，新部署已暂停。<button type="button" @click="inspectJob(pending)">查看记录</button></div>
        <p v-if="!planMode && historyError" class="release-message" data-error="true" role="alert">发布记录写入失败，请处理记录文件后重启 Workspace。</p>

        <div class="phase-panel">
          <div class="phase-heading"><h2>发布进度</h2><span v-if="batchJobs.length">批次完成 {{ totalDone }} / {{ batchJobs.length }}</span><strong>{{ focusJob?.progress ?? 0 }}%</strong></div>
          <progress :value="focusJob?.progress ?? 0" max="100" aria-label="部署进度" />
          <ol class="phases">
            <li v-for="(stage, index) in shownStages" :key="stage.id" :data-state="phaseState(index)" :aria-current="phaseIndex === index && focusJob?.status === 'running' ? 'step' : undefined">
              <span><Check v-if="phaseState(index) === 'done'" :size="12" /><CircleAlert v-else-if="['failed','unknown'].includes(phaseState(index) || '')" :size="13" /><template v-else>{{ index + 1 }}</template></span>{{ stage.title }}
            </li>
          </ol>
        </div>
        <div class="deployment-log">
          <div class="log-heading"><Terminal :size="14" /><h2>部署日志</h2>
            <span class="log-target">{{ (planMode ? machine(focused)?.name : focusJob?.machineName || machine(focused)?.name) || '未选择节点' }}</span>
            <span v-if="focusJob" class="release-badge" :data-state="focusJob.status" role="status">{{ statusText[focusJob.status] }}</span>
          </div>
          <div ref="consoleBox" class="log-lines" tabindex="0" aria-label="当前节点的部署系统日志">
            <p v-if="!focusJob?.logs.length">{{ focusJob?.status === 'queued' ? '等待前一节点完成。' : '任务开始后，部署系统日志会实时更新。' }}</p>
            <p v-for="(line, index) in focusJob?.logs || []" :key="index"><time :datetime="line.time">{{ logClock.format(new Date(line.time)) }}</time><span>{{ line.message }}</span></p>
          </div>
        </div>
        <p v-if="focusJob?.note" class="run-note" role="status">{{ focusJob.note }}
          <Button v-if="needsReview(focusJob)" type="button" size="sm" variant="outline" :disabled="!canOperate" @click="openConfirmation('reconcile')">记录人工核对</Button>
          <span v-if="focusJob.reconciledAt" class="release-badge">已人工核对</span>
        </p>
        <details v-if="!planMode && jobs.length" class="run-history">
          <summary>最近运行 <span>{{ jobs.length }} 条</span></summary>
          <button v-for="job in jobs" :key="job.id" class="history-row" type="button" :aria-pressed="focusJob?.id === job.id" @click="inspectJob(job)">
            <span>{{ job.targetName }}<small>{{ job.targetId }}</small></span><span>{{ actionText[job.action] }}</span><time :datetime="job.startedAt">{{ historyClock.format(new Date(job.startedAt)) }}</time><span class="release-badge" :data-state="job.status">{{ statusText[job.status] }}</span>
          </button>
        </details>
      </section>

      <aside class="cluster-pane" aria-label="集群节点与管理">
        <div class="pane-heading"><h2>集群节点</h2><span>{{ nodes.length }} 个副本</span></div>
        <p class="empty-text" v-if="nodes.length">已选 {{ selected.length }} 个。勾选后按顺序执行，点节点看日志。</p>
        <p v-else class="empty-text">暂无可选节点。</p>
        <div v-for="node in nodes" :key="idFor(node)" class="cluster-node" :data-focused="focusedId === idFor(node)">
          <input type="checkbox" :aria-label="`选择 ${machine(node)?.name || node.machineId}`" :checked="selected.includes(idFor(node))" :disabled="!canSelect(node) || busy" @change="toggleNode(node)" />
          <button type="button" :aria-pressed="focusedId === idFor(node)" @click="inspectNode(node)">
            <strong>{{ machine(node)?.name || node.machineId }}</strong>
            <small>{{ machine(node)?.zone }} 区<span v-if="!planMode && machine(node)"> / {{ environmentText[machine(node)!.environment] }}</span></small>
            <span class="release-badge" :data-state="recent(node)?.status">{{ recent(node) ? statusText[recent(node)!.status] : planMode ? '未演练' : '无发布记录' }}</span>
          </button>
        </div>
        <p v-if="!planMode && selectedEnv && nodes.some(node => machine(node)?.environment !== selectedEnv)" class="empty-text">不同环境请分批部署。</p>
        <div class="node-management" v-if="!planMode">
          <h2>节点管理</h2>
          <p v-if="focused" class="empty-text">{{ traffic(focused) || '暂无流量操作回执' }}</p>
          <div v-if="focused?.trafficControl" class="control-actions">
            <Button type="button" size="sm" variant="outline" :disabled="!canOperate || !!pending || !hasPeer" @click="openConfirmation('drain', [focused])">摘流</Button>
            <Button type="button" size="sm" variant="outline" :disabled="!canOperate || !!pending" @click="openConfirmation('restore', [focused])">恢复流量</Button>
          </div>
          <p v-if="focused?.trafficControl && !hasPeer" class="empty-text">同环境至少配置两个副本才可摘流。</p>
          <p v-else-if="focused && !focused.trafficControl" class="empty-text">完成节点脚本后可在部署配置启用摘流。</p>
          <Button type="button" size="sm" variant="outline" :disabled="remoteBusy" @click="chooseLocal('config', focused)"><Plus :size="14" />{{ focused ? '添加副本' : '配置节点' }}</Button>
        </div>
        <div v-else class="node-management">
          <h2>节点管理</h2>
          <p class="empty-text">规划：{{ inventory.machines.length }} 台机器 / {{ inventory.targets.length }} 个副本。连接本机后可摘流、恢复流量或添加副本。</p>
        </div>
      </aside>
    </div>
    <dialog ref="dialog" class="release-dialog" aria-labelledby="release-dialog-title" @cancel.prevent="!busy && dialog?.close()">
      <template v-if="confirmation === 'connect'">
        <h2 id="release-dialog-title">连接本机发布台</h2><p>允许此页面维护当前空间的部署配置，并发起你确认的远程任务。</p><code>{{ info?.path }}</code>
      </template>
      <template v-else-if="confirmation === 'reconcile'">
        <h2 id="release-dialog-title">记录人工核对</h2><p>请先核对 {{ focusJob?.targetId }} 的进程、版本和流量。原执行结果会保留。</p>
        <label class="ack"><input v-model="acknowledged" type="checkbox" />已核对远程状态，可以恢复操作。</label>
      </template>
      <template v-else>
        <h2 id="release-dialog-title">{{ confirmation === 'publish' ? '确认部署' : actionText[confirmation] }}</h2>
        <p v-if="confirmation === 'publish'">按下列顺序逐台部署。同一节点健康验证通过后才会部署下一节点。</p>
        <p v-else>此操作仅改变指定节点的流量状态。</p>
        <dl><dt>服务</dt><dd>{{ service?.name }} / {{ service?.id }}</dd>
          <template v-if="confirmation === 'publish'"><dt>Git</dt><dd><code>{{ repo }}</code></dd><dt>提交</dt><dd><code>{{ commit }}</code></dd></template>
          <dt>目标</dt><dd><ol><li v-for="target in confirmTargets" :key="idFor(target)">{{ machine(target)?.name }} / {{ machine(target)?.environment === 'production' ? '生产' : '预发' }}<br /><code>{{ machine(target)?.host }}:{{ machine(target)?.port }} {{ target.script }}</code></li></ol></dd></dl>
        <label class="ack"><input v-model="acknowledged" type="checkbox" />{{ confirmation === 'drain' ? '我已确认其他节点能够接收流量。' : '我已核对目标与本次操作。' }}</label>
      </template>
      <p v-if="error" class="release-message" data-error="true" role="alert">{{ error }}</p>
      <div class="dialog-actions"><Button variant="outline" type="button" autofocus :disabled="busy" @click="dialog?.close()">取消</Button>
        <Button class="release-primary" type="button" :disabled="busy || (confirmation !== 'connect' && !acknowledged)" @click="confirmAction">{{ confirmation === 'connect' ? '允许并连接' : '确认' }}</Button>
      </div>
    </dialog>
  </section>
</template>

<style scoped>
.release-console{
  --ink:#303745;--muted:#657184;--line:#e5e8ee;--surface:#fff;--soft:#f5f7fa;--field:#fff;
  --accent:#3d62ca;--accent-bg:#eef2ff;--primary:#3c5eb7;--primary-hover:#3452a0;--primary-ink:#fff;
  --danger:#9d4144;--danger-bg:#fff0f0;--warn:#76571f;--warn-bg:#fff5e2;
  width:100%;color:var(--ink);container-type:inline-size
}
[data-theme=dark] .release-console{
  --ink:#dce3ef;--muted:#aab5c7;--line:#333b49;--surface:#1a1c21;--soft:#232730;--field:#1e2229;
  --accent:#aec4ff;--accent-bg:#29354e;--primary:#afc4fb;--primary-hover:#c6d5ff;--primary-ink:#172342;
  --danger:#ffc1bd;--danger-bg:#422b31;--warn:#f0d49e;--warn-bg:#42362b
}
.release-console h1,.release-console h2,.release-console p{margin:0;color:inherit}
.release-toolbar,.release-modes,.release-links,.pane-heading,.execution-heading,.control-actions,.phase-heading,.log-heading,.dialog-actions{display:flex;align-items:center;gap:8px}
.release-toolbar{padding:0 22px 8px 15px;min-height:43px;justify-content:space-between;border-bottom:1px solid var(--line);flex-wrap:wrap}
.release-modes,.release-links{flex-wrap:wrap}
.release-modes button,.release-links a{display:inline-flex;gap:4px;align-items:center;border-radius:4px;padding:5px 8px;font-size:13px;color:var(--muted);cursor:pointer}
.release-modes button[aria-pressed=true]{background:var(--accent-bg);color:var(--accent);font-weight:650}
.release-modes button:disabled{opacity:.5;cursor:default}
.release-links a:hover,.release-modes button:not([aria-pressed=true]):hover{background:var(--soft);color:var(--accent)}
.release-links button{font-size:13px}
.release-board{display:grid;grid-template-columns:minmax(160px,20fr) minmax(0,59fr) minmax(181px,21fr);min-height:calc(100dvh - 145px)}
.service-pane,.execution-pane,.cluster-pane{min-width:0;padding:19px 17px 24px}
.service-pane{border-right:1px solid var(--line)}
.cluster-pane{border-left:1px solid var(--line)}
.execution-pane{padding:21px clamp(18px,2.1vw,34px) 28px}
.pane-heading,.execution-heading,.phase-heading{justify-content:space-between}
.pane-heading h2,.phase-heading h2,.log-heading h2,.node-management h2{font-weight:650;font-size:14px}
.pane-heading>span{font-size:12px;color:var(--muted)}
.app-select,.commit-input{display:grid;gap:5px;font-size:12px;color:var(--muted)}
.app-select{margin-bottom:20px}
.app-select select,.filter-input,.commit-input input{width:100%;min-width:0;border:1px solid var(--line);border-radius:5px;background:var(--field);color:var(--ink);padding:6px 8px;font-size:13px}
.filter-input{margin:8px 0}
.service-row,.history-row{width:100%;display:grid;align-items:center;gap:8px;text-align:left;padding:7px 8px;border-radius:4px;border:1px solid transparent;color:var(--ink);cursor:pointer}
.service-row{grid-template-columns:minmax(0,1fr) auto;margin-bottom:2px}
.service-row:hover,.history-row:hover,.cluster-node:hover{background:var(--soft)}
.service-row[aria-pressed=true],.history-row[aria-pressed=true],.cluster-node[data-focused=true]{background:var(--accent-bg);color:var(--accent)}
.service-row strong,.cluster-node strong{font-size:13px;font-weight:620;overflow-wrap:anywhere}
.service-row small,.cluster-node small,.history-row small{display:block;color:var(--muted);font-size:11px;overflow-wrap:anywhere;line-height:1.5}
.replica-count{color:var(--muted);font-size:11px}
.execution-heading{align-items:flex-start;flex-wrap:wrap}
.execution-heading h1{font-size:23px;line-height:1.25;font-weight:675;margin:2px 0 3px}
.service-context,.execution-heading code,.release-console .empty-text,.commit-input>span,.run-note{font-size:12px;color:var(--muted);line-height:1.65;overflow-wrap:anywhere}
.release-console .empty-text{margin:7px 0 9px}
.control-actions{flex-wrap:wrap}
.control-actions button,.node-management button{font-size:12px}
.release-console :deep(.release-primary){background:var(--primary);color:var(--primary-ink);border:1px solid transparent;white-space:nowrap}
.release-console :deep(.release-primary:hover){background:var(--primary-hover)}
.release-console :deep(:is(button,input,select,summary):focus-visible),.release-console a:focus-visible,.log-lines:focus-visible{outline:2px solid var(--accent);outline-offset:2px}
.commit-input{margin-top:12px}
.phase-panel{margin:21px 0 18px;padding-top:14px;border-top:1px solid var(--line)}
.phase-heading{justify-content:flex-start;flex-wrap:wrap}
.phase-heading>span{font-size:12px;color:var(--muted)}
.phase-heading>strong{margin-left:auto;font:650 14px ui-monospace,monospace;color:var(--accent)}
.phase-panel progress{display:block;width:100%;height:4px;margin:10px 0 12px;border:0;border-radius:4px;overflow:hidden;background:var(--soft);color:var(--accent);accent-color:var(--accent)}
progress::-webkit-progress-bar{background:var(--soft)}
progress::-webkit-progress-value{background:var(--accent)}
progress::-moz-progress-bar{background:var(--accent)}
.phases{display:grid;grid-auto-flow:column;grid-auto-columns:minmax(0,1fr);list-style:none;padding:0;margin:0}
.phases li{display:grid;justify-items:center;align-content:start;gap:5px;text-align:center;color:var(--muted);font-size:11px;position:relative}
.phases li::before{content:"";position:absolute;left:0;right:0;top:10px;border-top:1px solid var(--line)}
.phases li:first-child::before{left:50%}.phases li:last-child::before{right:50%}
.phases li>span{display:grid;place-items:center;width:21px;height:21px;border:1px solid var(--line);border-radius:50%;background:var(--surface);font:11px ui-monospace,monospace;z-index:1}
.phases li[data-state=done],.phases li[data-state=running]{color:var(--accent);font-weight:700}
.phases li[data-state=done]>span,.phases li[data-state=running]>span{background:var(--accent-bg);border-color:var(--accent)}
.phases li[data-state=failed]>span{color:var(--danger);background:var(--danger-bg);border-color:var(--danger)}
.phases li[data-state=unknown]>span{color:var(--warn);background:var(--warn-bg);border-color:var(--warn)}
.deployment-log{border:1px solid var(--line);border-radius:5px;min-width:0;background:var(--soft)}
.log-heading{padding:8px 10px;border-bottom:1px solid var(--line);color:var(--muted);flex-wrap:wrap}
.log-heading h2{font-size:13px;color:var(--ink)}
.log-target{margin-left:auto;font-size:11px;overflow-wrap:anywhere}
.log-lines{height:clamp(180px,29vh,340px);padding:8px 10px;overflow:auto;scrollbar-width:none;font:12px/1.7 ui-monospace,monospace;color:var(--ink)}
.log-lines p{display:flex;align-items:baseline;gap:9px;overflow-wrap:anywhere}
.log-lines time,.log-lines p:first-child:last-child{color:var(--muted)}
.cluster-node{display:grid;grid-template-columns:auto minmax(0,1fr);align-items:start;gap:8px;padding:8px 6px;border-radius:4px}
.cluster-node input,.ack input{margin-top:3px;accent-color:var(--accent)}
.cluster-node button{display:grid;justify-items:start;gap:2px;text-align:left;min-width:0;cursor:pointer}
.release-badge{width:max-content;max-width:100%;font-size:10px;line-height:1.4;padding:2px 6px;border-radius:4px;background:var(--soft);color:var(--muted);font-weight:625}
.release-badge[data-state=running],.release-badge[data-state=success]{background:var(--accent-bg);color:var(--accent)}
.release-badge[data-state=running]{outline:1px dashed var(--accent);outline-offset:-1px}
.release-badge[data-state=failed]{background:var(--danger-bg);color:var(--danger)}
.release-badge[data-state=unknown]{background:var(--warn-bg);color:var(--warn)}
.cluster-node[data-focused=true] .release-badge{outline:1px solid var(--line)}
.node-management{margin-top:17px;padding-top:13px;border-top:1px solid var(--line);display:grid;justify-items:start;gap:6px}
.release-console .run-note{margin-top:8px;display:flex;align-items:center;gap:8px;flex-wrap:wrap}
.release-console .release-message{font-size:13px;color:var(--accent);background:var(--accent-bg);border-radius:4px;padding:7px 10px;margin:8px 12px}
.release-console .release-message[data-error=true]{color:var(--danger);background:var(--danger-bg)}
.execution-pane .release-message,.release-dialog .release-message{margin:9px 0}
.release-message button{text-decoration:underline;text-underline-offset:3px;margin-left:5px}
.run-history{margin-top:18px;border-top:1px solid var(--line);padding-top:9px}
.run-history summary{cursor:pointer;font-size:13px;font-weight:650;margin-bottom:6px}
.run-history summary span{font-size:11px;font-weight:400;color:var(--muted);margin-left:5px}
.history-row{grid-template-columns:minmax(0,1.4fr) minmax(0,.65fr) minmax(0,.65fr) auto;font-size:12px}
.history-row time{color:var(--muted)}
.release-console :deep(.pipeline-config){max-width:840px;margin:18px auto}
.release-dialog{inset:0;margin:auto;padding:19px;width:min(calc(100% - 28px),510px);max-height:calc(100dvh - 36px);overflow:auto;border:1px solid var(--line);border-radius:8px;background:var(--surface);color:var(--ink);scrollbar-width:none}
.release-dialog::backdrop{background:#161f3180}
.release-dialog h2{font-size:18px;font-weight:675;margin-bottom:8px}
.release-dialog p,.release-dialog dl,.release-dialog label,.release-dialog code{font-size:13px;line-height:1.65;overflow-wrap:anywhere}
.release-dialog code,.release-dialog dt{color:var(--muted)}
.release-dialog dl{display:grid;grid-template-columns:auto minmax(0,1fr);gap:5px 10px;margin:10px 0}
.release-dialog dd{margin:0}
.release-dialog ol{padding-left:20px}
.release-dialog .ack{display:flex;align-items:flex-start;gap:6px;margin:12px 0}
.dialog-actions{justify-content:flex-end;margin-top:14px}
@container(max-width:840px){
  .release-board{grid-template-columns:minmax(139px,23fr) minmax(0,77fr)}
  .service-pane{grid-row:1/3}
  .cluster-pane{border-left:0;border-top:1px solid var(--line)}
}
@container(max-width:565px){
  .release-toolbar{padding:0 10px 7px;gap:4px}
  .release-links,.release-modes{gap:3px}
  .release-modes button,.release-links a{padding:4px 5px;font-size:12px}
  .release-board{display:flex;flex-direction:column;min-height:0}
  .service-pane,.execution-pane,.cluster-pane{padding:13px 14px}
  .service-pane{border-right:0;border-bottom:1px solid var(--line)}
  .service-list{max-height:137px;overflow:auto;scrollbar-width:none}
  .app-select{margin-bottom:10px}
  .cluster-pane{order:1}
  .execution-pane{order:2;border-top:1px solid var(--line)}
  .log-lines{height:176px}
  .release-console :deep(.pipeline-config){margin:10px}
  .history-row{grid-template-columns:minmax(0,1fr) minmax(0,.6fr) auto}
  .history-row time{display:none}
}
</style>
