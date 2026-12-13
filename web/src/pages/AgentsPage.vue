<script setup>
import { ref } from 'vue'
import AppIcon from '@/components/AppIcon.vue'
import CreateAgentDialog from '@/components/CreateAgentDialog.vue'
import AgentPanel from '@/modules/panels/components/AgentPanel.vue'
import { state, switchAgent } from '@/stores/app.js'

const mine = ref(false)
const editing = ref('')
const createDialog = ref(null)
// 空 ID 对应运行时已有的通用智能体，不是个人列表里的记录。
const presets = [{ id: '', name: '通用智能体', description: '使用平台默认配置开启对话。' }]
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
        <section class="overview"><h1>智能体应用</h1><p>浏览平台预置智能体，或创建和管理自己的智能体。</p></section>
        <div class="toolbar">
          <div class="switch" role="group" aria-label="智能体目录">
            <button :aria-pressed="!mine" @click="mine = false"><AppIcon name="store" :size="16" />智能体市场</button>
            <button :aria-pressed="mine" @click="mine = true"><AppIcon name="sparkle" :size="16" />我的智能体</button>
          </div>
          <button v-if="mine" class="primary-btn" @click="createDialog.open()">新建智能体应用</button>
        </div>
        <p v-if="mine && !state.agents.length">还没有自己的智能体。</p>
        <div class="cards">
          <article v-for="agent in mine ? state.agents : presets" :key="agent.id">
            <h2>{{ agent.name }}</h2><p>{{ agent.description || '暂无描述' }}</p>
            <button class="ghost-btn" :disabled="Boolean(state.live)" @click="switchAgent(agent.id)">开始对话</button>
            <button v-if="mine" class="ghost-btn" @click="editing = agent.id">编辑</button>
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
header { flex: 0 0 var(--head-h); padding: 0 18px; border-bottom: 1px solid var(--border); font-weight: 650; }
.viewport { flex: 1; min-height: 0; overflow-y: auto; }
.content { max-width: 1240px; margin: auto; padding: 30px clamp(16px, 4vw, 48px); }
.overview, article { border: 1px solid var(--border); border-radius: var(--radius-lg); padding: 24px; overflow-wrap: anywhere; }
.overview { background: linear-gradient(105deg, var(--muted), color-mix(in srgb, var(--brand-accent) 8%, var(--background))); }
h1, h2 { margin: 0; } h2 { font-size: 17px; } p { color: var(--muted-foreground); }
.toolbar { justify-content: space-between; flex-wrap: wrap; margin: 24px 0 16px; }
.switch { gap: 3px; padding: 3px; border-radius: var(--radius-md); background: var(--secondary); }
.switch button { padding: 6px 10px; border: 1px solid transparent; border-radius: var(--radius-sm); background: transparent; color: var(--muted-foreground); }
.switch button[aria-pressed=true] { color: var(--foreground); background: var(--background); border-color: var(--border); }
.cards { display: grid; grid-template-columns: repeat(auto-fill, minmax(min(250px, 100%), 1fr)); gap: 14px; }
</style>
