<script setup>
/**
 * 聊天里一张 GenUI 表单卡片。
 *
 * 这个文件**不静态 import** @json-render：渲染器是异步组件，只有出现可交互的
 * pending 表单时才拉那个 chunk；只读态/降级态只用轻量守卫与摘要组件。
 */
import { computed, defineAsyncComponent, h, ref } from 'vue'

import { checkGenuiStatus, checkInteraction } from './guard.js'
import { validateValues } from './shared.js'
import GenReadOnlySummary from './components/GenReadOnlySummary.vue'
import { cancelGenuiInteraction, submitGenuiAnswer } from '@/stores/chat.js'
import './genui.css'

const props = defineProps({
  block: { type: Object, required: true },
})

const GenLoading = {
  render: () => h('div', { class: 'gen-loading' }, [h('span', { class: 'spinner' }), '正在载入表单…']),
}
const Renderer = defineAsyncComponent({
  loader: () => import('./GenUIRenderer.vue'),
  loadingComponent: GenLoading,
  delay: 0,
})

const errors = ref({})
const notice = ref('')
const busy = ref(false)
const degradeReason = ref('')

/**
 * 生命周期状态守卫：只有**明确等于** 'pending' 才可交互。
 * 未知/缺失状态绝不回落成 pending —— 走文字降级，不绑定 action、不可提交。
 */
const lifecycle = computed(() => checkGenuiStatus(props.block))
const interactive = computed(() => lifecycle.value.interactive && !props.block.unconfirmed && !props.block.executed)
const readOnlyStatus = computed(() => {
  if (props.block.executed) return 'executed'
  if (props.block.unconfirmed) return 'unconfirmed'
  return lifecycle.value.status
})

/** 渲染器侧 Catalog 校验/状态守卫失败时的降级文案（仅在可交互态才会触发） */
const degraded = computed(() => {
  if (degradeReason.value) return degradeReason.value
  if (props.block.invalid) return props.block.reason || '表单数据不合法'
  const checked = checkInteraction(props.block)
  if (!checked.ok) return checked.reason
  if (!lifecycle.value.ok) return lifecycle.value.reason
  return ''
})

function formatValue(raw) {
  if (raw === null || raw === undefined) return '—'
  if (typeof raw === 'boolean') return raw ? '是' : '否'
  if (Array.isArray(raw)) return raw.length ? raw.join('、') : '—'
  if (typeof raw === 'string') return raw === '' ? '—' : raw
  return String(raw)
}

const summaryItems = computed(() => {
  if (lifecycle.value.status !== 'submitted' || !props.block.submittedValues) return []
  const fields = props.block.fields || []
  const values = props.block.submittedValues
  return fields.map((field) => ({
    label: field.label || field.name,
    value: formatValue(values[field.name]),
  }))
})

function onRenderDegrade(reason) {
  degradeReason.value = reason || '表单定义不符合契约'
}

async function onSubmit(values) {
  if (busy.value || !interactive.value) return
  errors.value = {}
  notice.value = ''
  const local = validateValues(props.block.fields || [], values || {})
  if (!local.ok) {
    errors.value = local.fieldErrors
    notice.value = '请修正标红的字段后再提交'
    return
  }
  busy.value = true
  try {
    const result = await submitGenuiAnswer(props.block, values)
    if (result.ok) return
    if (result.code === 'invalid_values') {
      errors.value = result.fieldErrors || {}
      notice.value = result.message || '提交的值不符合表单约束'
    } else if (result.code === 'busy') {
      notice.value = result.message
    }
    // 其余错误码（已消费/已失效/不存在/无权限）由 chat store 把 block 置为 invalidated
  } finally {
    busy.value = false
  }
}

async function onCancel() {
  if (busy.value || !interactive.value) return
  busy.value = true
  notice.value = ''
  try {
    const result = await cancelGenuiInteraction(props.block)
    if (!result.ok && (result.code === 'busy' || result.code === 'invalid_values')) notice.value = result.message || '取消失败'
  } finally {
    busy.value = false
  }
}

const displayTitle = computed(() => props.block.title || '表单')
</script>

<template>
  <div v-if="degraded" class="gen-degrade" role="status">
    <strong>无法显示表单「{{ displayTitle }}」：</strong>{{ degraded }}
  </div>
  <GenReadOnlySummary
    v-else-if="!interactive"
    :title="displayTitle"
    :status="readOnlyStatus"
    :items="summaryItems"
  >
    <p v-if="props.block.invalidReason" class="gen-notice">{{ props.block.invalidReason }}</p>
  </GenReadOnlySummary>
  <div v-else class="gen-card gen-form-card">
    <Renderer
      :payload="props.block"
      :errors="errors"
      :busy="busy"
      :notice="notice"
      @submit="onSubmit"
      @cancel="onCancel"
      @degrade="onRenderDegrade"
    />
  </div>
</template>
