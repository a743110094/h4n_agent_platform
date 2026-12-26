<script setup>
/**
 * 技能目录。**从右侧抽屉搬出来的独立页面**。
 *
 * ── 为什么不再用抽屉 ──────────────────────────────────────────────────
 *
 * 抽屉适合"边聊边看一眼"，而技能是**要先按来源浏览、再挑一个用**的东西：
 * 企业内部沉淀的、个人建的、以及外部工具生态里的，混在一个 420px 的竖条里
 * 只能按时间平铺，既看不出归属也没法比较。布局参照「生态连接器」与「记忆管理」：
 * 顶部一条头、一块概览、来源切换、卡片清单、详情。
 *
 * ── 外部来源先定契约 ──────────────────────────────────────────────────
 *
 * 四个外部市场源（WorkBuddy / DSH / Trae / Qoder）目前没有现成目录接口，
 * 所以这一版只把它们列成分类，显示「未接入」空态 —— **不用企业内部技能去填**，
 * 那会让人以为它们已经接进来了。接入时由服务端提供：
 *
 *   GET /v1/skills/sources/<id>  →  { skills: [{ name, displayName, emoji, description }] }
 *
 * 页面只需要把对应来源的列表替换成这次请求的结果，分类与卡片契约不变。
 *
 * ── 只读 ──────────────────────────────────────────────────────────────
 *
 * 这个页面不改技能（启停 / 展示信息 / 删除 / 文件编辑都不在这里）。
 * 唯一的动作是「在对话中使用」：把技能名带回对话草稿，剩下交给模型。
 */
import { computed, ref, watch } from 'vue'

import AppIcon from '@/components/AppIcon.vue'
import ResourceMigration from '@/components/ResourceMigration.vue'
import { loadSkills, state } from '@/stores/app.js'

/** 来源注册表。id 同时也是未来 `/v1/skills/sources/<id>` 的路径段 */
const SOURCES = [
  { id: 'internal', name: '企业内部', icon: 'puzzle', hint: '平台预置与我的个人技能' },
  { id: 'workbuddy', name: 'WorkBuddy', icon: 'globe', hint: '外部技能市场' },
  { id: 'dsh', name: 'DSH', icon: 'globe', hint: '外部技能市场' },
  { id: 'trae', name: 'Trae', icon: 'globe', hint: '外部技能市场' },
  { id: 'qoder', name: 'Qoder', icon: 'globe', hint: '外部技能市场' },
]

const source = ref('internal')
const query = ref('')
const selection = ref('')

const current = computed(() => SOURCES.find((item) => item.id === source.value) || SOURCES[0])
const external = computed(() => current.value.id !== 'internal')
const skills = computed(() => {
  if (external.value) return []
  const term = query.value.trim().toLowerCase()
  if (!term) return state.skills
  return state.skills.filter((skill) => [skill.displayName, skill.name, skill.description]
    .some((text) => String(text || '').toLowerCase().includes(term)))
})
const detail = computed(() => (external.value ? null : state.skills.find((skill) => skill.name === selection.value) || null))
const label = (skill) => skill.displayName || skill.name

// 切来源或搜索时收起详情：详情一旦不在当前列表里，页面上就没有"返回"的落点
watch([source, query], () => { selection.value = '' })

/** 与旧抽屉同一套写法：把「用「技能名」来做：」追加进草稿，不发送 */
function useSkill(skill) {
  const name = label(skill)
  state.draft = state.draft
    ? `${state.draft.trimEnd()}\n用「${name}」来做：`
    : `用「${name}」来做：`
  state.panel = ''
  state.view = 'chat'
}
</script>

<template>
  <main class="skills">
    <header class="skills-head">
      <button
        v-if="state.sidebarCollapsed"
        type="button"
        class="icon-btn"
        title="展开会话列表"
        @click="state.sidebarCollapsed = false"
      >
        <AppIcon name="panel-open" :size="17" />
      </button>
      <AppIcon name="puzzle" :size="16" class="head-icon" />
      <span class="head-title">技能</span>
      <span v-if="detail" class="breadcrumb"><AppIcon name="chevron-right" :size="13" />{{ label(detail) }}</span>
    </header>

    <div class="viewport">
      <div class="content">
        <template v-if="!detail">
          <section class="overview">
            <div class="overview-copy">
              <span class="overview-kicker"><AppIcon name="puzzle" :size="13" /> SKILLS</span>
              <h1>技能</h1>
              <p>企业内部沉淀的技能与外部市场来源分开浏览。点开看说明，再带回对话里使用。</p>
            </div>
            <div class="overview-count">
              <strong>{{ state.skills.length }}</strong>
              <span>个可用技能</span>
            </div>
          </section>

          <div class="source-switch" role="group" aria-label="技能来源">
            <button
              v-for="item in SOURCES"
              :key="item.id"
              type="button"
              :aria-pressed="source === item.id"
              :title="item.hint"
              @click="source = item.id"
            >
              <AppIcon :name="item.icon" :size="15" />{{ item.name }}
              <span class="tab-count">{{ item.id === 'internal' ? state.skills.length : '—' }}</span>
            </button>
          </div>

          <template v-if="!external">
            <p v-if="state.skillsNote" class="note" :class="{ warn: state.skillsNoteWarn }" role="status">{{ state.skillsNote }}</p>

            <div class="toolbar">
              <label class="search" data-control-boundary>
                <AppIcon name="search" :size="16" />
                <input v-model="query" type="search" aria-label="搜索技能" placeholder="搜索技能名称或说明" />
              </label>
              <button type="button" class="icon-btn refresh" title="重新加载" @click="loadSkills()">
                <AppIcon name="refresh" :size="16" />
              </button>
              <ResourceMigration kind="skill" :resources="state.skills.map(skill => ({ id: skill.name, name: label(skill), external: skill.scope !== 'personal' }))" />
            </div>

            <div v-if="skills.length" class="card-grid">
              <button
                v-for="skill in skills"
                :key="skill.name"
                type="button"
                class="skill-card"
                @click="selection = skill.name"
              >
                <div class="card-top">
                  <span class="skill-mark">{{ skill.emoji || '🧩' }}</span>
                  <div class="card-heading">
                    <h2>{{ label(skill) }}</h2>
                    <span v-if="skill.displayName && skill.displayName !== skill.name" class="skill-name">{{ skill.name }}</span>
                  </div>
                  <span v-if="skill.scope === 'personal'" class="status positive">我的</span>
                  <span v-else-if="skill.enabled === false" class="status">已停用</span>
                </div>
                <p>{{ skill.description || '暂无描述' }}</p>
                <div class="card-foot">
                  <AppIcon name="puzzle" :size="13" />企业内部
                  <AppIcon name="chevron-right" :size="15" class="card-arrow" />
                </div>
              </button>
            </div>

            <div v-else class="empty">
              <AppIcon :name="query ? 'search' : 'puzzle'" :size="24" />
              <h2>{{ query ? '没有匹配的技能' : '还没有装载技能' }}</h2>
              <p v-if="query">换个关键词试试，或者先清空搜索。</p>
              <p v-else>检查服务端 SKILL_DIRS；也可以在对话里说「帮我做一个……技能」。</p>
              <button v-if="query" type="button" class="ghost-btn" @click="query = ''">清除搜索</button>
            </div>
          </template>

          <div v-else class="empty">
            <AppIcon name="globe" :size="24" />
            <h2>{{ current.name }} 尚未接入</h2>
            <p>外部市场源需要先配置目录接口。接入后，这里的技能会与「企业内部」用同一套卡片展示。</p>
          </div>
        </template>

        <template v-else>
          <button type="button" class="ghost-btn back-button" @click="selection = ''">
            <AppIcon name="chevron-right" :size="15" />企业内部
          </button>
          <section class="detail-hero">
            <span class="skill-mark detail-mark">{{ detail.emoji || '🧩' }}</span>
            <div class="detail-copy">
              <div class="detail-title">
                <h1>{{ label(detail) }}</h1>
                <span v-if="detail.scope === 'personal'" class="status positive">我的</span>
                <span v-else-if="detail.enabled === false" class="status">已停用</span>
              </div>
              <p>{{ detail.description || '暂无描述' }}</p>
            </div>
            <button type="button" class="primary-btn" @click="useSkill(detail)">
              <AppIcon name="sparkle" :size="16" />在对话中使用
            </button>
          </section>
          <div class="detail-grid">
            <section class="detail-section">
              <h2><AppIcon name="book" :size="17" />技能说明 <span>由模型按说明调用</span></h2>
              <p class="detail-text">{{ detail.description || '这个技能没有写描述。' }}</p>
              <p class="detail-hint">技能的具体用法由模型在对话中判断；这一页只做目录浏览，不提供修改。</p>
            </section>
            <aside class="detail-section">
              <h2><AppIcon name="puzzle" :size="17" />元信息</h2>
              <dl>
                <dt>唯一标识</dt><dd><code>{{ detail.name }}</code></dd>
                <dt>来源</dt><dd>企业内部 · {{ detail.scope === 'personal' ? '我的' : '平台' }}</dd>
                <dt>状态</dt><dd>{{ detail.enabled === false ? '已停用' : '启用中' }}</dd>
              </dl>
            </aside>
          </div>
        </template>
      </div>
    </div>
  </main>
</template>

<style scoped>
.skills {
  display: flex;
  flex: 1;
  flex-direction: column;
  min-width: 0;
  background: var(--background);
  container-type: inline-size;
}
.skills-head {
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

.source-switch {
  display: flex;
  flex-wrap: wrap;
  gap: 6px;
  margin-top: 18px;
  padding: 4px;
  border-radius: var(--radius-md);
  background: var(--secondary);
}
.source-switch button {
  display: inline-flex;
  flex: 1 1 auto;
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
  white-space: nowrap;
}
.source-switch button[aria-pressed="true"] {
  background: var(--background);
  color: var(--foreground);
  font-weight: 600;
  box-shadow: 0 1px 2px #0001;
}
.tab-count {
  padding: 0 7px;
  border-radius: 999px;
  background: var(--secondary);
  font-size: 11px;
}
.source-switch button[aria-pressed="true"] .tab-count {
  background: color-mix(in srgb, var(--brand-accent) 12%, var(--background));
  color: var(--brand-accent);
}

.note { margin: 12px 0 0; color: var(--muted-foreground); font-size: 12.5px; }
.note.warn { color: var(--warning); }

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
.search input {
  flex: 1;
  min-width: 0;
  padding: 8px 0;
  border: 0;
  outline: 0;
  background: transparent;
  color: var(--foreground);
  font: inherit;
  font-size: 13px;
}
.refresh { color: var(--muted-foreground); }

.card-grid {
  display: grid;
  grid-template-columns: repeat(auto-fill, minmax(min(248px, 100%), 1fr));
  gap: 13px;
}
.skill-card {
  display: flex;
  flex-direction: column;
  min-width: 0;
  padding: 16px;
  border: 1px solid var(--border);
  border-radius: var(--radius-lg);
  background: var(--background);
  color: var(--foreground);
  font: inherit;
  text-align: left;
  cursor: pointer;
  transition: border-color 140ms, background 140ms;
}
.skill-card:hover {
  border-color: color-mix(in srgb, var(--brand-accent) 55%, var(--border));
  background: color-mix(in srgb, var(--brand-accent) 2%, var(--background));
}
.card-top { display: flex; align-items: flex-start; gap: 9px; margin-bottom: 11px; }
.skill-mark {
  flex: 0 0 auto;
  display: grid;
  place-items: center;
  width: 40px;
  height: 40px;
  border-radius: 11px;
  background: color-mix(in srgb, var(--brand-accent) 11%, var(--background));
  font-size: 19px;
}
.card-heading { flex: 1; min-width: 0; }
.skill-card h2 {
  margin: 0;
  font-size: 16px;
  line-height: 1.4;
  overflow-wrap: anywhere;
}
.skill-name {
  display: block;
  margin-top: 2px;
  color: var(--muted-foreground);
  font-family: var(--font-mono);
  font-size: 11.5px;
  overflow-wrap: anywhere;
}
.skill-card p {
  display: -webkit-box;
  -webkit-box-orient: vertical;
  -webkit-line-clamp: 2;
  min-height: 3.2em;
  overflow: hidden;
  overflow-wrap: anywhere;
  margin: 8px 0 11px;
  color: var(--muted-foreground);
  font-size: 13px;
  line-height: 1.6;
}
.card-foot {
  display: flex;
  align-items: center;
  gap: 6px;
  width: 100%;
  margin-top: auto;
  padding-top: 10px;
  border-top: 1px solid var(--border);
  color: var(--muted-foreground);
  font-size: 11.5px;
}
.card-arrow { margin-left: auto; }
.skill-card:hover .card-arrow { color: var(--brand-accent); }
.status {
  display: inline-flex;
  align-items: center;
  flex: 0 0 auto;
  padding: 2px 8px;
  border-radius: 999px;
  background: var(--secondary);
  color: var(--muted-foreground);
  font-size: 11px;
  white-space: nowrap;
}
.status.positive { background: color-mix(in srgb, var(--success) 10%, var(--background)); color: var(--success); }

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

.back-button { margin-bottom: 14px; }
.back-button .icon { transform: rotate(180deg); }
.detail-hero {
  display: flex;
  align-items: center;
  gap: 16px;
  padding: 24px;
  border: 1px solid var(--border);
  border-radius: var(--radius-lg);
  background: var(--muted);
}
.detail-mark { width: 60px; height: 60px; font-size: 28px; }
.detail-copy { flex: 1; min-width: 0; }
.detail-title { display: flex; gap: 8px; align-items: center; flex-wrap: wrap; }
.detail-title h1 { margin: 0; font-size: 21px; overflow-wrap: anywhere; }
.detail-copy > p { margin: 6px 0 0; color: var(--muted-foreground); font-size: 13px; line-height: 1.6; }
.detail-grid {
  display: grid;
  grid-template-columns: minmax(0, 1.7fr) minmax(0, 1fr);
  align-items: start;
  gap: 14px;
  margin-top: 15px;
}
.detail-section { border: 1px solid var(--border); border-radius: var(--radius-lg); padding: 18px; }
.detail-section h2 { display: flex; align-items: center; gap: 8px; margin: 0; font-size: 15px; }
.detail-section h2 span { color: var(--muted-foreground); font-size: 12px; font-weight: 400; }
.detail-text { margin: 12px 0 0; font-size: 13.5px; line-height: 1.7; overflow-wrap: anywhere; }
.detail-hint { margin: 10px 0 0; color: var(--muted-foreground); font-size: 12.5px; line-height: 1.6; }
.detail-section dl { display: grid; grid-template-columns: auto minmax(0, 1fr); gap: 12px; margin: 16px 0 0; font-size: 13px; }
.detail-section dt { color: var(--muted-foreground); }
.detail-section dd { margin: 0; text-align: right; overflow-wrap: anywhere; }
.detail-section code { font-family: var(--font-mono); font-size: 12px; }

@container (max-width: 620px) {
  .overview { flex-direction: column; align-items: flex-start; }
  .overview-count { padding: 0; }
  .detail-hero { flex-wrap: wrap; padding: 16px; }
  .detail-grid { grid-template-columns: 1fr; }
}
</style>
