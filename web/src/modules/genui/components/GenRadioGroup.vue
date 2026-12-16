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
  value: { type: [String, Number, Boolean], default: null },
  options: { type: Array, default: () => [] },
  binding: { type: String, default: null },
})

const [, setValue] = useBoundProp(props.value, props.binding)
const groupName = useId()

function optionIndex(option) {
  return props.options.findIndex((item) => item.value === option.value)
}
function selectedIndex() {
  return props.options.findIndex((item) => item.value === props.value)
}
function onPick(option) {
  setValue(option.value)
}
</script>

<template>
  <GenField :label="label" :required="required" :description="description" :error="error">
    <div class="gen-check-list" role="radiogroup" :aria-label="label">
      <label v-for="(option, index) in options" :key="`${typeof option.value}:${String(option.value)}`" class="gen-check">
        <input
          type="radio"
          :name="groupName"
          :value="String(index)"
          :checked="selectedIndex() === optionIndex(option)"
          :aria-invalid="error ? 'true' : undefined"
          @change="onPick(option)"
        />
        <span>{{ option.label }}</span>
      </label>
    </div>
  </GenField>
</template>
