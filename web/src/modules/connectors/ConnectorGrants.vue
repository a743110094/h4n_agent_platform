<script setup>
import { ref, onMounted, onBeforeUnmount } from 'vue'
import { api } from '@/lib/api.js'
import { askConfirm } from '@/lib/dialog.js'

const urls = ref(null), endpoint = ref(''), busy = ref(false), message = ref('')
let active = true
onBeforeUnmount(() => { active = false })
async function refresh(result = '') {
  busy.value = true
  try {
    urls.value = (await api.getConnectorGrants()).urls
    message.value = result
  } catch (error) {
    urls.value = null
    message.value = `${result} 白名单加载失败：${error.message}`.trim()
  } finally { busy.value = false }
}
onMounted(() => refresh())
async function change(removeUrl) {
  if (busy.value || !urls.value) return
  busy.value = true
  try {
    if (removeUrl) {
      if (!await askConfirm({ title: '撤销端点授权？', message: `${removeUrl} 将从下一轮起不可用，服务器配置不会被删除。`, confirmText: '撤销', danger: true }) || !active) return
      await api.removeConnectorGrant(removeUrl)
    } else {
      const text = endpoint.value.trim()
      const url = URL.canParse(text) ? new URL(text) : null
      if (!/^https:\/\//i.test(text) || !url || url.username || url.password || /[\s\\#*]/.test(text)) throw new Error('请输入完整的 HTTPS 端点，不含凭据、通配符或片段。')
      if (urls.value.includes(url.href)) throw new Error('该端点已获授权。')
      await api.addConnectorGrant(url.href)
      endpoint.value = ''
    }
    await refresh(removeUrl ? '已撤销授权。' : '已添加授权。')
  } catch (error) { message.value = error.message }
  finally { busy.value = false }
}
</script>
<template>
  <section class="grants">
    <header><h2>端点白名单</h2><button class="ghost-btn" :disabled="busy" @click="refresh()">刷新</button></header>
    <p>仅授权完整 HTTPS 端点。撤销授权不会删除连接器。</p>
    <form @submit.prevent="change()"><label>端点地址<input v-model.trim="endpoint" type="url" required :disabled="busy" placeholder="https://example.com/mcp" /></label><button class="primary-btn" :disabled="busy || !urls">添加授权</button></form>
    <ul v-if="urls?.length"><li v-for="url in urls" :key="url"><code>{{ url }}</code><button class="ghost-btn" :aria-label="`撤销 ${url}`" :disabled="busy" @click="change(url)">撤销</button></li></ul>
    <p v-else-if="urls">尚未授权任何端点。</p>
    <p v-else-if="busy">正在加载…</p>
    <p role="status">{{ message }}</p>
  </section>
</template>
<style scoped>
.grants { margin-top: 16px; border: 1px solid var(--border); border-radius: var(--radius-lg); padding: 18px; }
header, li, label { display: flex; gap: 10px; align-items: center; flex-wrap: wrap; }
form { display: grid; grid-template-columns: minmax(0, 1fr) auto; gap: 10px; align-items: end; }
h2 { font-size: 16px; margin: 0 auto 0 0; }
ul { list-style: none; padding: 0; }
li { justify-content: space-between; border-bottom: 1px solid var(--border); padding: 8px 0; }
code { overflow-wrap: anywhere; }
label { min-width: 0; }
input { flex: 1; min-width: 0; font: inherit; background: var(--background); color: var(--foreground); padding: 7px; border: 1px solid var(--border); border-radius: var(--radius-sm); }
@media (max-width: 560px) {
  form { grid-template-columns: minmax(0, 1fr); }
  form .primary-btn { justify-self: start; }
}
</style>
