<script setup>
import { ref } from 'vue'
import McpBindings from './McpBindings.vue'
import { createAgent } from '@/stores/app.js'
const emit = defineEmits(['created'])
const dialog = ref(null), name = ref(''), ids = ref([]), busy = ref(false)
const opened = ref(false)
function open() { opened.value = true; name.value = ''; ids.value = []; dialog.value.showModal() }
defineExpose({ open })
async function submit() {
  busy.value = true
  try {
    const agent = await createAgent(name.value, ids.value)
    if (agent) { dialog.value.close(); emit('created', agent) }
  } finally { busy.value = false }
}
</script>
<template>
  <dialog ref="dialog" @close="opened = false" aria-label="新建 agent">
    <form v-if="opened" @submit.prevent="submit">
      <h2>新建 agent</h2>
      <label>agent 名称 <input v-model.trim="name" required></label>
      <McpBindings v-model="ids" />
      <button type="button" :disabled="busy" @click="dialog.close()">取消</button>
      <button :disabled="busy || !name">创建</button>
    </form>
  </dialog>
</template>
