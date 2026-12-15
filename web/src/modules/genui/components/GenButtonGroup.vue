<script setup>
import { computed, inject } from 'vue'

import { GENUI_CONTEXT } from '../context.js'

const props = defineProps({
  submitLabel: { type: String, default: null },
  cancelLabel: { type: String, default: null },
  status: { type: String, default: null },
  onSubmit: { type: Function, default: null },
  onCancel: { type: Function, default: null },
})

const ctx = inject(GENUI_CONTEXT, null)
const busy = computed(() => Boolean(ctx?.busy?.value))
</script>

<template>
  <div class="gen-actions">
    <button type="button" class="primary-btn" :disabled="busy" @click="props.onSubmit?.()">
      <span v-if="busy" class="spinner" />
      {{ props.submitLabel || '提交' }}
    </button>
    <button type="button" class="ghost-btn" :disabled="busy" @click="props.onCancel?.()">
      {{ props.cancelLabel || '取消' }}
    </button>
  </div>
</template>
