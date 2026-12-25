<script setup>
import SessionObservability from '@/components/SessionObservability.vue'
import { computed, nextTick, ref, watch } from 'vue'

import AppIcon from '@/components/AppIcon.vue'
import WelcomeHero from '@/components/WelcomeHero.vue'
import { chatWelcomeDesign } from '@/lib/chat-welcome.js'
import AssistantMessage from '@/modules/chat/components/AssistantMessage.vue'
import AskQuestionPanel from '@/modules/ask/AskQuestionPanel.vue'
import ChatComposer from '@/modules/chat/components/ChatComposer.vue'
import FilePreview from '@/modules/chat/components/FilePreview.vue'
import UserMessage from '@/modules/chat/components/UserMessage.vue'
import { buildDebugBundle, copyToClipboard } from '@/lib/debug-bundle.js'
import { getRecentEvents, getStreamTrace } from '@/lib/api.js'
import {
  clearActiveSession, compactCurrentSession, currentAgent, currentSession, hideBanner, loadAgent, saveDraft, setModel, state, threadTitle, togglePanel,
} from '@/stores/app.js'
import { askConfirm } from '@/lib/dialog.js'
import { targetUnavailable } from '@/stores/chat.js'
import { formatTokens } from '@/lib/format.js'

const scroller = ref(null)
const previewFile = ref(null)
const copiedDebug = ref(false)
const showScrollBottom = ref(false)

const turns = computed(() => (state.live ? [...state.turns, state.live] : state.turns))

/**
 * 待回答的提问：**贴在输入框正上方**的那一条。
 *
 * 取最近一个**仍在 pending** 的提问块。模型一次只等一个答案，但刷新/重连后
 * 可能留下一条已提交/已跳过的提问块盖住更早还没答的——已处理的不该挡路，
 * 继续往前找还在 pending 的。
 *
 * 运行中（state.live）不展示：那一轮还在跑，提问条只是模型刚问出来、
 * 还没等用户答 —— 让它跟转圈动画抢位置只会让人以为卡住了。
 */
const pendingAsk = computed(() => {
  if (state.live) return null
  for (let i = state.turns.length - 1; i >= 0; i -= 1) {
    const blocks = state.turns[i]?.blocks || []
    for (let j = blocks.length - 1; j >= 0; j -= 1) {
      const block = blocks[j]
      if (block?.type === 'ask' && block.status === 'pending') return block
    }
  }
  return null
})

// 超窗卡回滚会在头部补轮次；历史不一定有 runId，按轮对象保留组件和草稿。
const turnKeys = new WeakMap()
function turnKey(turn) {
  if (!turnKeys.has(turn)) turnKeys.set(turn, Symbol())
  return turnKeys.get(turn)
}

const starter = ref(null)
// Only an unsent conversation uses the selected head. Existing sessions are version-pinned.
const newEmpty = computed(() => state.pendingNew && !state.loadingSession && !turns.value.length)
const design = computed(() => chatWelcomeDesign(state, starter.value, newEmpty.value))
watch([newEmpty, () => state.activeKey, () => state.agentId, () => currentAgent()?.currentVersion],
  async ([empty, , id, version], _, onCleanup) => {
    starter.value = null
    if (!empty) return
    if (id.startsWith('market_')) {
      const card = currentAgent()
      starter.value = card && { welcomeDesign: card.welcomeDesign, welcomeWords: card.name, starterPrompts: card.taskExample ? [card.taskExample] : [] }
      return
    }
    if (!id || !version) return
    let active = true
    onCleanup(() => { active = false })
    const record = await loadAgent(id, version)
    if (active) starter.value = record
  }, { immediate: true })

const HERO_SAMPLES = [
  { icon: 'book', title: '总结最近会议', prompt: '帮我总结本周的会议纪要，按项目分组列出结论和待办。' },
  { icon: 'file', title: '梳理今天的邮件', prompt: '帮我梳理一下今天的邮件，哪些需要我处理？' },
  { icon: 'terminal', title: '跑个命令看看', prompt: '在沙盒里执行 `uname -a` 和 `python3 -V`，把结果告诉我。' },
]

/* ═══════════════ 滚动跟随 ═══════════════ */

/** 只有用户本来就贴着底部时才自动跟随，否则不打断他往上翻历史 */
function pinnedToBottom() {
  const node = scroller.value
  if (!node) return true
  return node.scrollHeight - node.scrollTop - node.clientHeight < 80
}

function updateScrollButton() {
  const node = scroller.value
  if (!node || !turns.value.length) {
    showScrollBottom.value = false
    return
  }
  const distance = node.scrollHeight - node.scrollTop - node.clientHeight
  showScrollBottom.value = distance > 180
}

function scrollToBottom(smooth = false) {
  const node = scroller.value
  if (!node) return
  if (smooth && typeof node.scrollTo === 'function') {
    node.scrollTo({ top: node.scrollHeight, behavior: 'smooth' })
  } else {
    node.scrollTop = node.scrollHeight
  }
  showScrollBottom.value = false
}

/**
 * 流式期间内容一直在长。这里在 DOM 更新**之前**记下"当时是不是贴着底"，
 * 更新之后再决定要不要跟 —— 顺序反了的话，新内容一进来高度就变了，
 * 任何时候量出来都像是"用户已经不在底部了"，于是永远不跟随。
 */
watch(
  () => [turns.value.length, state.live?.blocks.length, JSON.stringify(state.live?.blocks.map((b) => b.text?.length ?? b.status))],
  () => {
    const pinned = pinnedToBottom()
    nextTick(() => {
      if (pinned) scrollToBottom()
      else updateScrollButton()
    })
  },
)
// 换会话就直接落到底：那是"回到上次聊到哪儿"的位置
watch(() => state.activeKey, () => nextTick(() => scrollToBottom()))
watch(() => state.loadingSession, (loading) => { if (!loading) nextTick(() => scrollToBottom()) })

/* ═══════════════ 顶栏动作 ═══════════════ */

/**
 * 攒一份调试信息并复制走。
 *
 * 内容与"里面绝不放什么"见 debug-bundle.js 开头。这里只管三件事：
 * 把界面上的状态交出去、复制、以及**复制不了时别让按钮哑掉**。
 */
async function copyDebug() {
  const text = buildDebugBundle({
    health: state.health,
    turns: state.turns,
    live: state.live,
    events: getRecentEvents(),
    // 每帧的到达时刻。"卡顿"类反馈只有靠它才能分开"上游在憋"和"帧到了没画出来"
    streamTrace: getStreamTrace(),
    sessionKey: state.activeKey,
    modelId: state.modelId,
    skills: state.skills,
    skillsUsable: state.skillsUsable,
  })

  if (await copyToClipboard(text)) {
    copiedDebug.value = true
    setTimeout(() => { copiedDebug.value = false }, 2000)
    return
  }

  // http 下 navigator.clipboard 不存在，execCommand 也可能被策略挡掉 ——
  // 摊开让人手动复制，总好过点了没反应。
  state.debugText = text
  state.debugNote = '浏览器不让脚本写剪贴板（http 页面常见）。全选下面的内容手动复制：'
  state.panel = 'debug'
}

async function onClear() {
  const ok = await askConfirm({
    title: '清空会话',
    message: '当前会话的全部历史都会被删掉，此操作不可恢复。',
    confirmText: '清空',
    danger: true,
  })
  if (ok) await clearActiveSession()
}

function usePrompt(prompt) {
  state.draft = prompt
  saveDraft()
}
</script>

<template>
  <main class="thread" :class="{ 'is-embed': state.embed }">
    <header v-if="!state.embed" class="thread-head">
      <button
        v-if="state.sidebarCollapsed"
        type="button"
        class="icon-btn"
        title="展开会话列表"
        @click="state.sidebarCollapsed = false"
      >
        <AppIcon name="panel-open" :size="17" />
      </button>

      <h1 class="thread-title">{{ threadTitle() }}</h1>
      <SessionObservability v-if="state.activeKey" :key="state.activeKey" :session-key="state.activeKey" />

      <div class="thread-actions">
        <!--
          有作品才出现这个按钮。作品是"这次对话产出了东西"的信号，
          常驻一个永远是 0 的入口只会让人以为功能坏了。
        -->
        <button
          v-if="state.features.artifacts && state.artifacts.length"
          type="button"
          class="ghost-btn"
          :class="{ on: state.panel === 'artifact' }"
          title="本次对话产出的作品"
          @click="togglePanel('artifact')"
        >
          <AppIcon name="app-window" :size="14" />
          作品 {{ state.artifacts.length }}
        </button>

        <div v-if="state.models.length" class="select-wrap">
          <select :value="state.modelId" title="选择模型" @change="setModel($event.target.value)">
            <option v-if="!state.modelId" value="" disabled>请重新选择模型</option>
            <!--
              有管理员起的名字就显示名字（LLM_MODE=db 那条路上才有），否则显示模型 id。
              `title` 里始终是 id：换模型排查问题时要报的是 id，不是"生产 Claude"。
            -->
            <option v-for="model in state.models" :key="model.id" :value="model.id" :title="model.id">
              {{ model.name || model.id }}
            </option>
          </select>
          <AppIcon name="chevron-down" :size="13" class="select-caret" />
        </div>

        <button
          v-if="currentSession()"
          type="button"
          class="ghost-btn"
          :disabled="state.live || state.compacting || state.loadingSession"
          :title="state.compacting ? '正在压缩上下文…' : '将较早的对话折叠成摘要，释放上下文空间'"
          @click="compactCurrentSession"
        >
          <AppIcon :name="state.compacting ? 'refresh' : 'shrink'" :size="14" />
          {{ state.compacting ? '正在压缩' : '压缩上下文' }}
        </button>

        <button
          type="button"
          class="ghost-btn"
          title="复制本次会话的调试信息（环境、对话、工具调用、失败请求），用于排查问题。不含任何凭据"
          @click="copyDebug"
        >
          <AppIcon :name="copiedDebug ? 'check' : 'copy'" :size="14" />
          {{ copiedDebug ? '已复制' : '调试信息' }}
        </button>

        <button
          type="button"
          class="ghost-btn"
          :disabled="!currentSession()"
          title="删除当前会话的全部历史"
          @click="onClear"
        >
          <AppIcon name="trash" :size="14" />清空
        </button>
      </div>
    </header>

    <div v-if="state.banner" class="banner">
      <AppIcon name="alert" :size="15" />
      <span>{{ state.banner }}</span>
      <button type="button" class="chip-x" title="关闭" @click="hideBanner">
        <AppIcon name="x" :size="13" />
      </button>
    </div>

    <div ref="scroller" class="messages" @scroll.passive="updateScrollButton">
      <div v-if="state.loadingSession" class="loading-hint">
        <span class="spinner" />正在载入这条会话…
      </div>

      <div v-else-if="!turns.length && design" class="hero">
        <WelcomeHero :design="design" @prompt="usePrompt" />
      </div>

      <div v-else-if="!turns.length" class="hero">
        <div class="hero-logo"><AppIcon name="sparkle" :size="26" filled /></div>
        <h2>{{ starter?.welcomeWords || '有什么可以帮你？' }}</h2>
        <p>会话、技能与沙盒执行都在服务端，换台设备打开还是这些对话。</p>
        <div v-if="starter?.starterPrompts?.length" class="hero-grid">
          <button v-for="(prompt, i) in starter.starterPrompts" :key="i" type="button" class="hero-card" @click="usePrompt(prompt)">{{ prompt }}</button>
        </div>
        <div v-else class="hero-grid">
          <button
            v-for="sample in HERO_SAMPLES"
            :key="sample.title"
            type="button"
            class="hero-card"
            @click="usePrompt(sample.prompt)"
          >
            <span class="hero-card-head">
              <span class="hero-card-icon" aria-hidden="true"><AppIcon :name="sample.icon" :size="14" /></span>
              {{ sample.title }}
            </span>
            <span class="hero-card-body">{{ sample.prompt }}</span>
          </button>
        </div>
      </div>

      <div v-else class="messages-inner">
        <template v-for="turn in turns" :key="turnKey(turn)">
          <UserMessage
            v-if="turn.role === 'user'"
            :turn="turn"
            @preview="state.lightbox = $event"
            @open-file="previewFile = $event"
          />
          <!--
            压缩分隔线。上面那些对话**还在**（历史是完整的），换掉的是模型从这里
            往后看到的东西：更早的部分它只剩一段摘要。这条线是屏幕上唯一说得清
            "为什么模型对上面聊过的事记不清了"的地方。
          -->
          <div v-else-if="turn.role === 'compaction'" class="compaction-mark">
            <span class="compaction-line" aria-hidden="true" />
            <span class="compaction-text">
              <AppIcon name="alert" :size="12" />
              上下文已在此压缩<template v-if="turn.tokensBefore">（压缩前约 {{ formatTokens(turn.tokensBefore) }} tokens）</template>
              —— 以上对话模型只保留了摘要
            </span>
            <span class="compaction-line" aria-hidden="true" />
          </div>
          <AssistantMessage v-else :turn="turn" @preview="state.lightbox = $event" />
        </template>
      </div>
    </div>

    <div class="thread-dock">
      <button
        v-if="showScrollBottom"
        type="button"
        class="scroll-bottom-btn"
        title="回到底部"
        @click="scrollToBottom(true)"
      >
        <AppIcon name="chevron-down" :size="14" />
        回到底部
      </button>

      <div v-if="targetUnavailable()" class="banner" role="alert">
        {{ targetUnavailable() }}
      </div>
      <!--
        提问条贴在输入框**正上方**：提问的语义是「我现在卡住了，你选一个」，
        它是下一步的入口，放在这儿用户答完直接继续说话，视线不用来回跳。
        提问条与输入框**同时存在**（答完接着打字，不用在两条之间切）；
        只有 banner（会话目标不可用）显示时，两者都不渲染。
      -->
      <template v-else>
        <AskQuestionPanel v-if="pendingAsk" :block="pendingAsk" />
        <ChatComposer @preview="state.lightbox = $event" @open-file="previewFile = $event" />
      </template>
    </div>

    <FilePreview v-if="previewFile" :file="previewFile" @close="previewFile = null" />
  </main>
</template>

<style scoped>
.thread {
  position: relative;
  display: flex;
  flex-direction: column;
  flex: 1;
  min-width: 0;
  background: var(--surface-canvas);
  container-type: inline-size;
}

.thread-head {
  position: relative;
  display: flex;
  align-items: center;
  gap: 10px;
  flex: 0 0 auto;
  /* 高度走 --head-h，与右侧抽屉的头部共用，两条底线才对得上（见 tokens.css） */
  height: var(--head-h);
  padding: 0 16px;
  border-bottom: 1px solid var(--border);
  background: var(--surface-elevated);
  backdrop-filter: blur(12px);
}
.thread-title {
  flex: 1;
  min-width: 0;
  margin: 0;
  overflow: hidden;
  font-size: 14.5px;
  font-weight: 600;
  letter-spacing: -0.01em;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.thread-actions {
  display: flex;
  align-items: center;
  gap: 7px;
  flex: 0 0 auto;
}

.select-wrap {
  position: relative;
  display: flex;
  align-items: center;
}
.select-wrap select {
  max-width: 220px;
  padding: 6px 24px 6px 10px;
  border: 1px solid var(--border);
  border-radius: var(--radius-sm);
  background: var(--surface-card);
  color: var(--muted-foreground);
  font-size: 13px;
  cursor: pointer;
  appearance: none;
  transition: background-color 140ms var(--ease-out), color 140ms var(--ease-out), border-color 140ms var(--ease-out);
}
@media (hover: hover) and (pointer: fine) {
  .select-wrap select:hover {
    background: var(--secondary);
    color: var(--foreground);
  }
}
.select-caret {
  position: absolute;
  right: 7px;
  color: var(--muted-foreground);
  pointer-events: none;
}

/* 面板开着时按钮保持高亮，否则看不出这个抽屉是谁打开的 */
.ghost-btn.on {
  border-color: color-mix(in srgb, var(--brand-accent) 45%, var(--border));
  background: var(--brand-soft);
  color: var(--brand-accent);
}

.banner {
  display: flex;
  align-items: center;
  gap: 9px;
  flex: 0 0 auto;
  padding: 9px 14px;
  border-bottom: 1px solid color-mix(in srgb, var(--warning) 30%, var(--border));
  background: color-mix(in srgb, var(--warning) 10%, var(--surface-card));
  color: var(--warning);
  font-size: 13px;
}
.banner span {
  flex: 1;
  min-width: 0;
}

.messages {
  flex: 1;
  min-height: 0;
  padding: 18px 0 14px;
  overflow-y: auto;
  overflow-x: hidden;
  /* 流式追加内容时不要让浏览器把滚动"锚"回原位，我们自己管跟随 */
  overflow-anchor: none;
}
.messages-inner {
  width: min(var(--content-w), calc(100% - 28px));
  margin: 0 auto;
}

.thread-dock {
  position: relative;
  flex: 0 0 auto;
  padding-top: 6px;
  background: linear-gradient(
    to top,
    var(--surface-canvas) 78%,
    color-mix(in srgb, var(--surface-canvas) 0%, transparent)
  );
}

.scroll-bottom-btn {
  position: absolute;
  left: 50%;
  top: -36px;
  transform: translateX(-50%);
  z-index: 4;
  display: inline-flex;
  align-items: center;
  gap: 4px;
  height: 30px;
  padding: 0 12px;
  border: 1px solid var(--border);
  border-radius: 999px;
  background: var(--surface-elevated);
  backdrop-filter: blur(10px);
  color: var(--foreground);
  font-size: 12px;
  font-weight: 500;
  box-shadow: var(--shadow-card);
  cursor: pointer;
  transition:
    background-color 140ms var(--ease-out),
    border-color 140ms var(--ease-out),
    transform 140ms var(--ease-out);
}
@media (hover: hover) and (pointer: fine) {
  .scroll-bottom-btn:hover {
    border-color: color-mix(in srgb, var(--brand-accent) 42%, var(--border));
    background: var(--surface-card);
    color: var(--brand-accent);
  }
}
.scroll-bottom-btn:active {
  transform: translateX(-50%) scale(0.96);
}

/**
 * 压缩分隔线。刻意做得**安静** —— 它不是错误，是一件正常发生的事；
 * 但它必须看得见，因为它是"模型为什么忘了上面的事"唯一的解释。
 */
.compaction-mark {
  display: flex;
  align-items: center;
  gap: 10px;
  margin: 18px 0;
}
.compaction-line {
  flex: 1;
  height: 1px;
  background: var(--border);
}
.compaction-text {
  display: inline-flex;
  align-items: center;
  gap: 5px;
  color: var(--muted-foreground);
  font-size: 11.5px;
  white-space: nowrap;
}

.loading-hint {
  display: flex;
  align-items: center;
  justify-content: center;
  gap: 9px;
  padding: 60px 0;
  color: var(--muted-foreground);
  font-size: 13.5px;
}

.hero {
  display: flex;
  flex-direction: column;
  align-items: center;
  width: min(var(--content-w), calc(100% - 28px));
  margin: 0 auto;
  padding: clamp(28px, 10vh, 100px) 0 20px;
  text-align: center;
}
.thread.is-embed .hero {
  padding: clamp(16px, 5vh, 40px) 0 14px;
}
.hero-logo {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 54px;
  height: 54px;
  margin-bottom: 14px;
  border-radius: 17px;
  background: var(--brand-gradient);
  color: #fff;
  box-shadow:
    inset 0 1px 0 rgba(255, 255, 255, 0.28),
    0 12px 26px -8px color-mix(in srgb, var(--brand-accent) 52%, transparent);
}
.hero h2 {
  margin: 0 0 8px;
  font-size: 22px;
  font-weight: 650;
  letter-spacing: -0.02em;
}
.hero p {
  margin: 0 0 22px;
  max-width: 440px;
  color: var(--muted-foreground);
  font-size: 13px;
  line-height: 1.62;
}
.hero-grid {
  display: grid;
  grid-template-columns: repeat(auto-fit, minmax(200px, 1fr));
  gap: 10px;
  width: 100%;
}
.hero-card {
  display: flex;
  flex-direction: column;
  gap: 6px;
  padding: 13px 14px;
  border: 1px solid var(--border);
  border-radius: 14px;
  background: var(--surface-card);
  box-shadow: var(--shadow-card);
  text-align: left;
  cursor: pointer;
  transition:
    background-color 150ms var(--ease-out),
    border-color 150ms var(--ease-out),
    box-shadow 180ms var(--ease-out),
    transform 150ms var(--ease-out);
}
@media (hover: hover) and (pointer: fine) {
  .hero-card:hover {
    border-color: color-mix(in srgb, var(--brand-accent) 40%, var(--border));
    box-shadow: var(--shadow-card-hover);
    transform: translateY(-1px);
  }
}
.hero-card:active {
  transform: scale(0.985);
}
.hero-card-head {
  display: flex;
  align-items: center;
  gap: 8px;
  color: var(--foreground);
  font-size: 13.5px;
  font-weight: 600;
}
.hero-card-icon {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 26px;
  height: 26px;
  flex: 0 0 26px;
  border-radius: 8px;
  background: var(--brand-soft);
  color: var(--brand-accent);
}
.hero-card-body {
  display: -webkit-box;
  overflow: hidden;
  color: var(--muted-foreground);
  font-size: 12.5px;
  line-height: 1.56;
  -webkit-box-orient: vertical;
  -webkit-line-clamp: 3;
}

@container (max-width: 920px) {
  .thread-head {
    display: grid;
    grid-template-columns: minmax(0, 1fr) auto;
    grid-template-areas:
      'title observe'
      'actions actions';
    height: auto;
    min-height: var(--head-h);
    padding: 8px 12px;
    row-gap: 8px;
  }
  /* 移动端外壳顶栏已经有唯一入口，避免会话标题旁再出现一个重复按钮。 */
  .thread-head > .icon-btn { display: none; }
  .thread-title { grid-area: title; }
  .thread-head :deep(.summary-toggle) { grid-area: observe; }
  .thread-actions {
    grid-area: actions;
    flex-wrap: wrap;
    row-gap: 6px;
  }
  .thread-actions .select-wrap {
    flex: 1 1 150px;
    max-width: 190px;
  }
}

@media (prefers-reduced-motion: reduce) {
  .scroll-bottom-btn,
  .hero-card {
    transition: none;
  }
  .hero-card:hover,
  .hero-card:active {
    transform: none;
  }
}
</style>
