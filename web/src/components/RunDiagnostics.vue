<script setup>
import { onMounted, ref } from 'vue'
import { compactCount } from '@/lib/format.js'
import { api } from '@/lib/api.js'

const props = defineProps({ runId: { type: String, required: true }, admin: Boolean })
const run = ref(null), usage = ref(null), events = ref([]), cursor = ref(null)
const busy = ref(false), failed = ref(false)
const stamp = (value, fallback = '未记录') => value ? new Date(value).toLocaleString(undefined, { hour12: false }) : fallback
async function load() {
  if (busy.value) return
  busy.value = true
  failed.value = false
  try {
    const page = await api.runDiagnostics(props.runId, props.admin, cursor.value)
    events.value = cursor.value === null ? page.events : [...events.value, ...page.events]
    run.value = page.run
    usage.value = page.usage
    cursor.value = page.nextCursor
  } catch {
    failed.value = true
  } finally {
    busy.value = false
  }
}
onMounted(load)
</script>

<template>
  <section :class="admin ? 'admin-results' : 'diagnostics'" aria-label="运行诊断">
    <slot v-if="run && $slots.default" :run="run" :usage="usage" :events="events" />
    <p v-if="busy" role="status">正在加载诊断…</p>
    <p v-else-if="failed" role="alert">{{ run && admin ? '加载更多事件失败，请重试。' : '无法加载诊断，请检查运行 ID 或访问权限。' }}</p>
    <p v-else-if="!admin" role="status">已加载 {{ compactCount(events.length) }} 条事件</p>
    <template v-if="run && !admin && !$slots.default">
      <p>运行 ID：{{ run.runId }} · 状态：{{ run.status }}</p>
      <p>开始：{{ stamp(run.startedAt) }} · 结束：{{ stamp(run.endedAt) }}</p>
      <p v-if="run.traceId">追踪 ID：{{ run.traceId }}</p>
      <p v-if="run.errorCode">错误码：{{ run.errorCode }}</p>
      <p v-if="usage">用量：输入 {{ compactCount(usage.input) }} · 输出 {{ compactCount(usage.output) }} · 缓存读取 {{ compactCount(usage.cacheRead) }}</p>
      <p v-else>用量：未采集</p>
      <ol v-if="events.length" aria-label="诊断事件">
        <li v-for="event in events" :key="event.seq">
          #{{ event.seq }} · {{ stamp(event.occurredAt, '—') }} · {{ event.source }} · {{ event.eventType }}
          <code v-if="event.details && Object.keys(event.details).length">{{ JSON.stringify(event.details) }}</code>
        </li>
      </ol>
      <p v-else>暂无诊断事件</p>
    </template>
    <button class="ghost-btn" v-if="failed || cursor !== null" type="button" :disabled="busy" @click="load">{{ failed ? '重试' : '加载更多事件' }}</button>
  </section>
</template>

<style scoped>
.admin-results [role=status] { color: var(--muted-foreground); }
.admin-results [role=alert] { color: var(--destructive); margin: 12px 0 0; }
.admin-results .ghost-btn { margin-top: 10px; }
.diagnostics { padding: 12px 14px; margin: 0 0 8px; border-radius: var(--radius-sm); background: var(--muted); font-size: 13px; overflow-wrap: anywhere; }
.diagnostics p { margin: 4px 0; }
.diagnostics [role=status] { color: var(--muted-foreground); font-size: 12px; }
.diagnostics ol { list-style: none; padding: 0; }
.diagnostics li { padding: 5px 10px; border-left: 2px solid var(--border); }
.diagnostics code { display: block; font: 12px/1.6 var(--font-mono); color: var(--muted-foreground); white-space: pre-wrap; }
</style>
