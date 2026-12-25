<script setup>
/**
 * 系统设置面板。
 *
 * 72 项配置平铺在一页里只会越来越难找：这里按模块收进左侧导航，模块内再按主题分段，
 * 并把原始 code 降为辅助信息，让名称、描述、来源和当前控件先被看见。
 *
 * 所有写入仍然走 stores/admin.js 的既有动作 —— 这里只负责草稿、展示与确认。
 * 保存后以服务端返回的清单为准，不在本地猜值。
 */
import { computed, nextTick, ref, watch } from 'vue'
import AppIcon from '@/components/AppIcon.vue'
import { platformName } from '@/lib/platform.js'
import { askConfirm } from '@/lib/dialog.js'
import { formatDateTime } from '@/lib/format.js'
import {
  clearSetting, refreshSettings, resetSetting, saveSetting, state, testSettingsEmail,
} from '@/stores/app.js'

const MODULE_META = {
  platform: { label: '平台设置', description: '平台名称与页面展示', icon: 'settings' },
  auth: { label: '身份认证', description: '登录方式、OIDC 单点登录、注册验证与登录限流', icon: 'shield' },
  llm: { label: '模型调用', description: '开发联调用的假模型、失败重试与上游兼容选项', icon: 'sparkle' },
  mail: { label: '邮件服务', description: 'SMTP 发信配置、发件人身份与投递测试', icon: 'mail' },
  artifacts: { label: '作品与市场', description: '作品功能开关、容量上限、分享与市场范围', icon: 'app-window' },
  mcp: { label: 'MCP 连接器', description: '连接器运行时开关与资源边界', icon: 'plug' },
  features: { label: '功能模块', description: '记忆、项目、智能体、GenUI、上下文压缩与定时任务', icon: 'puzzle' },
  limits: { label: '运行限额', description: '并发、超时、请求体上限与用量展示口径', icon: 'tasks' },
}

/** 展示用名称。新配置项没收录时回落到描述或原始 code，不会变成空白。 */
const SETTING_LABELS = {
  'platform.name': '平台名称',
  'auth.password.enabled': '账号密码登录',
  'auth.oidc.enabled': 'OIDC 单点登录',
  'auth.oidc.issuer': 'Issuer 地址',
  'auth.oidc.client_id': 'Client ID',
  'auth.oidc.client_secret': 'Client Secret',
  'auth.oidc.redirect_uri': '回调地址',
  'auth.oidc.scopes': '请求 Scope',
  'auth.oidc.username_claim': '用户名 Claim',
  'auth.oidc.nickname_claim': '昵称 Claim',
  'auth.oidc.full_name_claim': '姓名 Claim',
  'auth.oidc.phone_claim': '手机号 Claim',
  'auth.oidc.avatar_claim': '头像地址 Claim',
  'auth.oidc.id_claim': '外部用户 ID Claim',
  'auth.oidc.provisioning': '首次登录策略',
  'auth.allow_register': '开放自助注册',
  'auth.register.require_email': '注册要求邮箱',
  'auth.register.verify_email': '注册验证邮箱',
  'auth.register.code_length': '验证码位数',
  'auth.register.code_ttl_minutes': '验证码有效期',
  'auth.register.max_attempts': '验证码尝试上限',
  'auth.register.resend_interval_seconds': '验证码重发间隔',
  'auth.register.email_domains': '注册邮箱域名白名单',
  'auth.password.session_ttl_hours': '会话有效期',
  'auth.rate_limit.enabled': '登录限流',
  'auth.rate_limit.ip_window_ms': 'IP 限流窗口',
  'auth.rate_limit.ip_max': 'IP 窗口次数上限',
  'auth.rate_limit.user_window_ms': '用户限流窗口',
  'auth.rate_limit.user_max': '失败次数上限',
  'auth.rate_limit.base_block_ms': '初始封禁时长',
  'auth.rate_limit.max_block_ms': '最大封禁时长',
  'llm.faux.enabled': '假模型模式',
  'llm.retry.enabled': '模型失败重试',
  'llm.retry.max_retries': '最大重试次数',
  'llm.retry.base_delay_ms': '重试基础间隔',
  'llm.retry.extra_patterns': '额外重试特征',
  'llm.image_capable_models': '读图模型兜底列表',
  'llm.max_tokens_field': '上游 Token 字段',
  'mail.host': 'SMTP 主机',
  'mail.port': 'SMTP 端口',
  'mail.secure': '隐式 TLS',
  'mail.user': 'SMTP 用户名',
  'mail.pass': 'SMTP 密码',
  'mail.from': '发件人地址',
  'mail.from_name': '发件人名称',
  'mail.reject_unauthorized': '校验 TLS 证书',
  'mail.timeout_ms': 'SMTP 超时时间',
  'artifacts.enabled': '作品功能',
  'artifacts.max_bytes': '单版本字节上限',
  'artifacts.max_files': '文件数上限',
  'artifacts.max_versions': '历史版本数',
  'artifacts.allowed_origins': '预览允许来源',
  'artifacts.sharing': '作品分享',
  'artifacts.market': '作品市场',
  'mcp.enabled': 'MCP 功能',
  'mcp.max_servers': '服务器上限',
  'mcp.startup_wait_ms': '连接等待时间',
  'genui.enabled': 'Agent 结构化交互（表单 / 提问）',
  'genui.allow_users': '结构化交互用户白名单',
  'memory.enabled': '长期记忆',
  'memory.capture': '自动记忆',
  'memory.capture_quiet_ms': '记忆攒批静默时间',
  'memory.capture_max_turns': '记忆最大攒批轮数',
  'projects.enabled': '项目功能',
  'agents.enabled': '智能体功能',
  'sessions.auto_title': '自动生成会话标题',
  'llm.compaction.enabled': '上下文压缩',
  'llm.compaction.reserve_tokens': '摘要 Token 预算',
  'llm.compaction.keep_recent_tokens': '保留近期 Token',
  'cron.enabled': '定时任务',
  'cron.tick_ms': '定时任务轮询间隔',
  'limits.max_concurrent_runs': '最大并发运行数',
  'limits.max_runs_per_user': '每用户并发上限',
  'limits.run_timeout_ms': '单轮运行超时',
  'limits.body_limit_bytes': '普通请求体上限',
  'limits.chat_body_limit_bytes': '聊天请求体上限',
  'limits.quota_timezone': '每日额度时区',
  'limits.usage_currency': '用量展示币种',
}

const SOURCE_META = {
  db: { label: '数据库', className: 'source-db' },
  env: { label: '环境变量', className: 'source-env' },
  default: { label: '默认值', className: 'source-default' },
}

const ENUM_LABELS = {
  'auth.oidc.provisioning': { auto: '自动创建用户', reject: '拒绝登录（403）' },
  'llm.max_tokens_field': {
    '': '自动判断',
    max_tokens: 'max_tokens',
    max_completion_tokens: 'max_completion_tokens',
  },
}

/** 模块内部的阅读顺序。第一条命中的规则决定分段，没命中的落到「其他配置」。 */
const SECTION_RULES = {
  auth: [
    { label: '登录方式', match: code => ['auth.password.enabled', 'auth.password.session_ttl_hours', 'auth.oidc.enabled'].includes(code) },
    { label: 'OIDC 单点登录', match: code => code.startsWith('auth.oidc.') },
    { label: '注册与验证', match: code => code === 'auth.allow_register' || code.startsWith('auth.register.') },
    { label: '登录限流', match: code => code.startsWith('auth.rate_limit.') },
  ],
  llm: [
    { label: '运行模式', match: code => code.startsWith('llm.faux.') },
    { label: '调用与重试', match: code => code.startsWith('llm.') },
  ],
  mail: [
    { label: 'SMTP 连接', match: code => ['mail.host', 'mail.port', 'mail.secure', 'mail.user', 'mail.pass', 'mail.timeout_ms', 'mail.reject_unauthorized'].includes(code) },
    { label: '发件人', match: code => ['mail.from', 'mail.from_name'].includes(code) },
  ],
  artifacts: [
    { label: '功能开关', match: code => ['artifacts.enabled', 'artifacts.sharing', 'artifacts.market'].includes(code) },
    { label: '容量与来源', match: code => code.startsWith('artifacts.') },
  ],
  mcp: [
    { label: '连接器运行时', match: code => code.startsWith('mcp.') },
  ],
  features: [
    { label: '记忆', match: code => code.startsWith('memory.') },
    { label: 'GenUI 表单', match: code => code.startsWith('genui.') },
    { label: '协作功能', match: code => /^(projects\.|agents\.|sessions\.)/.test(code) },
    { label: '上下文压缩', match: code => code.startsWith('llm.compaction.') },
    { label: '定时任务', match: code => code.startsWith('cron.') },
  ],
  limits: [
    { label: '并发与超时', match: code => ['limits.max_concurrent_runs', 'limits.max_runs_per_user', 'limits.run_timeout_ms'].includes(code) },
    { label: '请求与展示', match: code => code.startsWith('limits.') },
  ],
}

const drafts = ref({})
const query = ref('')
const activeModule = ref('')
const testEmail = ref('')
const savingCode = ref('')
const testingEmail = ref(false)
const rootEl = ref(null)

/** 冷启动直接进入 /admin/settings 时，首次 refreshSettings 要等 openAdmin 取完账号与分组才开始。 */
const settingsInitializing = computed(() => (
  !state.adminSettings.length && !state.adminSettingsMeta && !state.adminSettingsNote
))
const settingsRefreshing = computed(() => state.adminSettingsLoading || settingsInitializing.value)
const settingsLocked = computed(() => settingsRefreshing.value || state.adminSettingsBusy)
const queryTerm = computed(() => query.value.trim().toLowerCase())
const grouped = computed(() => {
  const map = new Map()
  for (const item of state.adminSettings) {
    if (!map.has(item.module)) map.set(item.module, [])
    map.get(item.module).push(item)
  }
  return map
})

watch(
  () => state.adminSettings.map(item => item.module).join('|'),
  () => {
    const available = new Set(state.adminSettings.map(item => item.module))
    if (!activeModule.value || !available.has(activeModule.value)) {
      activeModule.value = state.adminSettings[0]?.module || ''
    }
  },
  { immediate: true },
)

function moduleMeta(name) {
  return MODULE_META[name] || { label: name, description: '该模块的运行期配置', icon: 'settings' }
}

function settingLabel(item) {
  return SETTING_LABELS[item.code] || item.description || item.code
}

function sourceMeta(item) {
  return SOURCE_META[item.source] || SOURCE_META.default
}

function matchesQuery(item, moduleName, term) {
  const meta = moduleMeta(moduleName)
  return [item.code, item.description, settingLabel(item), meta.label]
    .some(text => String(text || '').toLowerCase().includes(term))
}

function buildModuleView(key, items, total = items.length) {
  const rules = SECTION_RULES[key] || []
  const buckets = new Map()
  for (const item of items) {
    const rule = rules.find(entry => entry.match(item.code))
    const label = rule?.label || (rules.length ? '其他配置' : '配置项')
    if (!buckets.has(label)) buckets.set(label, [])
    buckets.get(label).push(item)
  }
  const sections = []
  for (const rule of rules) {
    if (!buckets.has(rule.label)) continue
    sections.push({ label: rule.label, items: buckets.get(rule.label) })
    buckets.delete(rule.label)
  }
  for (const [label, bucket] of buckets) sections.push({ label, items: bucket })
  return { key, meta: moduleMeta(key), total, count: items.length, sections }
}

const modules = computed(() => Array.from(grouped.value.entries()).map(([key, items]) => {
  const matched = queryTerm.value ? items.filter(item => matchesQuery(item, key, queryTerm.value)) : items
  return { key, meta: moduleMeta(key), total: items.length, count: matched.length, items: matched }
}))

const activeModuleData = computed(() => {
  if (!state.adminSettings.length) return null
  const key = grouped.value.has(activeModule.value) ? activeModule.value : state.adminSettings[0].module
  const items = grouped.value.get(key) || []
  return buildModuleView(key, items, items.length)
})

const activeModuleKey = computed(() => activeModuleData.value?.key || '')
const matchedModules = computed(() => {
  if (!queryTerm.value) return []
  return modules.value
    .filter(module => module.count > 0)
    .map(module => buildModuleView(module.key, module.items, module.total))
})
const searchResultCount = computed(() => matchedModules.value.reduce((total, module) => total + module.count, 0))
const visibleModules = computed(() => (
  queryTerm.value ? matchedModules.value : (activeModuleData.value ? [activeModuleData.value] : [])
))

const loadedText = computed(() => (state.adminSettingsMeta?.loadedAt
  ? formatDateTime(state.adminSettingsMeta.loadedAt)
  : '—'))

const metaStatus = computed(() => {
  const meta = state.adminSettingsMeta
  if (!meta) return { label: '', tone: '' }
  if (meta.stale) return { label: '配置已过期', tone: 'warn' }
  if (meta.lastError) return { label: '刷新异常', tone: 'warn' }
  return { label: '配置正常', tone: 'ok' }
})

const sourceStats = computed(() => {
  const counts = { db: 0, env: 0, default: 0 }
  for (const item of state.adminSettings) {
    const key = item.source in counts ? item.source : 'default'
    counts[key] += 1
  }
  const total = state.adminSettings.length
  const list = [
    { key: 'db', label: '数据库', count: counts.db, width: total ? `${(counts.db / total) * 100}%` : '0%' },
    { key: 'env', label: '环境变量', count: counts.env, width: total ? `${(counts.env / total) * 100}%` : '0%' },
    { key: 'default', label: '默认值', count: counts.default, width: total ? `${(counts.default / total) * 100}%` : '0%' },
  ]
  return { total, list, segments: list.filter(source => source.count > 0) }
})

const dirtyCount = computed(() => state.adminSettings.filter(item => canSave(item)).length)

const smtpStatus = computed(() => {
  const host = state.adminSettings.find(item => item.code === 'mail.host')
  const from = state.adminSettings.find(item => item.code === 'mail.from')
  if (!host && !from) return { known: false, ready: true }
  const ready = Boolean(String(host?.value || '').trim() && String(from?.value || '').trim())
  return { known: true, ready }
})

function formatInterval(ms) {
  if (ms === null || ms === undefined) return '—'
  const value = Number(ms)
  if (!Number.isFinite(value)) return '—'
  if (value < 1000) return `每 ${value} ms`
  if (value < 60000 && value % 1000 === 0) return `每 ${value / 1000} 秒`
  if (value < 3600000 && value % 60000 === 0) return `每 ${value / 60000} 分钟`
  if (value % 3600000 === 0) return `每 ${value / 3600000} 小时`
  return `每 ${Math.round(value / 1000)} 秒`
}

const refreshIntervalText = computed(() => formatInterval(state.adminSettingsMeta?.refreshIntervalMs))

function controlId(item) { return `setting-${item.code}` }
function titleId(item) { return `setting-label-${item.code}` }
function descId(item) { return `setting-desc-${item.code}` }
function itemDescription(item) {
  const description = String(item.description || '').trim()
  return description === settingLabel(item) ? '' : description
}
function isToggle(item) { return item.type === 'bool' }
function isSelect(item) { return item.type === 'enum' }
function draftValue(item) {
  const draft = drafts.value[item.code]
  if (draft !== undefined) return draft
  return item.secret ? '' : (item.value ?? '')
}
function isOn(item) { return String(draftValue(item)) === 'true' }
function canSave(item) {
  const draft = drafts.value[item.code]
  return draft !== undefined && draft !== String(item.value) && (!item.secret || Boolean(String(draft).trim()))
}
/** 未保存标记必须与“能否保存”同口径，否则敏感项输完再清空会显示待保存却无法保存。 */
function isDirty(item) {
  return canSave(item)
}
function setDraft(item, value) {
  if (item.secret && value === '') {
    delete drafts.value[item.code]
    return
  }
  drafts.value[item.code] = value
}
function toggleBool(item) {
  if (settingsLocked.value) return
  drafts.value[item.code] = isOn(item) ? 'false' : 'true'
}

function enumText(item, value) {
  const labels = ENUM_LABELS[item.code]
  if (labels && Object.prototype.hasOwnProperty.call(labels, value)) return labels[value]
  if (value === '') return '自动'
  if (value === 'true') return '开'
  if (value === 'false') return '关'
  return value
}

function defaultValueText(item) {
  const raw = item.defaultValue
  if (raw === null || raw === undefined || raw === '') return '空'
  if (item.type === 'bool') return raw === 'true' ? '开' : '关'
  if (item.type === 'enum') return enumText(item, raw)
  return String(raw)
}

function unitFor(item) {
  if (item.type !== 'int') return ''
  if (item.code.endsWith('_ms')) return 'ms'
  if (item.code.endsWith('_bytes')) return '字节'
  if (item.code.endsWith('_hours')) return '小时'
  if (item.code.endsWith('_seconds')) return '秒'
  if (item.code.endsWith('_minutes')) return '分钟'
  return ''
}

function describeBytes(value) {
  if (value >= 1073741824) return `${Number((value / 1073741824).toFixed(2))} GB`
  if (value >= 1048576) return `${Number((value / 1048576).toFixed(2))} MB`
  if (value >= 1024) return `${Number((value / 1024).toFixed(1))} KB`
  return `${value} 字节`
}

function secretConfigured(item) {
  return Boolean(item.value) || Boolean(item.hasValue)
}

function fieldHint(item) {
  if (item.secret) {
    if (item.unreadable) return '已配置，但当前密钥无法解密，输入新值后保存即可替换'
    return secretConfigured(item) ? '已配置，输入新值后保存即可替换' : '尚未配置'
  }
  if (item.type !== 'int') return ''
  const raw = draftValue(item)
  if (raw === '' || raw === null || raw === undefined) return ''
  const value = Number(raw)
  if (!Number.isFinite(value) || value < 0) return ''
  if (item.code.endsWith('_ms')) {
    if (value === 0) return '不等待'
    if (value >= 60000 && value % 60000 === 0) return `约 ${value / 60000} 分钟`
    if (value >= 1000) return `约 ${Number((value / 1000).toFixed(1))} 秒`
    return `${value} ms`
  }
  if (item.code.endsWith('_bytes')) return `约 ${describeBytes(value)}`
  if (item.code.endsWith('_tokens') && value > 0) return `${value.toLocaleString('zh-CN')} tokens`
  return ''
}

function placeholderFor(item) {
  if (item.secret) {
    if (item.unreadable) return '已配置但无法解密，输入新值以替换'
    return secretConfigured(item) ? '已配置，输入新值以替换' : '输入敏感配置值'
  }
  if (item.maxItems) return `逗号分隔，最多 ${item.maxItems} 项`
  if (item.type === 'list') return '逗号分隔多个值'
  if (/issuer|uri|url|origins/.test(item.code)) return 'https://…'
  if (item.code === 'mail.host') return 'smtp.example.com'
  if (item.code === 'mail.from') return 'noreply@example.com'
  if (item.code === 'mail.from_name') return state.adminSettings.find(entry => entry.code === 'platform.name')?.value || platformName
  if (item.code === 'limits.quota_timezone') return 'Asia/Shanghai'
  if (item.code === 'limits.usage_currency') return 'USD'
  return '输入配置值'
}

function inputAttrs(item) {
  const attrs = {
    name: item.code,
    autocomplete: item.secret ? 'new-password' : 'off',
    spellcheck: 'false',
    placeholder: placeholderFor(item),
  }
  if (item.min !== undefined && item.min !== null) attrs.min = item.min
  if (item.max !== undefined && item.max !== null) attrs.max = item.max
  if (item.maxLength !== undefined && item.maxLength !== null) attrs.maxlength = item.maxLength
  if (item.type === 'int') {
    attrs.step = 1
    attrs.inputmode = 'numeric'
  }
  return attrs
}

function rangeTitle(item) {
  if (item.type !== 'int' || item.min === undefined || item.max === undefined) return undefined
  return `范围 ${item.min}–${item.max}`
}

function scrollToTop() {
  const scroller = rootEl.value?.closest('.ad-body')
  if (scroller) scroller.scrollTop = 0
}

async function selectModule(key) {
  activeModule.value = key
  if (query.value) query.value = ''
  await nextTick()
  scrollToTop()
}

function clearSearch() {
  query.value = ''
}

watch(query, async () => {
  await nextTick()
  scrollToTop()
})

async function reloadAll() {
  if (settingsLocked.value) return
  await refreshSettings({ reloadCache: true })
}

async function submitSetting(item) {
  if (!canSave(item) || settingsLocked.value) return
  const draft = drafts.value[item.code]
  savingCode.value = item.code
  try {
    if (await saveSetting(item.code, draft)) delete drafts.value[item.code]
  } finally {
    if (savingCode.value === item.code) savingCode.value = ''
  }
}

async function resetSettingItem(item) {
  if (settingsLocked.value) return
  const ok = await askConfirm({
    title: `恢复 ${item.code}`,
    message: '当前配置将替换为环境变量值或代码默认值。',
    confirmText: '恢复默认',
    danger: true,
  })
  if (ok && await resetSetting(item.code)) delete drafts.value[item.code]
}

async function clearSettingItem(item) {
  if (settingsLocked.value) return
  const ok = await askConfirm({
    title: `清除 ${item.code}`,
    message: '将清除已保存的配置值。',
    confirmText: '清除',
    danger: true,
  })
  if (ok && await clearSetting(item.code)) delete drafts.value[item.code]
}

async function submitTestEmail() {
  if (settingsLocked.value || !testEmail.value.trim()) return
  testingEmail.value = true
  try {
    if (await testSettingsEmail(testEmail.value)) testEmail.value = ''
  } finally {
    testingEmail.value = false
  }
}
</script>

<template>
  <section ref="rootEl" class="settings-panel" :aria-busy="settingsLocked">
    <header class="settings-hero">
      <div class="hero-copy">
        <p class="eyebrow"><AppIcon name="settings" :size="13" />运行期配置</p>
        <h2>系统设置</h2>
        <p class="hero-desc">管理登录认证、模型调用、邮件与运行限制。保存后立即生效，无需重启服务。</p>
      </div>

      <div class="hero-side">
        <button type="button" class="hero-refresh" :disabled="settingsLocked" @click="reloadAll">
          <span v-if="settingsRefreshing" class="spinner" aria-hidden="true" />
          <AppIcon v-else name="refresh" :size="14" />
          {{ settingsRefreshing ? '刷新中…' : '刷新配置' }}
        </button>
        <div v-if="state.adminSettingsMeta" class="hero-meta" aria-label="配置状态">
          <span class="status-pill" :class="metaStatus.tone">
            <span class="status-dot" aria-hidden="true" />
            {{ metaStatus.label }}
          </span>
          <span class="meta-item">修订 <strong>{{ state.adminSettingsMeta.revision ?? '—' }}</strong></span>
          <span class="meta-item">加载于 <strong>{{ loadedText }}</strong></span>
          <span
            class="meta-item"
            :title="state.adminSettingsMeta.refreshIntervalMs != null ? `${state.adminSettingsMeta.refreshIntervalMs} ms` : undefined"
          >自动刷新 <strong>{{ refreshIntervalText }}</strong></span>
        </div>
      </div>

      <div v-if="sourceStats.total" class="hero-sources" aria-label="配置来源分布">
        <div class="source-bar" aria-hidden="true">
          <span
            v-for="source in sourceStats.segments"
            :key="source.key"
            class="source-seg"
            :class="source.key"
            :style="{ width: source.width }"
          />
        </div>
        <div class="source-legend">
          <span v-for="source in sourceStats.list" :key="source.key" class="legend-item">
            <i class="legend-dot" :class="source.key" aria-hidden="true" />
            {{ source.label }} <strong>{{ source.count }}</strong>
          </span>
          <span class="source-rule">数据库值优先于环境变量，最后回落到代码默认值</span>
        </div>
      </div>
    </header>

    <p
      v-if="state.adminSettingsNote"
      class="settings-alert"
      :class="{ warn: state.adminSettingsNoteWarn }"
      :role="state.adminSettingsNoteWarn ? 'alert' : 'status'"
    >
      <AppIcon :name="state.adminSettingsNoteWarn ? 'alert' : 'check'" :size="15" class="alert-icon" />
      <span>{{ state.adminSettingsNote }}</span>
    </p>
    <p v-if="state.adminSettingsMeta?.lastError" class="settings-alert warn" role="alert">
      <AppIcon name="alert" :size="15" class="alert-icon" />
      <span>最近一次刷新失败：{{ state.adminSettingsMeta.lastError }}</span>
    </p>

    <div v-if="settingsRefreshing && !state.adminSettings.length" class="settings-state" role="status">
      <span class="spinner" aria-hidden="true" />
      <span>正在加载配置…</span>
    </div>

    <div v-else-if="!state.adminSettings.length" class="settings-state">
      <AppIcon name="settings" :size="22" />
      <h3>暂无系统配置</h3>
      <p v-if="state.adminSettingsNoteWarn">请排除上方错误后刷新重试。</p>
      <p v-else>当前服务端没有返回可调整的运行期配置。</p>
    </div>

    <div v-else class="settings-layout">
      <aside class="settings-rail" aria-label="配置模块">
        <div class="search-box">
          <AppIcon name="search" :size="14" class="search-icon" />
          <input
            id="settings-search"
            v-model="query"
            name="settings-search"
            type="search"
            autocomplete="off"
            spellcheck="false"
            aria-label="搜索配置项"
            placeholder="搜索名称、编码或说明"
          />
          <button v-if="query" type="button" class="search-clear" aria-label="清除搜索" @click="clearSearch">
            <AppIcon name="x" :size="12" />
          </button>
        </div>

        <nav class="module-nav" aria-label="配置模块导航">
          <button
            v-for="module in modules"
            :key="module.key"
            type="button"
            :class="{ active: !queryTerm && activeModuleKey === module.key, empty: queryTerm && !module.count }"
            :aria-current="!queryTerm && activeModuleKey === module.key ? 'page' : undefined"
            @click="selectModule(module.key)"
          >
            <span class="nav-icon"><AppIcon :name="module.meta.icon" :size="15" /></span>
            <span class="nav-text">
              <span class="nav-label">{{ module.meta.label }}</span>
              <span class="nav-count">{{ queryTerm ? `${module.count} 项匹配` : `${module.total} 项` }}</span>
            </span>
          </button>
        </nav>

        <div class="rail-foot">
          <span>共 {{ state.adminSettings.length }} 项配置</span>
          <span v-if="dirtyCount" class="rail-dirty">{{ dirtyCount }} 项待保存</span>
        </div>
      </aside>

      <div class="settings-content">
        <div v-if="!visibleModules.length" class="settings-state search-empty">
          <AppIcon name="search" :size="20" />
          <h3>没有匹配的配置</h3>
          <p>换个关键词试试，或者清除搜索查看全部配置。</p>
          <button type="button" class="ghost-btn" @click="clearSearch">清除搜索</button>
        </div>

        <template v-else>
          <div v-if="queryTerm" class="search-summary">
            <h2>搜索结果</h2>
            <p>找到 {{ searchResultCount }} 项与“{{ query.trim() }}”匹配的配置</p>
            <button type="button" class="text-button" @click="clearSearch">清除搜索</button>
          </div>

          <template v-for="module in visibleModules" :key="module.key">
            <header class="module-head">
              <span class="module-mark"><AppIcon :name="module.meta.icon" :size="19" /></span>
              <div class="module-title">
                <h2>{{ module.meta.label }}</h2>
                <p>{{ module.meta.description }}</p>
              </div>
              <span class="module-count">{{ queryTerm ? `${module.count} 项匹配` : `${module.count} 项` }}</span>
            </header>

            <section
              v-for="section in module.sections"
              :key="`${module.key}-${section.label}`"
              class="section-card"
              :aria-label="`${module.meta.label} · ${section.label}`"
            >
              <header class="section-head">
                <h3>{{ section.label }}</h3>
                <span class="section-count">{{ section.items.length }} 项</span>
              </header>

              <form
                v-for="item in section.items"
                :key="item.code"
                class="setting-row"
                :class="{ dirty: isDirty(item), busy: savingCode === item.code }"
                @submit.prevent="submitSetting(item)"
              >
                <div class="setting-info">
                  <div class="setting-title-line">
                    <label
                      :id="titleId(item)"
                      :for="isToggle(item) ? undefined : controlId(item)"
                      class="setting-title"
                    >{{ settingLabel(item) }}</label>
                    <span class="badge" :class="sourceMeta(item).className">{{ sourceMeta(item).label }}</span>
                    <span v-if="item.secret" class="badge secret"><AppIcon name="lock" :size="10" />敏感</span>
                    <span v-if="item.required" class="badge required">必填</span>
                    <span v-if="isDirty(item)" class="badge dirty">未保存</span>
                  </div>
                  <p v-if="itemDescription(item)" :id="descId(item)" class="setting-desc">{{ itemDescription(item) }}</p>
                  <div class="setting-meta">
                    <code class="setting-code" translate="no">{{ item.code }}</code>
                    <span class="default-hint" :title="`默认值：${defaultValueText(item)}`">默认：{{ defaultValueText(item) }}</span>
                  </div>
                </div>

                <div class="setting-control">
                  <button
                    v-if="isToggle(item)"
                    :id="controlId(item)"
                    type="button"
                    role="switch"
                    class="toggle"
                    :class="{ on: isOn(item) }"
                    :aria-checked="isOn(item)"
                    :aria-labelledby="titleId(item)"
                    :aria-describedby="itemDescription(item) ? descId(item) : undefined"
                    :disabled="settingsLocked"
                    @click="toggleBool(item)"
                  >
                    <span class="toggle-track" aria-hidden="true"><span class="toggle-thumb" /></span>
                    <span class="toggle-state">{{ isOn(item) ? '已开启' : '已关闭' }}</span>
                  </button>

                  <div v-else-if="isSelect(item)" class="select-wrap">
                    <select
                      :id="controlId(item)"
                      :name="item.code"
                      :value="draftValue(item)"
                      :aria-describedby="itemDescription(item) ? descId(item) : undefined"
                      :disabled="settingsLocked"
                      @change="setDraft(item, $event.target.value)"
                    >
                      <option v-for="option in item.values" :key="option" :value="option">{{ enumText(item, option) }}</option>
                    </select>
                    <AppIcon name="chevron-down" :size="14" class="select-caret" />
                  </div>

                  <div v-else class="control-input" :class="{ 'has-unit': Boolean(unitFor(item)) }">
                    <input
                      :id="controlId(item)"
                      v-bind="inputAttrs(item)"
                      :value="draftValue(item)"
                      :type="item.secret ? 'password' : item.type === 'int' ? 'number' : 'text'"
                      :aria-describedby="itemDescription(item) ? descId(item) : undefined"
                      :title="rangeTitle(item)"
                      :disabled="settingsLocked"
                      @input="setDraft(item, $event.target.value)"
                    />
                    <span v-if="unitFor(item)" class="input-unit">{{ unitFor(item) }}</span>
                  </div>

                  <div class="control-meta">
                    <span v-if="fieldHint(item)" class="field-hint">{{ fieldHint(item) }}</span>
                    <div class="action-buttons">
                      <button
                        type="button"
                        class="text-action"
                        :aria-label="`恢复 ${item.code} 默认值`"
                        :disabled="settingsLocked"
                        @click="resetSettingItem(item)"
                      >恢复默认</button>
                      <button
                        v-if="item.secret"
                        type="button"
                        class="text-action danger"
                        :aria-label="`清除 ${item.code}`"
                        :disabled="settingsLocked"
                        @click="clearSettingItem(item)"
                      >清除</button>
                      <button
                        type="submit"
                        class="save-btn"
                        :class="{ 'can-save': canSave(item) }"
                        :aria-label="`保存 ${item.code}`"
                        :disabled="settingsLocked || !canSave(item)"
                      >
                        <span v-if="savingCode === item.code" class="spinner" aria-hidden="true" />
                        {{ savingCode === item.code ? '保存中…' : '保存' }}
                      </button>
                    </div>
                  </div>
                </div>
              </form>
            </section>

            <form v-if="!queryTerm && module.key === 'mail'" class="mail-test" @submit.prevent="submitTestEmail">
              <div class="mail-test-head">
                <span class="mail-test-icon"><AppIcon name="mail" :size="16" /></span>
                <div>
                  <h3>发送测试邮件</h3>
                  <p>使用当前 SMTP 配置向指定地址发送一封测试邮件。修改 SMTP 设置后请先保存再测试。</p>
                </div>
              </div>
              <p v-if="smtpStatus.known && !smtpStatus.ready" class="mail-warning">
                <AppIcon name="alert" :size="13" />
                SMTP 主机或发件人尚未配置，服务端会拒绝发送。
              </p>
              <div class="mail-form">
                <label class="mail-field" for="settings-test-email">
                  <span>收件地址</span>
                  <input
                    id="settings-test-email"
                    v-model="testEmail"
                    name="test-email"
                    type="email"
                    autocomplete="email"
                    required
                    placeholder="name@example.com"
                    :disabled="settingsLocked"
                  />
                </label>
                <button type="submit" class="primary-btn mail-submit" :disabled="settingsLocked || !testEmail.trim()">
                  <span v-if="testingEmail" class="spinner" aria-hidden="true" />
                  {{ testingEmail ? '发送中…' : '发送测试邮件' }}
                </button>
              </div>
            </form>
          </template>
        </template>
      </div>
    </div>
  </section>
</template>

<style scoped>
.settings-panel {
  display: flex;
  flex-direction: column;
  gap: 16px;
  width: 100%;
  max-width: 1320px;
  margin: 0 auto;
  min-width: 0;
}
.settings-panel button,
.settings-panel input,
.settings-panel select {
  touch-action: manipulation;
}

/* ── 页头：配置概览 ─────────────────────────────────────────────── */
.settings-hero {
  display: grid;
  grid-template-columns: minmax(0, 1fr) auto;
  gap: 14px 24px;
  padding: 22px 24px 18px;
  border: 1px solid var(--border);
  border-radius: var(--radius-lg);
  background:
    radial-gradient(120% 140% at 100% 0%, color-mix(in srgb, var(--brand-accent) 12%, transparent) 0%, transparent 58%),
    linear-gradient(180deg, color-mix(in srgb, var(--secondary) 32%, var(--background)), var(--background));
  box-shadow: 0 1px 2px color-mix(in srgb, var(--foreground) 4%, transparent);
}
.hero-copy {
  min-width: 0;
}
.eyebrow {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  margin: 0 0 7px;
  color: var(--brand-accent);
  font-size: 11px;
  font-weight: 600;
  letter-spacing: 0.08em;
}
.hero-copy h2 {
  margin: 0;
  font-size: 22px;
  font-weight: 650;
  line-height: 1.25;
  letter-spacing: -0.02em;
  text-wrap: balance;
}
.hero-desc {
  max-width: 640px;
  margin: 6px 0 0;
  color: var(--muted-foreground);
  font-size: 13px;
  line-height: 1.6;
  text-wrap: pretty;
}
.hero-side {
  display: flex;
  flex-direction: column;
  align-items: flex-end;
  gap: 10px;
  min-width: 0;
}
.hero-refresh {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  height: 32px;
  padding: 0 11px;
  border: 1px solid var(--border);
  border-radius: 9px;
  background: var(--background);
  color: var(--foreground);
  font-size: 12px;
  cursor: pointer;
  white-space: nowrap;
  transition: background-color 0.14s ease, border-color 0.14s ease, color 0.14s ease;
}
.hero-refresh:hover:not(:disabled) {
  background: var(--secondary);
  border-color: color-mix(in srgb, var(--foreground) 18%, var(--border));
}
.hero-refresh:disabled {
  opacity: 0.55;
  cursor: not-allowed;
}
.hero-meta {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  justify-content: flex-end;
  gap: 6px 12px;
  color: var(--muted-foreground);
  font-size: 11.5px;
  line-height: 1.5;
}
.meta-item {
  white-space: nowrap;
}
.meta-item strong {
  color: var(--foreground);
  font-weight: 500;
  font-variant-numeric: tabular-nums;
}
.status-pill {
  display: inline-flex;
  align-items: center;
  gap: 5px;
  padding: 2px 8px;
  border: 1px solid var(--border);
  border-radius: 999px;
  font-size: 11.5px;
  font-weight: 500;
  white-space: nowrap;
}
.status-pill.ok {
  color: var(--success);
  border-color: color-mix(in srgb, var(--success) 30%, var(--border));
  background: color-mix(in srgb, var(--success) 8%, var(--background));
}
.status-pill.warn {
  color: var(--warning);
  border-color: color-mix(in srgb, var(--warning) 36%, var(--border));
  background: color-mix(in srgb, var(--warning) 8%, var(--background));
}
.status-dot {
  width: 6px;
  height: 6px;
  border-radius: 50%;
  background: currentColor;
}
.hero-sources {
  grid-column: 1 / -1;
  display: flex;
  flex-direction: column;
  gap: 9px;
  padding-top: 14px;
  border-top: 1px solid color-mix(in srgb, var(--border) 72%, transparent);
}
.source-bar {
  display: flex;
  height: 7px;
  overflow: hidden;
  border-radius: 999px;
  background: var(--secondary);
}
.source-seg {
  height: 100%;
}
.source-seg.db,
.legend-dot.db {
  background: var(--brand-accent);
}
.source-seg.env,
.legend-dot.env {
  background: var(--warning);
}
.source-seg.default,
.legend-dot.default {
  background: color-mix(in srgb, var(--foreground) 16%, transparent);
}
.source-legend {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 6px 14px;
  color: var(--muted-foreground);
  font-size: 11.5px;
  line-height: 1.5;
}
.legend-item {
  display: inline-flex;
  align-items: center;
  gap: 5px;
  white-space: nowrap;
}
.legend-item strong {
  color: var(--foreground);
  font-weight: 500;
  font-variant-numeric: tabular-nums;
}
.legend-dot {
  width: 7px;
  height: 7px;
  border-radius: 50%;
}
.source-rule {
  margin-left: auto;
  opacity: 0.85;
}

/* ── 横幅与空态 ─────────────────────────────────────────────────── */
.settings-alert {
  display: flex;
  align-items: flex-start;
  gap: 8px;
  margin: 0;
  padding: 10px 12px;
  border: 1px solid color-mix(in srgb, var(--success) 30%, var(--border));
  border-radius: 10px;
  background: color-mix(in srgb, var(--success) 7%, var(--background));
  color: var(--foreground);
  font-size: 12.5px;
  line-height: 1.55;
}
.settings-alert.warn {
  border-color: color-mix(in srgb, var(--warning) 38%, var(--border));
  background: color-mix(in srgb, var(--warning) 8%, var(--background));
}
.alert-icon {
  margin-top: 2px;
  color: var(--success);
}
.settings-alert.warn .alert-icon {
  color: var(--warning);
}
.settings-state {
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  gap: 10px;
  min-height: 260px;
  padding: 32px 24px;
  border: 1px dashed var(--border);
  border-radius: var(--radius-lg);
  background: color-mix(in srgb, var(--secondary) 25%, var(--background));
  color: var(--muted-foreground);
  font-size: 12.5px;
  text-align: center;
}
.settings-state h3 {
  margin: 2px 0 0;
  color: var(--foreground);
  font-size: 15px;
  font-weight: 600;
  text-wrap: balance;
}
.settings-state p {
  max-width: 420px;
  margin: 0;
  line-height: 1.6;
  text-wrap: pretty;
}
.settings-state.search-empty {
  min-height: 280px;
}

/* ── 导航 + 内容 ────────────────────────────────────────────────── */
.settings-layout {
  display: grid;
  grid-template-columns: 232px minmax(0, 1fr);
  gap: 18px;
  align-items: start;
  min-width: 0;
}
.settings-rail {
  position: sticky;
  top: 0;
  display: flex;
  flex-direction: column;
  gap: 10px;
  min-width: 0;
  max-height: calc(100dvh - var(--head-h) - 46px);
  overflow-y: auto;
  overscroll-behavior: contain;
  padding: 12px;
  border: 1px solid var(--border);
  border-radius: var(--radius-lg);
  background: color-mix(in srgb, var(--secondary) 45%, var(--background));
}
.search-box {
  position: relative;
  display: flex;
  align-items: center;
  min-width: 0;
}
.search-icon {
  position: absolute;
  left: 10px;
  color: var(--muted-foreground);
  pointer-events: none;
}
.search-box input {
  width: 100%;
  height: 34px;
  padding: 0 32px 0 31px;
  border: 1px solid var(--border);
  border-radius: 9px;
  background: var(--background);
  color: var(--foreground);
  font-size: 12.5px;
  outline: none;
  transition: border-color 0.14s ease, box-shadow 0.14s ease;
}
.search-box input::placeholder {
  color: var(--muted-foreground);
}
.search-box input::-webkit-search-cancel-button {
  display: none;
  -webkit-appearance: none;
  appearance: none;
}
.search-box:hover input {
  border-color: color-mix(in srgb, var(--foreground) 20%, var(--border));
}
.search-box:focus-within input {
  border-color: color-mix(in srgb, var(--brand-accent) 55%, var(--border));
  box-shadow: 0 0 0 3px color-mix(in srgb, var(--brand-accent) 14%, transparent);
}
.search-clear {
  position: absolute;
  right: 4px;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 26px;
  height: 26px;
  padding: 0;
  border: 0;
  border-radius: 6px;
  background: transparent;
  color: var(--muted-foreground);
  cursor: pointer;
}
.search-clear:hover {
  background: var(--secondary);
  color: var(--foreground);
}
.module-nav {
  display: flex;
  flex-direction: column;
  gap: 3px;
}
.module-nav button {
  display: flex;
  align-items: center;
  gap: 10px;
  width: 100%;
  min-width: 0;
  padding: 8px 9px;
  border: 1px solid transparent;
  border-radius: 10px;
  background: transparent;
  color: var(--muted-foreground);
  text-align: left;
  cursor: pointer;
  transition: background-color 0.14s ease, color 0.14s ease, border-color 0.14s ease, box-shadow 0.14s ease;
}
.module-nav button:hover {
  background: color-mix(in srgb, var(--secondary) 72%, var(--background));
  color: var(--foreground);
}
.module-nav button.active {
  background: var(--background);
  border-color: color-mix(in srgb, var(--brand-accent) 32%, var(--border));
  color: var(--foreground);
  box-shadow: 0 1px 2px color-mix(in srgb, var(--foreground) 6%, transparent);
}
.module-nav button.empty {
  opacity: 0.55;
}
.nav-icon {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 28px;
  height: 28px;
  flex: 0 0 auto;
  border-radius: 8px;
  background: color-mix(in srgb, var(--secondary) 75%, transparent);
  color: var(--muted-foreground);
  transition: background-color 0.14s ease, color 0.14s ease;
}
.module-nav button.active .nav-icon {
  background: color-mix(in srgb, var(--brand-accent) 12%, transparent);
  color: var(--brand-accent);
}
.nav-text {
  display: flex;
  flex-direction: column;
  gap: 1px;
  min-width: 0;
  flex: 1;
}
.nav-label {
  overflow: hidden;
  font-size: 13px;
  font-weight: 500;
  line-height: 1.35;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.nav-count {
  color: var(--muted-foreground);
  font-size: 11px;
  line-height: 1.35;
  font-variant-numeric: tabular-nums;
}
.rail-foot {
  display: flex;
  flex-direction: column;
  gap: 2px;
  padding: 8px 4px 0;
  border-top: 1px solid color-mix(in srgb, var(--border) 70%, transparent);
  color: var(--muted-foreground);
  font-size: 11.5px;
  line-height: 1.5;
}
.rail-dirty {
  color: var(--brand-accent);
  font-weight: 500;
}

.settings-content {
  display: flex;
  flex-direction: column;
  gap: 14px;
  min-width: 0;
}
.search-summary {
  display: flex;
  flex-wrap: wrap;
  align-items: baseline;
  gap: 4px 12px;
  padding: 0 2px;
}
.search-summary h2 {
  margin: 0;
  font-size: 17px;
  font-weight: 600;
  letter-spacing: -0.01em;
}
.search-summary p {
  margin: 0;
  color: var(--muted-foreground);
  font-size: 12.5px;
  overflow-wrap: anywhere;
}
.text-button {
  margin-left: auto;
  padding: 4px 8px;
  border: 0;
  border-radius: 7px;
  background: transparent;
  color: var(--brand-accent);
  font-size: 12px;
  cursor: pointer;
  white-space: nowrap;
  transition: background-color 0.14s ease;
}
.text-button:hover {
  background: color-mix(in srgb, var(--brand-accent) 10%, transparent);
}
.module-head {
  display: flex;
  align-items: center;
  gap: 12px;
  padding: 2px 2px 0;
  min-width: 0;
}
.module-mark {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 42px;
  height: 42px;
  flex: 0 0 auto;
  border: 1px solid color-mix(in srgb, var(--brand-accent) 20%, var(--border));
  border-radius: 12px;
  background: color-mix(in srgb, var(--brand-accent) 10%, var(--background));
  color: var(--brand-accent);
}
.module-title {
  min-width: 0;
  flex: 1;
}
.module-title h2 {
  margin: 0;
  font-size: 18px;
  font-weight: 600;
  line-height: 1.3;
  letter-spacing: -0.01em;
  text-wrap: balance;
}
.module-title p {
  margin: 2px 0 0;
  color: var(--muted-foreground);
  font-size: 12.5px;
  line-height: 1.5;
  text-wrap: pretty;
}
.module-count {
  margin-left: auto;
  padding: 2px 9px;
  border-radius: 999px;
  background: color-mix(in srgb, var(--secondary) 72%, transparent);
  color: var(--muted-foreground);
  font-size: 11.5px;
  white-space: nowrap;
  font-variant-numeric: tabular-nums;
}

/* ── 分段卡片与配置行 ───────────────────────────────────────────── */
.section-card {
  overflow: hidden;
  border: 1px solid var(--border);
  border-radius: 14px;
  background: var(--background);
  box-shadow: 0 1px 2px color-mix(in srgb, var(--foreground) 3%, transparent);
}
.section-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
  padding: 11px 18px;
  border-bottom: 1px solid var(--border);
  background: color-mix(in srgb, var(--secondary) 42%, var(--background));
}
.section-head h3 {
  margin: 0;
  color: var(--muted-foreground);
  font-size: 12px;
  font-weight: 600;
  letter-spacing: 0.02em;
  line-height: 1.4;
}
.section-count {
  color: var(--muted-foreground);
  font-size: 11px;
  opacity: 0.8;
  font-variant-numeric: tabular-nums;
}
.setting-row {
  display: grid;
  grid-template-columns: minmax(0, 1fr) minmax(250px, 360px);
  align-items: start;
  gap: 12px 24px;
  margin: 0;
  padding: 16px 18px;
  border-bottom: 1px solid color-mix(in srgb, var(--border) 65%, transparent);
  transition: background-color 0.15s ease, box-shadow 0.15s ease;
}
.setting-row:last-child {
  border-bottom: 0;
}
.setting-row:hover {
  background: color-mix(in srgb, var(--secondary) 28%, var(--background));
}
.setting-row.dirty {
  background: color-mix(in srgb, var(--brand-accent) 4%, var(--background));
  box-shadow: inset 2px 0 0 var(--brand-accent);
}
.setting-row.busy {
  opacity: 0.78;
}
.setting-info {
  display: flex;
  flex-direction: column;
  gap: 5px;
  min-width: 0;
}
.setting-title-line {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 5px 7px;
  min-width: 0;
}
.setting-title {
  min-width: 0;
  color: var(--foreground);
  font-size: 13.5px;
  font-weight: 600;
  line-height: 1.4;
  overflow-wrap: anywhere;
}
.setting-desc {
  margin: 0;
  color: var(--muted-foreground);
  font-size: 12.5px;
  line-height: 1.55;
  overflow-wrap: anywhere;
}
.setting-meta {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 4px 8px;
  min-width: 0;
}
.setting-code {
  padding: 1px 6px;
  border-radius: 5px;
  background: color-mix(in srgb, var(--secondary) 65%, transparent);
  color: var(--muted-foreground);
  font-family: var(--font-mono);
  font-size: 11px;
  line-height: 1.5;
  overflow-wrap: anywhere;
}
.default-hint {
  max-width: 100%;
  overflow: hidden;
  color: var(--muted-foreground);
  font-size: 11px;
  line-height: 1.5;
  text-overflow: ellipsis;
  white-space: nowrap;
  opacity: 0.85;
}
.badge {
  display: inline-flex;
  align-items: center;
  gap: 3px;
  padding: 1px 6px;
  border: 1px solid transparent;
  border-radius: 999px;
  font-size: 10.5px;
  font-weight: 500;
  line-height: 1.5;
  white-space: nowrap;
}
.badge.source-db {
  background: color-mix(in srgb, var(--brand-accent) 10%, transparent);
  color: var(--brand-accent);
}
.badge.source-env {
  background: color-mix(in srgb, var(--warning) 12%, transparent);
  color: var(--warning);
}
.badge.source-default {
  background: color-mix(in srgb, var(--secondary) 80%, transparent);
  color: var(--muted-foreground);
}
.badge.secret {
  background: color-mix(in srgb, var(--warning) 10%, transparent);
  color: var(--warning);
}
.badge.required {
  border-color: color-mix(in srgb, var(--border) 85%, transparent);
  color: var(--muted-foreground);
}
.badge.dirty {
  background: color-mix(in srgb, var(--brand-accent) 14%, transparent);
  color: var(--brand-accent);
}

/* ── 控件 ───────────────────────────────────────────────────────── */
.setting-control {
  display: flex;
  flex-direction: column;
  gap: 8px;
  min-width: 0;
}
.control-input {
  position: relative;
  display: flex;
  align-items: center;
  min-width: 0;
}
.control-input input,
.select-wrap select {
  width: 100%;
  height: 36px;
  padding: 0 11px;
  border: 1px solid var(--border);
  border-radius: 9px;
  background: var(--background);
  color: var(--foreground);
  font-size: 13px;
  line-height: 1.2;
  transition: border-color 0.14s ease, box-shadow 0.14s ease, background-color 0.14s ease;
}
.control-input input:hover:not(:disabled),
.select-wrap select:hover:not(:disabled) {
  border-color: color-mix(in srgb, var(--foreground) 24%, var(--border));
}
.control-input input:focus,
.select-wrap select:focus {
  outline: none;
  border-color: color-mix(in srgb, var(--brand-accent) 55%, var(--border));
  box-shadow: 0 0 0 3px color-mix(in srgb, var(--brand-accent) 14%, transparent);
}
.control-input input:disabled,
.select-wrap select:disabled,
.toggle:disabled {
  opacity: 0.55;
  cursor: not-allowed;
}
.control-input.has-unit input {
  padding-right: 46px;
}
.control-input input[type="number"] {
  font-variant-numeric: tabular-nums;
}
.input-unit {
  position: absolute;
  right: 11px;
  color: var(--muted-foreground);
  font-size: 11.5px;
  line-height: 1;
  pointer-events: none;
  white-space: nowrap;
}
.select-wrap {
  position: relative;
  display: flex;
  align-items: center;
  min-width: 0;
}
.select-wrap select {
  appearance: none;
  -webkit-appearance: none;
  padding-right: 32px;
  cursor: pointer;
}
.select-caret {
  position: absolute;
  right: 10px;
  color: var(--muted-foreground);
  pointer-events: none;
}
.toggle {
  display: inline-flex;
  align-items: center;
  align-self: flex-start;
  gap: 10px;
  padding: 0;
  border: 0;
  border-radius: 8px;
  background: transparent;
  color: var(--muted-foreground);
  font-size: 12.5px;
  cursor: pointer;
}
.toggle-track {
  display: inline-flex;
  width: 38px;
  height: 22px;
  padding: 2px;
  border: 1px solid var(--border);
  border-radius: 999px;
  background: var(--secondary);
  transition: background-color 0.16s ease, border-color 0.16s ease;
}
.toggle-thumb {
  width: 16px;
  height: 16px;
  border-radius: 50%;
  background: var(--background);
  box-shadow: 0 1px 2px color-mix(in srgb, var(--foreground) 20%, transparent);
  transition: transform 0.16s ease;
}
.toggle.on {
  color: var(--foreground);
}
.toggle.on .toggle-track {
  border-color: var(--brand-accent);
  background: var(--brand-accent);
}
.toggle.on .toggle-thumb {
  transform: translateX(16px);
}
.toggle:hover:not(:disabled) .toggle-track {
  border-color: color-mix(in srgb, var(--brand-accent) 45%, var(--border));
}
.control-meta {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  justify-content: space-between;
  gap: 6px 10px;
  min-height: 28px;
  min-width: 0;
}
.field-hint {
  min-width: 0;
  color: var(--muted-foreground);
  font-size: 11.5px;
  line-height: 1.4;
}
.action-buttons {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 2px;
  margin-left: auto;
}
.text-action {
  min-height: 26px;
  padding: 3px 7px;
  border: 0;
  border-radius: 7px;
  background: transparent;
  color: var(--muted-foreground);
  font-size: 11.5px;
  cursor: pointer;
  white-space: nowrap;
  transition: background-color 0.14s ease, color 0.14s ease;
}
.text-action:hover:not(:disabled) {
  background: var(--secondary);
  color: var(--foreground);
}
.text-action.danger:hover:not(:disabled) {
  background: color-mix(in srgb, var(--destructive) 10%, transparent);
  color: var(--destructive);
}
.text-action:disabled {
  opacity: 0.45;
  cursor: not-allowed;
}
.save-btn {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  gap: 5px;
  min-height: 28px;
  padding: 4px 12px;
  margin-left: 4px;
  border: 1px solid var(--border);
  border-radius: 8px;
  background: var(--secondary);
  color: var(--muted-foreground);
  font-size: 12px;
  font-weight: 500;
  cursor: pointer;
  white-space: nowrap;
  transition: background-color 0.14s ease, color 0.14s ease, border-color 0.14s ease, opacity 0.14s ease;
}
.save-btn.can-save {
  border-color: var(--foreground);
  background: var(--foreground);
  color: var(--background);
}
.save-btn.can-save:hover:not(:disabled) {
  opacity: 0.88;
}
.save-btn:disabled {
  opacity: 0.55;
  cursor: not-allowed;
}
.save-btn .spinner,
.mail-submit .spinner {
  border-color: color-mix(in srgb, var(--background) 40%, transparent);
  border-top-color: var(--background);
}

/* ── 邮件测试 ───────────────────────────────────────────────────── */
.mail-test {
  display: flex;
  flex-direction: column;
  gap: 12px;
  padding: 16px 18px;
  border: 1px solid var(--border);
  border-radius: 14px;
  background: color-mix(in srgb, var(--secondary) 24%, var(--background));
}
.mail-test-head {
  display: flex;
  align-items: flex-start;
  gap: 10px;
}
.mail-test-icon {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 32px;
  height: 32px;
  flex: 0 0 auto;
  border-radius: 9px;
  background: color-mix(in srgb, var(--brand-accent) 10%, transparent);
  color: var(--brand-accent);
}
.mail-test h3 {
  margin: 0;
  font-size: 13.5px;
  font-weight: 600;
  line-height: 1.4;
}
.mail-test-head p {
  margin: 3px 0 0;
  color: var(--muted-foreground);
  font-size: 12px;
  line-height: 1.55;
  text-wrap: pretty;
}
.mail-warning {
  display: flex;
  align-items: center;
  gap: 6px;
  margin: 0;
  color: var(--warning);
  font-size: 11.5px;
  line-height: 1.5;
}
.mail-form {
  display: flex;
  flex-wrap: wrap;
  align-items: flex-end;
  gap: 8px;
}
.mail-field {
  display: flex;
  flex-direction: column;
  gap: 5px;
  flex: 1;
  min-width: 200px;
  color: var(--muted-foreground);
  font-size: 11.5px;
}
.mail-field input {
  width: 100%;
  height: 36px;
  padding: 0 11px;
  border: 1px solid var(--border);
  border-radius: 9px;
  background: var(--background);
  color: var(--foreground);
  font-size: 13px;
  transition: border-color 0.14s ease, box-shadow 0.14s ease;
}
.mail-field input:hover:not(:disabled) {
  border-color: color-mix(in srgb, var(--foreground) 24%, var(--border));
}
.mail-field input:focus {
  outline: none;
  border-color: color-mix(in srgb, var(--brand-accent) 55%, var(--border));
  box-shadow: 0 0 0 3px color-mix(in srgb, var(--brand-accent) 14%, transparent);
}
.mail-field input:disabled {
  opacity: 0.55;
  cursor: not-allowed;
}
.mail-submit {
  height: 36px;
  padding: 0 14px;
  border-radius: 9px;
}

/* ── 响应式 ─────────────────────────────────────────────────────── */
@media (max-width: 980px) {
  .settings-layout {
    grid-template-columns: minmax(0, 1fr);
  }
  .settings-rail {
    position: static;
    max-height: none;
    overflow: visible;
    gap: 8px;
  }
  .module-nav {
    display: grid;
    grid-template-columns: repeat(auto-fit, minmax(132px, 1fr));
    gap: 6px;
  }
  .module-nav button {
    width: 100%;
    min-width: 0;
  }
  .module-nav button.active {
    box-shadow: none;
  }
  .rail-foot {
    flex-direction: row;
    flex-wrap: wrap;
    gap: 4px 12px;
    padding-top: 8px;
  }
}

@media (max-width: 760px) {
  .settings-hero {
    grid-template-columns: 1fr;
    padding: 18px 16px 14px;
  }
  .hero-side {
    align-items: flex-start;
  }
  .hero-meta {
    justify-content: flex-start;
  }
  .source-rule {
    margin-left: 0;
  }
  .setting-row {
    grid-template-columns: 1fr;
    gap: 10px;
    padding: 14px;
  }
  .section-head {
    padding: 10px 14px;
  }
  .module-head {
    align-items: flex-start;
  }
  .module-mark {
    width: 38px;
    height: 38px;
  }
  .module-count {
    display: none;
  }
  .control-meta {
    align-items: flex-start;
  }
  .mail-test {
    padding: 14px;
  }
  .mail-submit {
    width: 100%;
  }
}

@media (max-width: 480px) {
  .hero-copy h2 {
    font-size: 20px;
  }
  .search-summary .text-button {
    margin-left: 0;
  }
  .module-nav button {
    min-width: 120px;
  }
  .setting-row {
    padding: 12px;
  }
  .setting-title {
    font-size: 13px;
  }
  .action-buttons {
    width: 100%;
    justify-content: flex-end;
  }
}

@media (prefers-reduced-motion: reduce) {
  .settings-panel *,
  .settings-panel *::before,
  .settings-panel *::after {
    transition-duration: 0.01ms !important;
    animation-duration: 0.01ms !important;
  }
}
</style>
