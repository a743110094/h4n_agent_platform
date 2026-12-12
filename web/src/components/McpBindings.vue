<script setup>
import { onMounted, ref, computed } from 'vue'
import { api } from '@/lib/api.js'
import { state } from '@/stores/app.js'
const ids = defineModel({ required: true })
defineProps({ disabled: Boolean })
const servers = ref([]), failed = ref(false)
onMounted(async () => {
  if (!state.features.mcp) return
  try { servers.value = (await api.getMcpCatalog()).servers }
  catch { failed.value = true }
})
const options = computed(() => [...servers.value, ...ids.value.filter(id => !servers.value.some(s => s.id === id)).map(id => ({ id, name: `未列入目录：${id}` }))])
</script>
<template>
  <fieldset v-if="state.features.mcp || ids.length" :disabled="disabled">
    <legend>MCP 服务器</legend>
    <p v-if="failed">无法读取服务器目录。</p>
    <label v-for="server in options" :key="server.id" :title="server.description">
      <input v-model="ids" type="checkbox" :value="server.id"> {{ server.name }}
    </label>
  </fieldset>
</template>
