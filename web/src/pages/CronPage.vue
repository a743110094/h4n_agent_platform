<script setup>
/**
 * 定时任务。**独立的一页**，不再是从右边滑出来的抽屉。
 *
 * ── 为什么从抽屉搬出来 ────────────────────────────────────────────────
 *
 * 抽屉适合「边聊边顺手看一眼」，而定时任务是**要维护的东西**：任务多了要比较、
 * 要筛选、要一条条停用/启用/立即执行、要看清每条上次触发成没成。这些动作需要
 * 一整页的宽度和留白，而不是右边那一条 420px —— 一屏只塞得下一条半，翻起来
 * 像是把清单挤在缝里看。
 *
 * 布局参照「记忆管理」「生态连接器」：顶部一条头、一块概览、一条工具栏，下面
 * 是任务清单。新建走一个模态框 —— 它是列表之外的另一个动作，不该把表单常驻在
 * 列表尾巴上，让人每看一眼清单都得先越过那半屏输入框。
 */
import { computed, onMounted, ref } from 'vue'

import AppIcon from '@/components/AppIcon.vue'
import { askConfirm } from '@/lib/dialog.js'
import { cronAction, createCron, refreshCrons, state } from '@/stores/app.js'
import { describeSchedule, formatDateTime, formatTime } from '@/lib/format.js'

const FIRE_STATUS_TEXT = {
  ok: '成功', error: '失败', needs_reauth: '缺登录态', disabled: '已自动停用',
}
const CRON_GUIDANCE = '到点后系统会自动叫醒助手执行。也可以直接在对话里说「以后每周一帮我…」。'

const query = ref('')
const createDialog = ref(null)
const creating = ref(false)
const form = ref(emptyForm())

const custom = computed(() => form.value.preset === 'custom')
const enabledCount = computed(() => state.crons.filter((cron) => cron.enabled).length)
const cronNotice = computed(() => state.cronNote === CRON_GUIDANCE ? '' : state.cronNote)
const shown = computed(() => {
  const term = query.value.trim().toLowerCase()
  if (!term) return state.crons
  return state.crons.filter((cron) =>
    `${cron.title || ''} ${cron.task || ''}`.toLowerCase().includes(term))
})

function emptyForm() {
  return { title: '', task: '', preset: '0 9 * * *', expr: '', sessionMode: 'new' }
}

function lastFire(cron) {
  return cron.fireLog?.length ? cron.fireLog[cron.fireLog.length - 1] : null
}

function openCreate() {
  form.value = emptyForm()
  creating.value = true
  createDialog.value?.showModal()
}

function closeCreate() {
  createDialog.value?.close()
}

async function onCreate() {
  const task = form.value.task.trim()
  if (!task) {
    state.cronNote = '请填写「到点执行什么」'
    state.cronNoteWarn = true
    return
  }
  const ok = await createCron({
    title: form.value.title.trim(),
    task,
    schedule: {
      cron: custom.value ? form.value.expr.trim() : form.value.preset,
      timezone: Intl.DateTimeFormat().resolvedOptions().timeZone || 'Asia/Shanghai',
    },
    sessionMode: form.value.sessionMode,
  })
  if (ok) closeCreate()
}

async function onDelete(cron) {
  const ok = await askConfirm({
    title: '删除定时任务',
    message: `「${cron.title || '(未命名)'}」删掉之后不会再触发。`,
    confirmText: '删除',
    danger: true,
  })
  if (ok) cronAction(cron, 'delete')
}

onMounted(() => refreshCrons())
</script>

<template>
  <main class="cron">
    <header class="cron-head">
      <button
        v-if="state.sidebarCollapsed"
        type="button"
        class="icon-btn"
        title="展开会话列表"
        @click="state.sidebarCollapsed = false"
      >
        <AppIcon name="panel-open" :size="17" />
      </button>
      <AppIcon name="clock" :size="16" class="head-icon" />
      <span class="head-title">定时任务</span>
      <span class="breadcrumb">
        <AppIcon name="chevron-right" :size="13" />
        共 {{ state.crons.length }} 个 · 启用 {{ enabledCount }}
      </span>
    </header>

    <div class="viewport">
      <div class="content">
        <section class="overview">
          <div class="overview-copy">
            <span class="overview-kicker"><AppIcon name="clock" :size="13" /> SCHEDULE</span>
            <h1>定时任务</h1>
            <p>{{ CRON_GUIDANCE }}</p>
          </div>
          <div class="overview-count">
            <strong>{{ enabledCount }}</strong>
            <span>个启用中</span>
          </div>
        </section>

        <div class="toolbar">
          <label class="search" data-control-boundary>
            <AppIcon name="search" :size="16" />
            <input v-model="query" type="search" aria-label="搜索定时任务" placeholder="搜索任务名或内容" />
          </label>
          <button v-if="state.crons.length" type="button" class="primary-btn" :disabled="!state.features.cron" @click="openCreate">
            <AppIcon name="plus" :size="16" />新建定时任务
          </button>
          <button
            type="button"
            class="icon-btn refresh"
            title="重新加载"
            :disabled="state.cronsLoading"
            @click="refreshCrons()"
          >
            <AppIcon name="refresh" :size="16" />
          </button>
        </div>

        <p v-if="cronNotice" class="note" :class="{ warn: state.cronNoteWarn }" role="status">{{ cronNotice }}</p>

        <ul v-if="shown.length" class="cron-list">
          <li v-for="cron in shown" :key="cron.id" class="cron-card" :class="{ off: !cron.enabled }">
            <div class="cron-main">
              <div class="cron-headline">
                <span class="cron-title">{{ cron.title || '(未命名)' }}</span>
                <span class="cron-when">{{ describeSchedule(cron.schedule) }}</span>
                <span class="status" :class="cron.enabled ? 'positive' : ''">
                  <span />{{ cron.enabled ? '启用' : '已停用' }}
                </span>
              </div>
              <p class="cron-task">{{ cron.task || '' }}</p>
              <div class="cron-meta">
                <span class="cron-next">
                  <AppIcon name="clock" :size="12" />
                  {{ cron.enabled && cron.nextFireAt ? `下次：${formatDateTime(cron.nextFireAt)}` : '已停用' }}
                </span>
                <span v-if="lastFire(cron)" class="cron-last" :class="`is-${lastFire(cron).status}`">
                  上次：{{ formatTime(lastFire(cron).firedAt) }}
                  {{ FIRE_STATUS_TEXT[lastFire(cron).status] || lastFire(cron).status }}
                  <template v-if="lastFire(cron).note"> · {{ lastFire(cron).note }}</template>
                </span>
                <span v-else class="cron-last">还没触发过</span>
              </div>
            </div>
            <div class="cron-actions">
              <button type="button" class="ghost-btn" @click="cronAction(cron, 'toggle')">
                {{ cron.enabled ? '停用' : '启用' }}
              </button>
              <button type="button" class="ghost-btn" @click="cronAction(cron, 'run')">
                <AppIcon name="play" :size="12" filled />立即执行
              </button>
              <button type="button" class="ghost-btn danger" @click="onDelete(cron)">删除</button>
            </div>
          </li>
        </ul>

        <div v-else class="empty">
          <AppIcon :name="query ? 'search' : 'clock'" :size="24" />
          <h2>{{ query ? '没有匹配的定时任务' : '还没有定时任务' }}</h2>
          <p v-if="query">换个关键词试试，或者先清空搜索。</p>
          <p v-else>点「新建定时任务」，或者直接在对话里说「以后每天九点帮我…」。</p>
          <button v-if="query" type="button" class="ghost-btn" @click="query = ''">清除搜索</button>
          <button v-else type="button" class="primary-btn" :disabled="!state.features.cron" @click="openCreate">
            <AppIcon name="plus" :size="16" />新建定时任务
          </button>
        </div>
      </div>
    </div>

    <dialog ref="createDialog" class="create-dialog" @close="creating = false">
      <form @submit.prevent="onCreate">
        <header>
          <div>
            <h2>新建定时任务</h2>
            <p>到点后没有本次对话的上下文，请把背景和目标写全。</p>
          </div>
          <button type="button" class="icon-btn" title="关闭" @click="closeCreate">
            <AppIcon name="x" :size="17" />
          </button>
        </header>

        <div class="fields">
          <label class="wide">
            <span>任务名</span>
            <input v-model="form.title" type="text" placeholder="每日告警汇总" />
          </label>
          <label class="wide">
            <span>到点执行什么</span>
            <textarea
              v-model="form.task"
              rows="3"
              placeholder="触发时没有本次对话的上下文，请把背景和目标写全"
            />
          </label>
          <label>
            <span>什么时候</span>
            <select v-model="form.preset">
              <option value="0 9 * * *">每天 9:00</option>
              <option value="30 9 * * 1-5">工作日 9:30</option>
              <option value="0 18 * * 5">每周五 18:00</option>
              <option value="0 9 1 * *">每月 1 号 9:00</option>
              <option value="custom">自定义 cron…</option>
            </select>
          </label>
          <label>
            <span>会话方式</span>
            <select v-model="form.sessionMode">
              <option value="new">每次新会话（推荐）</option>
              <option value="shared">共用一条会话（需要连续上下文时）</option>
            </select>
          </label>
          <label v-if="custom" class="wide">
            <span>cron 表达式（分 时 日 月 星期）</span>
            <input v-model="form.expr" type="text" placeholder="30 9 * * 1-5" />
          </label>
        </div>

        <footer>
          <button type="button" class="ghost-btn" @click="closeCreate">取消</button>
          <button type="submit" class="primary-btn" :disabled="creating && !form.task.trim()">创建</button>
        </footer>
      </form>
    </dialog>
  </main>
</template>

<style scoped>
.cron {
  display: flex;
  flex: 1;
  flex-direction: column;
  min-width: 0;
  background: var(--background);
  container-type: inline-size;
}
.cron-head {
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

.cron-list {
  display: flex;
  flex-direction: column;
  gap: 10px;
  margin: 0;
  padding: 0;
  list-style: none;
}
.cron-card {
  display: flex;
  align-items: flex-start;
  gap: 14px;
  padding: 14px 16px;
  border: 1px solid var(--border);
  border-radius: var(--radius-md);
  background: var(--background);
  transition: border-color 140ms, background 140ms;
}
.cron-card:hover { border-color: color-mix(in srgb, var(--brand-accent) 40%, var(--border)); }
.cron-card.off { opacity: .62; }
.cron-main { flex: 1; min-width: 0; }
.cron-headline {
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: 8px;
}
.cron-title {
  min-width: 0;
  overflow: hidden;
  color: var(--foreground);
  font-size: 14.5px;
  font-weight: 600;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.cron-when {
  flex: 0 0 auto;
  color: var(--muted-foreground);
  font-family: var(--font-mono);
  font-size: 11.5px;
}
.status { display: inline-flex; align-items: center; gap: 5px; flex: 0 0 auto; padding: 2px 8px; border-radius: 999px; background: var(--secondary); color: var(--muted-foreground); font-size: 11px; white-space: nowrap; }
.status > span { width: 5px; height: 5px; border-radius: 50%; background: currentColor; }
.status.positive { background: color-mix(in srgb, var(--success) 10%, var(--background)); color: var(--success); }
.cron-task {
  margin: 7px 0 8px;
  color: var(--muted-foreground);
  font-size: 13px;
  line-height: 1.6;
  white-space: pre-wrap;
  overflow-wrap: anywhere;
}
.cron-meta { display: flex; flex-wrap: wrap; align-items: center; gap: 6px 16px; }
.cron-next,
.cron-last {
  display: flex;
  align-items: center;
  gap: 5px;
  color: var(--muted-foreground);
  font-size: 11.5px;
  line-height: 1.8;
}
.cron-last.is-error,
.cron-last.is-needs_reauth,
.cron-last.is-disabled { color: var(--destructive); }
.cron-last.is-ok { color: var(--success); }
.cron-actions { display: flex; flex: 0 0 auto; gap: 6px; padding-top: 2px; }

.empty {
  display: grid;
  justify-items: center;
  gap: 12px;
  padding: 52px 10px;
  color: var(--muted-foreground);
  border: 1px dashed var(--border);
  border-radius: var(--radius-lg);
  text-align: center;
}
.empty h2 { margin: 0; color: var(--foreground); font-size: 16px; }
.empty p { margin: 0; max-width: 420px; font-size: 13px; line-height: 1.6; }

.create-dialog {
  width: min(510px, calc(100% - 28px));
  padding: 0;
  border: 1px solid var(--border);
  border-radius: var(--radius-lg);
  background: var(--background);
  color: var(--foreground);
  box-shadow: 0 20px 64px #0003;
}
.create-dialog::backdrop { background: #0006; }
.create-dialog form { padding: 20px; }
.create-dialog header { display: flex; align-items: flex-start; gap: 12px; margin-bottom: 20px; }
.create-dialog header .icon-btn { margin-left: auto; }
.create-dialog h2 { margin: 0; font-size: 18px; }
.create-dialog header p { margin: 4px 0 0; color: var(--muted-foreground); font-size: 13px; }
.fields { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 12px; }
.fields label { display: grid; gap: 5px; font-size: 13px; }
.fields label > span { color: var(--muted-foreground); font-size: 12px; }
.fields .wide { grid-column: 1 / -1; }
.fields :is(input, select, textarea) {
  width: 100%;
  padding: 8px;
  border: 1px solid var(--border);
  border-radius: var(--radius-sm);
  background: var(--muted);
  color: var(--foreground);
  font: inherit;
}
.fields textarea { resize: vertical; line-height: 1.6; }
.create-dialog footer { display: flex; justify-content: flex-end; gap: 6px; margin-top: 15px; }

@container (max-width: 620px) {
  .content { padding-top: 16px; }
  .overview { padding: 16px; }
  .overview h1 { font-size: 21px; }
  .cron-card { flex-direction: column; }
  .cron-actions { width: 100%; }
  .fields { grid-template-columns: 1fr; }
}
</style>
