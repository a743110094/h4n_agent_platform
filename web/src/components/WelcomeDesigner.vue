<script setup>
import { computed, nextTick, ref } from 'vue'
import { readWelcomeDesign, validateWelcomeDesign, welcomeIcons, welcomeLimits } from '../../../shared/welcome-design.js'
import AppIcon from './AppIcon.vue'
import WelcomeHero from './WelcomeHero.vue'

const props = defineProps({
  modelValue: { type: Object, default: null },
  name: { type: String, default: '' },
  readonly: Boolean,
  disabled: Boolean,
})
const emit = defineEmits(['update:modelValue'])
const dialog = ref(null)
const draft = ref(null)
const narrow = ref(false)
const selected = ref(-1)
const preview = ref('')
const validation = computed(() => {
  try { return { value: validateWelcomeDesign(draft.value) } }
  catch (err) { return { error: err.message } }
})

async function open() {
  if (props.disabled) return
  // Never copy the private welcome words or starter prompts into public cards implicitly.
  draft.value = readWelcomeDesign(props.modelValue) || {
    icon: 'sparkle', title: props.name, subtitle: '', cards: [],
  }
  selected.value = draft.value.cards.length ? 0 : -1
  preview.value = ''
  narrow.value = false
  await nextTick()
  dialog.value?.showModal()
}

function apply(value) {
  if (props.readonly || props.disabled || value === undefined) return
  emit('update:modelValue', value)
  dialog.value.close()
}

async function add() {
  const cards = draft.value.cards
  if (cards.length >= welcomeLimits.cards) return
  selected.value = cards.length
  cards.push({ icon: 'tasks', label: '', description: '', prompt: '' })
  await nextTick()
  dialog.value?.querySelector('.card-fields input')?.focus()
}

function move(index, offset) {
  const cards = draft.value.cards
  const [card] = cards.splice(index, 1)
  if (offset) cards.splice(index + offset, 0, card)
  selected.value = Math.min(index + offset, cards.length - 1)
  preview.value = ''
  nextTick(() => dialog.value?.querySelectorAll('.toggle-card')[selected.value]?.focus())
}
</script>

<template>
  <div class="entry">
    <div>
      <strong>{{ modelValue ? '自定义欢迎页' : '默认欢迎页' }}</strong>
      <p>{{ modelValue ? modelValue.title + ' · ' + modelValue.cards.length + ' 张卡片' : '为新对话设置标题、说明和快捷提问' }}</p>
    </div>
    <button v-if="!readonly || modelValue" type="button" class="ghost-btn" aria-haspopup="dialog" :disabled="disabled" @click="open">
      <AppIcon :name="readonly ? 'eye' : 'pencil'" :size="14" />{{ readonly ? '查看欢迎页' : '欢迎页设计' }}
    </button>
  </div>

  <dialog v-if="draft" ref="dialog" aria-label="欢迎页设计" @close="draft = null" @keydown.esc.stop>
    <header>
      <h2>欢迎页设计</h2>
      <span v-if="readonly">历史版本 · 只读</span>
      <button type="button" class="icon-btn" aria-label="关闭欢迎页设计" @click="dialog.close()"><AppIcon name="x" :size="18" /></button>
    </header>
    <div class="workspace">
      <section class="editor" aria-label="编辑欢迎内容" @input="preview = ''">
        <div class="pair">
          <label>主图标
            <select v-model="draft.icon" :disabled="readonly">
              <option v-for="(label, key) in welcomeIcons" :key="key" :value="key">{{ label }}</option>
            </select>
          </label>
          <label>欢迎标题<input v-model="draft.title" placeholder="输入标题" :readonly="readonly" /></label>
        </div>
        <label>副标题<textarea v-model="draft.subtitle" rows="2" placeholder="简单介绍能帮用户做什么（可选）" :readonly="readonly" /></label>
        <div class="section-title">
          <strong>提问卡片 · {{ draft.cards.length }}/{{ welcomeLimits.cards }}</strong>
          <button v-if="!readonly" type="button" class="ghost-btn" :disabled="draft.cards.length >= welcomeLimits.cards" @click="add">
            <AppIcon name="plus" :size="15" />添加卡片
          </button>
        </div>
        <p v-if="!draft.cards.length">不添加卡片时，只显示标题和副标题。</p>
        <section v-for="(card, i) in draft.cards" :key="i" class="item">
          <div class="card-row">
            <button type="button" class="toggle-card" :aria-expanded="selected === i" @click="selected = selected === i ? -1 : i">
              <AppIcon :name="selected === i ? 'chevron-down' : 'chevron-right'" :size="15" />
              <span>{{ i + 1 }}. {{ card.label || '未命名卡片' }}</span>
            </button>
            <template v-if="!readonly">
              <button type="button" class="icon-btn" :aria-label="'上移第 ' + (i+1) + ' 张卡片'" :disabled="!i" @click="move(i, -1)"><AppIcon name="arrow-up" :size="15" /></button>
              <button type="button" class="icon-btn" :aria-label="'下移第 ' + (i+1) + ' 张卡片'" :disabled="i === draft.cards.length - 1" @click="move(i, 1)"><AppIcon name="arrow-down" :size="15" /></button>
              <button type="button" class="icon-btn" :aria-label="'删除第 ' + (i+1) + ' 张卡片'" @click="move(i, 0)"><AppIcon name="trash" :size="15" /></button>
            </template>
          </div>
          <div v-if="selected === i" class="card-fields">
            <div class="pair">
              <label>图标
                <select v-model="card.icon" :disabled="readonly">
                  <option v-for="(label, key) in welcomeIcons" :key="key" :value="key">{{ label }}</option>
                </select>
              </label>
              <label>卡片标题<input v-model="card.label" :readonly="readonly" /></label>
            </div>
            <label>卡片说明<input v-model="card.description" placeholder="可选" :readonly="readonly" /></label>
            <label>实际提问<textarea v-model="card.prompt" rows="3" placeholder="用户点击后填入输入框的文字" :readonly="readonly" /></label>
          </div>
        </section>
      </section>
      <section class="preview" aria-label="欢迎页预览">
        <div class="section-title">
          <strong>实时预览</strong>
          <div class="modes">
            <button type="button" :aria-pressed="!narrow" @click="narrow = false">桌面</button>
            <button type="button" :aria-pressed="narrow" @click="narrow = true">窄屏</button>
          </div>
        </div>
        <div class="sheet" :class="{ narrow }">
          <WelcomeHero :design="validation.value || draft" @prompt="preview = $event" />
        </div>
        <p aria-live="polite">{{ preview ? '将填入「' + preview + '」' : '点击卡片可预览实际提问，不会发送消息。' }}</p>
      </section>
    </div>
    <footer>
      <span v-if="validation.error" class="error" role="alert">{{ validation.error }}</span>
      <span v-else-if="!readonly">应用后，请保存为新版本。发布到市场后，欢迎内容和实际提问将公开。</span>
      <button v-if="!readonly && modelValue" type="button" class="ghost-btn" @click="apply(null)">恢复默认</button>
      <button type="button" class="ghost-btn" @click="dialog.close()">{{ readonly ? '关闭' : '取消' }}</button>
      <button v-if="!readonly" type="button" class="primary-btn" :disabled="!!validation.error || disabled" @click="apply(validation.value)">应用设计</button>
    </footer>
  </dialog>
</template>

<style scoped>
.entry, header, footer, .card-row, .toggle-card, .section-title, .modes { display: flex; align-items: center; gap: 8px; }
.entry, .section-title { justify-content: space-between; }
.entry, .item, .sheet { border: 1px solid var(--border); border-radius: 12px; }
.entry { padding: 12px; font-size: 13px; flex-wrap: wrap; }
.entry > div { min-width: 0; }
p { color: var(--muted-foreground); font-size: 12px; line-height: 1.6; margin: 3px 0 0; overflow-wrap: anywhere; }
dialog {
  width: min(1140px, 96vw);
  height: min(760px, 92dvh);
  max-width: none;
  max-height: none;
  border: 1px solid var(--border);
  border-radius: 18px;
  background: var(--background);
  color: var(--foreground);
  margin: auto;
  padding: 0;
  font-size: 13px;
}
dialog[open] { display: grid; grid-template-rows: auto minmax(0, 1fr) auto; }
dialog::backdrop { background: rgb(15 23 42 / 38%); }
header, footer { padding: 14px 20px; }
header { border-bottom: 1px solid var(--border); }
header h2 { margin: 0; font-size: 16px; flex: 1; }
footer { border-top: 1px solid var(--border); justify-content: flex-end; flex-wrap: wrap; }
footer span { flex: 1 1 200px; font-size: 12px; color: var(--muted-foreground); }
.error { color: var(--destructive); }
.workspace { display: grid; grid-template-columns: minmax(315px, 34%) minmax(0, 1fr); }
.editor, .preview { padding: 20px; min-width: 0; overflow: auto; }
.editor, .card-fields, label { display: flex; flex-direction: column; gap: 12px; }
.editor > * { flex-shrink: 0; }
.pair { display: grid; gap: 10px; grid-template-columns: 80px 1fr; }
label { gap: 6px; min-width: 0; font-size: 12.5px; }
input, select, textarea {
  width: 100%;
  min-width: 0;
  font: inherit;
  font-size: 13px;
  line-height: 1.6;
  padding: 8px;
  border: 1px solid var(--border);
  border-radius: 8px;
  color: var(--foreground);
  background: var(--background);
}
textarea { resize: vertical; }
dialog :focus-visible { outline: 2px solid var(--brand-accent); outline-offset: 1px; }
.card-row { gap: 2px; padding: 5px; }
.toggle-card, .modes button { border: 0; background: transparent; color: inherit; padding: 6px; font: inherit; cursor: pointer; }
.toggle-card { flex: 1; min-width: 0; }
.toggle-card span { white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
.card-fields { padding: 0 12px 12px; }
.preview { background: var(--secondary); border-left: 1px solid var(--border); }
.modes { gap: 0; border: 1px solid var(--border); border-radius: 9px; }
.modes button { padding: 6px 12px; border-radius: 8px; }
.modes [aria-pressed=true] { background: var(--background); color: var(--brand-accent); }
.sheet { margin: 16px auto; padding: 42px 16px; background: var(--background); }
.sheet.narrow { max-width: 360px; }
@media (max-width: 880px) {
  .workspace { display: block; overflow: auto; }
  .editor, .preview, header, footer { padding: 12px; }
  footer span { flex-basis: 100%; }
}
</style>
