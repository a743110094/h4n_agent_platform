<script setup>
import { useId } from 'vue'
import { useBoundProp } from '@json-render/vue'

const props = defineProps({
  name: { type: String, default: '' },
  label: { type: String, default: '' },
  required: { type: Boolean, default: false },
  description: { type: String, default: null },
  error: { type: String, default: null },
  value: { type: Boolean, default: false },
  binding: { type: String, default: null },
})

const [, setValue] = useBoundProp(props.value, props.binding)
const inputId = useId()
</script>

<template>
  <div class="gen-field">
    <label class="gen-check" :for="inputId">
      <input
        :id="inputId"
        type="checkbox"
        :checked="Boolean(value)"
        :aria-invalid="error ? 'true' : undefined"
        @change="setValue($event.target.checked)"
      />
      <span>
        {{ label }}
        <span v-if="required" class="gen-req" aria-hidden="true">*</span>
      </span>
    </label>
    <p v-if="description" class="gen-desc">{{ description }}</p>
    <p v-if="error" class="gen-error" role="alert">{{ error }}</p>
  </div>
</template>
