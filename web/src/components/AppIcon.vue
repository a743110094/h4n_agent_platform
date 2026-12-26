<script setup>
import { computed } from 'vue'
import { resolveAppIcon } from '@/lib/icon-map.js'

/**
 * 兼容层：调用方继续使用站内的语义名，实际图形统一来自 PulsoIcon。
 *
 * 旧 `filled` 是历史参数，C「智拼」统一后用 `solid` 表示选中、运行或完成态；
 * 两者暂时都映射到 PulsoIcon 的 `solid`，避免一次改掉几十个调用方。
 */
const props = defineProps({
  name: { type: String, required: true },
  size: { type: [Number, String], default: 16 },
  filled: { type: Boolean, default: false },
  solid: { type: Boolean, default: false },
})

const icon = computed(() => {
  const resolved = resolveAppIcon(props.name)
  if (resolved.fallback && import.meta.env.DEV) {
    console.warn(`Unknown AppIcon name "${props.name}", using "${resolved.name}" fallback`)
  }
  return resolved.component
})
</script>

<template>
  <component
    :is="icon"
    class="icon"
    :size="props.size"
    :solid="props.solid || props.filled"
  />
</template>

<style scoped>
.icon {
  display: block;
  flex-shrink: 0;
}
</style>
