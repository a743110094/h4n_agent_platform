<script setup>
import { computed } from 'vue'

const props = defineProps({
  title: { type: String, default: '' },
  // 默认按失效展示：缺失状态不能显示成"待填写"
  status: { type: String, default: 'invalidated' },
  items: { type: Array, default: () => [] },
})

const STATUS_LABEL = {
  pending: '待填写',
  submitted: '已提交',
  cancelled: '已取消',
  invalidated: '已失效',
  unconfirmed: '未确认',
  executed: '工具已执行',
}

/** 未知/缺失状态一律按失效展示（绝不显示成可填写的 pending） */
const normalizedStatus = computed(() => (STATUS_LABEL[props.status] ? props.status : 'invalidated'))
const recovery = computed(() => {
  if (props.status === 'unconfirmed') return '表单状态未确认，请稍后刷新会话。仅在恢复为待填写后重试。'
  if (props.status === 'executed') return '工具已执行，但历史未保存。请检查执行结果，勿重复操作。'
  return ''
})
const pillText = computed(() => STATUS_LABEL[normalizedStatus.value])
const emptyText = computed(() => {
  if (normalizedStatus.value === 'cancelled') return '此表单已取消，未提交任何内容'
  if (normalizedStatus.value === 'invalidated') return '此表单已失效'
  return '未提交任何内容'
})
</script>

<template>
  <div class="gen-card gen-readonly">
    <div class="gen-readonly-head">
      <span class="gen-readonly-title">{{ props.title }}</span>
      <span v-if="pillText" class="gen-pill" :class="recovery ? 'invalidated' : normalizedStatus">{{ pillText }}</span>
    </div>
    <dl v-if="props.items.length" class="gen-dl">
      <template v-for="(item, index) in props.items" :key="index">
        <dt>{{ item.label }}</dt>
        <dd>{{ item.value }}</dd>
      </template>
    </dl>
    <p v-else-if="!recovery" class="gen-empty">{{ emptyText }}</p>
    <p v-if="recovery" class="gen-notice" role="alert">{{ recovery }}</p>
    <slot />
  </div>
</template>
