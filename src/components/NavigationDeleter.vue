<script setup lang="ts">
import { computed, nextTick, ref, shallowRef, watch } from 'vue'
import { AlertDialogRoot, AlertDialogPortal, AlertDialogOverlay, AlertDialogContent, AlertDialogTitle, AlertDialogDescription } from 'reka-ui'
import { LoaderCircle, Trash2 } from 'lucide-vue-next'
import { docs, type NavNode } from '@/lib/content'
import { nodePath } from '@/lib/navigation-sort'
import { localProject, connectServiceProject, previewLocalDeletion, deleteLocalContent, type LocalDeletionPreview } from '@/lib/local-workspace'
import { discoverWorkspaceService, workspaceService } from '@/lib/workspace-service'
import { deletionServiceUnavailable } from '@/lib/content-service'

const props = defineProps<{ disabled?: boolean }>()
const emit = defineEmits<{ busy: [value: boolean]; deleting: [path: string]; deleted: [path: string]; saved: [message: string, failed?: boolean] }>()
const open = ref(false), loading = ref(false), deleting = ref(false), error = ref('')
const target = shallowRef<{ path: string; label: string; kind: 'document' | 'folder' }>()
const preview = shallowRef<LocalDeletionPreview>()
const cancelButton = ref<HTMLButtonElement>()
let trigger: HTMLElement | null = null, generation = 0
const connected = computed(() => localProject.connected && localProject.mode === 'service')
const supported = computed(() => workspaceService.info?.capabilities?.includes('deletion'))
const title = computed(() => docs.find(doc => doc.path === target.value?.path)?.title || target.value?.label || '')
watch([open, loading, deleting], () => emit('busy', open.value || loading.value || deleting.value))
watch(() => localProject.connectionId, () => {
  if (preview.value && preview.value.connectionId !== localProject.connectionId) {
    preview.value = undefined; error.value = '连接的空间已变化，请重新读取删除范围。'
  }
})
function changeOpen(value: boolean) {
  if (deleting.value) return
  open.value = value
  if (!value) { generation++; preview.value = undefined }
}
function focusCancel(event: Event) { event.preventDefault(); void nextTick(() => cancelButton.value?.focus()) }
function restoreFocus(event: Event) {
  event.preventDefault()
  const fallback = document.querySelector<HTMLElement>(innerWidth <= 760 ? '.mobile-menu' : '#main-content')
  const element = trigger?.isConnected && trigger.getClientRects().length ? trigger : fallback
  element?.focus({ preventScroll: true })
}
async function readRange(authorize = false) {
  if (!target.value || loading.value || deleting.value) return
  const request = ++generation, pending = target.value
  loading.value = true; preview.value = undefined; error.value = ''
  try {
    if (authorize) {
      if (!supported.value) throw new Error(deletionServiceUnavailable)
      await connectServiceProject()
    }
    const result = await previewLocalDeletion(pending.path, pending.kind)
    if (generation === request && open.value) preview.value = result
  } catch (e) { if (generation === request && open.value) error.value = (e as Error).message }
  finally { loading.value = false }
}
async function begin(node: NavNode, returnFocus: HTMLElement | null) {
  if (props.disabled || open.value || loading.value || deleting.value) return
  trigger = returnFocus
  target.value = { path: nodePath(node), kind: node.children ? 'folder' : 'document', label: node.title }
  preview.value = undefined; error.value = ''; open.value = true
  if (connected.value) await readRange()
  else await discoverWorkspaceService()
}
async function confirmDeletion() {
  if (!preview.value || deleting.value || loading.value || props.disabled) return
  const confirmed = preview.value
  deleting.value = true; error.value = ''
  emit('deleting', confirmed.path)
  try {
    const result = await deleteLocalContent(confirmed)
    open.value = false; preview.value = undefined
    emit('deleted', confirmed.path)
    emit('saved', result.warning || `已删除，恢复副本保存在 ${result.backupPath}`, !!result.warning)
  } catch (e) { preview.value = undefined; error.value = (e as Error).message }
  finally { deleting.value = false }
}
defineExpose({ begin })
</script>

<template>
  <AlertDialogRoot :open="open" @update:open="changeOpen">
    <AlertDialogPortal>
      <AlertDialogOverlay class="navigation-delete-overlay" />
      <AlertDialogContent class="navigation-delete-dialog" @open-auto-focus="focusCancel" @close-auto-focus="restoreFocus" @escape-key-down="deleting && $event.preventDefault()">
        <div class="delete-heading"><span class="delete-icon"><Trash2 :size="20" /></span><AlertDialogTitle>删除{{ target?.kind === 'folder' ? '目录' : '文档' }}？</AlertDialogTitle></div>
        <AlertDialogDescription>请核对删除对象。只有点击“确认删除”后才会执行。</AlertDialogDescription>
        <div class="delete-target"><strong>{{ title }}</strong><code>src/content/{{ target?.path }}</code></div>
        <template v-if="!connected">
          <p>删除需要连接目标空间的本地开发服务。连接后会先读取范围，仍需再次确认删除。</p>
          <template v-if="workspaceService.info">
            <div class="delete-workspace">目标空间：<strong>{{ workspaceService.info.name }}</strong><code>{{ workspaceService.info.path }}</code></div>
            <p v-if="localProject.connected">当前连接将切换到上述空间，请核对目标。</p>
            <button v-if="supported" type="button" class="delete-secondary" :disabled="loading || deleting || workspaceService.checking" @click="readRange(true)">连接并读取删除范围</button>
            <p v-else class="delete-error" role="alert">{{ deletionServiceUnavailable }}</p>
          </template>
          <p v-else-if="!workspaceService.checking">请从目标项目的本地开发地址打开本页面，再连接后删除。静态阅读页面不提供删除。</p>
          <button type="button" class="delete-secondary" :disabled="workspaceService.checking || loading" @click="discoverWorkspaceService">{{ workspaceService.checking ? '正在检测…' : '重新检测本地服务' }}</button>
        </template>
        <div v-if="loading" class="delete-loading" role="status"><LoaderCircle :size="16" class="spin" />正在读取删除范围…</div>
        <template v-if="preview">
          <p v-if="preview.kind === 'folder'" class="delete-scope">将删除整个目录，包含 <strong>{{ preview.documents }} 篇文档</strong>、{{ preview.folders }} 个子目录和 {{ preview.otherFiles }} 个其他文件（含隐藏文件）。</p>
          <p v-else class="delete-scope">将从知识库删除这篇文档。</p>
          <details v-if="preview.kind === 'folder' && preview.totalEntries > 1"><summary>查看包含的内容</summary><ul><li v-for="entry in preview.entries" :key="entry.path">{{ entry.path }}{{ entry.kind === 'folder' ? '/' : '' }}</li></ul><p v-if="preview.totalEntries > preview.entries.length">共 {{ preview.totalEntries }} 项，以上显示前 {{ preview.entries.length }} 项。</p></details>
          <p>删除后相关链接可能无法打开。公共图片和视频会保留；原文件将移入本地 <code>.workspace-trash</code>，可按其中的记录恢复。</p>
        </template>
        <p v-if="error" class="delete-error" role="alert">{{ error }}</p>
        <button v-if="connected && !preview && !loading" type="button" class="delete-secondary" :disabled="deleting" @click="readRange()">重新读取删除范围</button>
        <div class="delete-buttons">
          <button ref="cancelButton" type="button" class="delete-secondary" :disabled="deleting" @click="changeOpen(false)">取消</button>
          <button type="button" class="delete-confirm" :disabled="!preview || loading || deleting || disabled" @click="confirmDeletion"><LoaderCircle v-if="deleting" :size="16" class="spin" />{{ deleting ? '正在删除…' : '确认删除' }}</button>
        </div>
      </AlertDialogContent>
    </AlertDialogPortal>
  </AlertDialogRoot>
</template>

<style>
.navigation-delete-overlay{position:fixed;inset:0;background:#151b2980;z-index:150}
.navigation-delete-dialog{position:fixed;z-index:151;top:50%;left:50%;transform:translate(-50%,-50%);width:min(500px,calc(100vw - 32px));max-height:calc(100dvh - 32px);overflow-y:auto;padding:24px;border:1px solid #e2e6ed;border-radius:12px;background:#fff;color:#384252;box-shadow:0 24px 70px #10182833;font:14px/1.75 -apple-system,BlinkMacSystemFont,"Segoe UI","PingFang SC",sans-serif;outline:none}
.navigation-delete-dialog p{margin:12px 0}.delete-heading{display:flex;align-items:center;gap:12px;margin-bottom:8px}.delete-heading h2{font-size:20px;font-weight:600;color:#202732}.delete-icon{display:flex;padding:9px;border-radius:50%;background:#fff0ee;color:#b42318}.delete-target,.delete-workspace{padding:12px 14px;margin:14px 0;border-radius:7px;background:#f5f6f8;overflow-wrap:anywhere}.delete-target strong{display:block;color:#252e3c}.delete-target code,.delete-workspace code{display:block;margin-top:4px;font:12px/1.8 ui-monospace,SFMono-Regular,monospace;overflow-wrap:anywhere;color:#6b7280}.navigation-delete-dialog details{border:1px solid #e2e6ed;border-radius:6px;padding:8px 12px}.navigation-delete-dialog summary{cursor:pointer}.navigation-delete-dialog ul{max-height:160px;overflow:auto;margin:8px 0;padding-left:16px;font-size:12px;overflow-wrap:anywhere}.delete-loading{display:flex;align-items:center;gap:8px;color:#647084;margin:12px 0}.delete-error{padding:10px 12px;background:#fff0ee;color:#a62920;border-radius:6px;overflow-wrap:anywhere}.delete-buttons{display:flex;justify-content:flex-end;gap:10px;margin-top:24px}.delete-secondary,.delete-confirm{display:inline-flex;align-items:center;justify-content:center;gap:8px;min-height:40px;padding:8px 16px;border:1px solid #dce1e8;border-radius:6px;background:#fff;color:#384252;font:inherit;line-height:1.5;cursor:pointer}.delete-secondary:hover{background:#f3f5f8}.delete-confirm{border-color:#b42318;background:#b42318;color:#fff}.delete-confirm:hover{background:#942016}.navigation-delete-dialog button:disabled{opacity:.45;cursor:not-allowed}.navigation-delete-dialog button:focus-visible,.navigation-delete-dialog summary:focus-visible{outline:2px solid #607cc0;outline-offset:3px}
[data-theme=dark] .navigation-delete-dialog{background:#20242c;color:#cbd3df;border-color:#3c4554}[data-theme=dark] .delete-heading h2,[data-theme=dark] .delete-target strong{color:#e4e9f1}[data-theme=dark] .delete-target,[data-theme=dark] .delete-workspace{background:#2a303b}[data-theme=dark] .delete-target code,[data-theme=dark] .delete-workspace code{color:#aab5c6}[data-theme=dark] .delete-icon,[data-theme=dark] .delete-error{background:#452827;color:#ffb4ac}[data-theme=dark] .delete-secondary{background:#292f3a;border-color:#465163;color:#d7dfed}[data-theme=dark] .delete-secondary:hover{background:#343c49}[data-theme=dark] .navigation-delete-dialog details{border-color:#404b5c}
@media(max-width:760px){.navigation-delete-dialog{padding:20px}.delete-secondary,.delete-confirm{min-height:44px}.delete-buttons>*{flex:1}}
</style>
