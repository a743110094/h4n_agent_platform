<script setup>
import { nextTick, ref } from 'vue'
import AppIcon from './AppIcon.vue'
import McpBindings from './McpBindings.vue'
import { createAgent } from '@/stores/app.js'

const emit = defineEmits(['created'])
const dialog = ref(null)
const name = ref('')
const ids = ref([])
const busy = ref(false)
const error = ref('')
const opened = ref(false)

async function open() {
  opened.value = true
  name.value = ''
  ids.value = []
  error.value = ''
  await nextTick()
  if (dialog.value && !dialog.value.open) dialog.value.showModal()
}

function close() {
  if (busy.value) return
  dialog.value?.close()
}

function onBackdropClick(event) {
  if (!busy.value && event.target === dialog.value) close()
}

function onCancel(event) {
  event.preventDefault()
  if (!busy.value) close()
}

async function submit() {
  if (busy.value) return
  busy.value = true
  error.value = ''
  try {
    const result = await createAgent(name.value, ids.value)
    if (result.ok) {
      dialog.value.close()
      emit('created', result.agent)
    } else error.value = result.error
  } finally {
    busy.value = false
  }
}

defineExpose({ open })
</script>

<template>
  <dialog
    ref="dialog"
    class="create-agent-dialog"
    aria-labelledby="create-agent-title"
    aria-describedby="create-agent-description"
    @close="opened = false"
    @click="onBackdropClick"
    @cancel="onCancel"
  >
    <form v-if="opened" :aria-busy="busy" @submit.prevent="submit">
      <header>
        <span class="title-icon" aria-hidden="true"><AppIcon name="sparkle" :size="18" filled /></span>
        <div class="title-copy">
          <h2 id="create-agent-title">新建智能体应用</h2>
          <p id="create-agent-description">为智能体命名，并按需绑定连接器。</p>
        </div>
        <button type="button" class="icon-btn close-btn" aria-label="关闭新建智能体应用" :disabled="busy" @click="close">
          <AppIcon name="x" :size="17" />
        </button>
      </header>

      <div class="body">
        <label class="field">
          <span>智能体应用名称 <strong>必填</strong></span>
          <input
            v-model.trim="name"
            type="text"
            required
            autofocus
            :disabled="busy"
            placeholder="例如：数据分析助手"
          >
        </label>
        <McpBindings v-model="ids" :disabled="busy" />
        <p v-if="error" class="form-error" role="alert">{{ error }}</p>
      </div>

      <footer>
        <button type="button" class="ghost-btn" :disabled="busy" @click="close">取消</button>
        <button type="submit" class="primary-btn" :disabled="busy || !name">{{ busy ? '创建中…' : '创建' }}</button>
      </footer>
    </form>
  </dialog>
</template>

<style scoped>
.create-agent-dialog {
  width: min(560px, calc(100vw - 28px));
  max-width: none;
  max-height: min(88dvh, 720px);
  margin: auto;
  padding: 0;
  overflow: hidden;
  border: 1px solid var(--border);
  border-radius: var(--radius-lg);
  background: var(--background);
  color: var(--foreground);
  box-shadow: 0 24px 60px color-mix(in srgb, var(--foreground) 24%, transparent);
}
.create-agent-dialog::backdrop {
  background: color-mix(in srgb, var(--foreground) 32%, transparent);
}
.create-agent-dialog form {
  display: flex;
  flex-direction: column;
  max-height: min(88dvh, 720px);
}
header {
  display: flex;
  align-items: center;
  gap: 11px;
  flex: 0 0 auto;
  padding: 15px 14px 15px 18px;
  border-bottom: 1px solid var(--border);
}
.title-icon {
  display: grid;
  place-items: center;
  width: 36px;
  height: 36px;
  flex: 0 0 auto;
  border-radius: var(--radius-md);
  background: color-mix(in srgb, var(--brand-accent) 12%, transparent);
  color: var(--brand-accent);
}
.title-copy {
  flex: 1;
  min-width: 0;
}
header h2 {
  margin: 0;
  font-size: 16px;
  font-weight: 650;
  line-height: 1.35;
}
header p {
  margin: 3px 0 0;
  color: var(--muted-foreground);
  font-size: 12.5px;
  line-height: 1.55;
}
.close-btn {
  margin-left: auto;
}
.body {
  display: flex;
  flex: 1;
  flex-direction: column;
  gap: 16px;
  min-height: 0;
  padding: 18px;
  overflow-y: auto;
  overscroll-behavior: contain;
}
.field {
  display: flex;
  flex-direction: column;
  gap: 6px;
}
.field > span {
  color: var(--muted-foreground);
  font-size: 12.5px;
  font-weight: 550;
}
.field strong {
  color: var(--destructive);
  font-size: 11.5px;
  font-weight: 500;
}
.field input {
  width: 100%;
  min-width: 0;
  padding: 9px 11px;
  border: 1px solid var(--border);
  border-radius: var(--radius-sm);
  background: var(--background);
  color: var(--foreground);
  font-size: 14px;
  line-height: 1.5;
}
.field input::placeholder {
  color: color-mix(in srgb, var(--muted-foreground) 70%, transparent);
}
.field input:focus-visible {
  border-color: color-mix(in srgb, var(--brand-accent) 55%, var(--border));
  outline: 2px solid color-mix(in srgb, var(--brand-accent) 32%, transparent);
  outline-offset: 1px;
}
.form-error {
  margin: -4px 0 0;
  padding: 9px 11px;
  border: 1px solid color-mix(in srgb, var(--destructive) 35%, var(--border));
  border-radius: var(--radius-sm);
  background: color-mix(in srgb, var(--destructive) 8%, transparent);
  color: var(--destructive);
  font-size: 12.5px;
  line-height: 1.55;
}
footer {
  display: flex;
  justify-content: flex-end;
  gap: 8px;
  flex: 0 0 auto;
  padding: 14px 18px;
  border-top: 1px solid var(--border);
}

@media (max-width: 420px) {
  .create-agent-dialog {
    width: calc(100vw - 20px);
    max-height: calc(100dvh - 20px);
  }
  .create-agent-dialog form {
    max-height: calc(100dvh - 20px);
  }
  header {
    padding: 13px 12px 13px 14px;
  }
  .body {
    padding: 14px;
  }
  footer {
    padding: 12px 14px;
  }
}
</style>
