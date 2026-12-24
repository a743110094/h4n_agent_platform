<script setup>
import { onMounted, ref } from 'vue'
import { api } from '@/lib/api.js'
import AppIcon from './AppIcon.vue'
import RunDiagnostics from './RunDiagnostics.vue'
const props = defineProps({ sessionKey: { type: String, required: true } })
const metrics = ref(null)
import { compactCount as fmt } from '@/lib/format.js'
const pct = n => n == null ? '未采集' : `${n.toFixed(1)}%`
const open = ref(false), trigger = ref(null), busy = ref(false), failed = ref(false), summary = ref(null), rows = ref([]), cursor = ref(null), expanded = ref(new Set())
async function load(more = false) {
  if (busy.value) return
  busy.value = true; failed.value = false
  try {
    const page = await api.sessionObservability(props.sessionKey, more ? cursor.value : null)
    metrics.value = page.metrics; summary.value = page.summary; cursor.value = page.nextCursor
    rows.value = more ? [...rows.value, ...page.runs] : page.runs
  } catch { failed.value = true } finally { busy.value = false }
}
const compact = n => n == null ? '—' : fmt(n)
onMounted(() => load())
function toggle() { open.value = !open.value; if (open.value) load() }
function close() { open.value = false; trigger.value?.focus() }
function expand(id) { if (expanded.value.has(id)) expanded.value.delete(id); else expanded.value.add(id) }
</script>
<template>
  <button ref="trigger" type="button" class="ghost-btn summary-toggle" aria-label="会话观测" title="会话观测" aria-controls="session-observe" :aria-expanded="open" @click="toggle" @keydown.esc="close"><span class="trigger-label">会话观测</span><span v-if="metrics" class="numbers">↑ {{ compact(metrics.input) }}&nbsp;&nbsp;↓ {{ compact(metrics.output) }}&nbsp;&nbsp;◌ {{ compact(metrics.cacheRead) }}</span><AppIcon name="chevron-down" :size="12" /></button>
  <section v-if="open" id="session-observe" class="observe" aria-label="会话观测" @keydown.esc.stop="close">
    <div class="controls"><button class="icon-btn" title="刷新" :disabled="busy" @click="load()"><AppIcon name="refresh" :size="14" /></button><button class="icon-btn" title="收起" @click="close"><AppIcon name="x" :size="14" /></button></div>
    <div class="body">
      <p v-if="failed" role="alert">无法加载会话观测，请刷新重试。</p><p v-else-if="busy" role="status">正在加载…</p>
      <template v-if="summary">
        <div class="metrics"><section class="session-info"><h3>会话信息</h3><dl><div><dt>会话 ID</dt><dd>{{ sessionKey }}</dd></div><div><dt>运行台账覆盖</dt><dd>{{ fmt(summary.covered) }} / {{ fmt(summary.runs) }} 轮</dd></div></dl></section><section><h3>消息</h3><dl><div v-for="[label,key] in [['消息总数','total'],['用户','user'],['助手','assistant'],['工具结果','toolResult'],['工具调用（另计）','toolCalls']]" :key="key"><dt>{{ label }}</dt><dd>{{ fmt(metrics?.counts?.[key]) }}</dd></div></dl></section>
        <section><h3>Token</h3><dl><div v-for="[label,key] in [['累计（含缓存）','total'],['输入','input'],['输出','output'],['缓存读取','cacheRead'],['缓存写入','cacheWrite']]" :key="key"><dt>{{ label }}</dt><dd>{{ fmt(metrics?.[key]) }}</dd></div>
        <div><dt>费用（现价估算）</dt><dd>{{ metrics?.cost == null ? '未定价 / 未采集' : `${metrics.cost.toLocaleString(undefined,{maximumSignificantDigits:8})} ${metrics.currency}` }}</dd></div><div><dt>最近请求上下文</dt><dd>{{ fmt(metrics?.current?.used) }} / {{ fmt(metrics?.current?.window) }} · {{ pct(metrics?.current?.window ? 100*metrics.current.used/metrics.current.window : null) }}</dd></div><div><dt>缓存命中（按输入加权）</dt><dd>{{ pct(metrics?.cacheHit) }}</dd></div></dl></section></div>
        <h3>运行记录</h3><p v-if="!rows.length">暂无运行记录</p>
        <div v-for="(r, i) in rows" :key="r.runId" class="round">
          <button class="round-toggle" :aria-expanded="expanded.has(r.runId)" @click="expand(r.runId)"><AppIcon :name="expanded.has(r.runId) ? 'chevron-down' : 'chevron-right'" :size="14" /><strong>第 {{ i+1 }} 轮</strong><small>{{ new Date(r.startedAt).toLocaleString() }}</small><span>{{ ({ running:'运行中', completed:'已完成', succeeded:'已完成', failed:'失败', aborted:'已中止' })[r.status] || r.status }}</span></button>
          <RunDiagnostics v-if="expanded.has(r.runId)" :run-id="r.runId" />
        </div>
        <button v-if="cursor" class="ghost-btn" :disabled="busy" @click="load(true)">加载更多</button>
      </template>
    </div>
  </section>
</template>
<style scoped>
.observe { container-type:inline-size; position:absolute; inset:100% 0 auto; z-index:4; max-height:min(48dvh,420px); overflow:auto; background:var(--muted); color:var(--foreground); border-bottom:1px solid var(--border); }
.controls { position:absolute; right:8px; top:4px; display:flex; }
.numbers { font-size:12px; font-variant-numeric:tabular-nums; }
@media(max-width:800px){.numbers { display:none; }}
header,.heading,.round-toggle { display:flex; align-items:center; gap:8px; }
header { padding:12px 18px; border-bottom:1px solid var(--border); }
h2 { flex:1; font-size:16px; margin:0; }
.body { padding:8px 16px; }
h3 { font-size:13px; margin:0 0 8px; }.heading { justify-content:space-between; margin-bottom:8px; }.heading h3 { margin:0; }
small,p,dt { color:var(--muted-foreground); font-size:12px; }p[role=alert] { color:var(--destructive); }
.metrics { display:grid; grid-template-columns:minmax(0,2fr) repeat(2,minmax(0,1fr)); gap:12px; margin:0 52px 8px 0; }
.metrics section { padding:2px; min-width:0; overflow-wrap:anywhere; }.session-info dd { font-family:var(--font-mono); }.session-info dl div { justify-content:flex-start; gap:10px; } @container(max-width:700px){.metrics {grid-template-columns:repeat(2,minmax(0,1fr)); margin-right:0;}.session-info {grid-column:1/-1; padding-right:52px !important;}}.metrics dl { margin:0; }.metrics dl div { display:flex; justify-content:space-between; flex-wrap:wrap; gap:2px 4px; padding:2px 0; }.round :deep(.diagnostics) { margin:0; border-radius:0; }dd { margin:0; font-size:12px; font-weight:600; font-variant-numeric:tabular-nums; }
.round { border-top:1px solid var(--border); }.round-toggle { width:100%; padding:5px 4px; border:0; background:transparent; color:inherit; font:inherit; font-size:13px; text-align:start; cursor:pointer; }.round-toggle:hover { background:var(--muted); }.round-toggle span { margin-left:auto; font-size:11px; background:var(--secondary); border-radius:var(--radius-sm); padding:2px 7px; }
</style>
