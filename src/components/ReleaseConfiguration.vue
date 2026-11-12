<script setup lang="ts">
import { onMounted, ref, watch } from 'vue'
import { GitBranch, Plus, Save, Server, Terminal, Trash2 } from 'lucide-vue-next'
import { Button } from '@/components/ui/button'
import { emptyMachine, emptyTarget, type PipelineConfig, type Snapshot, type Target } from '@/lib/release-pipeline'

const props = defineProps<{ snapshot: Snapshot; reference: PipelineConfig; busy: boolean; locked: boolean; replica?: Target }>()
const emit = defineEmits<{ save: [snapshot: Snapshot]; reload: []; dirty: [value: boolean] }>()
const clone = (value: PipelineConfig): PipelineConfig => JSON.parse(JSON.stringify(value))
const draft = ref(clone(props.snapshot.config))
const edited = ref(false)
const machineOpen = ref(0)
const targetOpen = ref(0)
onMounted(() => {
  if (!props.replica) return
  const replica = props.replica
  const host = draft.value.machines.find(machine => !draft.value.targets.some(target => target.machineId === machine.id && target.service === replica.service))
  draft.value.targets.push({ ...replica, machineId: host?.id ?? '', trafficControl: false })
  targetOpen.value = draft.value.targets.length - 1
})
watch(() => props.snapshot, value => { draft.value = clone(value.config); edited.value = false; emit('dirty', false) })
watch(draft, () => {
  edited.value = JSON.stringify(draft.value) !== JSON.stringify(props.snapshot.config)
  emit('dirty', edited.value)
}, { deep: true })
function addMachine() {
  draft.value.machines.push(emptyMachine())
  machineOpen.value = draft.value.machines.length - 1
}
function addTarget() {
  draft.value.targets.push(emptyTarget(draft.value.machines[0]?.id ?? ''))
  targetOpen.value = draft.value.targets.length - 1
}
function setMachineId(index: number, id: string) {
  const before = draft.value.machines[index].id
  if (before) for (const target of draft.value.targets) if (target.machineId === before) target.machineId = id
  draft.value.machines[index].id = id
}
function removeMachine(index: number) {
  const [machine] = draft.value.machines.splice(index, 1)
  draft.value.targets = draft.value.targets.filter(target => target.machineId !== machine.id)
  machineOpen.value = Math.max(0, index - 1)
}
function useReference() {
  draft.value.machines = clone(props.reference).machines
  draft.value.targets = props.reference.targets.map(target => ({ ...target, script: `/opt/workspace/deploy/${target.service}.sh` }))
  machineOpen.value = 0
  targetOpen.value = 0
}
</script>

<template>
  <form class="pipeline-config" @submit.prevent="emit('save', { config: draft, revision: snapshot.revision })">
    <div class="config-intro"><div><h2>本机发布配置</h2><p>填写后保存到当前 workspace。仓库读权限由各节点自己的 Git 凭据提供。</p></div>
      <Button variant="outline" type="button" :disabled="busy || locked" @click="emit('reload')">重新读取</Button>
    </div>
    <fieldset :disabled="busy || locked">
      <section class="config-block">
        <div class="config-heading"><GitBranch :size="18" /><h3>代码仓库</h3></div>
        <div class="config-grid">
          <label>前端 Git 地址<input v-model.trim="draft.repositories.frontend" placeholder="git@git.example.com:team/workspace-front.git" maxlength="500" /></label>
          <label>后端 Git 地址<input v-model.trim="draft.repositories.backend" placeholder="git@git.example.com:team/workspace-server.git" maxlength="500" /></label>
        </div>
      </section>
      <section class="config-block">
        <div class="config-heading"><Server :size="18" /><h3>集群机器</h3><span>{{ draft.machines.length }} 台</span></div>
        <p>填写 Workspace 可直接访问的 SSH 地址，从可信渠道核对主机公钥后再填入。</p>
        <div v-for="(machine, index) in draft.machines" :key="index" class="config-row">
          <button type="button" class="config-row-toggle" :aria-expanded="machineOpen === index" @click="machineOpen = machineOpen === index ? -1 : index">
            <strong>{{ machine.name || '新机器' }}</strong><code>{{ machine.id || '未填写编号' }}</code>
          </button>
          <div v-show="machineOpen === index" class="config-row-body">
            <div class="config-grid">
              <label>机器编号<input :value="machine.id" @input="setMachineId(index, ($event.target as HTMLInputElement).value.trim())" placeholder="ecs01" maxlength="48" /></label>
              <label>机器名称<input v-model.trim="machine.name" placeholder="接入节点 A" maxlength="64" /></label>
              <label>可用区 / 分组<input v-model.trim="machine.zone" placeholder="A" maxlength="64" /></label>
              <label>发布环境<select v-model="machine.environment"><option value="staging">预发</option><option value="production">生产</option></select></label>
              <label>SSH 地址<input v-model.trim="machine.host" placeholder="10.0.0.10" maxlength="253" /></label>
              <label>SSH 端口<input v-model.number="machine.port" type="number" min="1" max="65535" /></label>
              <label>发布账号<input v-model.trim="machine.username" placeholder="deploy" maxlength="64" /></label>
              <label>SSH 主机公钥<input v-model.trim="machine.hostKey" placeholder="ssh-ed25519 AAAA…" maxlength="4200" autocomplete="off" spellcheck="false" /></label>
            </div>
            <Button variant="ghost" type="button" size="sm" class="remove-row" @click="removeMachine(index)"><Trash2 :size="14" />移除此机器和所属节点</Button>
          </div>
        </div>
        <div class="config-actions">
          <Button type="button" variant="outline" :disabled="draft.machines.length >= 32" @click="addMachine"><Plus :size="15" />添加机器</Button>
          <Button v-if="!draft.machines.length && reference.machines.length" type="button" variant="ghost" @click="useReference">填入规划拓扑草稿</Button>
        </div>
      </section>
      <section class="config-block">
        <div class="config-heading"><Terminal :size="18" /><h3>服务节点</h3><span>{{ draft.targets.length }} 个</span></div>
        <p>同一服务在两台机器上有两条配置。脚本直接在各自机器上维护。</p>
        <div v-for="(target, index) in draft.targets" :key="index" class="config-row">
          <button type="button" class="config-row-toggle" :aria-expanded="targetOpen === index" @click="targetOpen = targetOpen === index ? -1 : index">
            <strong>{{ target.name || '新服务节点' }}</strong><code>{{ target.machineId || '未选机器' }} / {{ target.service || '未填服务编号' }}</code>
          </button>
          <div v-show="targetOpen === index" class="config-row-body">
            <div class="config-grid">
              <label>所属机器<select v-model="target.machineId"><option value="">选择机器</option><option v-for="(machine, row) in draft.machines" :key="row" :value="machine.id">{{ machine.name || machine.id || '未命名机器' }}</option></select></label>
              <label>仓库类型<select v-model="target.kind"><option value="frontend">前端</option><option value="backend">后端</option></select></label>
              <label>服务编号<input v-model.trim="target.service" placeholder="workspace-portal" maxlength="48" /></label>
              <label>服务名称<input v-model.trim="target.name" placeholder="门户聚合服务" maxlength="64" /></label>
              <label class="full">远程 Shell 脚本路径<input v-model.trim="target.script" placeholder="/opt/workspace/deploy/portal.sh" maxlength="240" /></label>
            </div>
            <label class="traffic-option"><input v-model="target.trafficControl" type="checkbox" />已实现摘流和恢复流量脚本</label>
            <Button variant="ghost" type="button" size="sm" class="remove-row" @click="draft.targets.splice(index, 1)"><Trash2 :size="14" />移除此节点</Button>
          </div>
        </div>
        <Button type="button" variant="outline" :disabled="!draft.machines.length || draft.targets.length >= 128" @click="addTarget"><Plus :size="15" />添加节点</Button>
      </section>
      <div class="config-actions config-footer"><Button class="release-primary" :disabled="!edited" type="submit"><Save :size="16" />保存本机配置</Button><span v-if="edited">有未保存的修改</span></div>
    </fieldset>
  </form>
</template>

<style scoped>
.pipeline-config{border:1px solid var(--line);border-radius:12px;background:var(--surface);overflow:hidden}
.config-intro,.config-block,.config-footer{padding:18px 22px}
.config-intro,.config-heading,.config-actions,.config-row-toggle{display:flex;align-items:center;gap:10px}
.config-intro,.config-row-toggle{justify-content:space-between}
.config-intro{border-bottom:1px solid var(--line)}
h2,h3,p{margin:0}
h2{font-size:18px;font-weight:650}
h3{font-size:15px;font-weight:650}
p,.config-heading span,.config-footer span{font-size:13px;color:var(--muted);line-height:1.65}
.config-heading svg{color:var(--accent)}
.config-block{display:grid;gap:10px;border-bottom:1px solid var(--line)}
.config-grid{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:12px}
.config-grid .full{grid-column:1/-1}
label{font-size:13px;font-weight:550;display:grid;gap:5px;min-width:0}
input,select{min-width:0;width:100%;border:1px solid var(--line);border-radius:6px;background:var(--field);color:var(--ink);padding:8px 10px;font-size:13px}
.traffic-option{display:flex;align-items:center;margin-top:12px}.traffic-option input{width:auto;accent-color:var(--accent)}
fieldset{min-width:0;border:0;padding:0;margin:0}
fieldset:disabled{opacity:.75}
.config-row{border:1px solid var(--line);border-radius:7px;overflow:hidden}
.config-row-toggle{border:0;background:var(--soft);color:var(--ink);text-align:left;padding:9px 12px;width:100%;cursor:pointer;flex-wrap:wrap}
.config-row-toggle code{color:var(--muted);font-size:11px;overflow-wrap:anywhere}
.config-row-body{padding:12px}
.config-actions{flex-wrap:wrap}
.config-actions button,.config-block>button{justify-self:start}
.remove-row{margin-top:8px;color:var(--danger)}
@media(max-width:530px){.config-intro,.config-block,.config-footer{padding:14px}.config-intro{align-items:flex-start}.config-grid{grid-template-columns:1fr}}
</style>
