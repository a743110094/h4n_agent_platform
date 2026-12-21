<script setup>
import { computed, nextTick, onMounted, ref, watch } from 'vue'
import AppIcon from '@/components/AppIcon.vue'
import { askConfirm } from '@/lib/dialog.js'
import { connectorExamples, connectorSystems } from '@/modules/connectors/examples.js'
import { state, toggleTheme } from '@/stores/app.js'

import { api } from '@/lib/api.js'
import ServerManager from '@/modules/connectors/ServerManager.vue'
import ConnectorGrants from '@/modules/connectors/ConnectorGrants.vue'
const props = defineProps({ standalonePreview: Boolean })
const managing = ref(false)
const admin = computed(() => !props.standalonePreview && state.account?.role === 'admin')
const oauthStatus = new URLSearchParams(window.location.search).get('mcp_oauth')
const catalog = ref([]), catalogError = ref(''), loading = ref(false), reload = ref(0), authorizing = ref(''), authMessage = ref(oauthStatus === 'error' ? '授权失败，请重试。' : oauthStatus === 'success' ? '连接器已授权。' : '')
async function authorize(server) {
  authorizing.value = server.code; authMessage.value = ''
  try {
    const result = await api.authorizeMcp(server.id)
    if (result.authorizationUrl) window.location.assign(result.authorizationUrl)
    else authMessage.value = '连接器已授权。'
  } catch (error) { authMessage.value = `授权失败：${error.message}` }
  finally { authorizing.value = '' }
}
const catalogResults = computed(() => catalog.value.filter(({ name, code, description }) =>
  `${name} ${code} ${description || ''}`.toLowerCase().includes(query.value.trim().toLowerCase())))
watch(() => [state.features.mcp, managing.value, reload.value], async (_, __, invalidate) => {
  let current = true
  invalidate(() => { current = false })
  catalog.value = []; catalogError.value = ''; loading.value = false
  if (props.standalonePreview || !state.features.mcp || managing.value) return
  loading.value = true
  try {
    const { servers } = await api.getMcpCatalog()
    if (current) catalog.value = servers
  } catch (error) { if (current) catalogError.value = error.message }
  finally { if (current) loading.value = false }
}, { immediate: true })

const connectors = ref(props.standalonePreview ? connectorExamples.map((connector) => ({ ...connector })) : [])
const view = ref('market')
const query = ref('')
const category = ref('')
const selection = ref('')
const notice = ref('')
const scrollArea = ref(null)
const detailHeading = ref(null)
const heroCanvas = ref(null)
let listScroll = 0
let listFocus = null

const detail = computed(() => connectors.value.find((item) => item.id === selection.value))
const market = computed(() => connectors.value.filter((item) => item.published))
const mine = computed(() => connectors.value.filter((item) => item.added))
const collection = computed(() => view.value === 'market' ? market.value : mine.value)
const categories = computed(() => [...new Set(collection.value.map((item) => connectorSystems[item.system].category))])
const results = computed(() => {
  const term = query.value.trim().toLowerCase()
  return collection.value.filter((item) => {
    const system = connectorSystems[item.system]
    return (!category.value || system.category === category.value) &&
      [item.name, item.summary, system.name, item.author].some((text) => text.toLowerCase().includes(term))
  })
})

function paintConnectorHero() {
  const canvas = heroCanvas.value
  if (!canvas) return
  const context = canvas.getContext('2d')
  const scale = Math.max(1, window.devicePixelRatio || 1)
  const width = 400, height = 132
  canvas.width = width * scale
  canvas.height = height * scale
  context.scale(scale, scale)
  context.lineCap = 'round'
  context.lineJoin = 'round'
  const dark = state.theme === 'dark'
  const ink = dark ? '#a99cff' : '#5545c4'
  const mint = dark ? '#71d8c5' : '#147f72'
  const amber = dark ? '#f1b66e' : '#a65a20'
  const surface = dark ? '#191721' : '#ffffff'
  const line = (points, color, weight = 1.6) => {
    context.beginPath()
    points.forEach(([x, y], index) => index ? context.lineTo(x, y) : context.moveTo(x, y))
    context.strokeStyle = color
    context.lineWidth = weight
    context.stroke()
  }
  const node = (x, y, color, kind, size = 22) => {
    context.beginPath()
    context.roundRect(x - size / 2, y - size / 2, size, size, 6)
    context.fillStyle = surface
    context.fill()
    context.strokeStyle = color
    context.lineWidth = 1.2
    context.stroke()
    context.beginPath()
    if (kind === 'platform') {
      context.arc(x, y, 5, 0, Math.PI * 2)
      context.moveTo(x - 8, y)
      context.lineTo(x + 8, y)
      context.moveTo(x, y - 8)
      context.lineTo(x, y + 8)
    } else if (kind === 'data') {
      context.ellipse(x, y - 4, 5, 2.5, 0, 0, Math.PI * 2)
      context.moveTo(x - 5, y - 4)
      context.lineTo(x - 5, y + 4)
      context.ellipse(x, y + 4, 5, 2.5, 0, 0, Math.PI)
      context.moveTo(x + 5, y - 4)
      context.lineTo(x + 5, y + 4)
    } else if (kind === 'document') {
      context.rect(x - 4, y - 6, 8, 12)
      context.moveTo(x - 2, y - 2)
      context.lineTo(x + 2, y - 2)
      context.moveTo(x - 2, y + 1)
      context.lineTo(x + 2, y + 1)
    } else {
      context.moveTo(x - 5, y - 4)
      context.lineTo(x + 5, y - 4)
      context.lineTo(x + 5, y + 3)
      context.lineTo(x, y + 6)
      context.lineTo(x - 5, y + 3)
      context.closePath()
      context.moveTo(x - 2, y)
      context.lineTo(x, y + 2)
      context.lineTo(x + 3, y - 2)
    }
    context.strokeStyle = color
    context.lineWidth = 1.3
    context.stroke()
  }
  const center = (text, x, y, color) => {
    context.fillStyle = color
    context.font = '600 8px sans-serif'
    context.textAlign = 'center'
    context.fillText(text, x, y)
  }
  // Single platform feeds one connector; the connector fans out to distinct system types.
  line([[53, 65], [181, 65]], ink, 2)
  line([[181, 61], [239, 61], [255, 35], [300, 35]], mint)
  line([[181, 65], [300, 65]], ink)
  line([[181, 69], [239, 69], [255, 99], [300, 99]], amber)
  // Dots sit on straight segments of the routes they belong to, in one column on the right.
  for (const [x, y, color] of [[75,65,ink],[105,65,ink],[278,35,mint],[278,65,ink],[278,99,amber]]) {
    context.beginPath()
    context.arc(x, y, 2.1, 0, Math.PI * 2)
    context.fillStyle = color
    context.fill()
  }
  node(38, 65, ink, 'platform', 30)
  node(181, 65, ink, 'connector', 42)
  node(310, 35, mint, 'data')
  node(310, 65, ink, 'document')
  node(310, 99, amber, 'service')
  center('平台', 38, 94, ink)
  center('连接器', 181, 101, ink)
}

onMounted(() => paintConnectorHero())
watch(() => state.theme, () => paintConnectorHero())

function showCollection(nextView) {
  if (view.value === nextView) return
  view.value = nextView
  category.value = ''
  query.value = ''
}

async function showDetail(item, trigger) {
  listScroll = scrollArea.value.scrollTop
  listFocus = trigger
  selection.value = item.id
  await nextTick()
  scrollArea.value.scrollTop = 0
  detailHeading.value?.focus({ preventScroll: true })
}

async function backToList() {
  selection.value = ''
  await nextTick()
  scrollArea.value.scrollTop = listScroll
  if (listFocus?.isConnected) listFocus.focus({ preventScroll: true })
}

const createDialog = ref(null)
const form = ref({})
const formError = ref('')
let nextId = 1

function openCreate() {
  form.value = { name: '', system: '', summary: '', endpoint: '' }
  formError.value = ''
  createDialog.value.showModal()
}

function createConnector() {
  const name = form.value.name.trim()
  const summary = form.value.summary.trim()
  if (!name || !summary) {
    formError.value = '请填写名称和简介。'
    return
  }
  if (!URL.canParse(form.value.endpoint) || new URL(form.value.endpoint).protocol !== 'https:') {
    formError.value = '请输入有效的 HTTPS MCP 地址。'
    return
  }
  const item = {
    id: `local-${nextId++}`, name, summary, system: form.value.system,
    endpoint: form.value.endpoint.trim(), author: '我', owned: true,
    added: true, published: false, tools: [],
  }
  connectors.value.unshift(item)
  createDialog.value.close()
  showCollection('mine')
  query.value = ''
  category.value = ''
  showDetail(item)
  notice.value = `已创建「${item.name}」`
}

async function changePublication(item) {
  const publish = !item.published
  const action = publish ? '发布到市场' : '撤回发布'
  if (!await askConfirm({
    title: action,
    message: publish
      ? `「${item.name}」将出现在演示市场。同事可发现连接器及其工具说明。`
      : `「${item.name}」将从演示市场移除。你仍可在「我的连接」管理它。`,
    confirmText: publish ? '确认发布' : '确认撤回',
  })) return
  item.published = publish
  if (!categories.value.includes(category.value)) category.value = ''
  notice.value = publish ? `已发布「${item.name}」` : `已撤回「${item.name}」`
}

function toggleAdded(item) {
  item.added = !item.added
  if (!categories.value.includes(category.value)) category.value = ''
  notice.value = item.added ? `已将「${item.name}」添加到我的连接` : `已移除「${item.name}」`
}
</script>

<template>
  <main class="connectors">
    <header class="connectors-head">
      <button v-if="state.sidebarCollapsed" type="button" class="icon-btn" title="展开会话列表" @click="state.sidebarCollapsed = false">
        <AppIcon name="panel-open" :size="17" />
      </button>
      <AppIcon name="plug" :size="16" class="head-icon" />
      <span class="head-title">生态连接器</span>
      <span v-if="detail" class="breadcrumb"><AppIcon name="chevron-right" :size="13" />{{ detail.name }}</span>
      <span v-if="standalonePreview" class="preview-label">交互预览</span>
      <button v-if="standalonePreview" type="button" class="icon-btn" :title="state.theme === 'dark' ? '切换浅色主题' : '切换深色主题'" @click="toggleTheme">
        <AppIcon :name="state.theme === 'dark' ? 'sun' : 'moon'" :size="17" />
      </button>
    </header>

    <div ref="scrollArea" class="viewport">
      <div class="content">
        <template v-if="!detail">
              <section v-if="!detail" class="overview">
            <div class="overview-copy">
              <span class="overview-kicker"><AppIcon name="plug" :size="13" /> CONNECTORS</span>
              <h1>生态连接器</h1>
              <p>连接企业系统，让智能体应用调用团队能力。</p>
            </div>
            <button v-if="admin && state.features.mcp" type="button" class="primary-btn" @click="managing = !managing">{{ managing ? '返回目录' : '管理连接器' }}</button>
            <button v-if="standalonePreview" type="button" class="primary-btn" @click="openCreate"><AppIcon name="plus" :size="16" />新建连接器</button>
            <canvas ref="heroCanvas" class="overview-illustration" role="img" aria-label="平台通过连接器接入多种业务系统" />
          </section>

          <template v-if="!standalonePreview">
            <div v-if="admin && (managing || !state.features.mcp)" class="live-content">
              <p v-if="!state.features.mcp" role="status">MCP 运行时已关闭。仍可管理已保存的服务器和端点授权，但智能体应用不会连接或调用这些端点。</p>
              <ServerManager /><ConnectorGrants />
            </div>
            <p v-else-if="!state.features.mcp" class="empty">此部署已关闭 MCP 运行时，无法发现连接器，智能体应用也不会调用连接器。</p>
            <template v-else>
              <div class="toolbar"><strong>可用连接器 · {{ catalog.length }}</strong><label class="search"><AppIcon name="search" :size="16" /><input v-model="query" type="search" aria-label="搜索连接器" placeholder="搜索连接器" /></label><button class="ghost-btn" :disabled="loading" @click="reload++">刷新</button></div>
              <p v-if="authMessage" role="status">{{ authMessage }}</p>
              <p v-if="loading" role="status">正在加载目录…</p>
              <p v-else-if="catalogError" role="alert">目录加载失败：{{ catalogError }}</p>
              <div v-else-if="catalogResults.length" class="card-grid live-content">
                <article v-for="server in catalogResults" :key="server.id" class="connector-card">
                  <div class="card-top">
                    <span class="system-mark"><AppIcon name="plug" :size="21" /></span>
                    <div class="card-heading"><h2>{{ server.name }}</h2><div class="badges"><span class="badge source">MCP</span><span class="badge code">{{ server.code }}</span><span class="status">{{ server.visibility === 'private' ? '私有' : '公开' }}</span></div></div>
                  </div>
                  <p>{{ server.description || '暂无描述' }}</p>
                  <div class="card-foot"><AppIcon name="link" :size="13" />MCP · 可在智能体应用配置中绑定</div>
                  <button type="button" class="ghost-btn" :disabled="authorizing === server.code" @click.stop="authorize(server)">{{ authorizing === server.code ? '正在授权…' : '登录连接器' }}</button>
                </article>
              </div>
              <p v-else class="empty">{{ query ? '没有匹配的连接器。' : '暂无可用连接器。' }}</p>
            </template>
          </template>
          <template v-else>
          <div class="toolbar">
            <div class="collection-switch" role="group" aria-label="连接器列表">
              <button type="button" :aria-pressed="view === 'market'" @click="showCollection('market')"><AppIcon name="store" :size="16" />连接器市场 <span>{{ market.length }}</span></button>
              <button type="button" :aria-pressed="view === 'mine'" @click="showCollection('mine')"><AppIcon name="plug" :size="16" />我的连接 <span>{{ mine.length }}</span></button>
            </div>
            <label class="search"><AppIcon name="search" :size="16" /><input v-model="query" type="search" aria-label="搜索连接器或系统" placeholder="搜索连接器或系统" /></label>
          </div>

          <div class="filters" aria-label="按系统类型筛选" role="group">
            <button type="button" :aria-pressed="!category" @click="category = ''">全部</button>
            <button v-for="name in categories" :key="name" type="button" :aria-pressed="category === name" @click="category = name">{{ name }}</button>
          </div>
          <div v-if="results.length" class="card-grid">
            <button v-for="item in results" :key="item.id" class="connector-card" type="button" :style="{ '--system-color': connectorSystems[item.system].color }" @click="showDetail(item, $event.currentTarget)">
              <div class="card-top">
                <span class="system-mark"><AppIcon :name="connectorSystems[item.system].icon" :size="21" /></span>
                <div class="card-heading"><h2>{{ item.name }}</h2><div class="badges"><span class="badge source">{{ connectorSystems[item.system].name }}</span><span class="badge">{{ connectorSystems[item.system].category }}</span><span v-if="item.owned || item.added" class="status" :class="{ positive: item.published }"><span />{{ item.owned ? (item.published ? '已发布' : '草稿') : '已添加' }}</span></div></div>
              </div>
              <p>{{ item.summary }}</p>
              <div class="card-foot">
                <span><AppIcon name="user" :size="13" />{{ item.author }}</span>
                <span class="tool-count">{{ item.tools.length }} 个工具</span>
                <AppIcon name="chevron-right" :size="15" class="card-arrow" />
              </div>
            </button>
          </div>
          <div v-else class="empty">
            <AppIcon :name="query || category ? 'search' : 'plug'" :size="24" />
            <h2>{{ query || category ? '没有匹配的连接器' : '这里还没有连接器' }}</h2>
            <button v-if="query || category" type="button" class="ghost-btn" @click="query = ''; category = ''">清除筛选</button>
            <button v-else-if="view === 'mine'" type="button" class="ghost-btn" @click="showCollection('market')">浏览连接器市场</button>
          </div>
          </template>
        </template>

        <template v-else>
          <button class="ghost-btn back-button" type="button" @click="backToList"><AppIcon name="chevron-right" :size="15" />{{ view === 'market' ? '连接器市场' : '我的连接' }}</button>
          <section class="detail-hero">
            <span class="system-mark detail-mark" :style="{ '--system-color': connectorSystems[detail.system].color }"><AppIcon :name="connectorSystems[detail.system].icon" :size="29" /></span>
            <div class="detail-copy">
              <div class="detail-title">
                <h1 ref="detailHeading" tabindex="-1">{{ detail.name }}</h1>
                <span class="status" :class="{ positive: detail.published }"><span />{{ detail.published ? '已发布' : '草稿' }}</span>
              </div>
              <p>{{ detail.summary }}</p>
            </div>
            <button v-if="detail.owned" type="button" :class="detail.published ? 'ghost-btn' : 'primary-btn'" @click="changePublication(detail)"><AppIcon name="store" :size="16" />{{ detail.published ? '撤回发布' : '发布到市场' }}</button>
            <button v-else type="button" :class="detail.added ? 'ghost-btn' : 'primary-btn'" @click="toggleAdded(detail)"><AppIcon :name="detail.added ? 'x' : 'plus'" :size="16" />{{ detail.added ? '从我的连接移除' : '添加到我的连接' }}</button>
          </section>
          <div class="detail-grid">
            <section class="detail-section">
              <h2><AppIcon name="terminal" :size="17" />工具清单 <span>{{ detail.tools.length }}</span></h2>
              <ul v-if="detail.tools.length" class="tools">
                <li v-for="[name, description, writes] in detail.tools" :key="name">
                  <div><code>{{ name }}</code><p>{{ description }}</p></div>
                  <span class="status" :class="{ writes }">{{ writes ? '会修改数据' : '只读' }}</span>
                </li>
              </ul>
              <p v-else class="tools-empty">暂无工具。预览中可查看示例连接器的工具清单。</p>
            </section>
            <aside class="detail-section metadata">
              <h2><AppIcon name="link" :size="17" />系统绑定</h2>
              <dl>
                <dt>业务系统</dt><dd>{{ connectorSystems[detail.system].name }}</dd>
                <dt>接入协议</dt><dd>MCP</dd>
                <dt>维护方</dt><dd>{{ detail.author }}</dd>
                <dt>市场可见性</dt><dd>{{ detail.published ? '同事可发现' : '仅自己可见' }}</dd>
                <template v-if="detail.endpoint"><dt>MCP 地址</dt><dd class="endpoint">{{ detail.endpoint }}</dd></template>
              </dl>
            </aside>
          </div>
        </template>
        <p v-if="standalonePreview" class="preview-note">演示数据 · 新建、添加和发布仅在本次预览中生效</p>
      </div>
    </div>

    <p class="announcement" role="status">{{ notice }}</p>
    <dialog v-if="standalonePreview" ref="createDialog" class="create-dialog" aria-labelledby="create-connector-title">
      <form @submit.prevent="createConnector" @input="formError = ''">
        <header>
          <div class="system-mark"><AppIcon name="plug" :size="22" /></div>
          <div><h2 id="create-connector-title">新建连接器</h2><p>选择业务系统并填写 MCP 连接地址。</p></div>
          <button type="button" class="icon-btn" title="关闭" @click="createDialog.close()"><AppIcon name="x" /></button>
        </header>
        <div class="fields">
          <label>连接器名称<input v-model="form.name" required maxlength="48" placeholder="例如 客户档案" autofocus /></label>
          <label>绑定系统<select v-model="form.system" required><option disabled value="">选择业务系统</option><option v-for="(system, id) in connectorSystems" :key="id" :value="id">{{ system.name }}</option></select></label>
          <label class="wide">MCP 地址<input v-model="form.endpoint" required type="url" maxlength="512" placeholder="https://mcp.example.com/crm" /></label>
          <label class="wide">简介<textarea v-model="form.summary" required maxlength="180" rows="3" placeholder="说明这个连接器可以查询或操作哪些数据" /></label>
        </div>
        <p v-if="formError" class="form-error" role="alert">{{ formError }}</p>
        <footer><button type="button" class="ghost-btn" @click="createDialog.close()">取消</button><button type="submit" class="primary-btn">创建草稿</button></footer>
      </form>
    </dialog>
  </main>
</template>

<style scoped>
.live-content { margin-top: 16px; }
article.connector-card { cursor: default; }
.connectors {
  display: flex;
  flex: 1;
  flex-direction: column;
  min-width: 0;
  background: var(--background);
  container-type: inline-size;
}
.connectors-head {
  display: flex;
  flex: 0 0 var(--head-h);
  align-items: center;
  gap: 9px;
  padding: 0 18px;
  border-bottom: 1px solid var(--border);
  font-size: 14px;
}
.head-title { font-weight: 650; white-space: nowrap; }
.head-icon { color: var(--brand-accent); }
.breadcrumb { display: inline-flex; align-items: center; gap: 6px; color: var(--muted-foreground); min-width: 0; overflow: hidden; white-space: nowrap; }
.preview-label {
  flex: 0 0 auto;
  margin-left: auto;
  border: 1px solid var(--border);
  border-radius: 999px;
  padding: 2px 9px;
  color: var(--muted-foreground);
  font-size: 11px;
}
.viewport { flex: 1; min-height: 0; overflow-y: auto; }
.content { width: min(1240px, 100%); margin: 0 auto; padding: 30px clamp(16px, 4cqw, 48px) 18px; }
.overview {
  position: relative;
  isolation: isolate;
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 20px;
  min-height: 146px;
  padding: 24px 30px;
  overflow: hidden;
  border: 1px solid color-mix(in srgb, var(--brand-accent) 20%, var(--border));
  border-radius: var(--radius-lg);
  background: linear-gradient(105deg, var(--muted) 5%, color-mix(in srgb, var(--brand-accent) 8%, var(--background)) 100%);
}
/* height stays auto → the 400×132 drawing keeps its ratio however the width shrinks. */
.overview-illustration { position: absolute; z-index: -1; top: 50%; right: clamp(132px, 17%, 210px); width: min(400px, 42%); height: auto; translate: 0 -50%; pointer-events: none; }
.overview-copy { min-width: 0; }
.overview-kicker { display: flex; align-items: center; gap: 6px; margin-bottom: 6px; color: var(--brand-accent); font-size: 10px; font-weight: 650; }
.overview h1 { margin: 0; font-size: 25px; font-weight: 680; line-height: 1.3; overflow-wrap: anywhere; }
.overview-copy p, .detail-copy p { margin: 5px 0 0; color: var(--muted-foreground); font-size: 13px; line-height: 1.6; overflow-wrap: anywhere; }
.overview-action { z-index: 1; display: flex; align-items: flex-end; flex-direction: column; gap: 9px; flex: 0 0 auto; }
.overview .primary-btn { min-height: 35px; }
.overview-count { color: var(--muted-foreground); font-size: 11px; }
.overview-count strong { color: var(--foreground); font-size: 13px; font-variant-numeric: tabular-nums; }
.overview-motif { position: absolute; z-index: -1; top: 0; right: 21%; display: flex; align-items: center; gap: 0; height: 100%; opacity: .5; }
.overview-motif span { width: 31px; height: 31px; border: 1px solid color-mix(in srgb, var(--brand-accent) 44%, var(--border)); border-radius: 9px; background: color-mix(in srgb, var(--background) 65%, transparent); }
.overview-motif span:nth-of-type(2) { width: 44px; height: 44px; border-radius: 13px; background: color-mix(in srgb, var(--brand-accent) 12%, var(--background)); }
.overview-motif i { width: 38px; height: 1px; background: color-mix(in srgb, var(--brand-accent) 40%, transparent); }
h1 { margin: 0; font-size: 22px; font-weight: 650; line-height: 1.35; overflow-wrap: anywhere; }
.toolbar { display: flex; align-items: center; justify-content: space-between; flex-wrap: wrap; gap: 12px; margin-top: 24px; padding-bottom: 14px; border-bottom: 1px solid var(--border); }
.collection-switch { display: flex; gap: 3px; padding: 3px; background: var(--secondary); border-radius: var(--radius-md); }
.collection-switch button, .filters button {
  display: flex;
  align-items: center;
  gap: 7px;
  border: 1px solid transparent;
  border-radius: var(--radius-sm);
  background: transparent;
  color: var(--muted-foreground);
  cursor: pointer;
  font: inherit;
  font-size: 13px;
  white-space: nowrap;
}
.collection-switch button { padding: 6px 10px; }
.collection-switch button[aria-pressed="true"] { border-color: var(--border); background: var(--background); color: var(--foreground); font-weight: 600; }
.collection-switch button[aria-pressed="true"] .icon { color: var(--brand-accent); }
.collection-switch button > span { color: var(--muted-foreground); font-size: 11px; font-variant-numeric: tabular-nums; }
.search { display: flex; align-items: center; gap: 8px; width: min(244px, 100%); padding: 0 11px; border: 1px solid var(--border); border-radius: var(--radius-sm); background: var(--background); color: var(--muted-foreground); }
.search:focus-within { border-color: var(--brand-accent); }
.search input { width: 100%; height: 35px; min-width: 0; padding: 0; border: 0; outline: 0; background: transparent; color: var(--foreground); font: inherit; font-size: 13px; }
.filters { display: flex; flex-wrap: wrap; gap: 6px; margin: 15px 0; }
.filters button { padding: 5px 10px; }
.filters button[aria-pressed="true"] { background: color-mix(in srgb, var(--brand-accent) 10%, var(--background)); color: var(--brand-accent); font-weight: 600; }
.filters button:hover, .collection-switch button:hover { color: var(--foreground); }
.card-grid { display: grid; grid-template-columns: repeat(auto-fill, minmax(min(262px, 100%), 1fr)); gap: 14px; align-items: start; }
.connector-card {
  --tone: var(--system-color, var(--brand-accent));
  position: relative;
  display: flex;
  flex-direction: column;
  gap: 11px;
  min-width: 0;
  padding: 18px;
  border: 1px solid var(--border);
  border-radius: 16px;
  background: var(--background);
  color: var(--foreground);
  font: inherit;
  overflow-wrap: anywhere;
  text-align: left;
  box-shadow: 0 3px 12px -7px rgb(24 31 50 / 20%);
  transition: border-color 140ms, box-shadow 140ms, background 140ms;
}
.connector-card:hover { border-color: color-mix(in srgb, var(--tone) 45%, var(--border)); background: color-mix(in srgb, var(--tone) 3%, var(--background)); box-shadow: 0 7px 20px -10px rgb(24 31 50 / 34%); }
.card-top { display: flex; align-items: flex-start; flex-wrap: wrap; gap: 8px 11px; }
.card-heading { flex: 1 1 150px; min-width: 0; }
.system-mark { --tone: var(--system-color, var(--brand-accent)); position: relative; isolation: isolate; overflow: hidden; flex: 0 0 auto; display: grid; place-items: center; width: 46px; height: 46px; border-radius: 14px; background: color-mix(in srgb, var(--tone) 13%, var(--background)); color: var(--tone); }
.system-mark::before, .system-mark::after { content: ''; position: absolute; z-index: -1; border-radius: 50%; }
.system-mark::before { top: -34px; right: -18px; width: 52px; height: 52px; border: 1px solid color-mix(in srgb, var(--tone) 32%, transparent); }
.system-mark::after { inset: auto auto -38px -16px; width: 62px; height: 62px; background: color-mix(in srgb, var(--tone) 11%, transparent); }
.connector-card h2 { margin: 0; font-size: 17px; font-weight: 650; line-height: 1.35; }
.badges { display: flex; flex-wrap: wrap; align-items: center; gap: 5px; margin-top: 6px; }
.badge { display: inline-flex; align-items: baseline; gap: 5px; max-width: 100%; padding: 2px 9px; border: 1px solid color-mix(in srgb, var(--tone) 30%, var(--border)); border-radius: 999px; background: color-mix(in srgb, var(--tone) 11%, var(--background)); color: color-mix(in srgb, var(--tone) 40%, var(--foreground)); font-size: 12px; font-weight: 550; line-height: 1.5; }
.source::before { content: ''; align-self: center; width: 5px; height: 5px; border-radius: 50%; background: currentColor; }
.connector-card p {
  display: -webkit-box;
  -webkit-box-orient: vertical;
  -webkit-line-clamp: 2;
  overflow: hidden;
  overflow-wrap: anywhere;
  margin: 0;
  color: var(--muted-foreground);
  font-size: 13px;
  line-height: 1.6;
}
.card-foot { display: flex; align-items: center; gap: 8px; width: 100%; margin-top: auto; padding-top: 11px; border-top: 1px solid var(--border); color: var(--muted-foreground); font-size: 12px; }
.card-foot > span:first-child { display: inline-flex; align-items: center; gap: 5px; }
.tool-count { margin-left: auto; white-space: nowrap; }
.connector-card:hover .card-arrow { color: var(--tone); }
.status { display: inline-flex; align-items: center; gap: 5px; flex: 0 0 auto; padding: 2px 8px; border-radius: 999px; background: var(--secondary); color: var(--muted-foreground); font-size: 11px; white-space: nowrap; }
.badges .status { margin-left: auto; }
.status > span { width: 5px; height: 5px; border-radius: 50%; background: currentColor; }
.status.positive { background: color-mix(in srgb, var(--success) 10%, var(--background)); color: var(--success); }
.status.writes { background: color-mix(in srgb, var(--warning) 10%, var(--background)); color: var(--warning); }
.empty { display: grid; justify-items: center; gap: 12px; padding: 52px 10px; color: var(--muted-foreground); border: 1px dashed var(--border); border-radius: var(--radius-lg); }
.empty h2 { margin: 0; color: var(--foreground); font-size: 16px; }
.preview-note { margin: 17px 0 0; text-align: center; color: var(--muted-foreground); font-size: 11px; }
.announcement { position: absolute; width: 1px; height: 1px; overflow: hidden; clip-path: inset(50%); }
.back-button { margin-bottom: 14px; }
.back-button .icon { transform: rotate(180deg); }
.detail-hero { display: flex; align-items: center; gap: 16px; padding: 24px; border: 1px solid var(--border); border-radius: var(--radius-lg); background: var(--muted); }
.detail-mark { width: 60px; height: 60px; border-radius: var(--radius-lg); }
.detail-copy { flex: 1; min-width: 0; }
.detail-title { display: flex; gap: 8px; align-items: center; flex-wrap: wrap; }
.detail-title h1:focus { outline: none; }
.detail-grid { display: grid; grid-template-columns: minmax(0, 1.7fr) minmax(0, 1fr); align-items: start; gap: 14px; margin-top: 15px; }
.detail-section { border: 1px solid var(--border); border-radius: var(--radius-lg); padding: 18px; }
.detail-section h2 { display: flex; align-items: center; gap: 8px; margin: 0; font-size: 15px; }
.detail-section h2 .icon, .detail-section h2 span { color: var(--muted-foreground); }
.detail-section h2 span { font-size: 12px; font-weight: 400; }
.tools { list-style: none; padding: 0; margin: 10px 0 0; }
.tools li { display: flex; align-items: flex-start; justify-content: space-between; gap: 10px; padding: 12px 0; border-bottom: 1px solid var(--border); }
.tools li:last-child { border-bottom: 0; padding-bottom: 0; }
.tools code, .endpoint { font-family: var(--font-mono); overflow-wrap: anywhere; }
.tools li p, .tools-empty { margin: 4px 0 0; color: var(--muted-foreground); font-size: 13px; }
.tools-empty { margin-top: 13px; }
.metadata dl { display: grid; grid-template-columns: auto minmax(0, 1fr); gap: 12px; margin: 16px 0 0; font-size: 13px; }
.metadata dt { color: var(--muted-foreground); }
.metadata dd { margin: 0; text-align: right; }
.create-dialog {
  width: min(510px, calc(100% - 28px));
  padding: 0;
  border: 1px solid var(--border);
  border-radius: var(--radius-lg);
  background: var(--background);
  color: var(--foreground);
  box-shadow: 0 20px 64px #0003;
}
.create-dialog::backdrop { background: #0006; }
.create-dialog form { padding: 20px; }
.create-dialog header { display: flex; align-items: center; gap: 12px; margin-bottom: 20px; }
.create-dialog header button { margin-left: auto; }
.create-dialog h2 { margin: 0; font-size: 18px; }
.create-dialog header p { margin: 4px 0 0; color: var(--muted-foreground); font-size: 13px; }
.fields { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 12px; }
.fields label { display: grid; gap: 5px; font-size: 13px; }
.fields .wide { grid-column: 1 / -1; }
.fields :is(input, select, textarea) { width: 100%; padding: 8px; border: 1px solid var(--border); border-radius: var(--radius-sm); background: var(--muted); color: var(--foreground); font: inherit; }
.fields textarea { resize: vertical; }
.form-error { margin: 10px 0 0; color: var(--destructive); font-size: 13px; }
.create-dialog footer { display: flex; justify-content: flex-end; gap: 6px; margin-top: 15px; }
@container (min-width: 560px) {
  /* 多列时统一简介高度，页脚才对得齐；单列就让它自然高。 */
  .connector-card p { min-height: 3.2em; }
}
@container (max-width: 1120px) {
  .overview-illustration { right: 180px; width: 28%; }
}
@container (max-width: 780px) {
  .overview-copy { max-width: 62%; }
  .overview-illustration { right: 150px; width: 26%; }
}
@container (max-width: 590px) {
  .content { padding-top: 16px; }
  .overview { min-height: 124px; padding: 16px; gap: 10px; }
  .overview h1 { font-size: 21px; }
  .overview-copy p { max-width: 230px; font-size: 12px; }
  .overview-action { gap: 7px; }
  .overview .primary-btn { padding: 6px 9px; font-size: 12px; }
  .overview-count { font-size: 10px; }
  .overview-motif { right: 4%; opacity: .25; }
  .overview-illustration { right: 140px; width: 26%; opacity: .85; }
  .network { display: none; }
  .detail-hero { flex-wrap: wrap; padding: 16px; }
  .detail-grid { grid-template-columns: 1fr; }
  .metadata { grid-row: 1; }
}
@media (prefers-reduced-motion: reduce) {
  .connector-card { transition: none; }
}
</style>
