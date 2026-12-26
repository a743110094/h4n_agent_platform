<script setup>
import { ref, onMounted, onBeforeUnmount } from 'vue'
import { api } from '@/lib/api.js'
import { askConfirm } from '@/lib/dialog.js'
import { state } from '@/stores/app.js'
import ResourceMigration from '@/components/ResourceMigration.vue'
import UserIdentity from '@/components/UserIdentity.vue'
let active = true
onBeforeUnmount(() => { active = false })
const headerNames = ['Authorization', 'X-API-Key']
const mcpDoc = ref(null), mcpDraft = ref(null), mcpBusy = ref(false), mcpMessage = ref(''), mcpError = ref(false)
async function loadMcp() {
  mcpBusy.value = true
  try { mcpDoc.value = await api.getMcp(); mcpMessage.value = ''; mcpError.value = false }
  catch (e) { mcpDoc.value = null; mcpMessage.value = e.message; mcpError.value = true }
  finally { mcpBusy.value = false }
}
onMounted(loadMcp)
function editMcp(code = '') {
  const entry = mcpDoc.value.mcpServers[code] || {}
  const existingKeys = Object.keys(entry.headers || {})
  const missingKeys = headerNames.filter(name => !existingKeys.some(key => key.toLowerCase() === name.toLowerCase()))
  mcpDraft.value = {
    ...entry, original: code, code, name: entry.name ?? code,
    visibility: entry.visibility ?? (code ? 'public' : 'private'), enabled: entry.enabled !== false,
    headerFields: [...existingKeys.map(key => ({ key, value: '***' })), ...missingKeys.map(key => ({ key, value: '' }))],
  }
  mcpMessage.value = ''
}
async function persistMcp(servers) {
  if (!active || state.account?.role !== 'admin') return
  mcpBusy.value = true
  try {
    const payload = Object.fromEntries(Object.entries(servers).map(([code, config]) => {
      const entry = { ...config }
      delete entry.owner_id
      delete entry.ownerId
      delete entry.ownerIdentity
      return [code, entry]
    }))
    mcpDoc.value = await api.putMcp({ version: mcpDoc.value.version, mcpServers: payload })
    mcpDraft.value = null; mcpMessage.value = state.features.mcp ? '已保存，下一轮对话生效。' : '配置已保存。MCP 运行时仍处于关闭状态。'; mcpError.value = false
  } catch (e) {
    if (e.status === 409) {
      mcpDraft.value = null; await loadMcp()
      if (mcpDoc.value) mcpMessage.value = '配置已被修改，已刷新。请重新编辑。'
    } else mcpMessage.value = e.message
    mcpError.value = true
  } finally { mcpBusy.value = false }
}
async function saveMcp() {
  const { original, code, headerFields, ...entry } = mcpDraft.value
  delete entry.ownerIdentity
  const servers = { ...mcpDoc.value.mcpServers }
  if (original) delete servers[original]
  try {
    if (Object.hasOwn(servers, code)) throw new Error('服务器代码重复')
    entry.headers = Object.fromEntries(headerFields.filter(field => field.value).map(field => [field.key, field.value]))
  } catch (e) { mcpMessage.value = e.message; mcpError.value = true; return }
  if (!entry.timeout) delete entry.timeout
  if (!entry.exposure) delete entry.exposure
  const previous = mcpDoc.value.mcpServers[original]
  if (previous && !previous.owner_id && !previous.ownerId && (previous.visibility ?? 'public') === 'public' && entry.visibility === 'private') {
    if (!await askConfirm({ title: '认领服务器并设为私有？', message: `「${entry.name}」目前无所有者。继续后将归你所有，其他用户将无法选择它。`, confirmText: '认领并保存' })) return
    entry.claimOwnership = true
  }
  await persistMcp({ ...servers, [code]: entry })
}
async function removeMcp(name) {
  if (!await askConfirm({ title: `删除 ${name}？`, message: '绑定此服务器的智能体应用将无法再调用它。', confirmText: '删除', danger: true })) return
  const servers = { ...mcpDoc.value.mcpServers }; delete servers[name]
  await persistMcp(servers)
}
</script>
<template>
  <section class="management">
    <header>
      <h2>MCP 服务器</h2>
      <ResourceMigration kind="connector" :disabled="mcpBusy || !!mcpDraft"
        :resources="Object.entries(mcpDoc?.mcpServers || {}).map(([id, server]) => ({ id, name: server.name || id }))"
        @imported="loadMcp" />
      <button class="ghost-btn" :disabled="mcpBusy || !!mcpDraft" @click="loadMcp">刷新</button>
      <button class="primary-btn" :disabled="!mcpDoc || mcpBusy || !!mcpDraft" @click="editMcp()">添加服务器</button>
    </header>
        <p v-if="mcpMessage" class="note" :class="{warn: mcpError}" role="status">{{ mcpMessage }}</p>
        <form v-if="mcpDraft" class="create" @submit.prevent="saveMcp">
          <div class="create-row"><label>代码<input v-model.trim="mcpDraft.code" required pattern="(?!__proto__$|constructor$|prototype$)[a-z0-9_]{1,40}" title="1–40 个小写字母、数字或下划线，不可使用保留字" spellcheck="false" /></label><label class="wide">显示名称<input v-model.trim="mcpDraft.name" required /></label></div>
          <div class="create-row">
            <label>可见性<select v-model="mcpDraft.visibility"><option value="private">私有</option><option value="public">公开</option></select></label>
            <label class="wide">
              所有者
              <output class="owner-output">
                <UserIdentity v-if="mcpDraft.owner_id" :user="mcpDraft.ownerIdentity" fallback="未知用户" show-id small />
                <span v-else>{{ mcpDraft.original ? '无所有者' : '保存时分配' }}</span>
              </output>
            </label>
          </div>
          <div class="create-row"><label class="wide">HTTPS 端点<input v-model="mcpDraft.url" type="url" required placeholder="https://example.com/mcp" /></label></div>
          <div class="create-row"><label class="wide">描述<input v-model="mcpDraft.description" /></label><label>暴露方式<select v-model="mcpDraft.exposure"><option :value="undefined">默认（direct）</option><option v-for="mode in ['direct','deferred','codemode','codemode-deferred','hidden']" :key="mode">{{ mode }}</option></select></label><label class="narrow">超时（秒）<input v-model.number="mcpDraft.timeout" type="number" min="1" max="600" /></label></div>
          <div class="create-row"><label v-for="field in mcpDraft.headerFields" :key="field.key">{{ field.key }}<input v-model="field.value" type="password" autocomplete="new-password" spellcheck="false" /></label></div>
          <p><small>保持掩码可保留原凭据；清空可移除。更换端点时须重新填写凭据。</small></p>
          <div class="create-foot">
            <label class="switch"><input v-model="mcpDraft.enabled" type="checkbox" />启用服务器</label>
            <div class="form-actions">
              <button type="button" class="ghost-btn" :disabled="mcpBusy" @click="mcpDraft = null">取消</button>
              <button class="primary-btn" type="submit" :disabled="mcpBusy">保存</button>
            </div>
          </div>
        </form>
        <div v-if="mcpDoc && Object.keys(mcpDoc.mcpServers).length" class="mcp-list">
          <table class="users"><thead><tr><th>名称 / 代码</th><th>可见性 / 所有者</th><th>状态</th><th class="acts-col">操作</th></tr></thead>
            <tbody><tr v-for="(server,name) in mcpDoc.mcpServers" :key="server.id" :class="{off: server.enabled === false}"><td class="name">{{ server.name || name }}<small class="mono muted">{{ name }}</small></td><td>{{ server.visibility === 'private' ? '私有' : '公开' }}<small class="owner"><UserIdentity v-if="server.ownerIdentity" :user="server.ownerIdentity" fallback="未知用户" show-id small /><span v-else>无所有者</span></small></td><td><span :class="server.enabled === false ? 'tag off-tag' : 'muted'">{{ server.enabled === false ? '已停用' : '已启用' }}</span></td><td v-if="server.visibility === 'private' && server.owner_id !== state.account?.username" class="acts muted">仅所有者可编辑</td><td v-else class="acts"><button class="ghost-btn" type="button" :disabled="mcpBusy || !!mcpDraft" @click="editMcp(name)">编辑</button><button class="ghost-btn danger" type="button" :disabled="mcpBusy || !!mcpDraft" @click="removeMcp(name)">删除</button></td></tr></tbody>
          </table>
        </div>
        <p v-else-if="mcpBusy" class="empty" role="status">正在加载…</p>
        <p v-else-if="mcpDoc && !mcpDraft" class="empty">还没有 MCP 服务器。点击「添加服务器」配置第一个端点。</p>
  </section>
</template>
<style scoped>
.management { padding: 18px; border: 1px solid var(--border); border-radius: var(--radius-lg); }
header, .create-row, .create-foot { display: flex; align-items: center; flex-wrap: wrap; gap: 12px; margin-bottom: 12px; }
h2 { margin: 0 auto 0 0; font-size: 16px; }
.create-row label { display: grid; gap: 4px; flex: 1; min-width: min(180px, 100%); }
input, select, textarea { font: inherit; padding: 7px; background: var(--background); color: var(--foreground); border: 1px solid var(--border); border-radius: var(--radius-sm); }
.owner-output { display: flex; align-items: center; min-height: 34px; padding: 7px; border: 1px solid var(--border); border-radius: var(--radius-sm); background: var(--muted); color: var(--foreground); }
.owner { margin-top: 4px; }
.mcp-list { overflow: auto; }
table { width: 100%; text-align: left; border-collapse: collapse; }
th, td { padding: 8px; border-bottom: 1px solid var(--border); }
small { display: block; color: var(--muted-foreground); }
.warn { color: var(--destructive); }
</style>
