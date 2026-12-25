<script setup>
/**
 * 消息流里的一次提问的只读摘要。
 *
 * 提问条本体贴在输入框上方（见 AskQuestionPanel.vue），消息流里只留一行摘要 ——
 * 免得同一次提问在屏幕上出现两遍。已回答的还要把**用户选了什么**写出来，
 * 那是这轮对话里真正被决定下来的东西。
 */
import { computed } from 'vue'

const props = defineProps({
  block: { type: Object, required: true },
})

const questions = computed(() => props.block?.questions || [])
// invalid 块（SSE 守卫降级）没有 status —— 不能回落成 pending，否则界面会显示
// 「已向用户提问」，用户以为还能答。显式按失效处理。原因两个字段名都认：
// reason 是实时降级（载荷/生命周期守卫），invalidReason 是提交后被置失效。
const invalid = computed(() => Boolean(props.block?.invalid))
const status = computed(() => (invalid.value ? 'invalidated' : props.block?.status || 'pending'))
const reason = computed(() => props.block?.reason || props.block?.invalidReason || '')

function answerText(question) {
  const answer = props.block?.submittedAnswers?.[question.id]
  if (!answer) return ''
  const parts = []
  if (answer.selected?.length) parts.push(answer.selected.join('、'))
  if (answer.other) parts.push(`其他：${answer.other}`)
  return parts.join(' / ')
}
</script>

<template>
  <div class="ask-note">
    <span class="ask-note-title">
      {{ status === 'pending' ? '已向用户提问' : status === 'cancelled' ? '用户跳过了提问' : status === 'submitted' ? '用户已回答提问' : '提问已失效' }}
    </span>
    <ul v-if="questions.length" class="ask-note-list">
      <li v-for="question in questions" :key="question.id">
        <span class="ask-note-q">{{ question.question }}</span>
        <span v-if="status === 'submitted' && answerText(question)" class="ask-note-a">→ {{ answerText(question) }}</span>
      </li>
    </ul>
    <p v-if="reason" class="ask-note-invalid">{{ reason }}</p>
  </div>
</template>

<style scoped>
.ask-note {
  margin: 6px 0;
  padding: 8px 11px;
  border: 1px solid var(--border);
  border-radius: var(--radius-sm);
  background: var(--muted);
  font-size: 13px;
  color: var(--foreground);
}

.ask-note-title {
  font-size: 12.5px;
  color: var(--muted-foreground);
}

.ask-note-list {
  margin: 4px 0 0;
  padding-left: 18px;
}

.ask-note-q { color: var(--foreground); }

.ask-note-a { color: var(--muted-foreground); }

.ask-note-invalid {
  margin: 4px 0 0;
  color: var(--destructive);
  font-size: 12.5px;
}
</style>
