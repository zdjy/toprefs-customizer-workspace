<script setup lang="ts">
import hljs from 'highlight.js/lib/common'
import { computed, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import WorkspaceFolderConnection from './WorkspaceFolderConnection.vue'
import { Plus, Save, Download, Trash2, Check } from 'lucide-vue-next'
import { Button } from '@/components/ui/button'
import { Sheet, SheetContent, SheetTitle, SheetDescription } from '@/components/ui/sheet'
import { workspaceService, discoverWorkspaceService, authorizeWorkspaceService, revokeWorkspaceService, readServiceSettingsBundle, writeServiceSettings } from '@/lib/workspace-service'
import { replaceAgentsProjectsBlock, roleDefinitions as templateRoles, validateConfig, type WorkspaceConfig, type WorkspaceProject } from '../../harness/config.mjs'
import { site } from '@/site.config'
import agentGuideTemplate from '../../AGENTS.md?raw'
import harnessGuideTemplate from '../../harness/README.md?raw'
import { localProject, connectLocalProject, reconnectRememberedProject, readWorkspaceSettings, readWorkspaceExampleSettings, writeWorkspaceSettings, localHarnessRoles, readHarnessFile } from '@/lib/local-workspace'
const emit = defineEmits<{ dirty: [value: boolean]; ready: [] }>()
const agentGuide = ref(agentGuideTemplate), harnessGuide = ref(harnessGuideTemplate)
const agentFromProject = ref(false), guideFromProject = ref(false)
const target = ref<'server' | 'folder'>(workspaceService.connected && !(localProject.connected && localProject.mode === 'folder') ? 'server' : 'folder')
const connected = computed(() => target.value === 'server' ? workspaceService.connected : localProject.connected && localProject.mode === 'folder')
const connectionId = computed(() => target.value === 'server' ? workspaceService.connectionId : localProject.connectionId)
const connectionName = computed(() => target.value === 'server' ? workspaceService.info?.name : localProject.name)
const authorizationOpen = ref(false)
const isDevelopment = import.meta.env.DEV
const roleDefinitions = computed(() => target.value === 'server' ? templateRoles : localHarnessRoles.value)
const config = ref<WorkspaceConfig>({ $schema: './projects.schema.json', version: 1, workspace: { name: site.name }, roles: [], projects: [] })
const busy = ref(false), error = ref(''), message = ref(''), loaded = ref(false)
const source = ref<string | null>(null)
const sourceConnectionId = ref(-1)
const initial = ref(JSON.stringify(config.value))
const importedDraft = ref(false)
const dirty = computed(() => importedDraft.value || JSON.stringify(config.value) !== initial.value)
watch(dirty, value => emit('dirty', value), { immediate: true })
onMounted(() => { emit('ready'); void discoverWorkspaceService() })
const selectedDirectories = computed(() => [...new Set(config.value.roles.flatMap(role => roleDefinitions.value[role]?.directories || []))])
const preview = computed(() => JSON.stringify(config.value, null, 2))
const highlightedPreview = computed(() => hljs.highlight(preview.value, { language: 'json' }).value)
async function load(preserveDraft = false) {
  busy.value = true; error.value = ''; loaded.value = false
  try {
    const selectedId = connectionId.value, selectedTarget = target.value
    let raw: string | null = null, exampleRaw: string | null = null, agentRaw: string | null = null, harnessRaw: string | null = null
    if (selectedTarget === 'server') {
      const bundle = await readServiceSettingsBundle()
      raw = bundle.raw; exampleRaw = bundle.exampleRaw
    } else {
      ;[raw, exampleRaw, , agentRaw, harnessRaw] = await Promise.all([
        readWorkspaceSettings(),
        readWorkspaceExampleSettings(),
        readHarnessFile('harness/roles.json'),
        readHarnessFile('AGENTS.md'),
        readHarnessFile('harness/README.md'),
      ])
    }
    if (!connected.value || selectedId !== connectionId.value || selectedTarget !== target.value) throw new Error('连接的项目已变化，请重新读取配置。')
    agentFromProject.value = agentRaw !== null; guideFromProject.value = harnessRaw !== null
    agentGuide.value = agentRaw ?? agentGuideTemplate; harnessGuide.value = harnessRaw ?? harnessGuideTemplate
    let exampleFallback: WorkspaceConfig | null = null
    if (!raw && exampleRaw) {
      try { exampleFallback = { ...validateConfig(JSON.parse(exampleRaw)), roles: [] } }
      catch { exampleFallback = null }
    }
    const next = raw ? validateConfig(JSON.parse(raw)) : (exampleFallback ?? { ...config.value, roles: [], projects: [] })
    sourceConnectionId.value = selectedId
    if (!preserveDraft) { config.value = next; importedDraft.value = false }
    source.value = raw; initial.value = JSON.stringify(next); loaded.value = true
    message.value = preserveDraft
      ? '空间已绑定，当前草稿已保留。点击“保存到本地项目”后写入配置。'
      : raw
        ? '已读取本地配置。'
        : exampleFallback?.projects.length
          ? '尚无本地配置，已从团队共享清单 code/projects.example.json 预填工程列表；勾选角色或调整本机路径后保存即可创建。'
          : '尚无本地配置，填写后保存即可创建。'
  } catch (e) { error.value = (e as Error).message } finally { busy.value = false }
}
async function connect(remembered: boolean) {
  const preserveDraft = dirty.value
  busy.value = true; error.value = ''
  try {
    if (remembered) await reconnectRememberedProject(); else await connectLocalProject()
    target.value = 'folder'
    await load(preserveDraft)
  } catch (e) { if ((e as DOMException).name !== 'AbortError' && (e as Error).message !== localProject.restoreError) error.value = (e as Error).message }
  finally { busy.value = false }
}
async function showAuthorization() {
  await discoverWorkspaceService()
  if (workspaceService.info) authorizationOpen.value = true
}
async function authorize() {
  const preserveDraft = dirty.value
  busy.value = true; error.value = ''
  try {
    await authorizeWorkspaceService()
    target.value = 'server'
    authorizationOpen.value = false
    await load(preserveDraft)
  } catch (e) { error.value = (e as Error).message }
  finally { busy.value = false }
}
async function disconnect() {
  busy.value = true; error.value = ''
  try { await revokeWorkspaceService(); message.value = '已解除绑定，当前草稿已保留。' }
  catch { message.value = '本页已解除绑定，服务暂不可用。重新保存前需要再次授权。' }
  finally { loaded.value = false; busy.value = false }
}
async function reload() {
  if (dirty.value && !window.confirm('重新读取会替换未保存的配置，继续吗？')) return
  await load()
}
async function save(syncShared = false) {
  busy.value = true; error.value = ''; message.value = ''
  try {
    if (!loaded.value) throw new Error('请先读取本地配置，再保存。')
    const next = validateConfig(config.value)
    const serialized = JSON.stringify(next, null, 2) + '\n'
    if (target.value === 'server') {
      const saved = await writeServiceSettings(serialized, source.value, sourceConnectionId.value, { syncShared })
      source.value = saved.raw
      if (syncShared && saved.exampleRaw) {
        const updatedGuide = replaceAgentsProjectsBlock(agentGuide.value, JSON.parse(saved.exampleRaw))
        if (updatedGuide !== null) agentGuide.value = updatedGuide
      }
    } else {
      source.value = await writeWorkspaceSettings(serialized, source.value, sourceConnectionId.value, { syncShared })
      if (syncShared) {
        const refreshedAgent = await readHarnessFile('AGENTS.md')
        if (refreshedAgent !== null) { agentGuide.value = refreshedAgent; agentFromProject.value = true }
      }
    }
    config.value = next; importedDraft.value = false; initial.value = JSON.stringify(next)
    if (syncShared) {
      message.value = target.value === 'server'
        ? '已保存本机配置，并同步更新团队共享清单 code/projects.example.json 与 AGENTS.md 首屏速览（个人路径与角色已自动隔离，核对后可提交 Git）。'
        : '已保存本机配置，并同步更新团队共享清单 code/projects.example.json 与 AGENTS.md 首屏速览（文件夹直连模式未刷新本机跨仓白名单，变更工程路径后可运行 npm run workspace:check）。'
    } else {
      message.value = target.value === 'server'
        ? '已保存到 code/projects.local.json，并同步更新本机跨仓配置。'
        : next.projects.length
          ? '已保存到 code/projects.local.json（文件夹直连模式未刷新本机跨仓白名单，变更工程路径后可运行 npm run workspace:check 同步）。'
          : '已保存到 code/projects.local.json。'
    }
  } catch (e) { error.value = (e as Error).message } finally { busy.value = false }
}
function download() {
  error.value = ''; message.value = ''
  try {
    const next = validateConfig(config.value)
    const url = URL.createObjectURL(new Blob([JSON.stringify(next, null, 2) + '\n'], { type: 'application/json' }))
    const link = document.createElement('a'); link.href = url; link.download = 'projects.local.json'; link.click()
    setTimeout(() => URL.revokeObjectURL(url), 1000)
    message.value = '已生成配置文件，请放入 workspace 的 code/ 目录；下载不会直接修改项目。'
  } catch (e) { error.value = (e as Error).message }
}
async function importFile(event: Event) {
  const input = event.target as HTMLInputElement, file = input.files?.[0]
  if (!file) return
  if (dirty.value && !window.confirm('导入配置会替换当前草稿，继续吗？')) { input.value = ''; return }
  try { config.value = validateConfig(JSON.parse(await file.text())); importedDraft.value = true; message.value = '已导入草稿，保存到项目或下载后生效。'; error.value = '' }
  catch (e) { error.value = (e as Error).message }
  input.value = ''
}
watch(() => [connected.value, target.value, connectionId.value] as const, ([isConnected]) => {
  loaded.value = false
  agentGuide.value = agentGuideTemplate; harnessGuide.value = harnessGuideTemplate
  agentFromProject.value = false; guideFromProject.value = false
  if (!isConnected || busy.value) return
  if (dirty.value) { error.value = '连接的 workspace 已变化。当前草稿已保留，请确认目标空间后重新绑定。'; return }
  void load()
}, { immediate: true })
function setProjectRepo(project: WorkspaceProject, value: string) { const trimmed = value.trim(); if (trimmed) project.repo = trimmed; else delete project.repo }
function setProjectNote(project: WorkspaceProject, value: string) { if (value.trim()) project.note = value; else delete project.note }
function setProjectGroup(project: WorkspaceProject, value: string) { const trimmed = value.trim(); if (trimmed) project.group = trimmed; else delete project.group }
function beforeUnload(event: BeforeUnloadEvent) { if (dirty.value) event.preventDefault() }
window.addEventListener('beforeunload', beforeUnload)
onBeforeUnmount(() => { window.removeEventListener('beforeunload', beforeUnload); emit('dirty', false) })
</script>
<template>
  <div class="workspace-settings">
    <section class="settings-connection">
      <strong>{{ connected ? `${target === 'server' ? '已授权本次配置读写' : '已连接工作目录'} · ${connectionName}` : '连接工作目录' }}</strong>
      <template v-if="!connected">
        <p>配置中心与 Harness 管理共用工作目录。只浏览知识站不需要连接。</p>
        <WorkspaceFolderConnection :busy="busy" @connect="connect" />
        <details v-if="!localProject.restoring && (workspaceService.info || isDevelopment)" class="settings-details">
          <summary>备用方式：仅授权本次配置读写</summary>
          <p>不连接工作目录也可保存配置。此授权不适用于 Harness 管理，刷新后需重新授权；两种方式选一种即可。</p>
          <template v-if="workspaceService.info">
            <p>服务对应目录：<code class="settings-workspace-path">{{ workspaceService.info.path }}</code></p>
            <Button variant="outline" :disabled="busy || workspaceService.checking" @click="showAuthorization">仅授权本次配置读写</Button>
          </template>
          <Button v-else variant="outline" :disabled="busy || workspaceService.checking" @click="discoverWorkspaceService">{{ workspaceService.checking ? '正在检测本地服务…' : '重新检测本地服务' }}</Button>
          <p v-if="workspaceService.error" role="status">{{ workspaceService.error }}</p>
        </details>
      </template>
      <template v-else>
        <p v-if="target === 'server'">服务对应目录：<code class="settings-workspace-path">{{ workspaceService.info?.path }}</code>。刷新后需重新授权。</p>
        <p v-else-if="localProject.storageWarning" role="status">{{ localProject.storageWarning }}</p>
        <div class="settings-actions">
          <Button variant="outline" :disabled="busy" @click="reload">重新读取配置</Button>
          <Button v-if="target === 'server'" variant="outline" :disabled="busy" @click="disconnect">解除本次授权</Button>
        </div>
      </template>
      <p v-if="!localProject.supported && !workspaceService.info && !workspaceService.checking" class="settings-hint">请通过 <code>npm run dev</code> 启动空间以启用授权保存；静态站点可导入、下载配置，或用支持文件夹授权的浏览器打开。</p>
      <p v-if="error" class="editor-error" role="alert">{{ error }}</p>
    </section>
    <Sheet :open="authorizationOpen" @update:open="value => { if (!busy) authorizationOpen = value }">
      <SheetContent class="workspace-authorization">
        <SheetTitle>仅授权本次配置读写</SheetTitle>
        <SheetDescription>确认后，本页面可以读取并保存下方空间的个人配置。</SheetDescription>
        <div class="settings-scope"><strong>{{ workspaceService.info?.name }}</strong><p class="settings-workspace-path">{{ workspaceService.info?.path }}</p></div>
        <p>允许读写：<code>code/projects.local.json</code>（保存后自动同步本机 <code>.claude/settings.local.json</code>、<code>.codex/config.toml</code> 与 <code>workspace.code-workspace</code> 跨仓配置；点击“保存并同步到团队共享清单”时还会更新 <code>code/projects.example.json</code> 与 <code>AGENTS.md</code> 受管速览块）。</p>
        <p>导入的配置会保留为草稿，点击保存后才写入文件。刷新后需要重新授权，也可以随时解除本次授权。</p>
        <p class="settings-hint">如需绑定其他空间，请从目标 workspace 启动开发服务后打开对应地址。</p>
        <p v-if="error" class="editor-error" role="alert">{{ error }}</p>
        <div class="settings-actions"><Button :disabled="busy" @click="authorize">{{ busy ? '正在授权…' : '允许本次读写' }}</Button><Button variant="outline" :disabled="busy" @click="authorizationOpen = false">取消</Button></div>
      </SheetContent>
    </Sheet>
    <fieldset :disabled="busy" class="settings-fields">
      <label class="settings-name">空间名称<input v-model="config.workspace.name" placeholder="例如 Ai Workspace" /></label>
      <section>
        <h2 id="代码仓库">代码仓库</h2><p>登记已有代码工程。路径支持绝对路径、~/ 或相对 workspace 根目录的路径。</p>
        <div v-if="!config.projects.length" class="settings-empty">还没有关联代码仓库，点击下方按钮添加。</div>
        <div v-for="(project, index) in config.projects" :key="index" class="settings-project">
          <label>工程 ID<input v-model="project.id" placeholder="例如 web" /></label>
          <label>工程名称<input v-model="project.name" placeholder="例如项目前端" /></label>
          <label class="settings-project-path">本地工程路径<input v-model="project.path" placeholder="例如 ~/projects/example-web" spellcheck="false" /></label>
          <label class="settings-project-path">Git 仓库地址（可选）<input :value="project.repo ?? ''" placeholder="例如 https://example.com/org/example-web.git（勿填个人凭据）" spellcheck="false" @input="setProjectRepo(project, ($event.target as HTMLInputElement).value)" /></label>
          <label class="settings-project-path">所属分组（可选，仓库超 15 个时自动按组折叠）<input :value="project.group ?? ''" placeholder="例如：前端 / 后端 / AI服务" @input="setProjectGroup(project, ($event.target as HTMLInputElement).value)" /></label>
          <label class="settings-project-path">工程备注（可选）<input :value="project.note ?? ''" placeholder="例如：独立 Python 服务，修改前必读其根 AGENTS.md" @input="setProjectNote(project, ($event.target as HTMLInputElement).value)" /></label>
          <button class="settings-remove" :aria-label="`移除工程 ${project.name || index + 1}`" @click="config.projects.splice(index, 1)"><Trash2 :size="16" />移除</button>
        </div>
        <Button variant="outline" @click="config.projects.push({ id: '', name: '', path: '' })"><Plus :size="15" />添加代码仓库</Button>
        <p class="settings-hint">网页保存时检查配置格式；真实目录是否存在，请在本机运行 <code>npm run workspace:check</code>。</p>
      </section>
      <section>
        <h2 id="我的角色与目录范围">我的角色与目录范围</h2><p>可以同时选择多个角色。可修改目录为已选角色负责目录的并集，其他空间可阅读和引用。</p>
        <div class="settings-roles">
          <label v-for="(role, id) in roleDefinitions" :key="id" :class="['settings-role', { selected: config.roles.includes(id) }]">
            <input v-model="config.roles" type="checkbox" :value="id" /><span><strong>{{ id }} · {{ role.name }}</strong><small>{{ role.outputs }}</small></span>
          </label>
        </div>
        <div class="settings-scope"><h3>当前可修改的资源</h3><ul v-if="selectedDirectories.length"><li v-for="directory in selectedDirectories" :key="directory"><code>{{ directory }}/</code></li></ul><p v-else>尚未选择角色。选择后会在这里显示对应目录。</p><p>所有角色还可维护 harness/tasks/ 中自己的任务记录。跨角色内容需交接或明确授权。</p></div>
        <details class="settings-details"><summary>查看全部角色、技能和目录约束</summary><div v-for="(role, id) in roleDefinitions" :key="id" class="settings-role-detail"><strong>{{ id }} · {{ role.name }}</strong><p>技能：<code>${{ role.skill }}</code></p><ul><li v-for="directory in role.directories" :key="directory"><code>{{ directory }}/</code></li></ul></div></details>
        <p class="settings-hint">目录约束由 Agent 按 harness 执行，属于协作规则，不是网页账号权限或操作系统权限。团队职责表在 harness/roles.json，个人角色选择不会修改团队规则。</p>
      </section>
      <section>
        <h2 id="harness-工作约定">Harness 工作约定</h2><a href="#/workspace-harness" class="harness-management-link">打开 Harness 管理，编辑团队规则与角色目录 →</a><p>让 Agent 知道读取哪些资料、修改哪些目录、如何验证和交接。</p>
        <div class="settings-harness-grid"><div><strong>工作入口</strong><code>AGENTS.md</code><p>项目边界、角色识别和完成标准。</p></div><div><strong>角色技能</strong><code>.agents/skills/</code><p>根据已选角色读取对应 Skill。</p></div><div><strong>职责与上下文</strong><code>harness/roles.json</code><p>目录约束，以及 templates/ 和 tasks/ 下的模板与任务记录。</p></div><div><strong>统一验证</strong><code>npm run check</code><p>检查 workspace 的配置、文档和构建。业务工程独立配置 harness。</p></div></div>
        <details class="settings-details"><summary>查看 AGENTS.md 工作规则 · {{ agentFromProject ? '当前工程' : '模板' }}</summary><pre><code>{{ agentGuide }}</code></pre></details>
        <details class="settings-details"><summary>查看完整 harness 使用说明 · {{ guideFromProject ? '当前工程' : '模板' }}</summary><pre><code>{{ harnessGuide }}</code></pre></details>
      </section>
      <section>
        <h2 id="保存本地配置">保存本地配置</h2><p>个人配置写入 <code>code/projects.local.json</code>（不入 Git）；增删团队共享仓库或修改工程备注时，可点“保存并同步到团队共享清单”一步更新 <code>code/projects.example.json</code> 与 <code>AGENTS.md</code> 首屏速览（自动把个人绝对路径脱敏为同级相对路径并清空共享角色）。</p>
        <div class="settings-actions"><Button :disabled="!connected || !loaded" @click="save(false)"><Save :size="15" />保存到本地项目</Button><Button variant="outline" :disabled="!connected || !loaded" @click="save(true)">保存并同步到团队共享清单</Button><Button variant="outline" @click="download"><Download :size="15" />下载配置 JSON</Button><label class="settings-import">导入配置<input type="file" accept=".json,application/json" @change="importFile" /></label></div>
        <p v-if="!connected" class="settings-hint">导入只更新草稿。需要保存时，在页面顶部连接工作目录，或仅授权本次配置读写。</p>
        <details class="settings-details"><summary>查看当前 JSON 配置{{ dirty ? ' · 未保存' : '' }}</summary><pre><code class="language-json" v-html="highlightedPreview" /></pre></details>
      </section>
    </fieldset>
    <p v-if="error" class="editor-error" role="alert">{{ error }}</p><p v-if="message" class="settings-message" role="status"><Check :size="16" />{{ message }}</p>
  </div>
</template>
