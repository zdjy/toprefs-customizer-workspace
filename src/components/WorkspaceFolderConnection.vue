<script setup lang="ts">
import { FolderOpen } from 'lucide-vue-next'
import { Button } from '@/components/ui/button'
import { localProject } from '@/lib/local-workspace'
defineProps<{ busy: boolean }>()
const emit = defineEmits<{ connect: [remembered: boolean] }>()
</script>
<template>
  <p v-if="localProject.restoring" role="status">正在连接工作目录…</p>
  <template v-else-if="localProject.supported">
    <p v-if="localProject.restoreError" role="status">{{ localProject.restoreError }}</p>
    <p v-else-if="localProject.rememberedName">已记住「{{ localProject.rememberedName }}」</p>
    <div class="settings-actions">
      <Button v-if="localProject.rememberedName && !localProject.restoreError" :disabled="busy" @click="emit('connect', true)">允许访问并连接</Button>
      <Button v-else :disabled="busy" @click="emit('connect', false)"><FolderOpen :size="15" />{{ localProject.restoreError && localProject.rememberedName ? '重新选择' : '选择 workspace 文件夹' }}</Button>
    </div>
  </template>
</template>
