<script setup>
import { ref, useId } from 'vue'
import { useBoundProp } from '@json-render/vue'

import GenField from './GenField.vue'

const props = defineProps({
  name: { type: String, default: '' },
  label: { type: String, default: '' },
  required: { type: Boolean, default: false },
  description: { type: String, default: null },
  error: { type: String, default: null },
  value: { type: Array, default: () => [] },
  maxItems: { type: Number, default: null },
  binding: { type: String, default: null },
})

const [, setValue] = useBoundProp(props.value, props.binding)
const inputId = useId()
const draft = ref('')

function commit() {
  const raw = draft.value.trim()
  if (!raw) return
  const current = Array.isArray(props.value) ? props.value.slice() : []
  const parts = raw.split(/[,，]/).map((item) => item.trim()).filter(Boolean)
  const next = current.slice()
  for (const part of parts) {
    if (props.maxItems && next.length >= props.maxItems) break
    if (!next.includes(part)) next.push(part)
  }
  if (next.length !== current.length) setValue(next)
  draft.value = ''
}

function onKeydown(event) {
  if (event.key === 'Enter' || event.key === ',' || event.key === '，') {
    event.preventDefault()
    commit()
  } else if (event.key === 'Backspace' && !draft.value && Array.isArray(props.value) && props.value.length) {
    setValue(props.value.slice(0, -1))
  }
}

function remove(index) {
  setValue(props.value.filter((_, i) => i !== index))
}

function onBlur() {
  commit()
}
</script>

<template>
  <GenField :for-id="inputId" :label="label" :required="required" :description="description" :error="error">
    <div class="gen-tags" data-control-boundary :aria-invalid="error ? 'true' : undefined">
      <span v-for="(item, index) in value" :key="`${item}-${index}`" class="gen-tag">
        <span>{{ item }}</span>
        <button type="button" class="chip-x" :aria-label="`移除 ${item}`" @click="remove(index)">×</button>
      </span>
      <input
        :id="inputId"
        v-model="draft"
        type="text"
        :placeholder="maxItems ? `输入后回车添加（最多 ${maxItems} 项）` : '输入后回车添加'"
        :aria-invalid="error ? 'true' : undefined"
        @keydown="onKeydown"
        @blur="onBlur"
      />
    </div>
  </GenField>
</template>
