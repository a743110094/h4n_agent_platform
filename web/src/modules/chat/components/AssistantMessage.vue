<script setup>
import { computed, defineAsyncComponent, ref } from 'vue'

import AppIcon from '@/components/AppIcon.vue'
import ArtifactCard from '@/modules/artifacts/components/ArtifactCard.vue'
import AskNote from '@/modules/ask/AskNote.vue'
import PlanCard from './PlanCard.vue'
// GenUI 卡片（含 json-render 渲染器）只在出现 genui 块时按需加载
const GenUICard = defineAsyncComponent(() => import('@/modules/genui/GenUICard.vue'))
import ToolCard from './ToolCard.vue'
import { copyToClipboard } from '@/lib/debug-bundle.js'
import { formatClock } from '@/lib/format.js'
import { renderMarkdown } from '@/lib/markdown.js'
import { layoutBlocks } from '../tools.js'

const props = defineProps({
  turn: { type: Object, required: true },
})
const emit = defineEmits(['preview'])

const items = computed(() => layoutBlocks(props.turn.blocks))
const hasText = computed(() => props.turn.blocks.some((block) => block.type === 'text' && block.text))

/** 思考过程默认收起：它是给"想知道它为什么这么答"的人看的，不是正文 */
const thinkingOpen = ref(new Set())
function toggleThinking(key) {
  const next = new Set(thinkingOpen.value)
  if (next.has(key)) next.delete(key)
  else next.add(key)
  thinkingOpen.value = next
}

const copied = ref(false)
async function copy() {
  const text = props.turn.blocks
    .filter((block) => block.type === 'text')
    .map((block) => block.text)
    .join('\n\n')
  copied.value = await copyToClipboard(text)
  setTimeout(() => { copied.value = false }, 1500)
}

function traceStatus(trace) {
  const status = []
  if (trace.runningCount) status.push('执行中')
  if (trace.failedCount) status.push(`${trace.failedCount} 次失败`)
  if (trace.abortedCount) status.push(`${trace.abortedCount} 次未完成`)
  return status.length ? status.join(' · ') : '完成'
}
</script>

<template>
  <article class="message-row assistant-row">
    <div class="assistant-head">
      <span class="assistant-avatar"><AppIcon name="sparkle" :size="12" filled /></span>
      <span class="assistant-name">智能助手</span>
      <span v-if="!props.turn.done" class="assistant-live-dot" aria-hidden="true" />
      <span v-if="props.turn.meta" class="assistant-stats">{{ props.turn.meta }}</span>
    </div>

    <div class="assistant-body">
      <template v-for="item in items" :key="item.key">
        <div v-if="item.kind === 'thinking'" class="thinking" :class="{ open: thinkingOpen.has(item.key) }">
          <button type="button" class="thinking-head" @click="toggleThinking(item.key)">
            <AppIcon name="chevron-right" :size="13" class="thinking-caret" />
            <span>思考过程</span>
          </button>
          <div v-if="thinkingOpen.has(item.key)" class="thinking-text">{{ item.block.text }}</div>
        </div>

        <!-- eslint-disable-next-line vue/no-v-html -- 内容经 renderMarkdown 先整体转义再变换，见 markdown.js -->
        <div v-else-if="item.kind === 'text'" class="md" data-assistant-reply v-html="renderMarkdown(item.block.text)" />

        <PlanCard v-else-if="item.kind === 'plan'" :plan="item.plan" />

        <ArtifactCard v-else-if="item.kind === 'artifact'" :card="item.card" />

        <GenUICard v-else-if="item.kind === 'genui'" :block="item.block" />

        <!-- 提问条本体在输入框上方，消息流里只留一行只读摘要 -->
        <AskNote v-else-if="item.kind === 'ask'" :block="item.block" />

        <details
          v-else-if="item.kind === 'trace'"
          class="codemode-trace"
          :class="{ 'has-error': item.failedCount, 'is-running': item.runningCount }"
        >
          <summary class="trace-head">
            <AppIcon name="chevron-right" :size="13" class="trace-caret" />
            <AppIcon name="terminal" :size="14" class="trace-icon" />
            <span class="trace-title">代码执行 {{ item.toolCount }} 次</span>
            <span class="trace-status" role="status" aria-live="polite">{{ traceStatus(item) }}</span>
          </summary>
          <div class="trace-body">
            <template v-for="child in item.items" :key="child.key">
              <div v-if="child.kind === 'thinking'" class="thinking">
                <button type="button" class="thinking-head" @click="toggleThinking(child.key)">
                  <AppIcon :name="thinkingOpen.has(child.key) ? 'chevron-down' : 'chevron-right'" :size="13" />
                  思考过程
                </button>
                <div v-if="thinkingOpen.has(child.key)" class="thinking-text">{{ child.block.text }}</div>
              </div>
              <ToolCard
                v-else-if="child.kind === 'tool'"
                :block="child.block"
                @preview="(url) => emit('preview', url)"
              />
            </template>
          </div>
        </details>

        <ToolCard
          v-else-if="item.kind === 'tool'"
          :block="item.block"
          @preview="(url) => emit('preview', url)"
        />
      </template>

      <!--
        重试期间盖掉普通的等待提示：这十几秒里"正在思考…"是**假话**，
        真实情况是模型调用失败了、正在退避等待重发。
      -->
      <!--
        断线重连要排在最前面：这时候连"模型调用失败"都不成立 —— 我们根本
        不知道那边怎么样了，只知道自己这条连接断了。而服务端那一轮**还在跑**，
        所以不能显示成失败，那会让用户以为白花了一次。
      -->
      <div v-if="!props.turn.done && props.turn.reconnecting" class="waiting">
        <span class="spinner" />
        <span>
          连接已断开，正在重连（第 {{ props.turn.reconnecting.attempt }}/{{ props.turn.reconnecting.max }} 次）…
          <span class="hint">这一轮仍在服务端继续，接回来就能看到</span>
        </span>
      </div>
      <div v-else-if="!props.turn.done && props.turn.retry" class="waiting">
        <span class="spinner" />
        <span>
          模型调用失败，{{ Math.round(props.turn.retry.delayMs / 1000) }} 秒后重试（第
          {{ props.turn.retry.attempt }}/{{ props.turn.retry.maxAttempts }} 次）…
        </span>
      </div>
      <!--
        正在压缩上下文。排在"正在思考"之前，因为这段等待有具体的原因，
        而"正在思考…"会让十几秒的沉默看起来像是卡住了。

        overflow 与另外两种分开说：那意味着这条会话已经顶到上下文上限了，
        用户该知道的不只是"稍等"，而是"这条会话该收尾了"。
      -->
      <div v-else-if="!props.turn.done && props.turn.compacting" class="waiting">
        <span class="spinner" />
        <span>
          <template v-if="props.turn.compacting.reason === 'overflow'">
            上下文已经满了，正在压缩后重试…
            <span class="hint">这条会话很长了，开一条新的会更快</span>
          </template>
          <template v-else>
            正在压缩上下文（把前面的对话折成摘要）…
            <span class="hint">要另外调一次模型，可能要十几秒</span>
          </template>
        </span>
      </div>
      <div v-else-if="!props.turn.done && !props.turn.blocks.length" class="waiting">
        <span class="spinner" /><span>正在思考…</span>
      </div>
      <div v-else-if="!props.turn.done && !hasText" class="waiting">
        <span class="spinner" /><span>正在生成回复…</span>
      </div>

      <div v-if="props.turn.retriedCount" class="retry-note">
        本轮重试过 {{ props.turn.retriedCount }} 次（模型服务不稳定）
      </div>
      <!--
        压缩发生过就留一句。这不是提示"出了问题"，是在解释两件用户一定会注意到的事：
        这一轮为什么慢，以及**为什么模型对前面聊过的细节记不清了** —— 摘要是有损的。
        不写出来的话，后者会被归因成"这个模型变笨了"。
      -->
      <div v-if="props.turn.compactedCount" class="retry-note">
        本轮压缩过 {{ props.turn.compactedCount }} 次上下文 —— 更早的对话已折成摘要，细节可能丢失
      </div>
      <div v-if="props.turn.warning" class="notice warn">
        <AppIcon name="alert" :size="14" /><span>{{ props.turn.warning }}</span>
      </div>
      <div v-if="props.turn.error" class="notice error">
        <AppIcon name="alert" :size="14" />
        <span>
          {{ props.turn.error }}
          <em v-if="props.turn.requestId">requestId: {{ props.turn.requestId }}</em>
        </span>
      </div>
    </div>

    <div class="message-meta">
      <button
        type="button"
        class="msg-copy"
        :class="{ copied }"
        :title="copied ? '已复制' : '复制回复'"
        @click="copy"
      >
        <AppIcon :name="copied ? 'check' : 'copy'" :size="13" />
      </button>
      <span v-if="props.turn.timestamp" class="message-time">{{ formatClock(props.turn.timestamp) }}</span>
    </div>
  </article>
</template>

<style scoped>
.message-row {
  position: relative;
  padding-bottom: 24px;
}

.assistant-head {
  display: flex;
  align-items: center;
  gap: 8px;
  margin-bottom: 8px;
}
.assistant-avatar {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 22px;
  height: 22px;
  flex: 0 0 22px;
  border-radius: 7px;
  background: var(--brand-gradient);
  color: #fff;
  box-shadow: 0 3px 8px -2px color-mix(in srgb, var(--brand-accent) 48%, transparent);
}
.assistant-name {
  color: var(--foreground);
  font-size: 13px;
  font-weight: 600;
  letter-spacing: -0.01em;
}
.assistant-live-dot {
  width: 6px;
  height: 6px;
  border-radius: 50%;
  background: var(--brand-accent);
  animation: livePulse 1.4s ease-in-out infinite;
}
@keyframes livePulse {
  0%, 100% {
    opacity: 0.45;
    transform: scale(0.9);
  }
  50% {
    opacity: 1;
    transform: scale(1.15);
  }
}
.assistant-stats {
  color: var(--muted-foreground);
  font-size: 11.5px;
  font-variant-numeric: tabular-nums;
}

.assistant-body {
  min-width: 0;
  color: var(--foreground);
}

.thinking {
  margin: 8px 0 10px;
  padding: 6px 10px;
  border: 1px solid var(--border);
  border-left: 3px solid color-mix(in srgb, var(--brand-accent) 42%, var(--border));
  border-radius: 10px;
  background: color-mix(in srgb, var(--surface-card) 86%, var(--secondary));
}
.thinking-head {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  width: 100%;
  padding: 2px 0;
  border: 0;
  background: transparent;
  color: var(--muted-foreground);
  font-size: 12.5px;
  font-weight: 600;
  text-align: left;
  cursor: pointer;
  transition: color 140ms var(--ease-out);
}
@media (hover: hover) and (pointer: fine) {
  .thinking-head:hover {
    color: var(--foreground);
  }
}
.thinking-caret {
  flex: 0 0 auto;
  transition: transform 160ms var(--ease-out);
}
.thinking.open .thinking-caret {
  transform: rotate(90deg);
}
.thinking-text {
  margin-top: 6px;
  padding-top: 6px;
  border-top: 1px dashed var(--border);
  color: var(--muted-foreground);
  font-size: 12.8px;
  line-height: 1.65;
  white-space: pre-wrap;
  word-break: break-word;
}

.codemode-trace {
  margin: 8px 0;
  border: 1px solid var(--border);
  border-radius: var(--radius-md);
  background: color-mix(in srgb, var(--secondary) 42%, var(--background));
  overflow: hidden;
}
.codemode-trace.has-error {
  border-color: color-mix(in srgb, var(--destructive) 40%, var(--border));
}
.codemode-trace.is-running {
  border-color: color-mix(in srgb, var(--brand-accent) 40%, var(--border));
}
.trace-head {
  display: flex;
  align-items: center;
  gap: 8px;
  padding: 7px 10px;
  color: var(--muted-foreground);
  font-size: 12.5px;
  cursor: pointer;
  list-style: none;
}
.trace-head::-webkit-details-marker {
  display: none;
}
.trace-head::marker {
  content: '';
}
.trace-head:hover {
  background: color-mix(in srgb, var(--foreground) 4%, transparent);
}
.trace-caret {
  flex: 0 0 auto;
  transition: transform 0.12s ease;
}
.codemode-trace[open] .trace-caret {
  transform: rotate(90deg);
}
.trace-icon,
.trace-status {
  flex: 0 0 auto;
}
.trace-status {
  white-space: nowrap;
}
.trace-title {
  flex: 1 1 auto;
  min-width: 0;
  color: var(--foreground);
  font-weight: 500;
}
.codemode-trace.has-error .trace-status {
  color: var(--destructive);
}
.trace-body {
  max-height: 360px;
  padding: 0 10px 10px;
  border-top: 1px solid var(--border);
  overflow: auto;
  overscroll-behavior: contain;
}
@media (prefers-reduced-motion: reduce) {
  .trace-caret {
    transition: none;
  }
}

.waiting {
  display: inline-flex;
  align-items: center;
  gap: 8px;
  margin-top: 4px;
  padding: 6px 12px;
  border: 1px solid var(--border);
  border-radius: 999px;
  background: var(--surface-card);
  box-shadow: var(--shadow-card);
  color: var(--muted-foreground);
  font-size: 12.5px;
  line-height: 1.5;
}
/* 重连提示里那句"这一轮仍在服务端继续" —— 比主句轻一档，它是安慰不是状态 */
.waiting .hint {
  margin-left: 4px;
  opacity: 0.78;
  font-size: 12px;
}
.retry-note {
  margin-top: 6px;
  color: var(--muted-foreground);
  font-size: 12px;
}

.notice {
  display: flex;
  align-items: flex-start;
  gap: 8px;
  margin-top: 10px;
  padding: 9px 12px;
  border: 1px solid transparent;
  border-radius: 10px;
  font-size: 13px;
  line-height: 1.6;
}
.notice.warn {
  border-color: color-mix(in srgb, var(--warning) 26%, transparent);
  background: color-mix(in srgb, var(--warning) 10%, var(--surface-card));
  color: var(--warning);
}
.notice.error {
  border-color: color-mix(in srgb, var(--destructive) 28%, transparent);
  background: color-mix(in srgb, var(--destructive) 10%, var(--surface-card));
  color: var(--destructive);
}
.notice em {
  display: block;
  margin-top: 3px;
  font-family: var(--font-mono);
  font-size: 11.5px;
  font-style: normal;
  opacity: 0.85;
}

.message-meta {
  position: absolute;
  left: -2px;
  bottom: 0;
  display: flex;
  align-items: center;
  gap: 6px;
  height: 20px;
  color: var(--muted-foreground);
  font-size: 11px;
  opacity: 0;
  pointer-events: none;
  transition: opacity 140ms var(--ease-out);
}
.message-row:hover .message-meta,
.message-meta:focus-within {
  opacity: 1;
  pointer-events: auto;
}
@media (hover: none) {
  .message-meta {
    opacity: 1;
    pointer-events: auto;
  }
}
@media (prefers-reduced-motion: reduce) {
  .assistant-live-dot {
    animation: none;
  }
  .message-meta,
  .thinking-caret,
  .msg-copy {
    transition: none;
  }
}
.message-time {
  font-variant-numeric: tabular-nums;
  white-space: nowrap;
}
.msg-copy {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 22px;
  height: 22px;
  padding: 0;
  border: 0;
  border-radius: 6px;
  background: transparent;
  color: var(--muted-foreground);
  cursor: pointer;
  transition: background-color 120ms var(--ease-out), color 120ms var(--ease-out), transform 100ms var(--ease-out);
}
@media (hover: hover) and (pointer: fine) {
  .msg-copy:hover {
    background: var(--secondary);
    color: var(--foreground);
  }
}
.msg-copy:active {
  transform: scale(0.92);
}
.msg-copy.copied {
  color: var(--success);
}
</style>
