<script setup>
import { computed, defineComponent, h, provide, watch } from 'vue'
import { JSONUIProvider, Renderer, createStateStore } from '@json-render/vue'
import { validateSpec } from '@json-render/core'

import { genuiCatalog } from '@genui/catalog.js'

import { GENUI_CONTEXT } from './context.js'
import { registry } from './registry.js'
import './genui.css'

const props = defineProps({
  payload: { type: Object, required: true },
  errors: { type: Object, default: () => ({}) },
  busy: { type: Boolean, default: false },
  notice: { type: String, default: '' },
})
const emit = defineEmits(['submit', 'cancel', 'degrade'])

/**
 * 进 Renderer 之前做与后端相同的 Catalog 校验 + 结构校验。
 * 失败就不交给 Renderer —— 库会静默吞错渲染成空白，而不是文字。
 */
const checked = computed(() => {
  const spec = props.payload?.spec
  const result = genuiCatalog.validate(spec)
  if (!result.success) {
    return { ok: false, reason: result.error?.issues?.[0]?.message || result.error?.message || '表单定义不符合契约' }
  }
  const issues = validateSpec(spec)
  if (!issues.valid) {
    return { ok: false, reason: issues.issues?.[0]?.message || '表单结构不合法' }
  }
  return { ok: true, spec }
})

watch(() => checked.value, (value) => {
  if (!value.ok) emit('degrade', value.reason)
}, { immediate: true })

/** 字段级错误走 state：把每个字段元素的 error prop 改成 $state 引用，提交被拒时 store.set 即可 */
const spec = computed(() => {
  if (!checked.value.ok) return null
  const base = checked.value.spec
  const elements = {}
  for (const [id, element] of Object.entries(base.elements || {})) {
    const name = element?.props?.name
    const isField = name && !['GenFieldset', 'GenButtonGroup', 'GenHint', 'GenFieldError', 'GenReadOnlySummary'].includes(element.type)
    if (!isField) { elements[id] = element; continue }
    elements[id] = { ...element, props: { ...element.props, error: { $state: `/errors/${name}` } } }
  }
  return { ...base, elements }
})

const store = createStateStore(JSON.parse(JSON.stringify(props.payload.spec?.state || {})))

watch(
  () => props.errors,
  (map) => {
    for (const field of props.payload.fields || []) {
      store.set(`/errors/${field.name}`, map?.[field.name] || null)
    }
  },
  { immediate: true, deep: true },
)

const handlers = {
  submit: (params) => { emit('submit', params?.values || {}) },
  cancel: () => { emit('cancel') },
}

provide(GENUI_CONTEXT, { busy: computed(() => props.busy) })

const UnknownComponent = defineComponent({
  name: 'GenUnknownComponent',
  render: () => h('p', { class: 'gen-hint' }, '[未支持的组件]'),
})
</script>

<template>
  <div v-if="!checked.ok" class="gen-degrade" role="status">
    <strong>表单无法显示：</strong>{{ checked.reason }}
  </div>
  <div v-else class="gen-form">
    <JSONUIProvider :registry="registry" :store="store" :handlers="handlers">
      <Renderer :spec="spec" :registry="registry" :fallback="UnknownComponent" />
    </JSONUIProvider>
    <p v-if="props.notice" class="gen-notice" role="alert">{{ props.notice }}</p>
  </div>
</template>
