<script setup>
import { onMounted, ref } from 'vue'
import AppIcon from './AppIcon.vue'
import { api } from '@/lib/api.js'
import { state } from '@/stores/app.js'

const ids = defineModel({ required: true })
defineProps({ disabled: Boolean })
const servers = ref([])
const failed = ref(false)
const loading = ref(false)

async function loadCatalog() {
  if (!state.features.mcp) return
  loading.value = true
  failed.value = false
  try {
    const catalog = await api.getMcpCatalog()
    servers.value = Array.isArray(catalog) ? catalog : catalog.servers
  } catch {
    failed.value = true
  } finally {
    loading.value = false
  }
}

onMounted(loadCatalog)
</script>

<template>
  <fieldset v-if="state.features.mcp || ids.length" class="mcp-bindings" :disabled="disabled">
    <legend>连接器</legend>
    <div class="summary">
      <p>选择此智能体可调用的 MCP 连接器。</p>
      <span v-if="servers.length" class="count">{{ ids.length }} 个已选择</span>
    </div>

    <p v-if="loading" class="status" aria-live="polite">正在读取连接器目录…</p>
    <div v-else-if="failed" class="status error" role="alert">
      <span>无法读取连接器目录。</span>
      <button type="button" class="retry" @click="loadCatalog">重试</button>
    </div>
    <p v-else-if="!state.features.mcp" class="status">此部署未启用连接器目录。</p>
    <p v-else-if="!servers.length" class="status">当前没有可用的连接器。</p>

    <div v-else class="options">
      <label
        v-for="server in servers"
        :key="server.id"
        class="option"
        :class="{ selected: ids.includes(server.id) }"
        :title="server.description || `${server.name}（${server.code}）`"
      >
        <input v-model="ids" type="checkbox" :value="server.id">
        <span class="option-icon" aria-hidden="true"><AppIcon name="plug" :size="15" /></span>
        <span class="option-copy">
          <span class="option-head">
            <span class="option-name">{{ server.name }}</span>
            <code>{{ server.code }}</code>
          </span>
          <span v-if="server.description" class="option-description">{{ server.description }}</span>
        </span>
      </label>
    </div>
  </fieldset>
</template>

<style scoped>
.mcp-bindings {
  min-width: 0;
  margin: 0;
  padding: 13px;
  border: 1px solid var(--border);
  border-radius: var(--radius-md);
  background: var(--muted);
}
.mcp-bindings[disabled] {
  opacity: 0.68;
}
legend {
  padding: 0 5px;
  color: var(--foreground);
  font-size: 13px;
  font-weight: 600;
}
.summary {
  display: flex;
  align-items: flex-start;
  gap: 10px;
  margin: 1px 2px 10px;
}
.summary p {
  flex: 1;
  margin: 0;
  color: var(--muted-foreground);
  font-size: 12px;
  line-height: 1.55;
}
.count {
  flex: 0 0 auto;
  padding: 1px 7px;
  border-radius: 999px;
  background: var(--secondary);
  color: var(--muted-foreground);
  font-size: 11px;
  font-variant-numeric: tabular-nums;
  line-height: 1.55;
}
.status {
  margin: 0;
  padding: 10px 11px;
  border: 1px dashed var(--border);
  border-radius: var(--radius-sm);
  color: var(--muted-foreground);
  font-size: 12px;
  line-height: 1.55;
}
.status.error {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 10px;
  color: var(--destructive);
  border-color: color-mix(in srgb, var(--destructive) 35%, var(--border));
  background: color-mix(in srgb, var(--destructive) 7%, transparent);
}
.retry {
  flex: 0 0 auto;
  padding: 3px 9px;
  border: 1px solid currentColor;
  border-radius: var(--radius-sm);
  background: transparent;
  color: inherit;
  font-size: 12px;
  cursor: pointer;
}
.options {
  display: grid;
  grid-template-columns: repeat(auto-fit, minmax(210px, 1fr));
  gap: 7px;
}
.option {
  display: flex;
  align-items: flex-start;
  gap: 9px;
  min-width: 0;
  padding: 10px;
  border: 1px solid var(--border);
  border-radius: var(--radius-sm);
  background: var(--background);
  cursor: pointer;
  transition: border-color 0.12s ease, background 0.12s ease;
}
.mcp-bindings:not([disabled]) .option:hover {
  border-color: color-mix(in srgb, var(--brand-accent) 30%, var(--border));
  background: var(--secondary);
}
.option.selected {
  border-color: color-mix(in srgb, var(--brand-accent) 55%, var(--border));
  background: color-mix(in srgb, var(--brand-accent) 9%, var(--background));
}
.option input {
  width: 16px;
  height: 16px;
  flex: 0 0 auto;
  margin: 2px 0 0;
  accent-color: var(--brand-accent);
  cursor: pointer;
}
.mcp-bindings[disabled] .option,
.mcp-bindings[disabled] input {
  cursor: not-allowed;
}
.option-icon {
  display: grid;
  place-items: center;
  width: 27px;
  height: 27px;
  flex: 0 0 auto;
  border-radius: 7px;
  background: var(--secondary);
  color: var(--muted-foreground);
}
.option.selected .option-icon {
  background: color-mix(in srgb, var(--brand-accent) 13%, transparent);
  color: var(--brand-accent);
}
.option-copy {
  display: flex;
  flex: 1;
  flex-direction: column;
  gap: 4px;
  min-width: 0;
}
.option-head {
  display: flex;
  align-items: baseline;
  gap: 6px;
  min-width: 0;
}
.option-name {
  min-width: 0;
  overflow: hidden;
  color: var(--foreground);
  font-size: 12.5px;
  font-weight: 600;
  line-height: 1.5;
  text-overflow: ellipsis;
  white-space: nowrap;
}
code {
  min-width: 0;
  overflow: hidden;
  color: var(--muted-foreground);
  font-family: var(--font-mono);
  font-size: 10.5px;
  line-height: 1.6;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.option-description {
  display: -webkit-box;
  overflow: hidden;
  color: var(--muted-foreground);
  font-size: 11.5px;
  line-height: 1.55;
  overflow-wrap: anywhere;
  -webkit-box-orient: vertical;
  -webkit-line-clamp: 2;
}
</style>
