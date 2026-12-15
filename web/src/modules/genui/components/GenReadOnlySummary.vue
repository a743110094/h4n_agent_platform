<script setup>
import { computed } from 'vue'

const props = defineProps({
  title: { type: String, default: '' },
  status: { type: String, default: 'pending' },
  items: { type: Array, default: () => [] },
})

const STATUS_LABEL = {
  pending: '待填写',
  submitted: '已提交',
  cancelled: '已取消',
  invalidated: '已失效',
}

const pillClass = computed(() => (STATUS_LABEL[props.status] ? props.status : 'pending'))
const pillText = computed(() => STATUS_LABEL[props.status] || props.status || '')
const emptyText = computed(() => {
  if (props.status === 'cancelled') return '此表单已取消，未提交任何内容'
  if (props.status === 'invalidated') return '此表单已失效'
  return '未提交任何内容'
})
</script>

<template>
  <div class="gen-card gen-readonly">
    <div class="gen-readonly-head">
      <span class="gen-readonly-title">{{ props.title }}</span>
      <span v-if="pillText" class="gen-pill" :class="pillClass">{{ pillText }}</span>
    </div>
    <dl v-if="props.items.length" class="gen-dl">
      <template v-for="(item, index) in props.items" :key="index">
        <dt>{{ item.label }}</dt>
        <dd>{{ item.value }}</dd>
      </template>
    </dl>
    <p v-else class="gen-empty">{{ emptyText }}</p>
    <slot />
  </div>
</template>
