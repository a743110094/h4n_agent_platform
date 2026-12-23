<script setup>
import { computed, ref, shallowRef } from 'vue'
import { api } from '@/lib/api.js'
import { changeMapping, readMigration } from '@/lib/migration.js'
import { loadSkills, refreshAgents } from '@/stores/app.js'

const props = defineProps({ kind: String, resources: Array, disabled: Boolean })
const emit = defineEmits(['imported'])
const labels = { agent: '智能体', skill: '技能', connector: '连接器', knowledge: '知识库' }
const dialog = ref(null)
const mode = ref('')
const busy = ref(false)
const error = ref('')
const selected = ref(new Set())
const versions = ref(new Map())
const bundle = shallowRef(null)
const sources = computed(() => new Map(bundle.value?.resources.map(r => [r.key, r])))
const mappings = ref(Object.create(null))
const preview = shallowRef(null)
const token = ref('')
const results = shallowRef(null)
const createdConnector = computed(() => results.value?.some(r => r.kind === 'connector' && r.action === 'create'))

function reset() {
  mode.value = error.value = token.value = ''
  selected.value.clear()
  versions.value.clear()
  bundle.value = preview.value = results.value = null
  mappings.value = Object.create(null)
}

function open(next) {
  mode.value = next
  dialog.value.showModal()
}

async function run(task) {
  busy.value = true
  error.value = ''
  try { await task() }
  catch (e) { error.value = e.message }
  finally { busy.value = false }
}

async function download() {
  const roots = [...selected.value].map(id => ({ kind: props.kind, id, version: versions.value.get(id) }))
  const data = await api.exportResources(roots)
  const link = document.createElement('a')
  link.href = URL.createObjectURL(new Blob([JSON.stringify(data)], { type: 'application/json' }))
  link.download = `${props.kind}-${Date.now()}.json`
  link.click()
  setTimeout(() => URL.revokeObjectURL(link.href), 1000)
  dialog.value.close()
}

async function check() {
  token.value = ''
  preview.value = await api.previewMigration(bundle.value, mappings.value)
  if (preview.value.ready) token.value = preview.value.token
}

function upload(input) {
  const file = input.files[0]
  if (!file) return
  input.value = ''
  token.value = ''
  bundle.value = preview.value = null
  mappings.value = Object.create(null)
  run(async () => {
    bundle.value = await readMigration(file)
    await check()
  })
}

function edit(item, field, value) {
  token.value = ''
  mappings.value[item.key] = changeMapping(item, mappings.value[item.key], field, value)
}

async function commit() {
  const checked = token.value
  token.value = ''
  results.value = (await api.importResources(bundle.value, mappings.value, checked)).results
  emit('imported')
  if (results.value.some(r => r.kind === 'skill')) loadSkills()
  if (results.value.some(r => r.kind === 'agent')) refreshAgents()
}
</script>

<template>
  <div class="migration-actions">
    <button type="button" class="ghost-btn" :disabled="disabled || !resources.length" @click="open('export')">导出</button>
    <button type="button" class="ghost-btn" :disabled="disabled" @click="open('import')">导入</button>
  </div>
  <Teleport to="body">
    <dialog ref="dialog" aria-labelledby="migration-heading" @close="reset" @cancel="busy && $event.preventDefault()">
      <div v-if="mode" class="migration">
        <h2 id="migration-heading">{{ mode === 'export' ? `导出${labels[kind]}` : results ? '导入完成' : '导入迁移包' }}</h2>
        <fieldset :disabled="busy">
          <template v-if="mode === 'export'">
            <p>请选择 1 至 100 项。导出前请检查提示词、说明和技能文件中的硬编码密钥及敏感信息。</p>
            <p v-if="kind === 'agent'">默认导出当前版本。历史快照的依赖取导出时的内容，知识库仅保留映射位置。</p>
            <p v-if="kind !== 'skill'">不包含连接器源地址、请求头值或授权关系。</p>
            <div v-for="row in resources" :key="row.id" class="row">
              <label><input v-model="selected" type="checkbox" :value="row.id" :disabled="selected.size >= 100 && !selected.has(row.id)" /> {{ row.name }}
                <small v-if="row.name !== row.id">{{ row.id }}</small>
                <small v-if="row.external">仅导出引用</small>
              </label>
              <select v-if="kind === 'agent'" :aria-label="`${row.name} 导出版本`" :value="versions.get(row.id) || ''"
                @change="$event.target.value ? versions.set(row.id, Number($event.target.value)) : versions.delete(row.id)">
                <option value="">当前版本 v{{ row.currentVersion || 1 }}</option>
                <option v-for="n in (row.currentVersion || 1) - 1" :key="n" :value="row.currentVersion - n">v{{ row.currentVersion - n }}</option>
              </select>
            </div>
          </template>
          <template v-else-if="results">
            <p v-if="createdConnector">新连接器默认为私有且禁用，请在管理台补齐凭据后启用。</p>
            <div v-for="(r, index) in results" :key="index" class="entry">
              <strong>{{ r.action === 'create' ? '已新建' : '已复用' }} · {{ labels[r.kind] }} · {{ r.name }}</strong>
              <p>目标：{{ r.target }} · 版本：{{ r.version }}{{ r.kind === 'agent' && r.action === 'create' ? '（未发布）' : '' }}</p>
              <p v-if="r.pending">{{ r.pending }}</p>
            </div>
          </template>
          <template v-else>
            <p>仅导入可信来源的 JSON 文件（最多 16 MiB）。选择后自动预检，不写入或覆盖资源。</p>
            <input type="file" accept=".json,application/json" aria-label="选择迁移包" @change="upload($event.target)" />
            <template v-if="preview">
              <p>同名冲突请改名新建或明确复用。改名不会替换提示词等自由文本。修改映射后请重新预检。</p>
              <div v-for="item in preview.items" :key="item.key" class="entry">
                <strong>{{ labels[item.kind] }} · {{ item.name }}{{ item.external ? '（外部引用）' : '' }}</strong>
                <p v-if="item.kind === 'agent'">来源版本：v{{ sources.get(item.key)?.sourceVersion }}</p>
                <p v-if="sources.get(item.key)?.dependencies.length">依赖：{{ sources.get(item.key).dependencies.map(key => sources.get(key).data.code ?? sources.get(key).data.name).join('、') }}</p>
                <p v-if="item.differences.length">差异字段：{{ item.differences.join('、') }}</p>
                <p v-else-if="!item.error && !item.external && item.action === 'reuse'">内容相同</p>
                <div class="row">
                  <select v-if="!item.external" :aria-label="`${item.name} 处理方式`" :value="mappings[item.key]?.action ?? item.action ?? ''" @change="edit(item, 'action', $event.target.value)">
                    <option value="" disabled>选择处理方式</option>
                    <option value="create">新建</option>
                    <option value="reuse" :disabled="!item.options.length">复用</option>
                  </select>
                  <input v-if="item.kind === 'knowledge'" aria-label="目标知识库 ID" placeholder="目标知识库 ID" :value="mappings[item.key]?.target ?? item.target" @input="edit(item, 'target', $event.target.value)" />
                  <template v-else-if="(mappings[item.key]?.action ?? item.action) === 'create'">
                    <label>{{ item.kind === 'connector' ? '目标编码' : '目标名称' }}
                      <input :value="mappings[item.key]?.target ?? item.target" @input="edit(item, 'target', $event.target.value)" />
                    </label>
                    <label v-if="item.kind === 'connector'">目标 URL（必填）
                      <input type="url" required placeholder="https://" :value="mappings[item.key]?.url || ''" @input="edit(item, 'url', $event.target.value)" />
                    </label>
                  </template>
                  <select v-else-if="item.external || (mappings[item.key]?.action ?? item.action) === 'reuse'" :aria-label="`${item.name} 复用目标`" :value="mappings[item.key]?.target ?? item.target ?? ''" @change="edit(item, 'target', $event.target.value)">
                    <option disabled value="">{{ item.options.length ? '选择已有资源' : '暂无可用资源' }}</option>
                    <option v-for="o in item.options" :key="o.id" :value="o.id">{{ o.name }}{{ o.id === o.name ? '' : `（${o.id}）` }}</option>
                  </select>
                  <button v-if="item.differences.length && !mappings[item.key] && item.action === 'reuse'" class="ghost-btn" @click="edit(item, 'target', item.target)">确认复用此项</button>
                </div>
                <p v-if="item.error" class="problem">上次预检：{{ item.error }}</p>
              </div>
            </template>
          </template>
        </fieldset>
        <p v-if="error" class="problem" role="alert">{{ error }}</p>
        <footer>
          <span role="status">{{ busy ? '处理中…' : token ? '预检通过，请确认映射' : '' }}</span>
          <button class="ghost-btn" :disabled="busy" @click="dialog.close()">关闭</button>
          <button v-if="mode === 'export'" class="primary-btn" :disabled="busy || !selected.size" @click="run(download)">下载 JSON（{{ selected.size }}）</button>
          <template v-else-if="bundle && !results">
            <button class="ghost-btn" :disabled="busy" @click="run(check)">重新预检</button>
            <button class="primary-btn" :disabled="busy || !token" @click="run(commit)">确认导入</button>
          </template>
        </footer>
      </div>
    </dialog>
  </Teleport>
</template>

<style scoped>
.migration-actions, .row, footer { display: flex; flex-wrap: wrap; align-items: center; gap: 8px; }
dialog { padding: 0; width: min(690px, 94vw); color: var(--foreground); background: var(--background); border: 1px solid var(--border); border-radius: var(--radius-lg); }
dialog::backdrop { background: rgb(0 0 0 / 38%); }
.migration { display: flex; flex-direction: column; max-height: 88dvh; padding: 20px; gap: 14px; overflow-wrap: anywhere; }
h2 { margin: 0; font-size: 18px; }
fieldset { margin: 0; padding: 0; border: none; overflow-y: auto; min-width: 0; }
p, small { margin: 4px 0 10px; color: var(--muted-foreground); }
.entry, fieldset > .row { padding: 12px 0; border-bottom: 1px solid var(--border); }
.row { justify-content: space-between; }
.entry .row { margin-top: 8px; justify-content: flex-start; }
label, input, select { max-width: 100%; }
select, input:not([type=checkbox]) { font: inherit; color: inherit; background: var(--background); padding: 7px; border: 1px solid var(--border); border-radius: var(--radius-sm); }
.problem { color: var(--destructive, #bc3434); white-space: pre-wrap; max-height: 20dvh; overflow-y: auto; }
footer span { margin-right: auto; }
</style>
