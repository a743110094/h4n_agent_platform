<script setup>
import { computed, onBeforeUnmount, ref, watch } from 'vue'

import McpBindings from '@/components/McpBindings.vue'
import WelcomeDesigner from '@/components/WelcomeDesigner.vue'
import { askConfirm } from '@/lib/dialog.js'
import { copyToClipboard } from '@/lib/debug-bundle.js'
import { embedUrl } from '@/lib/route.js'
import {
  deleteAgent, loadAgent, saveAgent, state,
} from '@/stores/app.js'
import { TOOL_LABELS } from '@/modules/chat/tools.js'

/**
 * 面板里编辑的那个 agent。
 *
 * 与"当前选中的 agent"分开存：换选择会开新对话，而面板可能正停在某一版上翻。
 * `viewVersion` 非空即只读预览某一版 —— 历史版本**不提供编辑**，
 * 要改就"回到这一版再存成新的"，否则乐观锁的语义会变得含糊。
 */
const loaded = ref(null)
const viewVersion = ref(0)
const saving = ref(false)
const note = ref('')
const noteWarn = ref(false)
const copiedEmbedUrl = ref(false)

const form = ref(null)
const lists = [
  { key: 'starterPrompts', label: '起始提示词（按显示顺序，最多 5 条）' },
  { key: 'knowledgeBaseIds', label: '知识库 ID（不授予访问权限）' },
]
const codePoints = text => [...text].length
const welcomeLength = computed(() => codePoints(form.value?.welcomeWords || ''))
const domain = computed(() => form.value?.domain.trim() ?? '')
const tags = computed(() => form.value?.tags.map(tag => tag.trim()) ?? [])
const valid = computed(() => form.value && welcomeLength.value <= 200 && codePoints(domain.value) <= 24
  && tags.value.length <= 5 && tags.value.every(tag => tag && codePoints(tag) <= 12)
  && lists.every(({ key }) => form.value[key].every(item => item.trim())))
let readId = 0
onBeforeUnmount(() => { readId++ })

const props = defineProps({ agentId: { type: String, required: true } })
const emit = defineEmits(['done'])
const agentId = computed(() => props.agentId)
const isHistorical = computed(() => Boolean(viewVersion.value) && viewVersion.value !== loaded.value?.currentVersion)

/** 这一版能选回去的版本号。新→旧，当前那一版排在最前 */
const versions = computed(() => {
  const head = state.agents.find(agent => agent.id === props.agentId)
  const top = head?.currentVersion || loaded.value?.currentVersion || 1
  return Array.from({ length: top }, (_, index) => top - index)
})

/** 可用技能。`state.skills` 是平台 + 个人的并集，与 run 期用的是同一份 */
const skillOptions = computed(() => state.skills.map((skill) => ({
  name: skill.name,
  label: skill.displayName || skill.name,
})))

/**
 * 可勾选的工具。
 *
 * 只有**插件工具**在这个清单里：沙盒版 bash / read / write / edit 是每轮都给的，
 * 白名单挡不住它们（见 run-service 的注释）。把它们列进来会假装能关，
 * 而勾掉之后什么也不会发生。
 */
const toolOptions = Object.entries(TOOL_LABELS)
  .filter(([name]) => !['bash', 'read', 'write', 'edit'].includes(name))
  .map(([name, label]) => ({ name, label }))

async function reload(version) {
  const request = ++readId
  loaded.value = null
  if (!agentId.value) return
  const record = await loadAgent(agentId.value, version || undefined)
  if (request !== readId) return
  if (!record) {
    // 那一版被清理了（服务端只留最近若干版）。退回当前版本，并说清楚为什么
    if (version) {
      note.value = `第 ${version} 版已被清理，只能看剩下的版本`
      noteWarn.value = true
      return reload(0)
    }
    return
  }
  loaded.value = record
  viewVersion.value = record.version || version || 0
  form.value = {
    domain: record.domain ?? '',
    tags: [...(record.tags ?? [])],
    welcomeWords: record.welcomeWords ?? '',
    welcomeDesign: record.welcomeDesign ?? null,
    starterPrompts: [...(record.starterPrompts ?? [])],
    knowledgeBaseIds: [...(record.knowledgeBaseIds ?? [])],
    name: record.name || '',
    description: record.description || '',
    systemPrompt: record.systemPrompt || '',
    skills: [...(record.skills || [])],
    mcpServerIds: [...(record.mcpServerIds || [])],
    tools: [...(record.tools || [])],
  }
}

// 选中换了 / 面板每次打开都重新取：列表里只有头记录，正文得单独拿
watch(agentId, () => {
  note.value = ''
  noteWarn.value = false
  reload(0)
}, { immediate: true, flush: 'sync' })

function moveUp(list, index) {
  list.splice(index - 1, 0, ...list.splice(index, 1))
}

function toggle(list, name) {
  const index = list.indexOf(name)
  if (index >= 0) list.splice(index, 1)
  else list.push(name)
}

async function onSave() {
  const head = loaded.value
  if (!head || saving.value || isHistorical.value || !valid.value) return
  const request = readId
  saving.value = true
  note.value = ''
  try {
    const result = await saveAgent(head.id, {
      domain: domain.value,
      tags: tags.value,
      welcomeWords: form.value.welcomeWords,
      welcomeDesign: form.value.welcomeDesign,
      starterPrompts: [...form.value.starterPrompts],
      knowledgeBaseIds: [...form.value.knowledgeBaseIds],
      name: form.value.name.trim(),
      description: form.value.description.trim(),
      systemPrompt: form.value.systemPrompt,
      skills: form.value.skills,
      mcpServerIds: form.value.mcpServerIds,
      tools: form.value.tools,
    }, head.currentVersion)

    if (request !== readId) return
    if (result.conflict) {
      /**
       * 别人先改了。**不自动合并也不自动重试** —— 那等于把对方刚写的内容盖掉。
       * 重新载入最新版，让用户看清之后再决定要不要重新改一遍。
       */
      note.value = `这个智能体应用已被别处改成第 ${result.currentVersion} 版，已载入最新内容，请确认后重新保存`
      noteWarn.value = true
      await reload(0)
      return
    }
    if (!result.ok) return
    emit('done')
  } finally {
    saving.value = false
  }
}

async function onDelete() {
  const head = loaded.value
  if (!head) return
  const ok = await askConfirm({
    title: `删除智能体应用「${head.name}」`,
    message: '这个智能体应用的所有历史版本都会被删除，此操作不可恢复。\n用它开过的对话不会被删除，但会退回通用智能体应用。',
    confirmText: '删除',
    danger: true,
  })
  if (!ok) return
  if (await deleteAgent(head.id)) emit('done')
}

async function copyEmbedUrl() {
  if (!agentId.value) return
  copiedEmbedUrl.value = await copyToClipboard(embedUrl(agentId.value))
  if (copiedEmbedUrl.value) setTimeout(() => { copiedEmbedUrl.value = false }, 1500)
}
</script>

<template>
  <section class="agent-editor" aria-label="编辑智能体应用">
    <h2>编辑智能体应用</h2>
    <div v-if="!loaded" class="empty">
      <p class="panel-note">正在读取…</p>
    </div>

    <template v-else>
      <div class="version-bar">
        <label class="version">
          <span>版本</span>
          <select :value="viewVersion || loaded.currentVersion" @change="reload(Number($event.target.value))">
            <option v-for="v in versions" :key="v" :value="v">
              第 {{ v }} 版{{ v === loaded.currentVersion ? '（当前）' : '' }}
            </option>
          </select>
        </label>
        <span v-if="isHistorical" class="readonly-tag">只读预览</span>
        <button type="button" class="ghost-btn embed-copy" :title="copiedEmbedUrl ? '已复制内嵌地址' : '复制内嵌地址'" @click="copyEmbedUrl">
          {{ copiedEmbedUrl ? '已复制' : '复制内嵌地址' }}
        </button>
      </div>

      <p v-if="note" class="panel-note" :class="{ warn: noteWarn }">{{ note }}</p>

      <p v-if="isHistorical" class="panel-note">
        历史版本只能看。要改它，切回当前版本改，或者把这里的内容复制过去。
      </p>

      <label class="field">
        <span>名称</span>
        <input v-model="form.name" type="text" :disabled="isHistorical" />
      </label>

      <label class="field">
        <span>一句话说明</span>
        <input v-model="form.description" type="text" placeholder="可选" :disabled="isHistorical" />
      </label>

      <WelcomeDesigner
        v-model="form.welcomeDesign" :name="form.name" :readonly="isHistorical" :disabled="saving"
      />
      <p v-if="form.welcomeDesign" class="panel-note">
        自定义欢迎页会替代下方欢迎语和起始提示词。原内容保留，市场列表仍可显示第一条起始提示词。
      </p>
      <label class="field">
        <span>欢迎语（{{ welcomeLength }} / 200 字）</span>
        <textarea v-model="form.welcomeWords" rows="2" :disabled="isHistorical" />
      </label>
      <div v-for="list in lists" :key="list.key" class="field">
        <span>{{ list.label }}</span>
        <div v-for="(_, i) in form[list.key]" :key="i" class="starter-row">
          <textarea v-model="form[list.key][i]" rows="1" :aria-label="`${list.label} ${i + 1}`" :disabled="isHistorical" />
          <button v-if="!isHistorical && list.key === 'starterPrompts'" type="button" class="ghost-btn" :disabled="!i" @click="moveUp(form.starterPrompts, i)">上移</button>
          <button v-if="!isHistorical" type="button" class="ghost-btn" @click="form[list.key].splice(i, 1)">移除</button>
        </div>
        <button v-if="!isHistorical" type="button" class="ghost-btn" :disabled="list.key === 'starterPrompts' && form.starterPrompts.length >= 5" @click="form[list.key].push('')">添加</button>
      </div>

      <label class="field">
        <span>业务领域（{{ codePoints(domain) }} / 24 字）</span>
        <input v-model="form.domain" type="text" placeholder="可选" :disabled="isHistorical" />
      </label>
      <div class="field">
        <span>专长标签（最多 5 个，每个 1–12 字）</span>
        <div v-for="(_, i) in form.tags" :key="i" class="starter-row">
          <input v-model="form.tags[i]" type="text" :aria-label="`专长标签 ${i + 1}`" :disabled="isHistorical" />
          <button v-if="!isHistorical" type="button" class="ghost-btn" :aria-label="`移除标签 ${i + 1}`" @click="form.tags.splice(i, 1)">移除</button>
        </div>
        <button v-if="!isHistorical" type="button" class="ghost-btn" :disabled="form.tags.length >= 5" @click="form.tags.push('')">添加标签</button>
      </div>

      <McpBindings v-model="form.mcpServerIds" :disabled="isHistorical" />
      <label class="field grow">
        <span>角色提示（每一轮都进系统提示）</span>
        <textarea
          v-model="form.systemPrompt"
          :disabled="isHistorical"
          placeholder="例：&#10;你是数据分析助手。只读查询，先看表结构再写 SQL，结果超过 200 行就分页。"
        />
      </label>

      <div class="field">
        <span>带的技能（一个都不勾 = 这个智能体应用不带任何技能）</span>
        <div class="chips">
          <button
            v-for="skill in skillOptions"
            :key="skill.name"
            type="button"
            class="chip"
            :class="{ on: form.skills.includes(skill.name) }"
            :disabled="isHistorical"
            @click="toggle(form.skills, skill.name)"
          >
            {{ skill.label }}
          </button>
          <span v-if="!skillOptions.length" class="hint">这个部署没有可用技能</span>
        </div>
      </div>

      <div class="field">
        <span>可用工具（勾选＝该智能体可用；一个都不勾＝不给任何插件工具；bash / 读写文件始终可用）</span>
        <div class="chips">
          <button
            v-for="tool in toolOptions"
            :key="tool.name"
            type="button"
            class="chip"
            :class="{ on: form.tools.includes(tool.name) }"
            :disabled="isHistorical"
            @click="toggle(form.tools, tool.name)"
          >
            {{ tool.label }}
          </button>
          <span v-if="!toolOptions.length" class="hint">这个部署没有可配置的插件工具</span>
          <span v-else class="hint">「GenUI 表单」「主动提问」还需在系统设置 → 功能模块里开启「Agent 结构化交互（表单 / 提问）」，且使用该智能体的用户在「结构化交互用户白名单」内（留空＝所有登录用户）才生效</span>
        </div>
      </div>
    </template>

    <footer>
      <button type="button" class="ghost-btn" :disabled="saving" @click="emit('done')">取消</button>
      <template v-if="loaded">
        <button
          v-if="!isHistorical"
          type="button"
          class="primary-btn"
          :disabled="saving || !valid"
          @click="onSave"
        >
          {{ saving ? '保存中…' : '保存为新版本' }}
        </button>
        <button v-else type="button" class="primary-btn" @click="reload(0)">回到当前版本</button>
        <span class="spacer" />
        <button type="button" class="ghost-btn danger" @click="onDelete">删除</button>
      </template>
    </footer>
  </section>
</template>

<style scoped>
.agent-editor { display: grid; gap: 16px; max-width: 760px; }
footer { display: flex; flex-wrap: wrap; gap: 8px; }
.empty {
  display: flex;
  flex-direction: column;
  gap: 12px;
  align-items: flex-start;
}
.version-bar {
  display: flex;
  align-items: center;
  gap: 10px;
  margin-bottom: 4px;
}
.embed-copy {
  margin-left: auto;
  white-space: nowrap;
}
.version {
  display: flex;
  align-items: center;
  gap: 6px;
  color: var(--muted-foreground);
  font-size: 12px;
}
.version select {
  padding: 5px 8px;
  border: 1px solid var(--border);
  border-radius: var(--radius-sm);
  background: var(--background);
  color: var(--foreground);
  font-size: 12.5px;
}
.readonly-tag {
  padding: 2px 8px;
  border: 1px solid var(--border);
  border-radius: 999px;
  color: var(--muted-foreground);
  font-size: 11px;
}
.field {
  display: flex;
  flex-direction: column;
  gap: 5px;
}
.field.grow {
  flex: 1;
  min-height: 200px;
}
.field > span {
  color: var(--muted-foreground);
  font-size: 12px;
}
.field input,
.field textarea {
  width: 100%;
  padding: 8px 11px;
  border: 1px solid var(--border);
  border-radius: var(--radius-sm);
  outline: 0;
  background: var(--background);
  color: var(--foreground);
  font-size: 13px;
}
.field textarea {
  flex: 1;
  min-height: 180px;
  font-family: var(--font-mono);
  font-size: 12.5px;
  line-height: 1.65;
  resize: none;
}
.starter-row { display: flex; gap: 6px; }
.field:not(.grow) textarea { min-height: 0; resize: vertical; }
.field input:focus,
.field textarea:focus {
  border-color: color-mix(in srgb, var(--brand-accent) 45%, var(--border));
}
.field input:disabled,
.field textarea:disabled {
  opacity: 0.7;
}
.chips {
  display: flex;
  flex-wrap: wrap;
  gap: 6px;
}
.chip {
  padding: 4px 10px;
  border: 1px solid var(--border);
  border-radius: 999px;
  background: var(--background);
  color: var(--muted-foreground);
  font-size: 12px;
  cursor: pointer;
}
.chip.on {
  border-color: color-mix(in srgb, var(--brand-accent) 55%, var(--border));
  background: color-mix(in srgb, var(--brand-accent) 12%, var(--background));
  color: var(--foreground);
}
.chip:disabled {
  cursor: default;
  opacity: 0.7;
}
.hint {
  color: var(--muted-foreground);
  font-size: 12px;
}
.spacer {
  flex: 1;
}
</style>
