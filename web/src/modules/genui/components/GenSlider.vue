<script setup>
import { useId } from 'vue'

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
const inputId = useId()

function onInput(event) {
  if (!event.target.value) return setValue(null)
  const num = Number(event.target.value)
  if (!Number.isFinite(num)) return
  setValue(num)
}
</script>

<template>
  <GenField :for-id="inputId" :label="label" :required="required" :description="description" :error="error">
    <div class="gen-slider-row">
      <input
        type="range"
        :min="min"
        :max="max"
        :step="integer ? 1 : 'any'"
        :value="value ?? min"
        :aria-label="label"
        :aria-invalid="error ? 'true' : undefined"
        @input="onInput"
      />
      <input :id="inputId" type="number" class="gen-input" :min="min" :max="max" :step="integer ? 1 : 'any'"
        :value="value ?? ''" :aria-invalid="error ? 'true' : undefined" @input="onInput" />
    </div>
  </GenField>
</template>
