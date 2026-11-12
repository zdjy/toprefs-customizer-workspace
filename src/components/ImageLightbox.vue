<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, onMounted, ref, watch } from 'vue'

const props = defineProps<{ src: string; alt: string }>()
const emit = defineEmits<{ close: [] }>()
const dialog = ref<HTMLDialogElement | null>(null)
const stage = ref<HTMLDivElement | null>(null)
const image = ref<HTMLImageElement | null>(null)
const loading = ref(true), failed = ref(false)
const naturalWidth = ref(0), naturalHeight = ref(0)
const viewport = ref({ width: 0, height: 0 })
const zoom = ref(1), panX = ref(0), panY = ref(0)
const fitting = ref(true), dragging = ref(false)
const ready = computed(() => !loading.value && !failed.value && naturalWidth.value > 0)
const fitScale = computed(() => naturalWidth.value && naturalHeight.value && viewport.value.width && viewport.value.height
  ? Math.min(1, Math.max(1, viewport.value.width - 32) / naturalWidth.value, Math.max(1, viewport.value.height - 32) / naturalHeight.value) : 1)
const percentage = computed(() => Math.round(zoom.value * 100))
const movable = computed(() => ready.value && (naturalWidth.value * zoom.value > viewport.value.width || naturalHeight.value * zoom.value > viewport.value.height))
const imageStyle = computed(() => ({
  width: `${naturalWidth.value * zoom.value}px`,
  height: `${naturalHeight.value * zoom.value}px`,
  transform: `translate(calc(-50% + ${panX.value}px), calc(-50% + ${panY.value}px))`,
}))
const points = new Map<number, { x: number; y: number }>()
let gesture: { x: number; y: number; zoom: number; midpoint: { x: number; y: number }; distance: number } | null = null
let dismissPointer: number | null = null
let pointerStart = { x: 0, y: 0 }
let pointerMoved = false
let observer: ResizeObserver | undefined
let previousFocus: HTMLElement | null = null
let closing = false
let unlockScroll: (() => void) | undefined

function limitPan() {
  const maxX = Math.max(0, (naturalWidth.value * zoom.value - viewport.value.width) / 2)
  const maxY = Math.max(0, (naturalHeight.value * zoom.value - viewport.value.height) / 2)
  panX.value = Math.max(-maxX, Math.min(maxX, panX.value))
  panY.value = Math.max(-maxY, Math.min(maxY, panY.value))
}
function fit() {
  zoom.value = fitScale.value; panX.value = 0; panY.value = 0; fitting.value = true
}
function measure() {
  if (!stage.value) return
  viewport.value = { width: stage.value.clientWidth, height: stage.value.clientHeight }
  if (fitting.value) fit()
  else { zoom.value = Math.max(fitScale.value, zoom.value); limitPan() }
}
function setZoom(value: number, anchor = { x: 0, y: 0 }) {
  if (!ready.value) return
  const next = Math.max(fitScale.value, Math.min(4, value))
  const ratio = next / zoom.value
  panX.value = anchor.x - (anchor.x - panX.value) * ratio
  panY.value = anchor.y - (anchor.y - panY.value) * ratio
  zoom.value = next; fitting.value = false; limitPan()
}
function localPoint(clientX: number, clientY: number) {
  const rect = stage.value!.getBoundingClientRect()
  return { x: clientX - rect.left - rect.width / 2, y: clientY - rect.top - rect.height / 2 }
}
function resetGesture() {
  const [first, second] = [...points.values()]
  if (!first) { gesture = null; dragging.value = false; return }
  const midpoint = second ? { x: (first.x + second.x) / 2, y: (first.y + second.y) / 2 } : first
  gesture = { x: panX.value, y: panY.value, zoom: zoom.value, midpoint, distance: second ? Math.hypot(second.x - first.x, second.y - first.y) : 0 }
  dragging.value = movable.value || points.size > 1
}
function pointerDown(event: PointerEvent) {
  if (event.pointerType === 'mouse' && event.button !== 0) return
  if (!points.size) {
    dismissPointer = event.target === stage.value ? event.pointerId : null
    pointerStart = { x: event.clientX, y: event.clientY }; pointerMoved = false
  } else { dismissPointer = null; pointerMoved = true }
  points.set(event.pointerId, localPoint(event.clientX, event.clientY))
  stage.value?.setPointerCapture(event.pointerId)
  resetGesture()
}
function pointerMove(event: PointerEvent) {
  if (!points.has(event.pointerId) || !gesture) return
  if (Math.hypot(event.clientX - pointerStart.x, event.clientY - pointerStart.y) > 5) pointerMoved = true
  points.set(event.pointerId, localPoint(event.clientX, event.clientY))
  const [first, second] = [...points.values()]
  if (!first || !ready.value) return
  if (second && gesture.distance > 0) {
    const midpoint = { x: (first.x + second.x) / 2, y: (first.y + second.y) / 2 }
    const scale = Math.max(fitScale.value, Math.min(4, gesture.zoom * Math.hypot(second.x - first.x, second.y - first.y) / gesture.distance))
    const ratio = scale / gesture.zoom
    zoom.value = scale
    panX.value = midpoint.x - (gesture.midpoint.x - gesture.x) * ratio
    panY.value = midpoint.y - (gesture.midpoint.y - gesture.y) * ratio
    fitting.value = false
  } else {
    panX.value = gesture.x + first.x - gesture.midpoint.x
    panY.value = gesture.y + first.y - gesture.midpoint.y
  }
  limitPan()
}
function pointerEnd(event: PointerEvent) {
  if (!points.has(event.pointerId)) return
  const dismiss = event.type === 'pointerup' && dismissPointer === event.pointerId && !pointerMoved && Math.hypot(event.clientX - pointerStart.x, event.clientY - pointerStart.y) <= 5 && points.size === 1
  points.delete(event.pointerId)
  if (stage.value?.hasPointerCapture(event.pointerId)) stage.value.releasePointerCapture(event.pointerId)
  dismissPointer = null
  resetGesture()
  if (dismiss) requestClose()
}
function wheel(event: WheelEvent) {
  if (!ready.value) return
  if (event.ctrlKey || event.metaKey) setZoom(zoom.value * Math.exp(-event.deltaY * 0.01), localPoint(event.clientX, event.clientY))
  else if (movable.value) {
    const unit = event.deltaMode === 1 ? 16 : event.deltaMode === 2 ? viewport.value.height : 1
    panX.value -= event.deltaX * unit; panY.value -= event.deltaY * unit; limitPan()
  }
}
function keydown(event: KeyboardEvent) {
  if (event.key === 'Tab') {
    const controls = [...(dialog.value?.querySelectorAll<HTMLButtonElement>('button:not(:disabled)') || [])]
    const first = controls[0], last = controls.at(-1)
    const active = document.activeElement
    if (first && last && (!controls.includes(active as HTMLButtonElement) || (event.shiftKey ? active === first : active === last))) {
      event.preventDefault()
      ;(event.shiftKey ? last : first).focus()
    }
    return
  }
  if (!ready.value || event.ctrlKey || event.metaKey || event.altKey) return
  if (event.key === '+' || event.key === '=') setZoom(zoom.value * 1.25)
  else if (event.key === '-') setZoom(zoom.value / 1.25)
  else if (event.key === '0') setZoom(1)
  else if (event.key.toLowerCase() === 'f') fit()
  else if (movable.value && ['ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight'].includes(event.key)) {
    if (event.key === 'ArrowUp') panY.value += 60
    if (event.key === 'ArrowDown') panY.value -= 60
    if (event.key === 'ArrowLeft') panX.value += 60
    if (event.key === 'ArrowRight') panX.value -= 60
    limitPan()
  } else return
  event.preventDefault()
}
async function loaded() {
  const target = image.value
  if (!target?.naturalWidth || !target.naturalHeight) { failed.value = true; loading.value = false; return }
  naturalWidth.value = target.naturalWidth; naturalHeight.value = target.naturalHeight
  loading.value = false; failed.value = false; fitting.value = true
  await nextTick(); measure()
}
function loadFailed() { loading.value = false; failed.value = true }
function requestClose() { if (!closing) { closing = true; emit('close') } }
function backdropClick(event: MouseEvent) {
  if (event.target !== dialog.value || !dialog.value) return
  const rect = dialog.value.getBoundingClientRect()
  if (event.clientX < rect.left || event.clientX > rect.right || event.clientY < rect.top || event.clientY > rect.bottom) requestClose()
}
function lockPageScroll() {
  const x = window.scrollX, y = window.scrollY
  const body = document.body, root = document.documentElement
  const names = ['position', 'top', 'left', 'width', 'overflow', 'padding-right']
  const saved = names.map(name => [name, body.style.getPropertyValue(name), body.style.getPropertyPriority(name)] as const)
  const rootOverflow = root.style.getPropertyValue('overflow'), rootOverflowPriority = root.style.getPropertyPriority('overflow')
  const scrollbar = window.innerWidth - root.clientWidth
  const padding = parseFloat(getComputedStyle(body).paddingRight) || 0
  body.style.position = 'fixed'; body.style.top = `${-y}px`; body.style.left = `${-x}px`; body.style.width = '100%'; body.style.overflow = 'hidden'
  if (scrollbar > 0) body.style.paddingRight = `${padding + scrollbar}px`
  root.style.overflow = 'hidden'
  return () => {
    for (const [name, value, priority] of saved) { if (value) body.style.setProperty(name, value, priority); else body.style.removeProperty(name) }
    if (rootOverflow) root.style.setProperty('overflow', rootOverflow, rootOverflowPriority); else root.style.removeProperty('overflow')
    const behavior = root.style.getPropertyValue('scroll-behavior'), priority = root.style.getPropertyPriority('scroll-behavior')
    root.style.setProperty('scroll-behavior', 'auto', 'important')
    window.scrollTo(x, y)
    if (behavior) root.style.setProperty('scroll-behavior', behavior, priority); else root.style.removeProperty('scroll-behavior')
  }
}
watch(() => props.src, () => {
  loading.value = true; failed.value = false; naturalWidth.value = 0; naturalHeight.value = 0
  zoom.value = 1; panX.value = 0; panY.value = 0; fitting.value = true; points.clear(); resetGesture()
})
onMounted(async () => {
  previousFocus = document.activeElement instanceof HTMLElement ? document.activeElement : null
  unlockScroll = lockPageScroll()
  dialog.value?.showModal()
  observer = new ResizeObserver(measure)
  if (stage.value) observer.observe(stage.value)
  window.visualViewport?.addEventListener('resize', measure)
  await nextTick(); measure()
  if (image.value?.complete && image.value.naturalWidth) await loaded()
})
onBeforeUnmount(() => {
  closing = true; observer?.disconnect(); window.visualViewport?.removeEventListener('resize', measure)
  if (dialog.value?.open) dialog.value.close()
  unlockScroll?.()
  if (previousFocus?.isConnected) previousFocus.focus({ preventScroll: true })
})
</script>

<template>
  <Teleport to="body">
    <dialog ref="dialog" class="image-lightbox" aria-label="图片预览" @cancel.prevent="requestClose" @close="requestClose" @click="backdropClick" @keydown="keydown">
      <header class="lightbox-header">
        <div class="lightbox-title"><h2>图片预览</h2><p :title="alt">{{ alt || '文档图片' }}</p></div>
        <button type="button" class="lightbox-close" aria-label="关闭图片预览" title="关闭（Esc）" autofocus @click="requestClose">
          <svg viewBox="0 0 24 24" aria-hidden="true"><path d="m6 6 12 12M18 6 6 18" /></svg>
        </button>
      </header>
      <div ref="stage" class="lightbox-stage" :class="{ 'is-movable': movable, 'is-dragging': dragging }" @pointerdown="pointerDown" @pointermove="pointerMove" @pointerup="pointerEnd" @pointercancel="pointerEnd" @wheel.prevent="wheel" @dragstart.prevent>
        <img :key="src" ref="image" class="lightbox-image" :src="src" :alt="alt" :style="imageStyle" :class="{ 'is-loading': !ready }" draggable="false" @load="loaded" @error="loadFailed" />
        <div v-if="loading" class="lightbox-status" role="status"><span class="loading-ring" aria-hidden="true" />正在加载图片…</div>
        <div v-else-if="failed" class="lightbox-status" role="alert"><strong>图片暂时无法加载</strong><span>关闭预览后重试，或检查图片文件是否可用。</span></div>
      </div>
      <footer class="lightbox-footer">
        <p class="lightbox-hint">放大后可拖动<span class="desktop-hint"> · 方向键移动</span><span class="touch-hint"> · 双指缩放</span></p>
        <div class="lightbox-controls" role="group" aria-label="图片缩放">
          <button type="button" :disabled="!ready || zoom <= fitScale + 0.0001" aria-label="缩小图片" title="缩小（−）" @click="setZoom(zoom / 1.25)"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M5 12h14" /></svg></button>
          <button type="button" class="zoom-percentage" :disabled="!ready" :aria-label="`当前缩放 ${percentage}%，点击以 100% 查看原始尺寸`" title="原始尺寸 100%（0）" @click="setZoom(1)">{{ ready ? `${percentage}%` : '—' }}</button>
          <button type="button" :disabled="!ready || zoom >= 4" aria-label="放大图片" title="放大（＋）" @click="setZoom(zoom * 1.25)"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M5 12h14M12 5v14" /></svg></button>
          <span class="control-divider" aria-hidden="true" />
          <button type="button" class="fit-button" :disabled="!ready" aria-label="适应窗口" title="适应窗口（F）" @click="fit"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M8 3H3v5m13-5h5v5M3 16v5h5m13-5v5h-5" /></svg>适应窗口</button>
        </div>
      </footer>
    </dialog>
  </Teleport>
</template>

<style scoped>
.image-lightbox{--lb-bg:#fff;--lb-stage:#f4f5f7;--lb-text:#252b35;--lb-muted:#657080;--lb-line:#e0e4eb;--lb-hover:#edf1fa;--lb-focus:#3f5dc1;display:flex;flex-direction:column;position:fixed;inset:0;width:min(1480px,calc(100vw - 48px));height:calc(100dvh - 48px);max-width:none;max-height:none;margin:auto;padding:0;border:1px solid var(--lb-line);border-radius:12px;background:var(--lb-bg);color:var(--lb-text);box-shadow:0 18px 80px #10182838;overflow:hidden;font:14px/1.6 -apple-system,BlinkMacSystemFont,"Segoe UI","PingFang SC","Microsoft YaHei",sans-serif;overscroll-behavior:contain}
.image-lightbox:not([open]){display:none}.image-lightbox::backdrop{background:rgba(20,26,37,.63);backdrop-filter:blur(4px)}
.lightbox-header{display:flex;align-items:center;gap:18px;padding:14px 18px 14px 22px;border-bottom:1px solid var(--lb-line);min-width:0;flex-shrink:0}.lightbox-title{min-width:0;flex:1}.lightbox-title h2{font-size:14px;font-weight:600;line-height:1.5;margin:0;color:var(--lb-text)}.lightbox-title p{font-size:12px;line-height:1.5;margin:3px 0 0;color:var(--lb-muted);white-space:nowrap;overflow:hidden;text-overflow:ellipsis}.image-lightbox button{display:inline-flex;align-items:center;justify-content:center;gap:7px;width:40px;height:40px;flex-shrink:0;padding:0;border:1px solid transparent;border-radius:6px;background:transparent;color:var(--lb-text);font:inherit;cursor:pointer;touch-action:manipulation}.image-lightbox button:hover:not(:disabled){background:var(--lb-hover)}.image-lightbox button:focus-visible{outline:2px solid var(--lb-focus);outline-offset:2px}.image-lightbox button:disabled{opacity:.35;cursor:default}.image-lightbox svg{width:19px;height:19px;fill:none;stroke:currentColor;stroke-width:1.65;stroke-linecap:round;stroke-linejoin:round}.lightbox-close{align-self:flex-start}.lightbox-stage{flex:1;min-height:0;position:relative;overflow:hidden;background:var(--lb-stage);touch-action:none;user-select:none;overscroll-behavior:contain}.lightbox-stage img{position:absolute;left:50%;top:50%;max-width:none!important;max-height:none!important;margin:0!important;border:0;border-radius:0!important;object-fit:contain;pointer-events:auto;user-select:none;-webkit-user-drag:none;transition:none!important}.lightbox-stage img.is-loading{visibility:hidden}.lightbox-stage.is-movable{cursor:grab}.lightbox-stage.is-dragging{cursor:grabbing}.lightbox-status{position:absolute;inset:0;display:flex;align-items:center;justify-content:center;flex-direction:column;gap:11px;padding:22px;color:var(--lb-muted);font-size:13px;text-align:center;pointer-events:none}.lightbox-status strong{font-weight:550;color:var(--lb-text)}.lightbox-status span:not(.loading-ring){font-size:12px}.loading-ring{width:23px;height:23px;border:2px solid var(--lb-line);border-top-color:var(--lb-focus);border-radius:50%;animation:lightbox-spin .8s linear infinite}.lightbox-footer{display:flex;align-items:center;justify-content:space-between;gap:16px;padding:9px 18px 9px 22px;border-top:1px solid var(--lb-line);flex-shrink:0}.lightbox-hint{margin:0;font-size:11px;color:var(--lb-muted)}.touch-hint{display:none}.lightbox-controls{display:flex;align-items:center;gap:3px}.image-lightbox .zoom-percentage{width:64px;font-size:12px;font-variant-numeric:tabular-nums}.image-lightbox .fit-button{width:auto;padding:0 10px;font-size:12px;white-space:nowrap}.control-divider{height:18px;width:1px;background:var(--lb-line);margin:0 6px}
[data-theme=dark] .image-lightbox,.dark .image-lightbox{--lb-bg:#20242b;--lb-stage:#171a20;--lb-text:#e5e9f0;--lb-muted:#a8b2c0;--lb-line:#363e4a;--lb-hover:#30394a;--lb-focus:#a9bbf0;box-shadow:0 18px 80px #0008}
@media(max-width:760px){.image-lightbox{width:calc(100vw - 16px);height:calc(100dvh - 16px);border-radius:9px}.lightbox-header{padding:12px 10px 12px 15px;gap:10px}.lightbox-title p{font-size:11px}.lightbox-footer{justify-content:center;flex-wrap:wrap;gap:2px;padding:7px 10px max(8px,env(safe-area-inset-bottom))}.lightbox-hint{order:2;width:100%;text-align:center;font-size:10px;margin-bottom:2px}.desktop-hint{display:none}.touch-hint{display:inline}.image-lightbox button{width:42px;height:42px}.image-lightbox .zoom-percentage{width:61px}.lightbox-controls{gap:4px}.control-divider{margin:0 7px}.image-lightbox .fit-button{padding:0 11px;font-size:12px}}
@media(prefers-reduced-motion:reduce){.loading-ring{animation:none}}
@keyframes lightbox-spin{to{transform:rotate(360deg)}}
</style>
