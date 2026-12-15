<script setup>
import { computed } from 'vue'
import { useBoundProp } from '@json-render/vue'

import AppIcon from '@/components/AppIcon.vue'
import GenField from './GenField.vue'

const props = defineProps({
  name: { type: String, default: '' },
  label: { type: String, default: '' },
  required: { type: Boolean, default: false },
  description: { type: String, default: null },
  error: { type: String, default: null },
  value: { type: [String, Number, Boolean], default: null },
  options: { type: Array, default: () => [] },
  binding: { type: String, default: null },
})

const [, setValue] = useBoundProp(props.value, props.binding)
const inputId = `gen-${props.name}`

const selected = computed(() => {
  const index = props.options.findIndex((item) => item.value === props.value)
  return index < 0 ? '' : String(index)
})

function onChange(event) {
  const index = Number(event.target.value)
  const option = props.options[index]
  if (option) setValue(option.value)
}
</script>

<template>
  <GenField :for-id="inputId" :label="label" :required="required" :description="description" :error="error">
    <span class="gen-select-wrap">
      <select
        :id="inputId"
        class="gen-select"
        :value="selected"
        :aria-invalid="error ? 'true' : undefined"
        :aria-required="required ? 'true' : undefined"
        @change="onChange"
      >
        <option value="" disabled>请选择…</option>
        <option v-for="(option, index) in options" :key="`${typeof option.value}:${String(option.value)}`" :value="String(index)">
          {{ option.label }}
        </option>
      </select>
      <span class="gen-caret"><AppIcon name="chevron-down" :size="13" /></span>
    </span>
  </GenField>
</template>
