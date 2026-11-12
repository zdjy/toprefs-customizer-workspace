<script setup lang="ts">
import { computed, ref } from 'vue'
import { Check, Copy, FileCode2 } from 'lucide-vue-next'
import type { Doc } from '@/lib/content'

const props = defineProps<{ document: Doc }>()
const copied = ref(false)
const lineCount = computed(() => props.document.raw ? props.document.raw.split(/\r?\n/).length : 0)

async function copySource() {
  try {
    await navigator.clipboard.writeText(props.document.raw)
    copied.value = true
    setTimeout(() => { copied.value = false }, 1800)
  } catch { copied.value = false }
}
</script>

<template>
  <section class="source-preview" :aria-label="`${document.languageLabel} 源码预览`">
    <header class="source-toolbar">
      <div class="source-identity"><FileCode2 :size="15" aria-hidden="true" /><strong>{{ document.languageLabel }}</strong><span :title="document.path">{{ document.path }}</span></div>
      <div class="source-actions"><span>{{ lineCount }} 行</span><button type="button" :aria-label="copied ? '已复制源码' : '复制源码'" @click="copySource"><Check v-if="copied" :size="14" /><Copy v-else :size="14" />{{ copied ? '已复制' : '复制' }}</button></div>
    </header>
    <pre tabindex="0"><code class="hljs" :class="`language-${document.language}`" v-html="document.html" /></pre>
  </section>
</template>

<style scoped>
.source-preview{overflow:hidden;border:1px solid #30363d;border-radius:8px;background:#0d1117;box-shadow:0 12px 30px #0d111714}
.source-toolbar{display:flex;align-items:center;justify-content:space-between;gap:18px;min-height:45px;padding:8px 12px 8px 15px;border-bottom:1px solid #30363d;background:#161b22;color:#8b949e;font-size:12px}
.source-identity,.source-actions,.source-actions button{display:flex;align-items:center;gap:8px;min-width:0}.source-identity svg{flex-shrink:0;color:#79c0ff}.source-identity strong{flex-shrink:0;color:#c9d1d9;font-weight:600}.source-identity span{overflow:hidden;text-overflow:ellipsis;white-space:nowrap}.source-actions{flex-shrink:0}.source-actions button{min-height:28px;padding:4px 8px;border:1px solid #3d444d;border-radius:5px;background:#21262d;color:#c9d1d9;font:inherit;transition:background 120ms,border-color 120ms}.source-actions button:hover{border-color:#6e7681;background:#30363d}.source-actions button:focus-visible{outline:2px solid #58a6ff;outline-offset:2px}
pre{max-height:calc(100dvh - 245px);min-height:240px;margin:0;overflow:auto;background:#0d1117;tab-size:2;overscroll-behavior:contain}
code{display:block;min-width:max-content;padding:20px 22px;background:transparent!important;color:#c9d1d9!important;font:13.5px/1.75 ui-monospace,SFMono-Regular,Menlo,Monaco,Consolas,"Liberation Mono",monospace;white-space:pre}
:deep(.hljs-comment),:deep(.hljs-quote){color:#8b949e;font-style:italic}:deep(.hljs-keyword),:deep(.hljs-selector-tag),:deep(.hljs-literal),:deep(.hljs-type){color:#ff7b72}:deep(.hljs-string),:deep(.hljs-regexp),:deep(.hljs-addition),:deep(.hljs-attr),:deep(.hljs-template-tag),:deep(.hljs-template-variable){color:#a5d6ff}:deep(.hljs-title),:deep(.hljs-section),:deep(.hljs-name),:deep(.hljs-selector-id),:deep(.hljs-selector-class){color:#d2a8ff}:deep(.hljs-number),:deep(.hljs-symbol),:deep(.hljs-bullet),:deep(.hljs-variable),:deep(.hljs-meta),:deep(.hljs-link){color:#79c0ff}:deep(.hljs-built_in),:deep(.hljs-class .hljs-title),:deep(.hljs-attribute){color:#ffa657}:deep(.hljs-params),:deep(.hljs-property),:deep(.hljs-punctuation){color:#c9d1d9}:deep(.hljs-deletion){color:#ffdcd7;background:#67060c}:deep(.hljs-addition){background:#033a16}
@media(max-width:760px){.source-toolbar{align-items:flex-start;gap:8px}.source-identity{align-items:flex-start;flex-direction:column;gap:2px}.source-identity svg{display:none}.source-identity span{max-width:52vw}.source-actions>span{display:none}pre{max-height:none;min-height:200px}code{padding:17px 16px;font-size:12.5px}}
</style>
