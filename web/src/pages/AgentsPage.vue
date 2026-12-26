<script setup>
import { computed, onMounted, onUnmounted, ref } from 'vue'
import { api } from '@/lib/api.js'
import { askConfirm } from '@/lib/dialog.js'
import { copyToClipboard } from '@/lib/debug-bundle.js'
import { embedUrl } from '@/lib/route.js'
import AppIcon from '@/components/AppIcon.vue'
import CreateAgentDialog from '@/components/CreateAgentDialog.vue'
import ResourceMigration from '@/components/ResourceMigration.vue'
import UserIdentity from '@/components/UserIdentity.vue'
import AgentPanel from '@/modules/panels/components/AgentPanel.vue'
import { refreshAgents, state, switchAgent } from '@/stores/app.js'

const mine = ref(false)
const editing = ref('')
const createDialog = ref(null)
// 空 ID 对应运行时已有的通用智能体，不是个人列表里的记录。
function resourceGroups(resources) {
  return [
    ['连接器', resources.connectors],
    ['技能', resources.skills],
    ['知识库', resources.knowledgeBaseIds.map(id => 'ID: ' + id)],
  ]
}
onMounted(() => { if (state.booted) refreshAgents() })
const busy = ref(false)
const note = ref('')
let active = true
onUnmounted(() => { active = false })
const publications = computed(() => new Map(state.marketAgents.filter(a => a.isMine && a.id).map(a => [a.sourceAgentId, a])))

/**
 * 卡片上的「更多操作」菜单。一次只开一个：开着的那张卡用 id 记。
 */
const menuFor = ref('')
const copiedFor = ref('')

function toggleMenu(agentId) {
  menuFor.value = menuFor.value === agentId ? '' : agentId
}

/**
 * 复制市场智能体的内嵌地址。
 *
 * 用的是**市场 ID**：它指向已发布的那一版，别人打开就能用同一个角色。
 * 私有 ID 的地址只有作者本人可用（编辑面板里已有那个按钮）。
 */
async function copyEmbedUrl(agent) {
  if (!await copyToClipboard(embedUrl(agent.id))) {
    note.value = '复制失败，请手动复制地址栏里的链接'
    return
  }
  copiedFor.value = agent.id
  setTimeout(() => { if (copiedFor.value === agent.id) copiedFor.value = '' }, 1500)
}

/** 点菜单外面就收起 */
function onDocumentClick(event) {
  if (!event.target.closest?.('.card-menu')) menuFor.value = ''
}
onMounted(() => document.addEventListener('click', onDocumentClick))
onUnmounted(() => document.removeEventListener('click', onDocumentClick))

function publicWelcome(design) {
  if (!design) return ''
  return [
    '以下欢迎内容和实际提问将向市场用户公开，请确认没有敏感信息。',
    design.avatar?.type === 'image' && '上传的头像缩略图也会向市场用户公开。',
    design.avatar?.type === 'initial' && '头像使用欢迎标题的首字。',
    design.title, design.subtitle,
    ...design.cards.flatMap((card, i) => [
      `${i + 1}. ${card.label}`, card.description, `实际提问「${card.prompt}」`,
    ]),
  ].filter(Boolean).join('\n')
}

async function changePublication(agent, remove = false) {
  if (busy.value || state.agentMarketStatus !== 'ready') return
  const user = state.user
  const version = agent.currentVersion
  const title = remove ? '下架智能体' : '发布智能体'
  const message = remove ? `从市场移除「${agent.name}」？` : [
    `公开版本：v${version}`, `名称：${agent.name}`, `作者：${agent.authorIdentity?.displayName || '未知用户'}`,
    `描述：${agent.description || '—'}`, `领域：${agent.domain || '—'}`,
    `专长标签：${agent.tags?.join('、') || '—'}`, `示例：${agent.taskExample || '—'}`,
    '其他用户将能使用此版本。市场卡片不会显示私有指令和配置资源。',
  ].join('\n')
  busy.value = true
  note.value = ''
  let attempted = false
  try {
    let content = message
    if (!remove) {
      const { agent: snapshot } = await api.getAgent(agent.id, version)
      if (!active || user !== state.user) return
      if (snapshot?.id !== agent.id || snapshot.version !== version || snapshot.currentVersion !== version) {
        throw new Error('草稿版本已变更，请刷新后重试')
      }
      const welcome = publicWelcome(snapshot.welcomeDesign)
      if (welcome) content += '\n\n' + welcome
    }
    if (!await askConfirm({ title, message: content, confirmText: remove ? '确认下架' : '确认发布', danger: remove }) || !active || user !== state.user) return
    attempted = true
    if (remove) await api.unpublishAgent(agent.id)
    else await api.publishAgent(agent.id, version)
  } catch (error) {
    if (active && user === state.user) note.value = `${title}失败：${error.message}`
  } finally {
    if (attempted && active && user === state.user) await refreshAgents()
    busy.value = false
  }
}

</script>

<template>
  <main class="agents-page">
    <header>
      <button v-if="state.sidebarCollapsed" class="icon-btn" title="展开会话列表" @click="state.sidebarCollapsed = false"><AppIcon name="panel-open" :size="17" /></button>
      <AppIcon name="sparkle" :size="16" />智能体应用
    </header>
    <div class="viewport"><div class="content">
      <AgentPanel v-if="editing" :agent-id="editing" @done="editing = ''" />
      <template v-else>
        <section class="overview"><h1>智能体应用</h1><p>浏览平台预置和用户发布的智能体，或创建、编辑并发布自己的智能体。</p></section>
        <div class="toolbar">
          <div class="switch" role="group" aria-label="智能体目录">
            <button :aria-pressed="!mine" @click="mine = false"><AppIcon name="store" :size="16" />智能体市场</button>
            <button :aria-pressed="mine" @click="mine = true"><AppIcon name="sparkle" :size="16" />我的智能体</button>
          </div>
          <div v-if="mine" class="actions">
            <ResourceMigration kind="agent" :resources="state.agents" />
            <button class="primary-btn" @click="createDialog.open()">新建智能体应用</button>
          </div>
        </div>
        <p v-if="state.agentMarketStatus === 'unavailable'" class="market-status" role="status">
          <span>智能体市场暂不可用。</span>
          <button type="button" class="ghost-btn" @click="refreshAgents">重试</button>
        </p>
        <p v-if="note" role="alert">{{ note }}</p>
        <p v-if="!mine && ['idle','loading'].includes(state.agentMarketStatus)" role="status">正在加载智能体市场…</p>
        <p v-if="!mine && state.agentMarketStatus === 'ready' && !state.marketAgents.length">暂无已发布的智能体。</p>
        <p v-if="mine && !state.agents.length">还没有自己的智能体。</p>
        <div class="cards">
          <article v-for="agent in mine ? state.agents : state.marketAgents" :key="agent.id" :class="{ personal: mine }">
            <div v-if="!mine && (agent.featured || agent.hot || agent.isNew || agent.isMine)" class="market-badges" aria-label="市场标记">
              <span v-if="agent.hot" class="badge hot">Hot</span><span v-if="agent.featured" class="badge featured">精选</span>
              <span v-if="agent.isNew" class="badge new">新上</span><span v-if="agent.isMine" class="badge own">我的</span>
            </div>
            <div class="card-title">
              <span class="mark" aria-hidden="true"><span v-if="mine">{{ Array.from(agent.name)[0] }}</span><AppIcon v-else name="sparkle" :size="23" filled /></span>
              <div><h2>{{ agent.name }}</h2><div class="badges"><span class="badge source">{{ mine ? '个人智能体' : agent.id ? '市场智能体' : '平台预置' }}</span><span v-if="agent.domain" class="badge domain">{{ agent.domain }}</span></div></div>
            </div>
            <ul v-if="agent.tags?.length" class="tags" aria-label="专长标签"><li v-for="(tag, i) in agent.tags" :key="i" class="badge skill">{{ tag }}</li></ul>
            <p v-if="agent.description" class="summary">{{ agent.description }}</p>
            <div v-if="agent.taskExample" class="example"><small>可以这样问</small><p>{{ agent.taskExample }}</p></div>
            <dl v-if="mine && agent.resources" class="resources" aria-label="配置资源">
              <div v-for="[label, items] in resourceGroups(agent.resources)" :key="label">
                <dt>{{ label }}</dt><dd>
                  <span v-if="items == null" class="none">目录暂不可用</span>
                  <span v-else-if="!items.length" class="none">{{ label === '知识库' ? '未配置' : '无可见配置' }}</span>
                  <span v-for="(item, i) in items?.slice(0, 3)" :key="i" class="resource-tag">{{ item }}</span>
              <details v-if="items?.length > 3">
                <summary><AppIcon name="chevron-right" :size="11" class="details-caret" />更多 {{ items.length - 3 }} 项</summary>
                <span v-for="(item, i) in items.slice(3)" :key="i" class="resource-tag">{{ item }}</span>
              </details>
                </dd>
              </div>
            </dl>
            <small v-else-if="!mine && !agent.id">配置资源：随平台默认配置，无固定清单</small>
            <div v-if="mine && state.agentMarketStatus === 'ready'" class="badges">
              <span v-if="publications.has(agent.id)">市场版本 v{{ publications.get(agent.id).currentVersion }}</span>
              <button v-if="publications.get(agent.id)?.currentVersion !== agent.currentVersion" class="ghost-btn" :disabled="busy" @click="changePublication(agent)">{{ publications.has(agent.id) ? '更新发布版本' : '发布到市场' }}</button>
              <button v-if="publications.has(agent.id)" class="ghost-btn" :disabled="busy" @click="changePublication(agent, true)">下架</button>
            </div>
            <footer>
              <div class="meta">
                <span>作者 · <UserIdentity :user="agent.authorIdentity" fallback="未知用户" small /></span>
                <span>{{ agent.usageCount == null ? '使用统计暂不可用' : '你已使用 ' + agent.usageCount + ' 次' }}<template v-if="(mine ? state.usageHistoryPartial : state.marketUsageHistoryPartial) && agent.usageCount != null">（不含未归属历史）</template></span>
                <span v-if="agent.currentVersion" :aria-label="`版本 ${agent.currentVersion}`">v{{ agent.currentVersion }}</span>
              </div>
              <button v-if="mine" class="ghost-btn" @click="editing = agent.id">编辑</button>
              <div v-if="!mine && agent.id" class="card-menu">
                <button type="button" class="ghost-btn" :aria-expanded="menuFor === agent.id" @click="toggleMenu(agent.id)">更多操作</button>
                <div v-if="menuFor === agent.id" class="menu-popover">
                  <button type="button" @click="copyEmbedUrl(agent)">{{ copiedFor === agent.id ? '已复制' : '复制内嵌地址' }}</button>
                </div>
              </div>
              <button class="chat-action" :disabled="Boolean(state.live)" @click="switchAgent(agent.id)">开始对话<AppIcon name="chevron-right" :size="14" /></button>
            </footer>
          </article>
        </div>
        <CreateAgentDialog ref="createDialog" />
      </template>
    </div></div>
  </main>
</template>

<style scoped>
.agents-page { flex: 1; min-width: 0; display: flex; flex-direction: column; background: var(--background); }
header, .toolbar, .switch, .switch button { display: flex; align-items: center; gap: 8px; }
.actions { display: flex; align-items: center; flex-wrap: wrap; gap: 8px; }
header { flex: 0 0 var(--head-h); padding: 0 18px; border-bottom: 1px solid var(--border); font-weight: 650; }
.viewport { flex: 1; min-height: 0; overflow-y: auto; }
.content { max-width: 1240px; margin: auto; padding: 30px clamp(16px, 4vw, 48px); }
.overview { padding: 4px 0 0; }
h1, h2 { margin: 0; } h1 { font-size: clamp(24px, 3vw, 32px); letter-spacing: -.04em; }
.overview p { margin: 5px 0 0; color: var(--muted-foreground); }
.toolbar { justify-content: space-between; flex-wrap: wrap; margin: 24px 0 16px; }
.switch { gap: 3px; padding: 3px; border-radius: var(--radius-md); background: var(--secondary); }
.switch button { padding: 6px 10px; border: 1px solid transparent; border-radius: var(--radius-sm); background: transparent; color: var(--muted-foreground); }
.switch button[aria-pressed=true] { color: var(--foreground); background: var(--background); border-color: var(--border); }
.cards { display: grid; grid-template-columns: repeat(auto-fill, minmax(min(320px, 100%), 1fr)); gap: 16px; }
article { position: relative; --tone: #6272ad; display: flex; flex-direction: column; gap: 14px; min-width: 0; padding: 20px; overflow-wrap: anywhere; border-radius: 16px; border: 1px solid var(--border); background: var(--background); box-shadow: 0 3px 12px -7px rgb(24 31 50 / 20%); }
article.personal { --tone: #487b77; }
.card-title, footer, .meta, .chat-action { display: flex; align-items: center; gap: 8px; }
.card-title { gap: 12px; } .card-title > div { min-width: 0; }
h2 { font-size: 18px; line-height: 1.35; font-weight: 650; }
.mark { position: relative; isolation: isolate; overflow: hidden; display: grid; place-items: center; flex: 0 0 46px; height: 46px; border-radius: 14px; background: var(--tone); color: white; font-size: 19px; font-weight: 600; }
.mark::before, .mark::after { content: ''; position: absolute; z-index: -1; border: 1px solid rgb(255 255 255 / 38%); border-radius: 50%; width: 55px; height: 55px; top: -36px; right: -20px; }
.mark::after { inset: auto auto -40px -18px; width: 66px; height: 66px; background: rgb(255 255 255 / 10%); }
small, .meta { color: var(--muted-foreground); font-size: 12px; }
.summary { margin: 0; color: var(--foreground); font-size: 14px; line-height: 1.6; }
.badges, .tags { display: flex; flex-wrap: wrap; align-items: center; gap: 5px; }
.badges { margin-top: 6px; } .tags { margin: 0; padding: 0; list-style: none; }
.badge { --tint: var(--brand-accent); display: inline-flex; align-items: baseline; gap: 5px; padding: 2px 9px; border: 1px solid color-mix(in srgb, var(--tint) 30%, var(--border)); border-radius: 999px; background: color-mix(in srgb, var(--tint) 11%, var(--background)); color: color-mix(in srgb, var(--tint) 40%, var(--foreground)); font-size: 12px; line-height: 1.5; font-weight: 550; max-width: 100%; }
.market-badges { display: flex; justify-content: flex-end; flex-wrap: wrap; gap: 5px; }
.market-badges .hot { --tint: #c44e3a; } .market-badges .featured { --tint: #ac761c; }
.market-badges .new { --tint: #238468; } .market-badges .own { --tint: #7857ae; }
.source::before { content: ''; align-self: center; width: 5px; height: 5px; border-radius: 50%; background: currentColor; }
.personal .source { --tint: #16977f; } .domain { --tint: #bc8031; }
.skill { --tint: #687cb2; border-radius: 6px; }
.example { padding: 12px 14px; border-radius: 10px; background: color-mix(in srgb, var(--tone) 8%, var(--background)); }
.example small { display: block; font-weight: 600; }
.example p { margin: 4px 0 0; color: var(--foreground); font-size: 13px; line-height: 1.65; }
.resources { display: grid; gap: 7px; margin: 0; }
.resources > div { display: grid; grid-template-columns: 3.5em minmax(0,1fr); gap: 7px; align-items: baseline; }
.resources dt, .none { color: var(--muted-foreground); font-size: 12px; }
.resources dd { display: flex; flex-wrap: wrap; align-items: baseline; gap: 4px 7px; margin: 0; }
.resource-tag { display: inline-block; padding: 2px 7px; border: 1px solid var(--border); border-radius: 5px; background: var(--muted); font-size: 12px; max-width: 100%; }
.resources details { min-width: 0; font-size: 12px; } .resources summary { display: inline-flex; align-items: center; gap: 3px; list-style: none; cursor: pointer; color: var(--brand-accent); } .resources summary::-webkit-details-marker { display: none; } .resources details[open] .details-caret { transform: rotate(90deg); } .resources details .resource-tag { margin: 4px 4px 0 0; }
footer { margin-top: auto; padding-top: 10px; border-top: 1px solid var(--border); }
.meta { flex: 1; min-width: 0; flex-wrap: wrap; gap: 2px 8px; }
footer button { flex: none; }
.market-status { display: flex; align-items: center; flex-wrap: wrap; gap: 8px; margin: 10px 0; }
.market-status .ghost-btn { padding: 4px 9px; }
.card-menu { position: relative; flex: none; }
.menu-popover { position: absolute; z-index: 20; right: 0; bottom: calc(100% + 6px); display: grid; min-width: 150px; padding: 4px; border: 1px solid var(--border); border-radius: 10px; background: var(--background); box-shadow: 0 10px 28px -14px rgb(24 31 50 / 45%); }
.menu-popover button { display: block; width: 100%; padding: 7px 9px; border: 0; border-radius: 7px; background: transparent; color: var(--foreground); font-size: 13px; text-align: left; }
.menu-popover button:hover { background: var(--secondary); }
.chat-action { border: 0; border-radius: 8px; padding: 7px 10px; background: var(--secondary); color: var(--foreground); font-size: 13px; font-weight: 600; }
.chat-action:hover:not(:disabled) { background: color-mix(in srgb, var(--tone) 18%, var(--background)); }
@media (max-width: 520px) { .content { padding: 16px 12px; } article { padding: 16px; } }
</style>
