<script setup>
import { computed, nextTick, ref } from 'vue'
import { readWelcomeDesign, validateWelcomeDesign, welcomeIcons, welcomeLimits } from '../../../shared/welcome-design.js'
import AppIcon from './AppIcon.vue'
import WelcomeHero from './WelcomeHero.vue'
import WelcomeAvatar from './WelcomeAvatar.vue'
import { makeWelcomeAvatar } from '@/lib/welcome-avatar.js'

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
const fileInput = ref(null)
const iconButton = ref(null)
const selectedImage = ref(null)
const imageBusy = ref(false)
const imageError = ref('')
const avatarMode = computed(() => draft.value?.avatar?.type || 'icon')
const validation = computed(() => {
  try { return { value: validateWelcomeDesign(draft.value) } }
  catch (err) { return { error: err.message } }
})

async function open() {
  if (props.disabled) return
  imageBusy.value = false
  imageError.value = ''
  // Never copy the private welcome words or starter prompts into public cards implicitly.
  draft.value = readWelcomeDesign(props.modelValue) || {
    icon: 'sparkle', title: props.name, subtitle: '', cards: [],
  }
  selectedImage.value = avatarMode.value === 'image' ? draft.value.avatar : null
  selected.value = draft.value.cards.length ? 0 : -1
  preview.value = ''
  narrow.value = false
  await nextTick()
  dialog.value?.showModal()
}

function onClose(event) {
  // Native close events can arrive after the same dialog has reopened.
  if (event.target !== dialog.value || dialog.value.open) return
  draft.value = null
  selectedImage.value = null
}

function apply(value) {
  if (props.readonly || props.disabled || imageBusy.value || value === undefined) return
  emit('update:modelValue', value)
  dialog.value.close()
}

function switchAvatar(mode) {
  if (props.readonly || imageBusy.value) return
  imageError.value = ''
  if (mode === 'image') {
    if (selectedImage.value) draft.value.avatar = selectedImage.value
    else fileInput.value?.click()
  } else if (mode === 'initial') draft.value.avatar = { type: 'initial' }
  else delete draft.value.avatar
}

function removeImage() {
  if (props.readonly || imageBusy.value) return
  selectedImage.value = null
  switchAvatar('icon')
  iconButton.value?.focus()
}

async function chooseImage(event) {
  const file = event.target.files?.[0]
  event.target.value = ''
  if (!file || props.readonly || imageBusy.value) return
  const editing = draft.value
  imageBusy.value = true
  imageError.value = ''
  try {
    const avatar = await makeWelcomeAvatar(file)
    // A cancelled dialog may already have been reopened on another draft.
    if (editing === draft.value && dialog.value?.open) {
      selectedImage.value = avatar
      editing.avatar = avatar
    }
  } catch (err) {
    if (editing === draft.value) imageError.value = err.message || '无法处理所选图片'
  } finally {
    if (editing === draft.value) imageBusy.value = false
  }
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
    <WelcomeAvatar class="entry-icon" :design="modelValue" small />
    <div class="entry-text">
      <strong>{{ modelValue ? '自定义欢迎页' : '默认欢迎页' }}</strong>
      <p>{{ modelValue ? modelValue.title + ' · ' + modelValue.cards.length + ' 张卡片' : '为新对话设置标题、说明和快捷提问' }}</p>
    </div>
    <button v-if="!readonly || modelValue" type="button" class="primary-btn" aria-haspopup="dialog" :disabled="disabled" @click="open">
      <AppIcon :name="readonly ? 'eye' : 'pencil'" :size="14" />{{ readonly ? '查看欢迎页' : '欢迎页设计' }}
    </button>
  </div>

  <dialog v-if="draft" ref="dialog" aria-label="欢迎页设计" @close="onClose" @keydown.esc.stop>
    <header>
      <AppIcon name="app-window" :size="17" />
      <h2>欢迎页设计</h2>
      <span v-if="name" class="agent-name">{{ name }}</span>
      <span v-if="readonly" class="history">历史版本 · 只读</span>
      <button type="button" class="icon-btn" aria-label="关闭欢迎页设计" @click="dialog.close()"><AppIcon name="x" :size="18" /></button>
    </header>
    <div class="workspace">
      <section class="editor" aria-label="编辑欢迎内容" @input="preview = ''">
        <div class="section-title avatar-mode">
          <strong>助手头像</strong>
          <div v-if="!readonly" class="modes" role="group" aria-label="头像类型" :aria-busy="imageBusy">
            <button ref="iconButton" type="button" :disabled="imageBusy" :aria-pressed="avatarMode === 'icon'" @click="switchAvatar('icon')">图标</button>
            <button type="button" :disabled="imageBusy" :aria-pressed="avatarMode === 'initial'" @click="switchAvatar('initial')">首字</button>
            <button type="button" :disabled="imageBusy" :aria-pressed="avatarMode === 'image'"
              :title="selectedImage ? '使用已选图片' : '上传 PNG、JPG 或 WebP，最大 3 MB，自动居中裁切'" @click="switchAvatar('image')">
              <AppIcon name="image" :size="14" />{{ imageBusy ? '处理中…' : selectedImage ? '图片' : '上传图片' }}
            </button>
          </div>
        </div>
        <div class="avatar-row">
          <WelcomeAvatar :design="draft" />
          <select v-if="avatarMode === 'icon'" v-model="draft.icon" aria-label="主图标" :disabled="readonly">
            <option v-for="(label, key) in welcomeIcons" :key="key" :value="key">{{ label }}</option>
          </select>
          <p v-else-if="avatarMode === 'initial'">自动使用欢迎标题的第一个字</p>
          <p v-else-if="readonly">图片头像</p>
          <div v-else class="avatar-actions">
            <button type="button" class="ghost-btn replace-avatar" :disabled="imageBusy" @click="fileInput?.click()">
              <AppIcon name="refresh" :size="14" />更换图片
            </button>
            <button type="button" class="remove remove-avatar" :disabled="imageBusy" aria-label="移除图片头像"
              title="移除图片，恢复所选图标" @click="removeImage"><AppIcon name="trash" :size="15" />移除</button>
            <p>PNG、JPG 或 WebP，最大 3 MB</p>
          </div>
        </div>
        <p v-if="imageError" class="error" role="alert">{{ imageError }}，已保留原头像。</p>
        <label>欢迎标题<input v-model="draft.title" placeholder="输入标题" :readonly="readonly" /></label>
        <input v-if="!readonly" ref="fileInput" hidden type="file" aria-label="选择头像文件"
          accept="image/png,image/jpeg,image/webp" @change="chooseImage" />
        <label>副标题<textarea v-model="draft.subtitle" rows="2" placeholder="简单介绍能帮用户做什么（可选）" :readonly="readonly" /></label>
        <div class="section-title">
          <strong>提问卡片 <span class="card-count">{{ draft.cards.length }} / {{ welcomeLimits.cards }}</span></strong>
          <button v-if="!readonly" type="button" class="ghost-btn" :disabled="draft.cards.length >= welcomeLimits.cards" @click="add">
            <AppIcon name="plus" :size="15" />添加卡片
          </button>
        </div>
        <p v-if="!draft.cards.length" class="no-cards">不添加卡片时，只显示标题和副标题。</p>
        <section v-for="(card, i) in draft.cards" :key="i" class="item" :class="{ expanded: selected === i }">
          <div class="card-row">
            <button type="button" class="toggle-card" :aria-expanded="selected === i" @click="selected = selected === i ? -1 : i">
              <AppIcon :name="selected === i ? 'chevron-down' : 'chevron-right'" :size="15" />
              <AppIcon :name="card.icon" :size="16" />
              <span>{{ card.label || '未命名卡片' }}</span>
            </button>
            <template v-if="!readonly">
              <button type="button" class="icon-btn" :aria-label="'上移第 ' + (i+1) + ' 张卡片'" :disabled="!i" @click="move(i, -1)"><AppIcon name="arrow-up" :size="15" /></button>
              <button type="button" class="icon-btn" :aria-label="'下移第 ' + (i+1) + ' 张卡片'" :disabled="i === draft.cards.length - 1" @click="move(i, 1)"><AppIcon name="arrow-down" :size="15" /></button>
              <button type="button" class="icon-btn remove" :aria-label="'删除第 ' + (i+1) + ' 张卡片'" @click="move(i, 0)"><AppIcon name="trash" :size="15" /></button>
            </template>
          </div>
          <div v-if="selected === i" class="card-fields">
            <div class="pair">
              <label class="choose-icon">图标
                <AppIcon :name="card.icon" :size="15" />
                <select v-model="card.icon" :disabled="readonly">
                  <option v-for="(label, key) in welcomeIcons" :key="key" :value="key">{{ label }}</option>
                </select>
              </label>
              <label>卡片标题<input v-model="card.label" :readonly="readonly" /></label>
            </div>
            <label>卡片说明<input v-model="card.description" placeholder="可选" :readonly="readonly" /></label>
            <label>实际提问<textarea v-model="card.prompt" rows="2" placeholder="用户点击后填入输入框的文字" :readonly="readonly" /></label>
          </div>
        </section>
      </section>
      <section class="preview" aria-label="欢迎页预览">
        <div class="section-title">
          <strong><AppIcon name="eye" :size="16" />实时预览</strong>
          <div class="modes" role="group" aria-label="预览宽度">
            <button type="button" :aria-pressed="!narrow" @click="narrow = false"><AppIcon name="app-window" :size="15" />桌面</button>
            <button type="button" :aria-pressed="narrow" @click="narrow = true"><AppIcon name="shrink" :size="14" />窄屏</button>
          </div>
        </div>
        <div class="sheet" :class="{ narrow }">
          <WelcomeHero :design="validation.value || draft" @prompt="preview = $event" />
          <p v-if="draft.cards.length" class="question" :class="{ filled: preview }" aria-live="polite">
            <AppIcon name="square-pen" :size="15" />
            <span>{{ preview || '点击卡片预览提问，不会发送消息' }}</span>
          </p>
        </div>
      </section>
    </div>
    <footer>
      <span v-if="validation.error" class="error" role="alert">{{ validation.error }}</span>
      <span v-else-if="!readonly">应用后请保存为新版本。发布到市场时，头像、欢迎内容和实际提问将公开。</span>
      <button v-if="!readonly && modelValue" type="button" class="ghost-btn restore" :disabled="imageBusy" @click="apply(null)"><AppIcon name="refresh" :size="14" />恢复默认</button>
      <button type="button" class="ghost-btn" @click="dialog.close()">{{ readonly ? '关闭' : '取消' }}</button>
      <button v-if="!readonly" type="button" class="primary-btn" :disabled="!!validation.error || disabled || imageBusy" @click="apply(validation.value)"><AppIcon name="check" :size="15" />应用设计</button>
    </footer>
  </dialog>
</template>

<style scoped>
.entry, header, footer, .card-row, .toggle-card, .section-title, .modes, .modes button, .section-title strong {
  display: flex;
  align-items: center;
  gap: 8px;
}
.entry {
  gap: 12px;
  min-width: 0;
  padding: 14px 16px;
  border: 1px solid var(--border);
  border-radius: var(--radius-md);
  container-type: inline-size;
}
.avatar-mode { flex-wrap: wrap; }
.avatar-row { display: flex; align-items: center; gap: 14px; min-height: 58px; }
.avatar-row select { padding-left: 10px; }
.avatar-actions { flex: 1; min-width: 0; display: grid; grid-template-columns: auto 1fr; gap: 4px 8px; }
.avatar-actions p { grid-column: 1 / -1; font-size: 12px; }
.replace-avatar, .remove-avatar { min-height: 32px; padding: 5px 9px; font-size: 13px; }
.remove-avatar {
  display: inline-flex;
  align-items: center;
  justify-self: end;
  gap: 5px;
  color: var(--muted-foreground);
  background: transparent;
  border: 0;
  border-radius: var(--radius-sm);
  cursor: pointer;
}
.remove-avatar:is(:hover, :focus-visible):not(:disabled) {
  color: var(--destructive);
  background: color-mix(in srgb, var(--destructive) 9%, transparent);
}
.avatar-actions button:disabled { cursor: wait; opacity: .6; }
.avatar-row + label { margin-top: 3px; }
.entry-text { min-width: 0; flex: 1; }
.entry-text p, .agent-name, .toggle-card span { white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
.entry-text p { margin-top: 3px; }
p { margin: 0; color: var(--muted-foreground); font-size: 12.5px; line-height: 1.6; overflow-wrap: anywhere; }
dialog {
  width: min(1160px, 96vw);
  height: min(760px, 94dvh);
  max-width: none;
  max-height: none;
  border: 1px solid var(--border);
  border-radius: var(--radius-lg);
  background: var(--background);
  color: var(--foreground);
  box-shadow: 0 24px 60px color-mix(in srgb, var(--foreground) 16%, transparent);
  margin: auto;
  padding: 0;
  font-size: 13px;
}
dialog[open] { display: grid; grid-template-rows: auto minmax(0, 1fr) auto; }
dialog::backdrop { background: color-mix(in srgb, var(--foreground) 32%, transparent); }
header, footer { padding: 12px 20px; }
header { border-bottom: 1px solid var(--border); min-width: 0; }
header h2 { margin: 0; font-size: 15px; flex: none; font-weight: 600; }
header button { margin-left: auto; }
.agent-name { color: var(--muted-foreground); border-left: 1px solid var(--border); padding-left: 14px; margin-left: 6px; }
.history { flex: none; color: var(--muted-foreground); }
footer { border-top: 1px solid var(--border); justify-content: flex-end; flex-wrap: wrap; }
footer span { flex: 1 1 200px; font-size: 12.5px; color: var(--muted-foreground); }
.restore { border-color: transparent; }
.error, .remove:hover:not(:disabled) { color: var(--destructive); }
.workspace { display: grid; grid-template-columns: clamp(348px, 34%, 404px) minmax(0, 1fr); min-width: 0; }
.editor, .preview { padding: 16px 20px; min-width: 0; overflow: auto; overscroll-behavior: contain; }
.editor, .card-fields, label { display: flex; flex-direction: column; gap: 9px; }
.editor > * { flex-shrink: 0; }
.pair { display: grid; gap: 10px; grid-template-columns: 94px minmax(0, 1fr); }
label { gap: 5px; min-width: 0; font-size: 12px; color: var(--muted-foreground); }
input, select, textarea {
  width: 100%;
  min-width: 0;
  font-size: 13px;
  line-height: 20px;
  padding: 7px 10px;
  border: 1px solid var(--border);
  border-radius: var(--radius-sm);
  color: var(--foreground);
  background: var(--background);
}
input, select { height: 36px; }
.choose-icon { position: relative; }
.choose-icon .icon { position: absolute; bottom: 10px; left: 10px; pointer-events: none; color: var(--foreground); }
select { padding: 0 3px 0 29px; cursor: pointer; }
textarea { resize: vertical; min-height: 56px; }
dialog :is(input, select, textarea):focus { border-color: var(--brand-accent); }
.section-title { justify-content: space-between; font-size: 13.5px; }
.editor .section-title:not(.avatar-mode) { border-top: 1px solid var(--border); margin-top: 3px; padding-top: 10px; }
.section-title .ghost-btn { padding: 5px 10px; }
.card-count { color: var(--muted-foreground); font-size: 12px; font-weight: 400; font-variant-numeric: tabular-nums; }
.no-cards { padding: 24px 12px; border: 1px dashed var(--border); border-radius: var(--radius-md); text-align: center; }
.item { border: 1px solid var(--border); border-radius: var(--radius-md); }
.expanded { border-color: color-mix(in srgb, var(--brand-accent) 32%, var(--border)); }
.expanded .card-row { background: var(--muted); border-radius: var(--radius-md) var(--radius-md) 0 0; }
.card-row { gap: 1px; padding: 4px 8px; }
.toggle-card, .modes button { border: 0; background: transparent; color: inherit; padding: 6px; cursor: pointer; border-radius: var(--radius-sm); }
.toggle-card { flex: 1; min-width: 0; padding-left: 2px; font-weight: 600; text-align: left; }
.toggle-card:hover { background: var(--secondary); }
.card-fields { padding: 9px 12px 12px; }
.preview {
  display: flex;
  flex-direction: column;
  gap: 16px;
  padding: 16px 24px 20px;
  border-left: 1px solid var(--border);
  background: var(--muted);
}
.modes { gap: 3px; padding: 3px; border-radius: var(--radius-md); background: var(--secondary); }
.modes button { gap: 6px; padding: 5px 10px; border: 1px solid transparent; font-size: 13px; color: var(--muted-foreground); }
.avatar-mode .modes button { padding: 4px 8px; }
.modes button:disabled { opacity: .6; cursor: wait; }
.modes [aria-pressed=true] { background: var(--background); border-color: var(--border); color: var(--foreground); }
.sheet {
  display: flex;
  flex: 1 0 auto;
  flex-direction: column;
  align-self: center;
  width: 100%;
  padding: clamp(32px, 8dvh, 72px) 20px 18px;
  border: 1px solid var(--border);
  border-radius: var(--radius-lg);
  background: var(--background);
}
.sheet.narrow { max-width: 360px; padding: 26px 16px 16px; }
.sheet .welcome-hero { margin-bottom: 24px; }
.question {
  display: flex;
  align-items: flex-start;
  gap: 8px;
  margin-top: auto;
  border: 1px solid var(--border);
  border-radius: var(--radius-lg);
  padding: 13px 14px;
  line-height: 1.6;
  white-space: pre-line;
}
.question .icon { margin-top: 3px; }
.question.filled { color: var(--foreground); border-color: color-mix(in srgb, var(--brand-accent) 32%, var(--border)); }
@container (max-width: 360px) {
  .entry-icon { display: none; }
  .entry-text p { font-size: 12px; }
  .entry .primary-btn { padding: 8px 10px; }
}
@media (max-width: 880px) {
  .workspace { display: block; overflow: auto; overscroll-behavior: contain; }
  .editor, .preview, header, footer { padding: 13px; }
  .preview { border: 0; border-top: 1px solid var(--border); }
  .agent-name { display: none; }
  .sheet { padding: 28px 12px 12px; }
  .card-row { padding: 6px; }
  .card-row .icon-btn { width: 32px; height: 32px; }
  footer span { flex-basis: 100%; }
  footer button { padding-inline: 10px; }
}
@media (max-width: 420px) {
  .avatar-row { gap: 10px; }
  .avatar-actions button { min-height: 38px; }
  dialog { width: 100vw; height: 100dvh; border: none; border-radius: 0; }
  footer { padding-bottom: max(12px, env(safe-area-inset-bottom)); }
  .pair { gap: 7px; }
}
</style>
