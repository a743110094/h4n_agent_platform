<script setup>
import { useBoundProp } from '@json-render/vue'

import GenField from './GenField.vue'

const props = defineProps({
  name: { type: String, default: '' },
  label: { type: String, default: '' },
  required: { type: Boolean, default: false },
  description: { type: String, default: null },
  error: { type: String, default: null },
  value: { type: Array, default: () => [] },
  options: { type: Array, default: () => [] },
  binding: { type: String, default: null },
})

const [, setValue] = useBoundProp(props.value, props.binding)

function toggle(optionValue, checked) {
  const current = Array.isArray(props.value) ? props.value.slice() : []
  const next = checked
    ? (current.includes(optionValue) ? current : [...current, optionValue])
    : current.filter((item) => item !== optionValue)
  setValue(next)
}
</script>

<template>
  <GenField :label="label" :required="required" :description="description" :error="error">
    <div class="gen-check-list" role="group" :aria-label="label">
      <label v-for="option in options" :key="String(option.value)" class="gen-check">
        <input
          type="checkbox"
          :value="String(option.value)"
          :checked="Array.isArray(value) && value.includes(option.value)"
          :aria-invalid="error ? 'true' : undefined"
          @change="toggle(option.value, $event.target.checked)"
        />
        <span>{{ option.label }}</span>
      </label>
    </div>
  </GenField>
</template>
