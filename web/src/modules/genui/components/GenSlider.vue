<script setup>
import { computed, onMounted } from 'vue'
import { useBoundProp } from '@json-render/vue'

import GenField from './GenField.vue'

const props = defineProps({
  name: { type: String, default: '' },
  label: { type: String, default: '' },
  required: { type: Boolean, default: false },
  description: { type: String, default: null },
  error: { type: String, default: null },
  value: { type: Number, default: null },
  min: { type: Number, default: 0 },
  max: { type: Number, default: 100 },
  integer: { type: Boolean, default: null },
  binding: { type: String, default: null },
})

const [, setValue] = useBoundProp(props.value, props.binding)
const inputId = `gen-${props.name}`

const shown = computed(() => (typeof props.value === 'number' ? props.value : props.min))
// 滑块没有"空"这个可见状态：未填时显示的就是 min，把它写回 state，否则必填校验会说"未填"
onMounted(() => {
  if (props.value === null || props.value === undefined) setValue(props.min)
})
const step = computed(() => (props.integer ? 1 : (props.max - props.min) / 100 || 1))

function onInput(event) {
  const num = Number(event.target.value)
  if (!Number.isFinite(num)) return
  setValue(props.integer ? Math.round(num) : num)
}
</script>

<template>
  <GenField :for-id="inputId" :label="label" :required="required" :description="description" :error="error">
    <div class="gen-slider-row">
      <input
        :id="inputId"
        type="range"
        :min="min"
        :max="max"
        :step="step"
        :value="shown"
        :aria-invalid="error ? 'true' : undefined"
        @input="onInput"
      />
      <span class="gen-slider-value">{{ shown }}</span>
    </div>
  </GenField>
</template>
