<script setup>
/**
 * 记忆管理。个人 / 项目 / 会话三层记忆的独立维护界面。
 *
 * ── 为什么从抽屉搬出来 ────────────────────────────────────────────────
 *
 * 抽屉适合"边聊边看一眼"，而记忆是**要整理的东西**：三条以上就得比较、筛选、
 * 把会话里临时记下的东西提升成项目记忆。这些动作需要一个完整的页面，
 * 而不是右边那一条 420px。
 *
 * 布局参照「生态连接器」：顶部一条头、一块概览、下面按作用域分组的清单。
 * 三个作用域不是三个功能，是同一份数据的三层作用域 —— 所以用同一套卡片、
 * 同一套操作，只在「能提升到哪一层」上不同。
 */
import { computed, onMounted, ref, watch } from 'vue'

import AppIcon from '@/components/AppIcon.vue'
import { askConfirm, askText } from '@/lib/dialog.js'
import { state } from '@/stores/app.js'
import {
  SCOPE_LABEL, addMemoryFact, loadAllMemory, memoryCount, memoryFacts,
  promoteMemoryFacts, removeMemoryFact, scopeAvailable, setMemoryScope, updateMemoryFact,
} from '@/stores/memory.js'

const SCOPES = [
  { id: 'personal', label: '个人记忆', icon: 'user', hint: '每一轮对话都会带上；助手也可以自己增删。' },
  { id: 'project', label: '项目记忆', icon: 'folder', hint: '只有当前项目下的对话会带上它。' },
  { id: 'session', label: '会话记忆', icon: 'database', hint: '只属于当前这条对话，会话删了就没了。' },
]

const query = ref('')
const busy = ref(false)

const scope = computed(() => state.memoryScope)
const current = computed(() => SCOPES.find((item) => item.id === scope.value) || SCOPES[0])
const facts = computed(() => memoryFacts(scope.value))
const shown = computed(() => {
  const term = query.value.trim().toLowerCase()
  return term ? facts.value.filter((fact) => fact.text.toLowerCase().includes(term)) : facts.value
})

/** 当前作用域能不能往某一层提升：会话 → 个人/项目，项目 → 个人 */
function canPromoteTo(target) {
  if (target === scope.value) return false
  if (scope.value === 'personal') return false
  if (scope.value === 'project') return target === 'personal'
  if (scope.value === 'session') return target === 'personal' || (target === 'project' && Boolean(state.projectId))
  return false
}

function promoteBlocker(target) {
  if (target === 'project' && !state.projectId) return '先在左侧选择一个项目，才能加入项目记忆'
  return ''
}

async function onAdd() {
  const text = await askText({
    title: `新增一条${SCOPE_LABEL[scope.value]}`,
    message: current.value.hint,
    label: '内容',
    placeholder: '例：偏好简短直接的回答',
    confirmText: '加入',
  })
  if (!text) return
  busy.value = true
  try {
    if (await addMemoryFact(scope.value, text)) query.value = ''
  } finally {
    busy.value = false
  }
}

async function onEdit(fact) {
  const text = await askText({
    title: '编辑这条记忆',
    label: '内容',
    value: fact.text,
    confirmText: '保存',
  })
  if (text === null || !text.trim() || text.trim() === fact.text) return
  busy.value = true
  try {
    await updateMemoryFact(scope.value, fact, text)
  } finally {
    busy.value = false
  }
}

async function onRemove(fact) {
  if (!await askConfirm({
    title: '删除这条记忆',
    message: `「${fact.text}」将从${SCOPE_LABEL[scope.value]}中移除，此操作不可恢复。`,
    confirmText: '删除',
    danger: true,
  })) return
  busy.value = true
  try {
    await removeMemoryFact(scope.value, fact)
  } finally {
    busy.value = false
  }
}

async function onPromote(list, target) {
  if (!list.length) return
  busy.value = true
  try {
    await promoteMemoryFacts({ from: scope.value, to: target, facts: list })
  } finally {
    busy.value = false
  }
}

function onPromoteAll(target) {
  if (!shown.value.length) return
  return onPromote(shown.value, target)
}

onMounted(() => loadAllMemory(true))
// 切项目、切会话：会话/项目那两层的"当前那份"换了，页面上的内容要跟着换
watch(() => [state.projectId, state.activeKey], () => loadAllMemory(true))
</script>

<template>
  <main class="memory">
    <header class="memory-head">
      <button
        v-if="state.sidebarCollapsed"
        type="button"
        class="icon-btn"
        title="展开会话列表"
        @click="state.sidebarCollapsed = false"
      >
        <AppIcon name="panel-open" :size="17" />
      </button>
      <AppIcon name="brain" :size="16" class="head-icon" />
      <span class="head-title">记忆管理</span>
      <span class="breadcrumb"><AppIcon name="chevron-right" :size="13" />{{ current.label }}</span>
    </header>

    <div class="viewport">
      <div class="content">
        <section class="overview">
          <div class="overview-copy">
            <span class="overview-kicker"><AppIcon name="brain" :size="13" /> MEMORY</span>
            <h1>记忆管理</h1>
            <p>跨会话沉淀的事实。按作用域分成三层：个人的随身带，项目的随项目走，会话的只在这次对话里。</p>
          </div>
          <div class="overview-count">
            <strong>{{ memoryCount('personal') + memoryCount('project') + memoryCount('session') }}</strong>
            <span>条记忆</span>
          </div>
        </section>

        <div class="scope-switch" role="group" aria-label="记忆作用域">
          <button
            v-for="item in SCOPES"
            :key="item.id"
            type="button"
            :aria-pressed="scope === item.id"
            :disabled="!scopeAvailable(item.id)"
            :title="scopeAvailable(item.id) ? item.hint : (item.id === 'project' ? '先选择一个项目' : '先开一条会话')"
            @click="setMemoryScope(item.id)"
          >
            <AppIcon :name="item.icon" :size="15" />{{ item.label }}
            <span class="tab-count">{{ scopeAvailable(item.id) ? memoryCount(item.id) : '—' }}</span>
          </button>
        </div>

        <p class="scope-hint">{{ current.hint }}</p>

        <div class="toolbar">
          <label class="search" data-control-boundary>
            <AppIcon name="search" :size="16" />
            <input v-model="query" type="search" aria-label="搜索记忆" placeholder="搜索这一层的记忆" />
          </label>
          <button type="button" class="primary-btn" :disabled="busy || !scopeAvailable(scope)" @click="onAdd">
            <AppIcon name="plus" :size="16" />新增一条
          </button>
          <button
            v-for="target in ['project', 'personal']"
            v-show="canPromoteTo(target)"
            :key="target"
            type="button"
            class="ghost-btn"
            :disabled="busy || !shown.length || Boolean(promoteBlocker(target))"
            :title="promoteBlocker(target) || `把当前列表全部加入${SCOPE_LABEL[target]}`"
            @click="onPromoteAll(target)"
          >
            <AppIcon name="arrow-up" :size="15" />全部加入{{ SCOPE_LABEL[target] }}
          </button>
          <button type="button" class="icon-btn refresh" title="重新加载" :disabled="state.memoryLoading" @click="loadAllMemory(true)">
            <AppIcon name="refresh" :size="16" />
          </button>
        </div>

        <p v-if="state.memoryNote" class="note" :class="{ warn: state.memoryNoteWarn }" role="status">{{ state.memoryNote }}</p>

        <template v-if="scopeAvailable(scope)">
          <ul v-if="shown.length" class="fact-list">
            <li v-for="fact in shown" :key="fact.key" class="fact">
              <div class="fact-main">
                <span class="fact-dot" />
                <p>{{ fact.text }}</p>
                <span v-if="fact.date" class="fact-date">{{ fact.date }}</span>
              </div>
              <div class="fact-actions">
                <template v-for="target in ['project', 'personal']" :key="target">
                  <button
                    v-if="canPromoteTo(target)"
                    type="button"
                    class="tiny-btn"
                    :disabled="busy || Boolean(promoteBlocker(target))"
                    :title="promoteBlocker(target) || `加入${SCOPE_LABEL[target]}`"
                    @click="onPromote([fact], target)"
                  >
                    <AppIcon name="arrow-up" :size="13" />{{ SCOPE_LABEL[target] }}
                  </button>
                </template>
                <button type="button" class="icon-btn" title="编辑" :disabled="busy" @click="onEdit(fact)">
                  <AppIcon name="pencil" :size="15" />
                </button>
                <button type="button" class="icon-btn danger" title="删除" :disabled="busy" @click="onRemove(fact)">
                  <AppIcon name="trash" :size="15" />
                </button>
              </div>
            </li>
          </ul>

          <div v-else class="empty">
            <AppIcon :name="query ? 'search' : 'brain'" :size="24" />
            <h2>{{ query ? '没有匹配的记忆' : `还没有${current.label}` }}</h2>
            <p v-if="query">换个关键词试试，或者先清空搜索。</p>
            <p v-else-if="scope === 'session'">
              在当前会话里，助手用记忆工具记下的东西会先落在这里；也可以点「新增一条」自己写。
            </p>
            <p v-else>助手会在对话中自动沉淀，也可以点「新增一条」手动补充。</p>
            <button v-if="query" type="button" class="ghost-btn" @click="query = ''">清除搜索</button>
          </div>
        </template>

        <div v-else class="empty">
          <AppIcon :name="current.icon" :size="24" />
          <h2>{{ scope === 'project' ? '还没有选择项目' : '还没有当前会话' }}</h2>
          <p>{{ scope === 'project' ? '在左侧选一个项目，它的记忆会出现在这里。' : '发一条消息之后，这一层才有可以维护的内容。' }}</p>
        </div>
      </div>
    </div>
  </main>
</template>

<style scoped>
.memory {
  display: flex;
  flex: 1;
  flex-direction: column;
  min-width: 0;
  background: var(--background);
  container-type: inline-size;
}
.memory-head {
  display: flex;
  flex: 0 0 var(--head-h);
  align-items: center;
  gap: 9px;
  padding: 0 18px;
  border-bottom: 1px solid var(--border);
  font-size: 14px;
}
.head-title { font-weight: 650; white-space: nowrap; }
.head-icon { color: var(--brand-accent); }
.breadcrumb {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  color: var(--muted-foreground);
  min-width: 0;
  overflow: hidden;
  white-space: nowrap;
}
.viewport { flex: 1; min-height: 0; overflow-y: auto; }
.content { width: min(1000px, 100%); margin: 0 auto; padding: 30px clamp(16px, 4cqw, 48px) 24px; }

.overview {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 16px;
  padding: 22px 24px;
  border: 1px solid var(--border);
  border-radius: var(--radius-lg);
  background: color-mix(in srgb, var(--brand-accent) 4%, var(--background));
}
.overview-kicker {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  color: var(--brand-accent);
  font-size: 11px;
  font-weight: 650;
  letter-spacing: .08em;
}
.overview h1 { margin: 8px 0 6px; font-size: 24px; }
.overview p { margin: 0; max-width: 620px; color: var(--muted-foreground); font-size: 13px; line-height: 1.6; }
.overview-count {
  display: grid;
  justify-items: center;
  flex: 0 0 auto;
  padding: 0 14px;
}
.overview-count strong { font-size: 30px; line-height: 1.1; }
.overview-count span { color: var(--muted-foreground); font-size: 12px; }

.scope-switch {
  display: flex;
  gap: 6px;
  margin-top: 18px;
  padding: 4px;
  border-radius: var(--radius-md);
  background: var(--secondary);
}
.scope-switch button {
  display: inline-flex;
  flex: 1;
  align-items: center;
  justify-content: center;
  gap: 7px;
  padding: 8px 12px;
  border: 0;
  border-radius: var(--radius-sm);
  background: transparent;
  color: var(--muted-foreground);
  font: inherit;
  font-size: 13px;
  cursor: pointer;
}
.scope-switch button[aria-pressed="true"] {
  background: var(--background);
  color: var(--foreground);
  font-weight: 600;
  box-shadow: 0 1px 2px #0001;
}
.scope-switch button:disabled { opacity: .45; cursor: not-allowed; }
.tab-count {
  padding: 0 7px;
  border-radius: 999px;
  background: var(--secondary);
  font-size: 11px;
}
.scope-switch button[aria-pressed="true"] .tab-count { background: color-mix(in srgb, var(--brand-accent) 12%, var(--background)); color: var(--brand-accent); }

.scope-hint { margin: 10px 2px 0; color: var(--muted-foreground); font-size: 12px; }

.toolbar {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 9px;
  margin: 16px 0 12px;
}
.search {
  display: inline-flex;
  flex: 1;
  align-items: center;
  gap: 8px;
  min-width: 180px;
  padding: 0 11px;
  border: 1px solid var(--border);
  border-radius: var(--radius-sm);
  background: var(--background);
  color: var(--muted-foreground);
}
.search input { flex: 1; min-width: 0; padding: 8px 0; border: 0; outline: 0; background: transparent; color: var(--foreground); font: inherit; font-size: 13px; }
.refresh { color: var(--muted-foreground); }

.note { margin: 0 0 10px; color: var(--muted-foreground); font-size: 12.5px; }
.note.warn { color: var(--warning); }

.fact-list {
  display: flex;
  flex-direction: column;
  gap: 8px;
  margin: 0;
  padding: 0;
  list-style: none;
}
.fact {
  display: flex;
  align-items: center;
  gap: 12px;
  padding: 12px 14px;
  border: 1px solid var(--border);
  border-radius: var(--radius-md);
  background: var(--background);
  transition: border-color 140ms, background 140ms;
}
.fact:hover { border-color: color-mix(in srgb, var(--brand-accent) 40%, var(--border)); background: color-mix(in srgb, var(--brand-accent) 2%, var(--background)); }
.fact-main { display: flex; flex: 1; align-items: center; gap: 10px; min-width: 0; }
.fact-main p { flex: 1; min-width: 0; margin: 0; font-size: 13.5px; line-height: 1.6; overflow-wrap: anywhere; }
.fact-dot { flex: 0 0 auto; width: 6px; height: 6px; border-radius: 50%; background: var(--brand-accent); }
.fact-date { flex: 0 0 auto; color: var(--muted-foreground); font-size: 11.5px; font-family: var(--font-mono); }
.fact-actions { display: flex; flex: 0 0 auto; align-items: center; gap: 4px; }
.tiny-btn {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  padding: 4px 8px;
  border: 1px solid var(--border);
  border-radius: 999px;
  background: var(--background);
  color: var(--muted-foreground);
  font: inherit;
  font-size: 11.5px;
  cursor: pointer;
  white-space: nowrap;
}
.tiny-btn:hover:not(:disabled) { border-color: color-mix(in srgb, var(--brand-accent) 55%, var(--border)); color: var(--brand-accent); }
.tiny-btn:disabled { opacity: .5; cursor: not-allowed; }
.icon-btn.danger:hover { color: var(--destructive); }

.empty {
  display: grid;
  justify-items: center;
  gap: 9px;
  padding: 46px 12px;
  border: 1px dashed var(--border);
  border-radius: var(--radius-lg);
  text-align: center;
  color: var(--muted-foreground);
}
.empty h2 { margin: 0; color: var(--foreground); font-size: 15px; }
.empty p { margin: 0; max-width: 460px; font-size: 12.5px; line-height: 1.6; }

@container (max-width: 620px) {
  .overview { flex-direction: column; align-items: flex-start; }
  .overview-count { padding: 0; }
  .scope-switch { flex-direction: column; }
  .fact { flex-wrap: wrap; }
  .fact-actions { width: 100%; justify-content: flex-end; }
}
</style>
