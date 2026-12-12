<script setup>
import { onMounted, ref } from 'vue'
import SidePanel from '@/components/SidePanel.vue'
import { api } from '@/lib/api.js'

const rows = ref([]), version = ref(null), busy = ref(false), note = ref('')
let nextId = 0
function row(name = '', entry = {}) {
  return { id: ++nextId, original: name, name, ...entry, url: entry.url || '', enabled: entry.enabled !== false, headersText: JSON.stringify(entry.headers || {}, null, 2) }
}
function apply(doc) {
  rows.value = Object.entries(doc.mcpServers).map(([name, entry]) => row(name, entry))
  version.value = doc.version
}
async function load() {
  busy.value = true
  try { apply(await api.getMcp()); note.value = '' }
  catch (error) { version.value = null; note.value = error.message }
  finally { busy.value = false }
}
onMounted(load)
async function save() {
  busy.value = true
  try {
    const servers = Object.create(null)
    for (const server of rows.value) {
      const { original, name, headersText, ...entry } = server
      delete entry.id
      if (Object.hasOwn(servers, name)) throw new Error(`服务器名称重复：${name}`)
      let headers
      try { headers = JSON.parse(headersText || '{}') } catch { throw new Error(`${name} 的 Headers 必须是 JSON 对象`) }
      if (name !== original && Object.values(headers || {}).includes('***')) throw new Error('改名时请重新输入密钥')
      if (!entry.timeout) delete entry.timeout
      if (!entry.exposure) delete entry.exposure
      servers[name] = { ...entry, headers }
    }
    apply(await api.putMcp({ version: version.value, mcpServers: servers }))
    note.value = '已保存，下一轮对话生效。'
  } catch (error) {
    if (error.status === 409) {
      await load()
      if (version.value !== null) note.value = '已被别处修改，已刷新为最新配置。'
    } else note.value = error.message
  } finally { busy.value = false }
}
</script>
<template>
  <SidePanel title="MCP 服务器">
    <p>仅支持管理员允许的 HTTPS 端点。Headers 中的 *** 表示保留原值。</p>
    <p role="status">{{ note }}</p>
    <button v-if="version === null" :disabled="busy" @click="load">重新加载</button>
    <form v-else @submit.prevent="save">
      <fieldset :disabled="busy">
        <fieldset v-for="(server, index) in rows" :key="server.id">
          <legend>{{ server.name || '新服务器' }}</legend>
          <label>名称 <input v-model="server.name" required pattern="[A-Za-z0-9_\-]{1,40}"></label>
          <label>URL <input v-model="server.url" type="url" required></label>
          <label>认证 Headers（JSON，仅 Authorization / X-API-Key） <textarea v-model="server.headersText" spellcheck="false" /></label>
          <label>描述 <input v-model="server.description"></label>
          <label><input v-model="server.enabled" type="checkbox"> 启用</label>
          <label>暴露方式 <select v-model="server.exposure"><option :value="undefined">默认</option><option v-for="mode in ['direct','deferred','codemode','codemode-deferred','hidden']" :key="mode">{{ mode }}</option></select></label>
          <label>超时（秒） <input v-model.number="server.timeout" type="number" min="1"></label>
          <button type="button" @click="rows.splice(index, 1)">删除</button>
        </fieldset>
        <button type="button" @click="rows.push(row())">添加服务器</button>
        <button type="submit">保存配置</button>
      </fieldset>
    </form>
  </SidePanel>
</template>
<style scoped>
fieldset { display: grid; gap: .5rem; min-width: 0; }
label { display: flex; flex-wrap: wrap; gap: .4rem; align-items: center; }
</style>
