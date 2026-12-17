<script setup>
import { ref } from 'vue'
import AppIcon from '@/components/AppIcon.vue'
import RunDiagnostics from '@/components/RunDiagnostics.vue'
import { formatAuditDuration } from '@/lib/audit.js'
import { formatTokens } from '@/lib/format.js'

const lookup = ref('')
const runId = ref('')
const query = ref(0)

function submit() {
  if (!lookup.value.trim()) return
  runId.value = lookup.value.trim()
  query.value++
}

const statuses = { ok: '成功', running: '运行中', error: '失败' }
const eventTypes = {
  tool_call: '调用工具', tool_result: '工具返回', usage: 'Token 用量', text_end: '输出结束',
  compaction: '上下文压缩', error: '运行错误', lease_conflict: '租约冲突', sse_gap: '事件流缺口',
}
const timestamp = value => value ? new Date(value).toLocaleString('zh-CN', { hour12: false }) : '未记录'
const clock = new Intl.DateTimeFormat('zh-CN', {
  hour12: false, hour: '2-digit', minute: '2-digit', second: '2-digit', fractionalSecondDigits: 3,
})
</script>

<template>
  <section class="panel" aria-labelledby="diagnostics-title">
    <form @submit.prevent="submit">
      <h2 id="diagnostics-title">运行诊断</h2>
      <p id="run-help">查看单次执行的耗时、用量和事件。运行 ID 可在「审计」的任务运行详情中找到。</p>
      <div class="lookup">
        <input v-model="lookup" aria-label="运行 ID" aria-describedby="run-help" placeholder="输入运行 ID" autocomplete="off" spellcheck="false" required />
        <button class="primary-btn" type="submit" :disabled="!lookup.trim()"><AppIcon name="search" :size="15" />查询</button>
      </div>
    </form>

    <RunDiagnostics v-if="runId" :key="query" :run-id="runId" admin v-slot="{ run, usage, events }">
      <section class="summary" aria-label="运行概览">
        <div class="identity">
          <strong class="badge" :class="run.status">{{ statuses[run.status] ?? run.status }}</strong>
          <strong v-if="run.errorCode" class="error">错误码：{{ run.errorCode }}</strong>
          <span>运行 ID <code>{{ run.runId }}</code></span>
          <span v-if="run.traceId">追踪 ID <code>{{ run.traceId }}</code></span>
        </div>
        <div class="times">
          <span>开始：{{ timestamp(run.startedAt) }}</span>
          <span>结束：{{ run.status === 'running' ? '尚未结束' : timestamp(run.endedAt) }}</span>
        </div>
        <dl>
          <div><dt>运行耗时</dt><dd>{{ formatAuditDuration(run.startedAt && run.endedAt ? Date.parse(run.endedAt) - Date.parse(run.startedAt) : null) }}</dd></div>
          <div v-for="(label, key) in { input: '输入 Token', output: '输出 Token', cacheRead: '缓存读取' }" :key="key">
            <dt>{{ label }}</dt><dd>{{ usage?.[key] == null ? '未采集' : formatTokens(usage[key]) }}</dd>
          </div>
        </dl>
      </section>

      <h3>事件时间线 <span>{{ events.length }} 条已加载</span></h3>
      <ol v-if="events.length" aria-label="诊断事件">
        <li v-for="event in events" :key="event.seq" :class="{ error: event.eventType === 'error' || event.details?.isError || event.details?.stopReason === 'error' }">
          <time :datetime="event.occurredAt" :title="timestamp(event.occurredAt)">{{ clock.format(new Date(event.occurredAt)) }}</time>
          <div class="event">
            <span class="source">{{ event.source === 'platform' ? '平台' : event.source.toUpperCase() }}</span>
            <details v-if="event.details && Object.keys(event.details).length">
              <summary>{{ eventTypes[event.eventType] ?? event.eventType }} {{ event.details.toolName ?? event.details.code }}<strong v-if="event.details.isError || event.details.stopReason === 'error'"> · 失败</strong></summary>
              <pre>{{ JSON.stringify(event.details, null, 2) }}</pre>
            </details>
            <span v-else>{{ eventTypes[event.eventType] ?? event.eventType }}</span>
          </div>
        </li>
      </ol>
      <p v-else>暂无诊断事件</p>
    </RunDiagnostics>
  </section>
</template>

<style scoped>
.panel { width: 100%; max-width: 1320px; margin: 0 auto; font-size: 13px; overflow-wrap: anywhere; }
form, .summary {
  padding: clamp(16px, 2vw, 24px);
  border: 1px solid var(--border);
  border-radius: var(--radius-lg);
  background: var(--muted);
}
form {
  margin-bottom: 16px;
  background: radial-gradient(100% 140% at 100% 0%, color-mix(in srgb, var(--brand-accent) 12%, transparent), transparent 60%), var(--muted);
}
h2 { margin: 0; font-size: 22px; letter-spacing: -.02em; }
p, .times, dt, time, .source, h3 span { color: var(--muted-foreground); }
p { margin: 5px 0 0; line-height: 1.6; }
.lookup { display: flex; gap: 10px; margin-top: 18px; }
input { flex: 1; min-width: 0; height: 40px; padding: 0 12px; background: var(--background); border: 1px solid var(--border); border-radius: var(--radius-sm); }
.identity, .times { display: flex; align-items: center; flex-wrap: wrap; gap: 6px 18px; }
.times { margin-top: 12px; font-variant-numeric: tabular-nums; }
code, time, pre { font: 12px/1.6 var(--font-mono); }
code { user-select: all; }
.badge { color: var(--brand-accent); background: color-mix(in srgb, currentColor 10%, transparent); padding: 3px 10px; border-radius: 20px; }
.ok { color: var(--success); }
.error { color: var(--destructive); }
dl { display: grid; grid-template-columns: repeat(4, minmax(0, 1fr)); gap: 16px; border-top: 1px solid var(--border); margin: 16px 0 0; padding-top: 16px; }
dd { margin: 4px 0 0; font-size: 19px; font-weight: 600; font-variant-numeric: tabular-nums; }
h3 { margin: 24px 0 12px; font-size: 16px; }
h3 span { margin-left: 8px; font-size: 12px; font-weight: 400; }
ol { margin: 0; padding: 0; list-style: none; }
li { display: grid; grid-template-columns: 110px minmax(0, 1fr); }
.event { position: relative; padding: 0 0 20px 20px; }
li:not(:last-child) .event { border-left: 1px solid var(--border); }
.event::before { content: ''; position: absolute; top: 6px; left: -4px; width: 8px; height: 8px; border-radius: 50%; background: var(--brand-accent); }
.error .event::before { background: currentColor; }
.source { float: right; margin-left: 8px; font-size: 12px; }
summary { cursor: pointer; }
pre { white-space: pre-wrap; background: var(--muted); color: var(--foreground); padding: 12px; border-radius: var(--radius-sm); margin: 8px 0 0; }
@media (max-width: 640px) {
  dl, li { grid-template-columns: minmax(0, 1fr); }
  time { padding-left: 20px; }
  .event { padding-bottom: 12px; }
}
</style>
