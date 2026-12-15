<script setup>
import { onMounted, ref } from 'vue'
import { api } from '@/lib/api.js'
import { state } from '@/stores/app.js'
const ids = defineModel({ required: true })
defineProps({ disabled: Boolean })
const servers = ref([]), failed = ref(false)
onMounted(async () => {
  if (!state.features.mcp) return
  try {
    const catalog = await api.getMcpCatalog()
    servers.value = Array.isArray(catalog) ? catalog : catalog.servers
  }
  catch { failed.value = true }
})
</script>
<template>
  <fieldset v-if="state.features.mcp || ids.length" :disabled="disabled">
    <legend>连接器</legend>
    <p v-if="failed">无法读取连接器目录。</p>
    <label v-for="server in servers" :key="server.id" :title="server.description">
      <input v-model="ids" type="checkbox" :value="server.id"> {{ server.name }}（{{ server.code }}）
    </label>
  </fieldset>
</template>
