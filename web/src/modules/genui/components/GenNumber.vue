<script setup>
import { useBoundProp } from '@json-render/vue'

import GenField from './GenField.vue'

const props = defineProps({
  name: { type: String, default: '' },
  label: { type: String, default: '' },
  required: { type: Boolean, default: false },
  description: { type: String, default: null },
  error: { type: String, default: null },
  value: { type: Number, default: null },
  min: { type: Number, default: null },
  max: { type: Number, default: null },
  integer: { type: Boolean, default: null },
  binding: { type: String, default: null },
})

const [, setValue] = useBoundProp(props.value, props.binding)
const inputId = `gen-${props.name}`

function onInput(event) {
  const raw = event.target.value
  if (raw === '') { setValue(null); return }
  const num = Number(raw)
  if (!Number.isFinite(num)) return
  setValue(props.integer ? Math.trunc(num) : num)
}
</script>

<template>
  <GenField :for-id="inputId" :label="label" :required="required" :description="description" :error="error">
    <input
      :id="inputId"
      class="gen-input"
      type="number"
      :value="value ?? ''"
      :min="min ?? undefined"
      :max="max ?? undefined"
      :step="integer ? 1 : 'any'"
      :aria-invalid="error ? 'true' : undefined"
      :aria-required="required ? 'true' : undefined"
      @input="onInput"
    />
  </GenField>
</template>
