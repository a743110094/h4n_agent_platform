<script setup>
import { computed, nextTick, onBeforeUnmount, onMounted, ref } from 'vue'
import { api } from '@/lib/api.js'
import AppIcon from './AppIcon.vue'
import RunDiagnostics from './RunDiagnostics.vue'
import { compactCount as fmt } from '@/lib/format.js'

const props = defineProps({ sessionKey: { type: String, required: true } })
const metrics = ref(null)
const open = ref(false), trigger = ref(null), busy = ref(false), failed = ref(false)
const summary = ref(null), rows = ref([]), eventCounts = ref({}), cursor = ref(null)
const latestRun = ref(null)
const view = ref('recorder'), previousView = ref('recorder'), expanded = ref(new Set()), filters = ref({}), selectedRunId = ref(null)
const workbench = ref(null), workbenchTitle = ref(null)
let workbenchOpener = null, previousOverflow = '', ownsBodyOverflow = false

const eventTypes = {
  tool_call: '工具调用', tool_result: '工具结果', usage: '用量', text_end: '输出结束',
  compaction: '压缩', error: '错误', lease_conflict: '租约冲突', sse_gap: 'SSE 断流',
}
const eventColumns = Object.keys(eventTypes)
const statuses = { running: '运行中', completed: '已完成', succeeded: '已完成', ok: '已完成', failed: '失败', error: '失败', aborted: '已中止' }
const statusOf = status => statuses[status] || status
const isBad = run => ['error', 'failed', 'aborted'].includes(run.status)
const compact = n => n == null ? '—' : fmt(n)
const runNumber = run => run ? rows.value.findIndex(row => row.runId === run.runId) + 1 : '—'
const totalEvents = run => Object.values(eventCounts.value[run.runId] || {}).reduce((sum, count) => sum + count, 0)
const countOf = (runId, type) => eventCounts.value[runId]?.[type] || 0
const hasObservedMetrics = computed(() => {
  const current = metrics.value
  return Boolean(current) && (
    current.counts != null || current.current != null || current.cost != null
    || ['input', 'output', 'cacheRead', 'cacheWrite'].some(key => current[key] != null)
  )
})
const metricsUnavailable = computed(() => Boolean(summary.value) && !hasObservedMetrics.value)
const runTone = run => !run ? '' : isBad(run) ? 'bad' : ['completed', 'succeeded', 'ok'].includes(run.status) ? 'good' : ''
const maxCount = computed(() => {
  let max = 0
  for (const counts of Object.values(eventCounts.value)) for (const n of Object.values(counts)) if (n > max) max = n
  return max
})
// 热度按本页最大值归一：同一个数字在不同页上颜色才可比。
const heat = n => Math.max(0.15, n / Math.max(1, maxCount.value))
const formatTime = value => value ? new Date(value).toLocaleString(undefined, { hour12: false }) : '—'

async function load(more = false) {
  if (busy.value) return
  busy.value = true
  failed.value = false
  try {
    const page = await api.sessionObservability(props.sessionKey, more ? cursor.value : null)
    metrics.value = page.metrics
    summary.value = page.summary
    cursor.value = page.nextCursor
    rows.value = more ? [...rows.value, ...(page.runs || [])] : (page.runs || [])
    if (!more || !latestRun.value) latestRun.value = page.latestRun || (page.runs || []).at(-1) || null
    eventCounts.value = more ? { ...eventCounts.value, ...(page.eventCounts || {}) } : (page.eventCounts || {})
  } catch { failed.value = true } finally { busy.value = false }
}

onMounted(() => load())
function toggle() { open.value = !open.value; if (open.value && !summary.value) load() }
function close() { open.value = false; trigger.value?.focus() }
function expand(id) { const next = new Set(expanded.value); next.has(id) ? next.delete(id) : next.add(id); expanded.value = next }
function setFilter(runId, type) {
  const next = { ...filters.value }
  next[runId] = next[runId] === type ? '' : type
  filters.value = next
}
const filterCache = new WeakMap()
function visibleEvents(events, runId) {
  if (!events) return []
  const type = filters.value[runId]
  let byType = filterCache.get(events)
  if (!byType) { byType = new Map(); filterCache.set(events, byType) }
  if (!byType.has(type)) byType.set(type, type ? events.filter(event => event.eventType === type) : events)
  return byType.get(type)
}
function selectRun(runId) { selectedRunId.value = runId }
async function onHeatmapKeydown(event, index) {
  if (!rows.value.length || !event.currentTarget) return
  if (event.key === 'Enter' || event.key === ' ') {
    event.preventDefault()
    selectRun(rows.value[index].runId)
    return
  }
  let next = index
  if (event.key === 'ArrowDown' || event.key === 'ArrowRight') next = Math.min(rows.value.length - 1, index + 1)
  else if (event.key === 'ArrowUp' || event.key === 'ArrowLeft') next = Math.max(0, index - 1)
  else if (event.key === 'Home') next = 0
  else if (event.key === 'End') next = rows.value.length - 1
  else return
  event.preventDefault()
  const tbody = event.currentTarget.parentElement
  selectRun(rows.value[next].runId)
  await nextTick()
  tbody?.children[next]?.focus()
}
function openWorkbench(event) {
  if (!selectedRunId.value) selectedRunId.value = rows.value[0]?.runId || null
  if (view.value !== 'workbench') previousView.value = view.value
  view.value = 'workbench'
  if (workbench.value?.open) return
  workbenchOpener = event?.currentTarget ?? document.activeElement
  workbench.value?.showModal()
  if (!ownsBodyOverflow) {
    previousOverflow = document.body.style.overflow
    ownsBodyOverflow = true
    document.body.style.overflow = 'hidden'
  }
  workbenchTitle.value?.focus()
}
function chooseView(next, event) {
  if (next === 'workbench') openWorkbench(event)
  else view.value = next
}
const viewOrder = ['recorder', 'heatmap', 'workbench']
async function onViewTabKeydown(event, current) {
  let index = viewOrder.indexOf(current)
  if (event.key === 'ArrowRight') index = (index + 1) % viewOrder.length
  else if (event.key === 'ArrowLeft') index = (index - 1 + viewOrder.length) % viewOrder.length
  else if (event.key === 'Home') index = 0
  else if (event.key === 'End') index = viewOrder.length - 1
  else return
  event.preventDefault()
  const next = viewOrder[index]
  chooseView(next, event)
  if (next !== 'workbench') {
    await nextTick()
    document.querySelector(`[data-view="${next}"]`)?.focus()
  }
}
function closeWorkbench() { workbench.value?.close() }
function restoreBodyOverflow() {
  if (!ownsBodyOverflow) return
  const overflow = previousOverflow
  ownsBodyOverflow = false
  previousOverflow = ''
  document.body.style.overflow = overflow
}
async function onDialogClose() {
  restoreBodyOverflow()
  const opener = workbenchOpener
  workbenchOpener = null
  if (view.value === 'workbench') view.value = previousView.value
  await nextTick()
  // 触发元素可能随视图切换被重建（例：从热力矩阵详情按钮打开），此时退回该视图的标签页。
  const fallback = document.querySelector(`.view-tabs button[data-view="${previousView.value}"]`) || document.querySelector('[data-workbench-open]')
  ;(opener && document.contains(opener) ? opener : fallback)?.focus?.()
}
onBeforeUnmount(restoreBodyOverflow)
</script>

<template>
  <button
    ref="trigger"
    type="button"
    class="ghost-btn summary-toggle"
    aria-label="会话观测"
    title="会话观测"
    aria-controls="session-observe"
    :aria-expanded="open"
    @click="toggle"
    @keydown.esc="close"
  >
    <span class="trigger-label">会话观测</span>
    <span v-if="metrics" class="numbers">↑ {{ compact(metrics.input) }}&nbsp;&nbsp;↓ {{ compact(metrics.output) }}&nbsp;&nbsp;◌ {{ compact(metrics.cacheRead) }}</span>
    <AppIcon name="chevron-down" :size="12" />
  </button>

  <section v-if="open" id="session-observe" class="observe" aria-label="会话观测" @keydown.esc.stop="close">
    <div class="controls">
      <button class="icon-btn" title="刷新" :disabled="busy" @click="load()"><AppIcon name="refresh" :size="14" /></button>
      <button class="icon-btn" title="收起" @click="close"><AppIcon name="x" :size="14" /></button>
    </div>

    <div class="body">
      <p v-if="failed" role="alert">无法加载会话观测，请刷新重试。</p>
      <p v-else-if="busy" role="status">正在加载…</p>

      <template v-if="summary">
        <div class="metrics kpis" aria-label="会话核心指标">
          <article class="kpi">
            <span class="kpi-label">消息</span>
            <strong class="kpi-value">{{ compact(metrics?.counts?.total) }}</strong>
            <small v-if="metrics?.counts">用户 {{ compact(metrics.counts.user) }} · 助手 {{ compact(metrics.counts.assistant) }}</small>
          </article>
          <article class="kpi">
            <span class="kpi-label">输入 Token</span>
            <strong class="kpi-value">{{ compact(metrics?.input) }}</strong>
            <small>缓存读取 {{ compact(metrics?.cacheRead) }}</small>
          </article>
          <article class="kpi">
            <span class="kpi-label">输出 Token</span>
            <strong class="kpi-value">{{ compact(metrics?.output) }}</strong>
            <small>缓存写入 {{ compact(metrics?.cacheWrite) }}</small>
          </article>
          <article class="kpi">
            <span class="kpi-label">最近运行</span>
            <strong class="kpi-value" :class="runTone(latestRun)">{{ latestRun ? statusOf(latestRun.status) : '暂无运行' }}</strong>
            <small>{{ latestRun ? formatTime(latestRun.startedAt) : '还没有运行记录' }}</small>
          </article>
        </div>

        <p v-if="metricsUnavailable" class="availability-note">该会话尚未产生可观测的消息或用量数据。</p>

        <details class="session-details">
          <summary>
            <span>会话与技术详情</span>
            <span class="coverage">台账 {{ fmt(summary.covered) }} / {{ fmt(summary.runs) }} 轮</span>
          </summary>
          <dl class="detail-grid">
            <div class="detail-wide">
              <dt>会话 ID</dt>
              <dd class="mono">{{ sessionKey }}</dd>
            </div>
            <div>
              <dt>运行台账覆盖</dt>
              <dd>{{ fmt(summary.covered) }} / {{ fmt(summary.runs) }} 轮</dd>
            </div>
            <div>
              <dt>消息总数</dt>
              <dd>{{ compact(metrics?.counts?.total) }}</dd>
            </div>
            <div>
              <dt>用户 / 助手</dt>
              <dd>{{ compact(metrics?.counts?.user) }} / {{ compact(metrics?.counts?.assistant) }}</dd>
            </div>
            <div>
              <dt>工具结果 / 调用</dt>
              <dd>{{ compact(metrics?.counts?.toolResult) }} / {{ compact(metrics?.counts?.toolCalls) }}</dd>
            </div>
            <div>
              <dt>Token 累计</dt>
              <dd>{{ compact(metrics?.total) }}</dd>
            </div>
            <div>
              <dt>费用（现价估算）</dt>
              <dd>{{ metrics?.cost == null ? '未定价 / 未采集' : `${metrics.cost.toLocaleString(undefined, { maximumSignificantDigits: 8 })} ${metrics.currency}` }}</dd>
            </div>
            <div>
              <dt>最近请求上下文</dt>
              <dd>{{ compact(metrics?.current?.used) }} / {{ compact(metrics?.current?.window) }}</dd>
            </div>
          </dl>
        </details>

        <div class="run-heading">
          <h3>运行记录 <span>{{ rows.length }} 条已加载</span></h3>
          <button class="ghost-btn" type="button" data-workbench-open @click="openWorkbench($event)" :disabled="!rows.length">
            <AppIcon name="app-window" :size="14" />打开工作台
          </button>
        </div>
        <div class="view-tabs" role="tablist" aria-label="运行记录视图" aria-orientation="horizontal">
          <button
            v-for="item in [['recorder', '飞行记录仪'], ['heatmap', '异常热力矩阵'], ['workbench', '全屏诊断工作台']]"
            :key="item[0]"
            type="button"
            role="tab"
            :aria-selected="view === item[0]"
            :tabindex="view === item[0] ? 0 : -1"
            :aria-controls="item[0] === 'workbench' ? 'session-workbench' : `panel-${item[0]}`"
            :data-view="item[0]"
            :class="{ selected: view === item[0] }"
            @click="chooseView(item[0], $event)"
            @keydown="onViewTabKeydown($event, item[0])"
          >{{ item[1] }}</button>
        </div>

        <div v-if="!rows.length" class="runs-empty" role="status">
          <AppIcon name="terminal" :size="20" />
          <div>
            <strong>暂无运行记录</strong>
            <p>该会话还没有可诊断的运行；发送消息后可在这里查看事件与轮次详情。</p>
          </div>
        </div>

        <template v-else>
          <section v-if="view === 'recorder'" id="panel-recorder" class="recorder" role="tabpanel" aria-label="飞行记录仪">
            <p class="view-help">按轮展开原始事件流。可按事件类型筛选，事件仍按服务端顺序分页加载。</p>
            <div v-for="r in rows" :key="r.runId" class="round">
              <button class="round-toggle" :aria-expanded="expanded.has(r.runId)" @click="expand(r.runId)">
                <AppIcon :name="expanded.has(r.runId) ? 'chevron-down' : 'chevron-right'" :size="14" />
                <strong>第 {{ runNumber(r) }} 轮</strong>
                <small>{{ new Date(r.startedAt).toLocaleString() }}</small>
                <span :class="{ bad: isBad(r) }">{{ statusOf(r.status) }}</span>
                <em>{{ totalEvents(r) }} 事件</em>
              </button>
              <RunDiagnostics v-if="expanded.has(r.runId)" :key="r.runId" :run-id="r.runId">
                <template #default="{ events }">
                  <div class="filters" role="group" :aria-label="`第 ${runNumber(r)} 轮事件筛选`">
                    <span class="filters-label">事件类型</span>
                    <button type="button" :aria-pressed="!filters[r.runId]" :class="{ active: !filters[r.runId] }" @click="filters[r.runId] = ''">全部</button>
                    <button v-for="(label, type) in eventTypes" :key="type" type="button" :aria-pressed="filters[r.runId] === type" :class="{ active: filters[r.runId] === type }" @click="setFilter(r.runId, type)">{{ label }}</button>
                  </div>
                  <ol v-if="visibleEvents(events, r.runId).length" class="event-stream">
                    <li v-for="event in visibleEvents(events, r.runId)" :key="event.seq" :class="{ bad: event.eventType === 'error' || event.details?.isError }">
                      <time :title="event.occurredAt">{{ formatTime(event.occurredAt) }}</time>
                      <span class="event-type">{{ eventTypes[event.eventType] || event.eventType }}</span>
                      <span>{{ event.source }}</span>
                      <code v-if="event.details && Object.keys(event.details).length">{{ JSON.stringify(event.details) }}</code>
                    </li>
                  </ol>
                  <p v-else class="empty">当前已加载事件中无匹配</p>
                </template>
              </RunDiagnostics>
            </div>
          </section>

          <section v-else-if="view === 'heatmap'" id="panel-heatmap" class="heatmap" role="tabpanel" aria-label="异常热力矩阵">
            <p class="view-help">当前已加载运行的事件计数。颜色深浅按已加载轮次里的最大事件数归一，越深表示该类型事件越多；点击轮次查看详情。</p>
            <div class="matrix-wrap">
              <table role="grid" aria-label="运行事件热力矩阵">
                <thead><tr role="row"><th role="columnheader">轮次</th><th role="columnheader">状态</th><th v-for="type in eventColumns" :key="type" role="columnheader" :title="eventTypes[type]">{{ eventTypes[type] }}</th><th role="columnheader">总数</th></tr></thead>
                <tbody>
                  <tr
                    v-for="(r, index) in rows"
                    :key="r.runId"
                    role="row"
                    :class="{ selected: selectedRunId === r.runId, failed: isBad(r) }"
                    :tabindex="selectedRunId === r.runId || (!selectedRunId && index === 0) ? 0 : -1"
                    :aria-selected="selectedRunId === r.runId"
                    @click="selectRun(r.runId)"
                    @keydown="onHeatmapKeydown($event, index)"
                  >
                    <th role="rowheader">第 {{ runNumber(r) }} 轮</th>
                    <td role="gridcell" :class="{ bad: isBad(r) }">{{ statusOf(r.status) }}</td>
                    <td v-for="type in eventColumns" :key="type" role="gridcell" :class="{ hot: countOf(r.runId, type) > 0, err: type === 'error' && countOf(r.runId, type) > 0 }" :style="countOf(r.runId, type) ? { '--heat': heat(countOf(r.runId, type)) } : null">{{ countOf(r.runId, type) }}</td>
                    <td role="gridcell">{{ totalEvents(r) }}</td>
                  </tr>
                </tbody>
              </table>
            </div>
            <button v-if="selectedRunId" class="ghost-btn" type="button" @click="openWorkbench($event)">查看第 {{ runNumber(rows.find(r => r.runId === selectedRunId)) }} 轮详情</button>
          </section>

          <p v-if="view === 'workbench'" class="view-help">工作台已打开为全屏诊断窗口。</p>
        </template>

        <button v-if="cursor" class="ghost-btn" :disabled="busy" @click="load(true)">加载更多运行</button>
      </template>
    </div>
  </section>

  <dialog id="session-workbench" ref="workbench" class="workbench" role="dialog" aria-modal="true" aria-labelledby="workbench-title" @close="onDialogClose">
    <header>
      <div>
        <h2 id="workbench-title" ref="workbenchTitle" tabindex="-1">会话运行诊断工作台</h2>
        <p>{{ sessionKey }} · {{ rows.length }} 条运行记录</p>
      </div>
      <button class="icon-btn" type="button" title="关闭工作台" @click="closeWorkbench"><AppIcon name="x" :size="16" /></button>
    </header>
    <div class="workbench-kpis">
      <div><span>轮次</span><strong>{{ summary?.runs ?? '—' }}</strong></div>
      <div><span>台账覆盖</span><strong>{{ summary?.covered ?? '—' }}</strong></div>
      <div><span>输入 token</span><strong>{{ compact(metrics?.input) }}</strong></div>
      <div><span>输出 token</span><strong>{{ compact(metrics?.output) }}</strong></div>
      <div><span>缓存读取</span><strong>{{ compact(metrics?.cacheRead) }}</strong></div>
      <div><span>费用</span><strong>{{ metrics?.cost == null ? '未定价' : `${metrics.cost.toLocaleString(undefined, { maximumSignificantDigits: 8 })} ${metrics.currency}` }}</strong></div>
    </div>
    <div class="workbench-body">
      <aside>
        <h3>运行列表</h3>
        <button v-for="r in rows" :key="r.runId" type="button" class="work-run" :class="{ selected: selectedRunId === r.runId }" @click="selectRun(r.runId)">
          <strong>第 {{ runNumber(r) }} 轮</strong>
          <span :class="{ bad: isBad(r) }">{{ statusOf(r.status) }}</span>
          <small>{{ new Date(r.startedAt).toLocaleString() }}</small>
        </button>
        <p v-if="!rows.length" class="empty">暂无运行记录</p>
      </aside>
      <main>
        <div v-if="selectedRunId"><RunDiagnostics :key="selectedRunId" :run-id="selectedRunId" /></div>
        <p v-else class="empty">请选择一轮运行</p>
      </main>
    </div>
  </dialog>
</template>

<style scoped>
.observe {
  position: absolute;
  inset: 100% 0 auto;
  z-index: 4;
  max-height: min(48dvh, 420px);
  overflow: auto;
  border-bottom: 1px solid var(--border);
  background: var(--muted);
  color: var(--foreground);
  container-type: inline-size;
}
.controls {
  position: absolute;
  top: 4px;
  right: 8px;
  display: flex;
}
.numbers {
  font-size: 12px;
  font-variant-numeric: tabular-nums;
}
.body { padding: 10px 16px 12px; }
h3 { margin: 0 0 8px; font-size: 13px; }
dt,
small,
p {
  color: var(--muted-foreground);
  font-size: 12px;
}
dd {
  margin: 0;
  font-size: 12px;
  font-weight: 600;
  font-variant-numeric: tabular-nums;
}
p[role="alert"] { color: var(--destructive); }

.metrics {
  display: grid;
  grid-template-columns: repeat(4, minmax(0, 1fr));
  gap: 8px;
  margin: 0 52px 8px 0;
}
.kpi {
  display: flex;
  flex-direction: column;
  min-width: 0;
  padding: 10px 11px;
  border: 1px solid var(--border);
  border-radius: var(--radius-md);
  background: var(--background);
  overflow-wrap: anywhere;
}
.kpi-label {
  color: var(--muted-foreground);
  font-size: 11px;
  font-weight: 600;
}
.kpi-value {
  margin-top: 3px;
  font-size: 19px;
  line-height: 1.15;
  font-variant-numeric: tabular-nums;
}
.kpi-value.good { color: var(--success); }
.kpi-value.bad { color: var(--destructive); }
.kpi small {
  margin-top: 4px;
  line-height: 1.45;
}
.availability-note {
  margin: 0 0 8px;
  padding: 7px 9px;
  border-radius: var(--radius-sm);
  background: var(--background);
}

.session-details {
  margin: 0 0 10px;
  border: 1px solid var(--border);
  border-radius: var(--radius-sm);
  background: var(--background);
}
.session-details summary {
  display: flex;
  align-items: center;
  gap: 8px;
  padding: 7px 9px;
  color: var(--muted-foreground);
  font-size: 12px;
  cursor: pointer;
}
.coverage {
  margin-left: auto;
  font-variant-numeric: tabular-nums;
  white-space: nowrap;
}
.detail-grid {
  display: grid;
  grid-template-columns: repeat(3, minmax(0, 1fr));
  gap: 0;
  margin: 0;
  border-top: 1px solid var(--border);
}
.detail-grid > div {
  min-width: 0;
  padding: 7px 9px;
  border-bottom: 1px solid var(--border);
  overflow-wrap: anywhere;
}
.detail-grid dt { margin-bottom: 2px; }
.detail-grid .detail-wide { grid-column: 1 / -1; }
.mono { font-family: var(--font-mono); }

.run-heading {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
}
.run-heading h3 { margin: 0; }
.run-heading span {
  margin-left: 8px;
  color: var(--muted-foreground);
  font-size: 12px;
  font-weight: 400;
}
.view-tabs {
  display: flex;
  gap: 4px;
  margin: 10px 0 6px;
  border-bottom: 1px solid var(--border);
}
.view-tabs button {
  padding: 7px 8px;
  border: 0;
  border-bottom: 2px solid transparent;
  background: transparent;
  color: var(--muted-foreground);
  cursor: pointer;
}
.view-tabs button.selected {
  border-color: var(--brand-accent);
  color: var(--foreground);
  font-weight: 600;
}
.view-help { margin: 7px 0; }
.runs-empty {
  display: flex;
  align-items: flex-start;
  gap: 10px;
  margin: 10px 0 4px;
  padding: 14px;
  border: 1px dashed var(--border);
  border-radius: var(--radius-md);
  background: color-mix(in srgb, var(--background) 55%, transparent);
  color: var(--muted-foreground);
}
.runs-empty strong {
  display: block;
  color: var(--foreground);
  font-size: 13px;
}
.runs-empty p { margin: 3px 0 0; line-height: 1.5; }

.round { border-top: 1px solid var(--border); }
.round-toggle {
  display: flex;
  align-items: center;
  gap: 8px;
  width: 100%;
  padding: 6px 4px;
  border: 0;
  background: transparent;
  color: inherit;
  font: inherit;
  font-size: 13px;
  text-align: start;
  cursor: pointer;
}
.round-toggle:hover,
.work-run:hover { background: color-mix(in srgb, var(--foreground) 5%, transparent); }
.round-toggle small { flex: 1; }
.round-toggle span {
  padding: 2px 7px;
  border-radius: var(--radius-sm);
  background: var(--secondary);
  font-size: 11px;
}
.round-toggle em {
  color: var(--muted-foreground);
  font-size: 11px;
  font-style: normal;
}
.bad { color: var(--destructive) !important; }
.filters {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 4px;
  padding: 6px 0;
}
.filters-label {
  margin-right: 2px;
  color: var(--muted-foreground);
  font-size: 11px;
  font-weight: 600;
}
.filters button {
  padding: 3px 7px;
  border: 1px solid var(--border);
  border-radius: 99px;
  background: transparent;
  color: var(--muted-foreground);
  font-size: 11px;
  cursor: pointer;
}
.filters button.active {
  border-color: var(--brand-accent);
  background: color-mix(in srgb, var(--brand-accent) 10%, transparent);
  color: var(--foreground);
}
.event-stream {
  margin: 0;
  padding: 0 0 0 4px;
  list-style: none;
  font: 11px/1.6 var(--font-mono);
}
.event-stream li {
  display: grid;
  grid-template-columns: 180px 84px 60px minmax(0, 1fr);
  gap: 8px;
  padding: 3px 0 3px 8px;
  border-left: 2px solid var(--border);
}
.event-stream code {
  color: var(--muted-foreground);
  overflow-wrap: anywhere;
}
.empty { margin: 8px 0; }

.matrix-wrap { overflow: auto; }
.matrix-wrap tr:focus-visible { outline: 2px solid var(--brand-accent); outline-offset: -2px; }
.heatmap table {
  width: 100%;
  min-width: 720px;
  border-collapse: collapse;
  font-size: 11px;
}
.heatmap th,
.heatmap td {
  padding: 6px 7px;
  border: 1px solid var(--border);
  text-align: center;
  white-space: nowrap;
}
.heatmap thead th {
  color: var(--muted-foreground);
  font-weight: 500;
}
.heatmap tbody tr { cursor: pointer; }
.heatmap tbody tr.selected {
  outline: 2px solid var(--brand-accent);
  outline-offset: -2px;
}
.heatmap td.hot {
  background: color-mix(in srgb, var(--brand-accent) calc(var(--heat, .2) * 55%), transparent);
  font-weight: 600;
}
.heatmap td.err {
  background: color-mix(in srgb, var(--destructive) 25%, transparent);
  color: var(--destructive);
  font-weight: 700;
}
.heatmap tbody tr.failed { background: color-mix(in srgb, var(--destructive) 8%, transparent); }

.workbench {
  position: fixed;
  inset: 0;
  width: 100%;
  height: 100%;
  height: 100dvh;
  max-width: none;
  max-height: none;
  margin: 0;
  padding: 0;
  border: 0;
  border-radius: 0;
  background: var(--background);
  color: var(--foreground);
}
.workbench[open] { display: flex; flex-direction: column; }
.workbench::backdrop { background: color-mix(in srgb, var(--foreground) 45%, transparent); }
.workbench header {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
  padding: 14px 18px;
  border-bottom: 1px solid var(--border);
}
.workbench h2 { margin: 0; font-size: 17px; }
.workbench header p { margin: 4px 0 0; }
.workbench-kpis {
  display: flex;
  flex-wrap: wrap;
  gap: 22px;
  padding: 10px 18px;
  border-bottom: 1px solid var(--border);
}
.workbench-kpis div {
  display: flex;
  flex-direction: column;
  gap: 2px;
}
.workbench-kpis span {
  color: var(--muted-foreground);
  font-size: 11px;
}
.workbench-kpis strong {
  font-size: 13px;
  font-variant-numeric: tabular-nums;
}
.workbench-body {
  display: grid;
  flex: 1;
  grid-template-columns: 240px minmax(0, 1fr);
  min-height: 0;
}
.workbench aside {
  padding: 10px;
  overflow: auto;
  border-right: 1px solid var(--border);
}
.workbench aside h3 { padding: 0 6px; }
.work-run {
  display: grid;
  grid-template-columns: auto 1fr;
  gap: 3px 8px;
  width: 100%;
  padding: 8px;
  border: 0;
  border-radius: var(--radius-sm);
  background: transparent;
  color: inherit;
  text-align: left;
  cursor: pointer;
}
.work-run span {
  color: var(--muted-foreground);
  font-size: 11px;
}
.work-run small { grid-column: 1 / -1; }
.work-run.selected { background: color-mix(in srgb, var(--brand-accent) 12%, transparent); }
.workbench main {
  padding: 12px;
  overflow: auto;
}
.workbench main :deep(.diagnostics) {
  margin: 0;
  background: transparent;
}
.workbench main :deep(.diagnostics li) { overflow-wrap: anywhere; }

@container (max-width: 700px) {
  .body { padding-top: 34px; }
  .metrics {
    grid-template-columns: repeat(2, minmax(0, 1fr));
    margin-right: 0;
  }
  .detail-grid { grid-template-columns: repeat(2, minmax(0, 1fr)); }
}

@media (max-width: 700px) {
  .workbench-body {
    grid-template-columns: 1fr;
    grid-template-rows: 190px minmax(0, 1fr);
  }
  .workbench aside {
    border-right: 0;
    border-bottom: 1px solid var(--border);
  }
  .event-stream li {
    grid-template-columns: 1fr;
    gap: 0;
  }
  .numbers { display: none; }
  .detail-grid { grid-template-columns: 1fr; }
  .detail-grid .detail-wide { grid-column: auto; }
}
</style>
