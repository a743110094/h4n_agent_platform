<script setup>
/**
 * 提问条：贴在**输入框正上方**，让用户就地选一个答案。
 *
 * 为什么不是消息流里的卡片（GenUI 表单那样）：
 *   提问的语义是「我现在卡住了，你选一个」—— 它是**下一步的入口**，
 *   放在输入框上方，用户答完直接继续说话，视线不用来回跳。
 *   表单卡片是「一份要填的东西」，落在消息流里才对。
 *
 * 「其他（自行填写）」由**客户端**提供（模型不许自己造一个「其他」选项，
 * 否则用户会看到两个「其他」）。它和选项是互斥的：填了文字就清掉选择，
 * 选了选项就清掉文字 —— 答案里两者同时出现会让模型困惑。
 */
import { computed, reactive, ref, watch } from 'vue'

import AppIcon from '@/components/AppIcon.vue'
import { cancelAskQuestion, submitAskAnswer } from '@/stores/chat.js'

const props = defineProps({
  block: { type: Object, required: true },
})

const questions = computed(() => props.block?.questions || [])

/** 每题的已选项（label 数组；单选时长度 ≤1） */
const selected = reactive({})
/** 每题「其他」的自由文本 */
const other = reactive({})
/** 每题的错误提示（服务端 fieldErrors 或本地校验） */
const errors = reactive({})
const busy = ref(false)
const notice = ref('')

watch(
  () => props.block?.interactionId,
  () => {
    for (const key of Object.keys(selected)) delete selected[key]
    for (const key of Object.keys(other)) delete other[key]
    for (const key of Object.keys(errors)) delete errors[key]
    notice.value = ''
    busy.value = false
  },
)

function picked(questionId) {
  if (!selected[questionId]) selected[questionId] = []
  return selected[questionId]
}

function toggle(question, label) {
  const list = picked(question.id)
  if (question.multiSelect) {
    const at = list.indexOf(label)
    if (at >= 0) list.splice(at, 1)
    else list.push(label)
  } else {
    selected[question.id] = list.includes(label) && list.length === 1 ? [] : [label]
  }
  // 选了选项就别再留「其他」文字 —— 两者同时出现模型会不知道听谁的
  // （单选多选都清；服务端 validateAskAnswers 也按互斥校验兜底）
  if (other[question.id]) other[question.id] = ''
  delete errors[question.id]
}

function onOtherInput(questionId, value) {
  other[questionId] = value
  if (value.trim() && selected[questionId]?.length) selected[questionId] = []
  delete errors[questionId]
}

function isPicked(questionId, label) {
  return Boolean(selected[questionId]?.includes(label))
}

/** 本地校验：每题至少「选了一个」或「写了其他」 */
function collect() {
  const answers = {}
  const next = {}
  for (const question of questions.value) {
    const list = selected[question.id] || []
    const text = String(other[question.id] || '').trim()
    if (!list.length && !text) {
      next[question.id] = '请选择一个选项，或填写「其他」'
      continue
    }
    answers[question.id] = { selected: [...list], other: text }
  }
  for (const key of Object.keys(errors)) delete errors[key]
  Object.assign(errors, next)
  return Object.keys(next).length ? null : answers
}

async function onSubmit() {
  if (busy.value) return
  const answers = collect()
  if (!answers) return
  busy.value = true
  notice.value = ''
  const result = await submitAskAnswer(props.block, answers)
  busy.value = false
  if (result?.ok) return
  if (result?.code === 'invalid_values' && result.fieldErrors) {
    for (const [key, message] of Object.entries(result.fieldErrors)) errors[key] = message
    notice.value = result.message || '还有题目没答完'
    return
  }
  notice.value = result?.message || '提交失败，请稍后重试'
}

async function onSkip() {
  if (busy.value) return
  busy.value = true
  notice.value = ''
  const result = await cancelAskQuestion(props.block)
  busy.value = false
  if (result?.ok) return
  notice.value = result?.message || '操作失败，请稍后重试'
}
</script>

<template>
  <section class="ask-panel" aria-label="智能助手的提问">
    <header class="ask-head">
      <AppIcon name="sparkle" :size="13" filled />
      <span>助手想确认一下</span>
    </header>

    <div v-for="question in questions" :key="question.id" class="ask-group">
      <div class="ask-header">{{ question.header }}</div>
      <div class="ask-question">{{ question.question }}</div>

      <div class="ask-options">
        <button
          v-for="option in question.options"
          :key="option.label"
          type="button"
          class="ask-option"
          :class="{ picked: isPicked(question.id, option.label) }"
          @click="toggle(question, option.label)"
        >
          <span class="ask-mark" :class="{ multi: question.multiSelect }">{{ isPicked(question.id, option.label) ? '✓' : '' }}</span>
          <span class="ask-label">{{ option.label }}</span>
          <span v-if="option.description" class="ask-desc">{{ option.description }}</span>
        </button>
      </div>

      <label class="ask-other">
        <span class="ask-other-label">其他（自行填写）</span>
        <input
          :value="other[question.id] || ''"
          type="text"
          maxlength="200"
          placeholder="用你自己的话回答"
          @input="onOtherInput(question.id, $event.target.value)"
        >
      </label>

      <p v-if="errors[question.id]" class="ask-error">{{ errors[question.id] }}</p>
    </div>

    <p v-if="notice" class="ask-notice">{{ notice }}</p>

    <footer class="ask-actions">
      <button type="button" class="ask-skip" :disabled="busy" @click="onSkip">跳过</button>
      <button type="button" class="ask-submit" :disabled="busy" @click="onSubmit">
        {{ busy ? '提交中…' : '提交' }}
      </button>
    </footer>
  </section>
</template>

<style scoped>
.ask-panel {
  flex: 0 0 auto;
  margin: 0 auto 8px;
  width: min(100%, var(--content-w));
  padding: 14px 16px 12px;
  border: 1px solid var(--border);
  border-radius: var(--radius-lg);
  background: var(--background);
  box-shadow: 0 6px 24px rgb(0 0 0 / 6%);
}

.ask-head {
  display: flex;
  align-items: center;
  gap: 6px;
  font-size: 12.5px;
  color: var(--muted-foreground);
  margin-bottom: 10px;
}

.ask-group + .ask-group {
  margin-top: 14px;
  padding-top: 12px;
  border-top: 1px dashed var(--border);
}

.ask-header {
  font-size: 12px;
  color: var(--muted-foreground);
  margin-bottom: 2px;
}

.ask-question {
  font-size: 14px;
  font-weight: 600;
  color: var(--foreground);
  margin-bottom: 8px;
}

.ask-options {
  display: flex;
  flex-direction: column;
  gap: 6px;
}

.ask-option {
  display: flex;
  align-items: flex-start;
  gap: 8px;
  width: 100%;
  padding: 7px 10px;
  border: 1px solid var(--border);
  border-radius: var(--radius-sm);
  background: var(--muted);
  color: var(--foreground);
  font-size: 13.5px;
  text-align: left;
  cursor: pointer;
}

.ask-option:hover { border-color: var(--accent); }

.ask-option.picked {
  border-color: var(--accent);
  background: color-mix(in srgb, var(--accent) 10%, transparent);
}

.ask-mark {
  flex: 0 0 auto;
  width: 15px;
  height: 15px;
  margin-top: 2px;
  border: 1px solid var(--border);
  border-radius: 50%;
  font-size: 10px;
  line-height: 13px;
  text-align: center;
  color: transparent;
}

.ask-mark.multi { border-radius: 4px; }

.ask-option.picked .ask-mark {
  border-color: var(--accent);
  color: var(--accent);
}

.ask-label { flex: 0 0 auto; }

.ask-desc {
  color: var(--muted-foreground);
  font-size: 12.5px;
}

.ask-other {
  display: flex;
  align-items: center;
  gap: 8px;
  margin-top: 8px;
}

.ask-other-label {
  flex: 0 0 auto;
  font-size: 12.5px;
  color: var(--muted-foreground);
}

.ask-other input {
  flex: 1 1 auto;
  min-width: 0;
  padding: 5px 8px;
  border: 1px solid var(--border);
  border-radius: var(--radius-sm);
  background: var(--background);
  color: var(--foreground);
  font-size: 13px;
}

.ask-error {
  margin: 6px 0 0;
  font-size: 12.5px;
  color: var(--destructive);
}

.ask-notice {
  margin: 10px 0 0;
  font-size: 12.5px;
  color: var(--warning);
}

.ask-actions {
  display: flex;
  align-items: center;
  justify-content: flex-end;
  gap: 8px;
  margin-top: 12px;
}

.ask-skip,
.ask-submit {
  padding: 6px 14px;
  border-radius: var(--radius-sm);
  font-size: 13px;
  cursor: pointer;
}

.ask-skip {
  border: 1px solid var(--border);
  background: var(--muted);
  color: var(--muted-foreground);
}

.ask-submit {
  border: 1px solid var(--accent);
  background: var(--accent);
  color: #fff;
}

.ask-skip:disabled,
.ask-submit:disabled {
  opacity: 0.6;
  cursor: default;
}
</style>
