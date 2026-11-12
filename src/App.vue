<script setup lang="ts">
import { computed, defineAsyncComponent, nextTick, onMounted, onUnmounted, ref, shallowRef, watch } from 'vue'
import { AlertCircle, ArrowLeft, ArrowRight, Check, ChevronRight, Menu, PanelLeftClose, PanelLeftOpen, BookOpen, Copy, FolderOpen, Pencil, Sun, Moon, Settings2, CloudUpload } from 'lucide-vue-next'
import { Button } from '@/components/ui/button'
import { Sheet, SheetContent, SheetTitle, SheetDescription, SheetTrigger } from '@/components/ui/sheet'
import { Separator } from '@/components/ui/separator'
import NavTree from '@/components/NavTree.vue'
import KnowledgeBrowser from '@/components/KnowledgeBrowser.vue'
import ImageLightbox from '@/components/ImageLightbox.vue'
import NavCreateMenu from '@/components/NavCreateMenu.vue'
import NavMoreMenu from '@/components/NavMoreMenu.vue'
import NavigationSorter from '@/components/NavigationSorter.vue'
import NavigationDeleter from '@/components/NavigationDeleter.vue'
import SourcePreview from '@/components/SourcePreview.vue'
import type { ReorderRequest } from '@/lib/navigation-drag'
import type { CreationRequest } from '@/lib/creation'
import type { NavigationAction } from '@/lib/navigation-actions'
import { site } from '@/site.config'
import { readOnly } from '@/lib/runtime'
import { docs, navigation, docHref, documentsInScope, navigationInScope, searchKnowledge, adjacentDocuments, lifecycleLabels, kindLabels, type KnowledgeScope, type Doc } from '@/lib/content'
import { localProject, restoreLocalProject } from '@/lib/local-workspace'
import { vMermaid } from '@/lib/mermaid'
const HarnessEditor = defineAsyncComponent(() => import('@/components/HarnessEditor.vue'))
const base = import.meta.env.BASE_URL
const WorkspaceSettings = defineAsyncComponent(() => import('@/components/WorkspaceSettings.vue'))
const DeploymentPanel = defineAsyncComponent(() => import('@/components/DeploymentPanel.vue'))
const ReleasePipeline = defineAsyncComponent(() => import('@/components/ReleasePipeline.vue'))
const deploymentOpen = ref(false), deploymentLoaded = ref(false)
const canDeploy = import.meta.env.DEV && !readOnly
const LocalEditor = defineAsyncComponent(() => import('@/components/LocalEditor.vue'))
const editorOpen = ref(false), editorLoaded = ref(false), editorMode = ref<'edit' | 'new' | 'folder'>('edit')
const editorDocument = shallowRef<Doc>()
const creationParent = ref<string>()
const revealPath = ref('')
const treeOpen = ref(true)
const treeCommand = ref<{ id: number; expanded: boolean }>()
const navigationSorter = ref<InstanceType<typeof NavigationSorter>>()
const sortingBusy = ref(false), deletingBusy = ref(false)
const navigationDeleter = ref<InstanceType<typeof NavigationDeleter>>()
let deletingCurrent = false
let editorReturnFocus: HTMLElement | null = null
let createdPath = ''
const toast = ref('')
const toastError = ref(false)
let toastTimer: ReturnType<typeof setTimeout> | undefined
const knowledgeScope = ref<KnowledgeScope>('current')
const searchQuery = ref('')
const scopedDocs = computed(() => documentsInScope(docs, knowledgeScope.value))
const scopedNavigation = computed(() => navigationInScope(navigation, knowledgeScope.value))
const navigationFiltered = computed(() => scopedDocs.value.length !== docs.length)
const searchResults = computed(() => searchKnowledge(docs, searchQuery.value, knowledgeScope.value))
const scopeCounts = computed(() => ({ current: documentsInScope(docs, 'current').length, planned: documentsInScope(docs, 'planned').length, reference: documentsInScope(docs, 'reference').length, archived: documentsInScope(docs, 'archived').length, all: docs.length }))
const homeId = computed(() => documentsInScope(docs)[0]?.id || docs[0]?.id || 'welcome')
const homeLink = computed(() => docHref(homeId.value))
function openEditor(mode: 'edit' | 'new' | 'folder', doc = current.value, returnFocus = document.activeElement as HTMLElement | null) { if (deletingBusy.value) return; editorReturnFocus = returnFocus; createdPath = ''; creationParent.value = mode === 'edit' ? undefined : ''; editorDocument.value = doc; editorMode.value = mode; editorLoaded.value = true; editorOpen.value = true }
async function openCreation(request: CreationRequest) {
  if (deletingBusy.value) return
  editorReturnFocus = document.querySelector<HTMLElement>('.nav-create-trigger[data-state="open"]')
  createdPath = ''
  mobileOpen.value = false
  creationParent.value = request.parent
  editorDocument.value = undefined
  editorMode.value = request.mode
  editorLoaded.value = true
  // Close the mobile navigation before handing keyboard focus to the editor.
  await nextTick()
  editorOpen.value = true
}
function created(result: { mode: 'new' | 'folder'; path: string }) { knowledgeScope.value = 'all'; searchQuery.value = ''; treeOpen.value = true; revealPath.value = result.path; createdPath = result.path }
function mobileCloseFocus(event: Event) { if (editorOpen.value || deletingBusy.value) event.preventDefault() }
function restoreEditorFocus(event: Event) {
  event.preventDefault()
  const createdNode = createdPath ? document.querySelector<HTMLElement>(`#document-sidebar [data-nav-path="${CSS.escape(createdPath)}"]`) : null
  const target = viewportWidth.value <= 760 ? document.querySelector<HTMLElement>('.mobile-menu') : createdNode || editorReturnFocus
  if (target?.isConnected && target.getClientRects().length) { target.focus({ preventScroll: true }); target.scrollIntoView({ block: 'nearest' }) }
}
function pinReadingRoute() {
  if (!route.value.replace(/^#\/?/, '').split('?')[0] && current.value) { history.replaceState(null, '', docHref(current.value.id)); route.value = location.hash }
}
function reorderNavigation(request: ReorderRequest) { if (deletingBusy.value || navigationFiltered.value || searchQuery.value.trim()) return; pinReadingRoute(); void navigationSorter.value?.reorder(request) }
async function sortedNavigation(path: string) {
  await nextTick()
  const target = [...document.querySelectorAll<HTMLElement>(`[data-nav-path="${CSS.escape(path)}"]`)].find(element => element.getClientRects().length)
  target?.focus({ preventScroll: true }); target?.scrollIntoView({ block: 'nearest' })
}
async function navigationAction(action: NavigationAction) {
  if (action.type.startsWith('move-')) { if (navigationFiltered.value || searchQuery.value.trim()) return; pinReadingRoute(); navigationSorter.value?.move(action); return }
  if (action.type === 'expand' || action.type === 'collapse') {
    treeOpen.value = true
    treeCommand.value = { id: (treeCommand.value?.id || 0) + 1, expanded: action.type === 'expand' }
    return
  }
  const node = action.node
  if (!node) return
  if (action.type === 'delete') {
    if (editorOpen.value || settingsDirty.value || sortingBusy.value || deletingBusy.value) return
    const trigger = document.querySelector<HTMLElement>('.nav-more-trigger[data-state="open"]')
    mobileOpen.value = false
    await nextTick()
    void navigationDeleter.value?.begin(node, trigger)
    return
  }
  if (action.type === 'edit' && node.doc?.format === 'markdown') {
    const returnFocus = document.querySelector<HTMLElement>('.nav-more-trigger[data-state="open"]')
    mobileOpen.value = false
    await nextTick()
    openEditor('edit', node.doc, returnFocus)
    return
  }
  try {
    if (action.type === 'copy-link' && node.doc) {
      const link = new URL(location.href); link.hash = docHref(node.doc.id)
      await navigator.clipboard.writeText(link.href)
      saved('已复制文档链接')
    } else if (action.type === 'copy-path') {
      await navigator.clipboard.writeText('src/content/' + (node.doc?.path || node.key.slice(1)))
      saved('已复制相对路径')
    }
  } catch { saved('复制失败，请允许浏览器访问剪贴板后重试。', true) }
}
function beforeDeletion(path: string) {
  pinReadingRoute()
  deletingCurrent = !!current.value && (current.value.path === path || current.value.path.startsWith(path + '/'))
}
async function afterDeletion() {
  if (deletingCurrent || !current.value) {
    history.replaceState(null, '', homeLink.value)
    route.value = location.hash
    await nextTick()
    document.getElementById('main-content')?.focus({ preventScroll: true })
  }
  deletingCurrent = false
}
function saved(message: string, failed = false) { toast.value = message; toastError.value = failed; clearTimeout(toastTimer); toastTimer = setTimeout(() => toast.value = '', 4000) }
const settingsDirty = ref(false)
const route = ref(location.hash)
const showReleasePipeline = computed(() => {
  const [slug, query] = route.value.replace(/^#\/?/, '').split('?')
  const params = new URLSearchParams(query)
  return slug === 'workspace-deployment-pipeline' && !params.has('heading') && params.get('view') !== 'guide'
})
const mobileOpen = ref(false)
const collapsed = ref(false)
const sidebarMin = 220
const viewportWidth = ref(window.innerWidth)
const sidebarMax = computed(() => Math.max(sidebarMin, Math.min(520, viewportWidth.value - 440)))
const preferredSidebarWidth = ref(260)
try {
  const stored = Number(localStorage.getItem('workspace-sidebar-width'))
  if (Number.isFinite(stored) && stored >= sidebarMin && stored <= 520) preferredSidebarWidth.value = stored
} catch { /* Resizing also works without browser storage. */ }
const sidebarWidth = computed(() => Math.min(sidebarMax.value, Math.max(sidebarMin, preferredSidebarWidth.value)))
const resizingSidebar = ref(false)
let resizePointer: number | undefined
let resizeStartX = 0, resizeStartWidth = 0
function rememberSidebarWidth() {
  try { localStorage.setItem('workspace-sidebar-width', String(preferredSidebarWidth.value)) } catch { /* Keep the current session width. */ }
}
function startSidebarResize(event: PointerEvent) {
  if (event.button !== 0 || collapsed.value) return
  event.preventDefault()
  const handle = event.currentTarget as HTMLElement
  handle.focus()
  handle.setPointerCapture(event.pointerId)
  resizePointer = event.pointerId
  resizeStartX = event.clientX; resizeStartWidth = sidebarWidth.value
  resizingSidebar.value = true
}
function moveSidebarResize(event: PointerEvent) {
  if (resizePointer !== event.pointerId) return
  preferredSidebarWidth.value = Math.max(sidebarMin, Math.min(sidebarMax.value, resizeStartWidth + event.clientX - resizeStartX))
}
function stopSidebarResize() {
  if (!resizingSidebar.value) return
  resizePointer = undefined; resizingSidebar.value = false
  rememberSidebarWidth()
}
function resetSidebarWidth() { preferredSidebarWidth.value = 260; rememberSidebarWidth() }
function resizeSidebarKeyboard(event: KeyboardEvent) {
  const step = event.shiftKey ? 40 : 16
  const target = event.key === 'ArrowLeft' ? sidebarWidth.value - step : event.key === 'ArrowRight' ? sidebarWidth.value + step : event.key === 'Home' ? sidebarMin : event.key === 'End' ? sidebarMax.value : undefined
  if (target === undefined) return
  event.preventDefault()
  preferredSidebarWidth.value = Math.max(sidebarMin, Math.min(sidebarMax.value, target))
  rememberSidebarWidth()
}
function updateViewportWidth() { viewportWidth.value = window.innerWidth; if (viewportWidth.value <= 760) stopSidebarResize() }
watch(collapsed, value => { if (value) stopSidebarResize() })
const dark = ref(document.documentElement.dataset.theme === 'dark')
function toggleTheme() {
  dark.value = !dark.value
  document.documentElement.dataset.theme = dark.value ? 'dark' : 'light'
  try { localStorage.setItem('workspace-theme', dark.value ? 'dark' : 'light') } catch { /* Theme still works when storage is unavailable. */ }
}
const article = ref<HTMLElement>()
const previewImage = shallowRef<{ src: string; alt: string }>()
let imageReturnFocus: HTMLElement | null = null
function openImage(src: string, alt: string, trigger: HTMLElement) {
  imageReturnFocus = trigger
  trigger.focus({ preventScroll: true })
  previewImage.value = { src, alt: alt || '图片预览' }
}
async function closeImage() {
  previewImage.value = undefined
  await nextTick()
  if (imageReturnFocus?.isConnected) imageReturnFocus.focus({ preventScroll: true })
  imageReturnFocus = null
}
watch(() => route.value.split('?')[0], () => { if (previewImage.value) void closeImage() })
function imageLinkSource(link: HTMLAnchorElement) {
  try {
    const url = new URL(link.href, location.href)
    if (['http:', 'https:'].includes(url.protocol) && /\.(svg|png|jpe?g|webp|gif|avif)$/i.test(url.pathname)) return url.href
  } catch { /* Preserve ordinary links. */ }
}
function imageTarget(event: MouseEvent | KeyboardEvent) {
  const target = event.target as HTMLElement
  const link = target.closest<HTMLAnchorElement>('a')
  const img = target.closest<HTMLImageElement>('img')
  if (img && !link) return { src: img.currentSrc || img.src, alt: img.alt, trigger: img }
  if (link) {
    const source = imageLinkSource(link)
    if (source) {
      const inline = link.querySelector('img') || [...(article.value?.querySelectorAll('img') || [])].find(image => image.src === source)
      return { src: source, alt: inline?.alt || link.textContent || '图片预览', trigger: link }
    }
  }
}
function onArticleKeydown(event: KeyboardEvent) {
  if (!['Enter', ' '].includes(event.key) || event.ctrlKey || event.metaKey || event.altKey || event.shiftKey) return
  const image = imageTarget(event)
  if (!image) return
  event.preventDefault()
  openImage(image.src, image.alt, image.trigger)
}
const activeHeading = ref('')
const copied = ref(false)
const currentId = computed(() => { try { return decodeURIComponent(route.value.replace(/^#\/?/, '').split('?')[0]) || homeId.value } catch { return '' } })
const current = computed(() => docs.find(d => d.id === currentId.value))
const adjacent = computed(() => adjacentDocuments(docs, currentId.value, knowledgeScope.value))
const previous = computed(() => adjacent.value.previous)
const following = computed(() => adjacent.value.following)
const replacement = computed(() => docs.find(doc => doc.id === current.value?.supersededBy))
const headingUrl = (id: string) => docHref(current.value!.id) + '?heading=' + encodeURIComponent(id)
let observer: IntersectionObserver | undefined
function onHash() {
  const leaving = showReleasePipeline.value ? location.hash !== route.value : location.hash.split('?')[0] !== route.value.split('?')[0]
  if (settingsDirty.value && leaving) {
    if (!window.confirm('配置还有未保存的修改，确定离开吗？')) { history.replaceState(null, '', location.pathname + location.search + route.value); return }
    settingsDirty.value = false
  }
  route.value = location.hash; mobileOpen.value = false
}
function scrollHeading(id: string) { document.getElementById(id)?.scrollIntoView({ behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth', block: 'start' }); activeHeading.value = id }
async function refresh() {
  document.title = `${current.value?.title || '文档未找到'} · ${site.name}`
  await nextTick()
  observer?.disconnect()
  const heading = new URLSearchParams(route.value.split('?')[1]).get('heading')
  if (heading) scrollHeading(heading)
  else { window.scrollTo({ top: 0 }); activeHeading.value = current.value?.headings[0]?.id || '' }
  observer = new IntersectionObserver(entries => { const visible = entries.filter(e => e.isIntersecting); if (visible[0]) activeHeading.value = visible[0].target.id }, { rootMargin: '-90px 0px -65% 0px' })
  article.value?.querySelectorAll('h2, h3').forEach(el => observer?.observe(el))
  if (article.value?.classList.contains('markdown')) article.value.querySelectorAll('img').forEach(image => {
    const link = image.closest('a')
    if (link && !imageLinkSource(link)) return
    const trigger = link || image
    trigger.tabIndex = 0
    trigger.setAttribute('role', 'button')
    trigger.setAttribute('aria-haspopup', 'dialog')
    trigger.setAttribute('aria-label', `放大预览：${image.alt || '图片'}`)
    trigger.classList.add('image-preview-trigger')
  })
  if (current.value?.format === 'markdown') article.value?.querySelectorAll('pre').forEach(pre => {
    const button = document.createElement('button')
    button.className = 'copy-code'; button.type = 'button'; button.textContent = '复制'; button.setAttribute('aria-label', '复制代码')
    button.onclick = async () => { try { await navigator.clipboard.writeText(pre.querySelector('code')?.textContent || ''); button.textContent = '已复制'; setTimeout(() => button.textContent = '复制', 1800) } catch { button.textContent = '请手动复制' } }
    if (!pre.querySelector('.copy-code')) pre.appendChild(button)
  })
}
watch([route, () => current.value?.html], refresh)
onMounted(() => { window.addEventListener('resize', updateViewportWidth); window.addEventListener('blur', stopSidebarResize); window.addEventListener('hashchange', onHash); refresh(); if (!readOnly) void restoreLocalProject() })
onUnmounted(() => { stopSidebarResize(); window.removeEventListener('resize', updateViewportWidth); window.removeEventListener('blur', stopSidebarResize); window.removeEventListener('hashchange', onHash); observer?.disconnect(); clearTimeout(toastTimer) })
function onArticleClick(event: MouseEvent) {
  if (event.ctrlKey || event.metaKey || event.shiftKey || event.altKey) return
  const image = imageTarget(event)
  if (image) { event.preventDefault(); openImage(image.src, image.alt, image.trigger); return }
  const link = (event.target as HTMLElement).closest('a')
  if (!link || !current.value || event.ctrlKey || event.metaKey || event.shiftKey || event.altKey) return
  const href = link.getAttribute('href') || ''
  if (href === location.hash) {
    const heading = new URLSearchParams(href.split('?')[1]).get('heading')
    if (heading) { event.preventDefault(); scrollHeading(heading) }
  }
}
function skipToContent() { const main = document.getElementById('main-content'); main?.focus(); main?.scrollIntoView() }
async function copyLink() { try { await navigator.clipboard.writeText(location.href); copied.value = true; setTimeout(() => copied.value = false, 1800) } catch { copied.value = false } }
</script>
<template>
  <a class="skip-link" href="#main-content" @click.prevent="skipToContent">跳到正文</a>
  <header class="topbar">
    <a :href="homeLink" class="brand" :aria-label="`${site.name} 首页`"><span class="brand-logo"><img :src="site.logo" :alt="site.name" width="1774" height="887" /></span></a>
    <span class="brand-doc-label">{{ site.label }}</span>
    <a v-if="!readOnly" class="workspace-settings-link" href="#/workspace-settings" title="空间配置"><Settings2 :size="16" /><span>空间配置</span></a>
    <button v-if="canDeploy" class="deployment-button" aria-label="部署到服务器" title="部署到服务器" @click="deploymentLoaded = true; deploymentOpen = true"><CloudUpload :size="15"/><span>部署</span></button>
    <button v-if="!readOnly" class="local-project-button" :aria-label="localProject.connected ? '本地项目' : '本地编辑'" @click="openEditor(current?.format === 'markdown' ? 'edit' : 'new')"><FolderOpen :size="14" /><span>{{ localProject.connected ? '本地项目' : '本地编辑' }}</span></button>
    <Button class="theme-toggle" variant="ghost" size="icon" :aria-label="dark ? '切换到浅色模式' : '切换到深色模式'" :title="dark ? '切换到浅色模式' : '切换到深色模式'" @click="toggleTheme"><Sun v-if="dark" :size="16" /><Moon v-else :size="16" /></Button>
  </header>
  <div :class="['workspace', { 'sidebar-collapsed': collapsed, 'sidebar-resizing': resizingSidebar }]" :style="{ '--sidebar': sidebarWidth + 'px' }">
    <Button class="sidebar-toggle" variant="ghost" size="icon" :aria-label="collapsed ? '展开目录' : '收起目录'" :aria-expanded="!collapsed" aria-controls="document-sidebar" @click="collapsed = !collapsed"><PanelLeftOpen v-if="collapsed" :size="16" /><PanelLeftClose v-else :size="16" /></Button>
    <aside id="document-sidebar" class="sidebar" :inert="collapsed || undefined">
      <div class="sidebar-heading nav-item-row"><button class="sidebar-root-toggle" :aria-label="treeOpen ? '收起文档目录' : '展开文档目录'" :aria-expanded="treeOpen" aria-controls="desktop-document-tree" @click="treeOpen = !treeOpen"><ChevronRight :size="12" :class="{ expanded: treeOpen }" /><span>文档</span></button><div v-if="!readOnly" class="nav-row-actions"><NavCreateMenu parent="" label="知识库根目录" @create="openCreation" /><NavMoreMenu @action="navigationAction" /></div></div>
      <p v-if="sortingBusy" class="navigation-saving" role="status">正在处理目录顺序…</p>
      <KnowledgeBrowser v-model:query="searchQuery" v-model:scope="knowledgeScope" :results="searchResults" :counts="scopeCounts" :filtered="navigationFiltered" :active="currentId"><nav v-show="treeOpen" id="desktop-document-tree" aria-label="文档分类"><NavTree :nodes="scopedNavigation" :active="currentId" :reveal-path="revealPath" :tree-command="treeCommand" :sorting-disabled="sortingBusy || deletingBusy || editorOpen || settingsDirty" :filtered="navigationFiltered" @reorder="reorderNavigation" @create="openCreation" @action="navigationAction" /></nav></KnowledgeBrowser>
    </aside>
    <div v-if="!collapsed" class="sidebar-resizer" role="separator" tabindex="0" aria-label="调整目录宽度" aria-orientation="vertical" aria-controls="document-sidebar" :aria-valuemin="sidebarMin" :aria-valuemax="sidebarMax" :aria-valuenow="sidebarWidth" :aria-valuetext="`${sidebarWidth} 像素`" title="拖动调整目录宽度，双击恢复默认；也可用左右方向键调整" @pointerdown="startSidebarResize" @pointermove="moveSidebarResize" @pointerup="stopSidebarResize" @pointercancel="stopSidebarResize" @lostpointercapture="stopSidebarResize" @dblclick="resetSidebarWidth" @keydown="resizeSidebarKeyboard" />
    <main id="main-content" tabindex="-1">
      <div class="breadcrumb-bar" :class="{ 'release-breadcrumb': showReleasePipeline }">
        <Sheet v-model:open="mobileOpen"><SheetTrigger as-child><Button class="mobile-menu" variant="ghost" size="icon" aria-label="打开文档目录"><Menu :size="20" /></Button></SheetTrigger><SheetContent side="left" class="mobile-sheet" @close-auto-focus="mobileCloseFocus"><SheetTitle>文档目录</SheetTitle><SheetDescription>{{ site.slogan }}</SheetDescription><div class="sidebar-heading mobile-create-heading nav-item-row"><button class="sidebar-root-toggle" :aria-label="treeOpen ? '收起文档目录' : '展开文档目录'" :aria-expanded="treeOpen" aria-controls="mobile-document-tree" @click="treeOpen = !treeOpen"><ChevronRight :size="12" :class="{ expanded: treeOpen }" /><span>文档</span></button><div v-if="!readOnly" class="nav-row-actions"><NavCreateMenu parent="" label="知识库根目录" @create="openCreation" /><NavMoreMenu @action="navigationAction" /></div></div><KnowledgeBrowser v-model:query="searchQuery" v-model:scope="knowledgeScope" :results="searchResults" :counts="scopeCounts" :filtered="navigationFiltered" :active="currentId" @navigate="mobileOpen = false"><nav v-show="treeOpen" id="mobile-document-tree" aria-label="移动端文档分类"><NavTree :nodes="scopedNavigation" :active="currentId" :reveal-path="revealPath" :tree-command="treeCommand" :sorting-disabled="sortingBusy || deletingBusy || editorOpen || settingsDirty" :filtered="navigationFiltered" @reorder="reorderNavigation" @navigate="mobileOpen = false" @create="openCreation" @action="navigationAction" /></nav></KnowledgeBrowser></SheetContent></Sheet>
        <BookOpen :size="15" class="crumb-icon" /><span>{{ current?.categories[0] || '知识库' }}</span><ChevronRight :size="13" /><span class="crumb-current">{{ current?.title || '文档未找到' }}</span>
      </div>
      <ReleasePipeline v-if="current && showReleasePipeline" @dirty="settingsDirty = $event" />
      <div v-else-if="current" :class="['reading-layout', { 'source-layout': current.format === 'source' }]">
        <div :key="current.id" class="document-column">
          <img v-if="current.id === 'welcome'" class="welcome-cover" :src="site.hero" :alt="`${site.name}，${site.slogan}`" width="1378" height="666" />
          <h1>{{ current.title }}</h1>
          <p v-if="current.description" class="document-description">{{ current.description }}</p>
          <div class="document-meta"><span v-if="current.updated">更新于 {{ current.updated }}</span><span>{{ current.format === 'source' ? current.languageLabel : kindLabels[current.kind] }}</span><span v-if="current.owner">维护：{{ current.owner }}</span><span class="status">{{ current.status }}</span><div class="document-actions"><button v-if="!readOnly && current.format === 'markdown' && !['workspace-settings', 'workspace-harness'].includes(current.id)" aria-label="编辑文档" @click="openEditor('edit')"><Pencil :size="13" />编辑</button><button @click="copyLink"><Check v-if="copied" :size="14" /><Copy v-else :size="14" />{{ copied ? '已复制链接' : '复制链接' }}</button></div></div>
          <div v-if="current.format === 'markdown' && !['workspace-settings', 'workspace-harness'].includes(current.id)" :class="['document-lifecycle', 'lifecycle-' + current.lifecycle]">
            <strong>{{ lifecycleLabels[current.lifecycle] }}</strong>
            <span v-if="current.lifecycle === 'current'">这是该主题的当前维护位置，审批状态为“{{ current.status }}”。</span>
            <span v-else-if="current.lifecycle === 'archived'">此文档保留用于历史追溯，不作为当前需求或交付依据。</span>
            <span v-else-if="current.lifecycle === 'planned'">后续规划尚未纳入当前交付，具体范围以当前资料为准。</span>
            <span v-else>参考资料用于理解背景，不直接构成当前需求。</span>
            <a v-if="replacement" :href="docHref(replacement.id)">查看替代文档：{{ replacement.title }}</a>
            <button v-if="knowledgeScope !== 'all' && knowledgeScope !== current.lifecycle" @click="knowledgeScope = current!.lifecycle; searchQuery = ''">在目录中显示此类资料</button>
          </div>
          <p v-if="current.tags.length" class="document-tags"><span v-for="tag in current.tags" :key="tag">{{ tag }}</span></p>
          <Separator class="article-separator" />
          <article v-if="current.id === 'workspace-harness'" ref="article"><HarnessEditor @dirty="settingsDirty = $event" @ready="refresh" /></article>
          <article v-else-if="current.id === 'workspace-settings'" ref="article"><WorkspaceSettings @dirty="settingsDirty = $event" @ready="refresh" /></article>
          <article v-else-if="current.format === 'source'" ref="article" class="source-document"><SourcePreview :document="current" /></article>
          <article v-else ref="article" v-mermaid="{ content: current.html, theme: dark ? 'dark' : 'default' }" class="markdown" @click="onArticleClick" @keydown="onArticleKeydown" v-html="current.html" />
          <div class="page-navigation"><a v-if="previous" :href="docHref(previous.id)"><span><ArrowLeft :size="14" />上一篇</span><strong>{{ previous.title }}</strong></a><div v-else /><a v-if="following" :href="docHref(following.id)" class="next-page"><span>下一篇<ArrowRight :size="14" /></span><strong>{{ following.title }}</strong></a></div>
        </div>
        <aside v-if="current.format === 'markdown'" class="toc"><div class="toc-sticky"><div class="toc-title">本页目录</div><nav aria-label="本页目录"><a v-for="heading in current.headings" :key="heading.id" :href="headingUrl(heading.id)" :class="{ active: activeHeading === heading.id, subheading: heading.level === 3 }" @click="scrollHeading(heading.id)">{{ heading.title }}</a></nav></div></aside>
      </div>
      <div v-else class="not-found"><BookOpen :size="36" /><h1>{{ docs.length ? '这篇文档还不存在' : '还没有文档' }}</h1><p>{{ docs.length ? '链接可能有误，或文档已移动。可以从左侧目录继续阅读。' : '连接本地项目后，就可以创建第一篇 Markdown 文档。' }}</p><Button v-if="docs.length" as-child><a :href="homeLink">返回知识库</a></Button><Button v-else-if="!readOnly" @click="openEditor('new')">创建第一篇文档</Button></div>
    </main>
  </div>
  <LocalEditor v-if="!readOnly && editorLoaded" v-model:open="editorOpen" :mode="editorMode" :document="editorDocument" :creation-parent="creationParent" :dark="dark" @saved="saved" @created="created" @close-auto-focus="restoreEditorFocus" />
  <DeploymentPanel v-if="canDeploy && deploymentLoaded" v-model:open="deploymentOpen" :unsaved="editorOpen || settingsDirty" />
  <NavigationSorter v-if="!readOnly" ref="navigationSorter" :disabled="editorOpen || settingsDirty || deletingBusy || navigationFiltered || !!searchQuery.trim()" @busy="sortingBusy = $event" @saved="saved" @sorted="sortedNavigation" />
  <NavigationDeleter v-if="!readOnly" ref="navigationDeleter" :disabled="editorOpen || settingsDirty || sortingBusy" @busy="deletingBusy = $event" @deleting="beforeDeletion" @deleted="afterDeletion" @saved="saved" />
  <ImageLightbox v-if="previewImage" :src="previewImage.src" :alt="previewImage.alt" @close="closeImage" />
  <Transition name="toast"><div v-if="toast" class="save-toast" role="status"><AlertCircle v-if="toastError" :size="14" /><Check v-else :size="14" />{{ toast }}</div></Transition>
</template>
<style scoped>
.release-breadcrumb{max-width:none;padding-inline:18px}

@media(max-width:360px){.brand-doc-label{display:none}}
.project-panorama-link{display:inline-flex;align-items:center;flex-shrink:0;padding:5px 9px;border-radius:5px;background:#fff0dc;color:#b85b11;font-size:11px;font-weight:600;line-height:1.4;white-space:nowrap;transition:background 150ms,color 150ms}.project-panorama-link:hover{background:#ffdfb0;color:#8b3e05}.project-panorama-link:focus-visible{outline:2px solid #e5913c;outline-offset:3px}[data-theme=dark] .project-panorama-link{background:#48301c;color:#ffd3a0}@media(max-width:420px){.project-panorama-link{padding:5px 6px;font-size:10px}.topbar{gap:7px}.brand-doc-label{font-size:12px}}@media(prefers-reduced-motion:reduce){.project-panorama-link{transition:none}}
:deep(.image-preview-trigger){cursor:zoom-in}
:deep(.image-preview-trigger:focus-visible){outline:2px solid #7188ce;outline-offset:5px;border-radius:6px}
.deployment-button{display:flex;align-items:center;gap:6px;border:0;background:transparent;color:#586579;font-size:13px;padding:6px 8px;border-radius:4px;white-space:nowrap}.deployment-button:hover{background:#f1f4fa;color:#4668a5}[data-theme=dark] .deployment-button{color:#b3c1d8}[data-theme=dark] .deployment-button:hover{background:#293241}.topbar>.theme-toggle:last-child{margin-left:0}.topbar:not(:has(.workspace-settings-link))>.theme-toggle{margin-left:auto}@media(max-width:760px){.deployment-button span{display:none}}
.sidebar-heading{padding:0 0 8px;gap:2px;min-width:0;letter-spacing:0}
.sidebar-heading .sidebar-root-toggle{display:flex;align-items:center;gap:8px;flex:1;min-width:0;width:auto;height:30px;padding:0 6px;text-align:left;border:0;background:transparent;border-radius:4px;color:inherit;font:inherit}
.sidebar-root-toggle svg{flex-shrink:0;transition:transform 140ms}
.sidebar-root-toggle svg.expanded{transform:rotate(90deg)}
.sidebar-heading .sidebar-root-toggle:hover{background:#f1f2f6}
.sidebar-heading .nav-row-actions{display:flex;align-items:center;flex-shrink:0;width:48px}
.mobile-create-heading{margin-top:10px;padding-bottom:2px}
.navigation-saving{padding:0 6px 7px;color:#768296;font-size:12px}
.document-meta{flex-wrap:wrap}.document-lifecycle{display:flex;flex-wrap:wrap;gap:5px 10px;margin:16px 0;padding:12px 14px;border:1px solid #e0e5ec;border-radius:5px;background:#f8f9fb;color:#657286;font-size:12px;line-height:1.8}.document-lifecycle strong{font-weight:600;color:#46576d}.document-lifecycle a,.document-lifecycle button{color:#47699b;text-decoration:underline;text-underline-offset:3px}.document-lifecycle button{border:0;background:none;padding:0;font:inherit;cursor:pointer}.lifecycle-archived{background:#fff6e9;border-color:#e6d1ad;color:#856229}.lifecycle-archived strong{color:#856229}.document-tags{display:flex;flex-wrap:wrap;gap:6px;margin:10px 0}.document-tags span{font-size:11px;padding:2px 7px;background:#f1f3f6;border-radius:4px;color:#6c7788}
.reading-layout.source-layout{grid-template-columns:minmax(0,1fr);gap:0;max-width:1320px}.source-layout .document-column{width:100%}.source-document{min-width:0}
[data-theme=dark] .document-lifecycle{background:#252c37;border-color:#3c4757;color:#adbacb}[data-theme=dark] .document-lifecycle strong{color:#d0dae8}[data-theme=dark] .document-lifecycle a,[data-theme=dark] .document-lifecycle button{color:#a5bce0}[data-theme=dark] .lifecycle-archived{background:#352f23;border-color:#63523b;color:#ddc99f}[data-theme=dark] .document-tags span{background:#29323f;color:#acbbcd}
[data-theme=dark] .sidebar-heading .sidebar-root-toggle:hover{background:#292e38}
</style>
