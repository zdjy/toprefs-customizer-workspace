<script setup lang="ts">
import { computed } from 'vue'
import { Search, X } from 'lucide-vue-next'
import { docHref, lifecycleLabels, type KnowledgeScope, type KnowledgeSearchResult } from '@/lib/content'

const props = defineProps<{ query: string; scope: KnowledgeScope; results: KnowledgeSearchResult[]; counts: Record<KnowledgeScope, number>; filtered: boolean; active?: string }>()
const emit = defineEmits<{ 'update:query': [value: string]; 'update:scope': [value: KnowledgeScope]; navigate: [] }>()
const scopeOptions = { current: '当前资料', planned: '后续规划', reference: '参考资料', archived: '历史归档', all: '全部资料' } as const
const searching = computed(() => !!props.query.trim())
</script>

<template>
  <section class="knowledge-browser" aria-label="知识检索">
    <label class="knowledge-search"><Search :size="14" aria-hidden="true" /><input :value="query" type="search" aria-label="搜索知识" placeholder="搜索标题、标签或正文" @input="emit('update:query', ($event.target as HTMLInputElement).value)" /><button v-if="query" aria-label="清空搜索" @click="emit('update:query', '')"><X :size="13" /></button></label>
    <label class="knowledge-scope"><span>资料范围</span><select :value="scope" aria-label="资料范围" @change="emit('update:scope', ($event.target as HTMLSelectElement).value as KnowledgeScope)"><option v-for="(label, value) in scopeOptions" :key="value" :value="value">{{ label }} · {{ counts[value] }}</option></select></label>
    <p class="knowledge-hint">当前维护位置不代表已批准，请查看审批状态。</p>
    <template v-if="searching">
      <p class="knowledge-result-count" role="status">{{ results.length }} 条结果{{ results.length > 50 ? '，显示前 50 条' : '' }}</p>
      <ul class="knowledge-results">
        <li v-for="result in results.slice(0, 50)" :key="result.doc.id"><a :href="docHref(result.doc.id)" :aria-current="active === result.doc.id ? 'page' : undefined" @click="emit('navigate')"><strong>{{ result.doc.title }}</strong><span class="knowledge-result-path">{{ result.doc.categories.join(' / ') || '根目录' }}</span><span class="knowledge-result-status">{{ lifecycleLabels[result.doc.lifecycle] }} · {{ result.doc.status }}</span><span v-if="result.excerpt" class="knowledge-result-excerpt">{{ result.excerpt }}</span></a></li>
      </ul>
      <p v-if="!results.length" class="knowledge-empty">此范围内未找到资料。可缩短关键词，或选择“全部资料”查找历史与参考。</p>
    </template>
    <template v-else>
      <p v-if="filtered" class="knowledge-hint">调整目录顺序请切换“全部资料”。</p>
      <p v-if="!counts[scope]" class="knowledge-empty">此范围内暂无文档。</p>
      <slot />
    </template>
  </section>
</template>

<style scoped>
.knowledge-browser{min-width:0}.knowledge-search{display:flex;align-items:center;gap:7px;padding:7px 8px;margin:0 0 9px;border:1px solid #e2e5eb;border-radius:5px;color:#7b8493;background:#fff}.knowledge-search:focus-within{outline:2px solid #8a9fc9;outline-offset:1px}.knowledge-search input{min-width:0;width:100%;padding:0;border:0;outline:0;background:transparent;color:#364152;font:inherit;font-size:12px}.knowledge-search input::-webkit-search-cancel-button{display:none}.knowledge-search button{display:flex;border:0;padding:0;background:transparent;color:inherit}.knowledge-search>svg{flex-shrink:0}.knowledge-scope{display:flex;align-items:center;justify-content:space-between;gap:8px;font-size:12px;color:#677083}.knowledge-scope select{min-width:0;max-width:75%;padding:5px;border:1px solid #e2e5eb;border-radius:4px;background:#fff;color:#364152;font:inherit}.knowledge-hint{margin:8px 0 11px;font-size:11px;line-height:1.65;color:#818a98}.knowledge-result-count{margin:13px 0 5px;font-size:12px;color:#677083}.knowledge-results{padding:0;margin:0;list-style:none}.knowledge-results li{margin:0;border-top:1px solid #eceef3}.knowledge-results a{display:grid;gap:5px;padding:10px 4px;border-radius:4px;color:#364152}.knowledge-results a:hover,.knowledge-results a[aria-current=page]{background:#f0f4fb}.knowledge-results strong{font-size:13px;line-height:1.6;font-weight:500}.knowledge-result-path,.knowledge-result-status{font-size:10px;line-height:1.65;color:#7c8798;overflow-wrap:anywhere}.knowledge-result-excerpt,.knowledge-empty{font-size:12px;line-height:1.7;color:#687386;overflow-wrap:anywhere}.knowledge-empty{margin:12px 0}.knowledge-result-status{color:#59708b}.knowledge-result-excerpt{display:-webkit-box;-webkit-line-clamp:3;-webkit-box-orient:vertical;overflow:hidden}
[data-theme=dark] .knowledge-search,[data-theme=dark] .knowledge-scope select{background:#20252f;border-color:#3a4351;color:#a4b0c3}[data-theme=dark] .knowledge-search input,[data-theme=dark] .knowledge-results a{color:#d0d8e6}[data-theme=dark] .knowledge-scope,[data-theme=dark] .knowledge-result-count,[data-theme=dark] .knowledge-result-excerpt,[data-theme=dark] .knowledge-empty{color:#a2afc2}[data-theme=dark] .knowledge-hint,[data-theme=dark] .knowledge-result-path,[data-theme=dark] .knowledge-result-status{color:#98a9c1}[data-theme=dark] .knowledge-results li{border-color:#343b48}[data-theme=dark] .knowledge-results a:hover,[data-theme=dark] .knowledge-results a[aria-current=page]{background:#293447}
</style>
