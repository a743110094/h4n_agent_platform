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
  value: { type: String, default: '' },
  minLength: { type: Number, default: null },
  maxLength: { type: Number, default: null },
  binding: { type: String, default: null },
})

const [, setValue] = useBoundProp(props.value, props.binding)
const inputId = useId()
</script>

<template>
  <GenField :for-id="inputId" :label="label" :required="required" :description="description" :error="error">
    <textarea
      :id="inputId"
      class="gen-textarea"
      rows="3"
      :value="value ?? ''"
      :maxlength="maxLength ?? undefined"
      :aria-invalid="error ? 'true' : undefined"
      :aria-required="required ? 'true' : undefined"
      @input="setValue($event.target.value)"
    />
  </GenField>
</template>
