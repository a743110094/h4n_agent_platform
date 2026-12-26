<script setup>
import { computed, ref, watch } from 'vue'
import ConnectorsPanel from '@/modules/admin/ConnectorsPanel.vue'
import DiagnosticsPanel from '@/modules/admin/DiagnosticsPanel.vue'
import AppIcon from '@/components/AppIcon.vue'
import MenuIcon from '@/components/MenuIcon.vue'
import UserIdentity from '@/components/UserIdentity.vue'
import SettingsPanel from '@/modules/admin/SettingsPanel.vue'
import { formatDateTime, formatSince, formatTokens } from '@/lib/format.js'
import { diffBeforeAfter, formatAuditDuration } from '@/lib/audit.js'
import { askConfirm } from '@/lib/dialog.js'
import {
  canManageAgentMarket, useAdminAgentMarket,
  closeAdmin, createGroup, createModel, createUser, deleteGroup, deleteModel,
  loadMoreGroups, loadMoreModels, loadMoreUsage, loadMoreUsers, openUsageRow,
  refreshAdminMenu, refreshGroups, refreshModels, refreshUsage, refreshUsers, refreshSettings,
  resetUserPassword, setAdminTab,
  setModelEnabled, setUsageDays, setUsageGroup, setUserDisabled, setUserGroup, setUserRole,
  setUserSearch, state, updateGroup, updateModel, updateUserProfile,
  moveMenuItem, moveTargetIndex, resetMenu, setMenuVisible,
  refreshAudit, setAuditMode, setAuditPage, setAuditFilter, submitAuditFilters, resetAuditFilters,
  openAuditDetail,
} from '@/stores/app.js'

/**
 * 管理员控制台：这个部署里有哪些账号，以及对它们能做什么。
 *
 * ── 为什么是整页而不是抽屉 ──────────────────────────────────────────────
 *
 * 右边那排抽屉（记忆 / 定时任务 / 项目）都是"边看对话边改"的东西。管人不是：
 * 它是一件独立的事，要看一张表、要对比几行、要做不可逆的操作。
 * 挤在 460px 的抽屉里，用户名和三个按钮就把一行占满了。
 *
 * ── 界面上的判定不是安全边界 ────────────────────────────────────────────
 *
 * 这一页只在 `account.role === 'admin'` 时画得出来，但那**只是为了别给人看
 * 一个点了必然失败的入口**。真正的判定在服务端（见 http/server.js 里
 * `/v1/admin/users` 那段：先 users.get(subject.username) 再判 role）——
 * 谁都可以直接 curl 那个地址。
 *
 * ── 四页而不是一张更宽的表 ──────────────────────────────────────────────
 *
 * 「Token 用量」没有并进账号表里多加三列，因为两页问的是不同的问题：
 * 管人是**对某一行做一件事**（禁用他、重置他的密码），看用量是**把所有人排个序**
 * （谁在烧钱）。前者要按用户名找人，后者要按数字找人 —— 塞进一张表的话，
 * 操作列和数字列会互相挤，而两种任务都变难。
 *
 * 「模型」与「分组」是后来加的两页。它们本可以合成一页（分组就是拿来开模型的），
 * 但那样每加一个模型都要在同一片区域里同时读两张表。分开之后各自回答一个问题：
 * 模型页是"这个部署能用什么"，分组页是"谁属于哪一拨人"，
 * 两者在**模型的可用范围**那一格上交汇。
 */

const { market, refresh: refreshMarket } = useAdminAgentMarket()

const tabs = ref(null)
watch([tabs, () => state.adminTab, canManageAgentMarket], ([nav], _, onCleanup) => {
  if (!nav) return
  const observer = new ResizeObserver(() => {
    nav.querySelector('.on')?.scrollIntoView({ block: 'nearest', inline: 'center' })
  })
  observer.observe(nav)
  onCleanup(() => observer.disconnect())
}, { flush: 'post' })
const me = computed(() => state.account?.username || '')

/* ═══════════════ 审计台账 ═══════════════ */

/**
 * 审计页的两个子页签、以及四种映射表（对象类型 / 操作类型 / 任务类型 / 运行状态）。
 *
 * 「未知值回退原始字符串」是**有意的**：后端以后加一个 objectType，界面上应该显示
 * `agent_role` 这种原始值，好让人一眼看出是多了一个新类型；
 * 显示成「未知」的话，那件事看起来就像是一个前端 bug。
 */
const AUDIT_MODES = [
  { key: 'operations', label: '管理操作' },
  { key: 'taskRuns', label: '任务运行' },
  { key: 'settings', label: '系统配置' },
]
const AUDIT_OBJECT_TYPES = {
  account: '账号',
  account_profile: '账号资料',
  account_role: '账号角色',
  account_status: '账号状态',
  account_group: '账号分组',
  group_quota: '分组额度',
}
const AUDIT_OPERATION_ACTIONS = {
  profile_change: '改资料',
  role_change: '改角色',
  disable: '禁用',
  enable: '启用',
  group_change: '改分组',
  quota_change: '改额度',
}
const AUDIT_TASK_TYPES = { scheduled: '定时', cloud: '云端' }
const AUDIT_RUN_STATUS = { success: '成功', failed: '失败' }

/**
 * 系统配置变更（`admin.settings.*`，来自 PR #22 的写入点）。
 *
 * 这些事件走的是 ap_audit_event（"谁调了哪个接口"），不是台账那两张表 ——
 * 所以它们的 action 是 `admin.settings.write` 这种**接口式**名字，
 * 与 operations 的 `role_change` 不是同一套词表，两张映射表不能合并。
 *
 * 键名带 `admin.settings.` 前缀是服务端写入时的原值（见
 * src/http/routes/accounts.js 里 `/v1/admin/settings*` 那几条 record）。
 * 少写一个键的后果是界面显示原始字符串 —— 那是刻意的回退，不是漏配。
 */
const AUDIT_SETTINGS_ACTIONS = {
  'admin.settings.write': '修改配置项',
  'admin.settings.reset': '恢复配置默认值',
  'admin.settings.clear': '清除敏感配置',
  'admin.settings.refresh': '刷新配置缓存',
  'admin.settings.test_email': '发送测试邮件',
}
/** 结果列：ap_audit_event 的 result 取值比台账多一种 denied */
const AUDIT_RESULTS = { success: '成功', failure: '失败', denied: '拒绝', error: '出错' }

/** 未知值回退原始字符串（空值给 —）。四张表共用这一条口径 */
function auditLabel(map, value) {
  if (!value) return '—'
  return map[value] || value
}

const auditMode = computed(() => (['operations', 'taskRuns', 'settings'].includes(state.adminAuditMode) ? state.adminAuditMode : 'operations'))
const auditFilters = computed(() => state.adminAuditFilters[auditMode.value])
const auditItems = computed(() => state.adminAuditItems[auditMode.value] || [])
const auditTotal = computed(() => state.adminAuditTotal[auditMode.value] || 0)
const auditPage = computed(() => state.adminAuditPage[auditMode.value] || 1)
const auditLoading = computed(() => Boolean(state.adminAuditLoading[auditMode.value]))
const auditNote = computed(() => state.adminAuditNote[auditMode.value])
const auditNoteWarn = computed(() => Boolean(state.adminAuditNoteWarn[auditMode.value]))
const auditDetail = computed(() => state.adminAuditDetail[auditMode.value] || {})
/**
 * 系统配置模式的"下一页"靠哨兵条数推断（旧接口没有 total），
 * 另两种靠 total 算总页数。两种口径都收在这一对计算属性里，模板只读它们。
 */
const auditHasNext = computed(() => (auditMode.value === 'settings'
  ? Boolean(state.adminAuditHasNext.settings)
  : auditPage.value < auditPages.value))
const auditPages = computed(() => Math.max(1, Math.ceil(auditTotal.value / (state.adminAuditPageSize || 20))))

function auditIsOpen(mode, id) {
  return state.adminAuditOpen === `${mode}:${id}`
}

/** 这一行的详情是不是正在取。按条判断 —— 一个全局布尔会在展开另一行时错报 */
function auditDetailBusy(mode, id) {
  return state.adminAuditDetailLoading === `${mode}:${id}`
}

/**
 * 详情里的 before/after 对照。排序与合并键那一套在 lib/audit.js 里（有单测），
 * 这里只负责把值写成人能读的样子。
 */
function auditDiff(detail) {
  return diffBeforeAfter(detail?.before, detail?.after)
}

/**
 * 一个值怎么显示：`null` / 缺省是 `—`（接口用它表示"不适用"），
 * 对象与数组走 JSON —— 直接插值会得到 `[object Object]`，那等于没显示。
 */
function auditValue(value) {
  if (value === null || value === undefined) return '—'
  if (typeof value === 'object') return JSON.stringify(value)
  if (value === '') return '—'
  return String(value)
}

/** 对象列：有名字用名字，没有就退回 id（两者都可能空） */
function auditObjectName(item) {
  return item?.objectIdentity?.displayName || item?.objectName || '未知对象'
}

function userLabel(user) {
  return user?.displayName || '未知用户'
}

/**
 * 系统配置事件的 `metadata` → 逐字段行。
 *
 * 排序固定按字段名，同一份记录两次展开不会因为对象键顺序不同而跳。
 * `metadata` 可能不是对象（老记录 / 别的写入点塞了字符串），那时当作没有。
 */
function auditMetaRows(item) {
  const meta = item?.metadata
  if (!meta || typeof meta !== 'object' || Array.isArray(meta)) return []
  return Object.keys(meta).sort().map(field => ({ field, value: meta[field] }))
}

function auditPageJump(delta) {
  return setAuditPage(auditPage.value + delta)
}

/** 筛选控件统一走这里：文本按键（250ms 防抖在 store 里），下拉与时间立即请求 */
function onAuditFilter(key, value) {
  return setAuditFilter(auditMode.value, key, value)
}

/**
 * 表里显示的那些行。
 *
 * **不在这儿过滤** —— 搜索是服务端做的（见 stores/admin.js:setUserSearch）。
 * 从前这里有一句 `filter(username.includes(keyword))`，分页之后它会退化成
 * "只搜已经加载的那几页"，而搜不到的人在界面上看起来就像不存在。
 */
const shown = computed(() => state.adminUsers)

/**
 * 在岗管理员有几个。**用服务端回的全局数**，不是数当前这一页。
 *
 * 它只有一个用处，而那个用处经不起数错：`isLastAdmin` 靠它判断"这是最后一个
 * 管理员吗"。从已加载的行里数的话，翻到第二页会数出"只剩一个"，
 * 于是几个本该能点的按钮无缘无故变灰 —— 而且越翻页越离谱。
 */
const adminCount = computed(() => state.adminStats?.admins || 0)

/**
 * 搜索框的输入。账号页转成一次服务端搜索（`setUserSearch` 自己压节流），
 * 其余页只改本地那个词、就地 filter —— 两种行为的取舍见模板里那段注释。
 */
function onSearch(value) {
  if (state.adminTab === 'users') return setUserSearch(value)
  state.adminSearch = value
}

/* ═══════════════ 新建账号 ═══════════════ */

const creating = ref(false)
/**
 * `groupId: undefined` 而不是 `''`：两者在接口上是**不同的意思** ——
 * 不传表示"用默认分组"（服务端去查哪个组标了默认），传空串表示"明确不进任何分组"。
 * 表单里那个下拉的第一项就是"默认分组"，选它就是不传。
 */
const emptyAccountForm = () => ({
  username: '', password: '', nickname: '', fullName: '', email: '', phone: '', avatarUrl: '',
  role: 'user', groupId: undefined,
})
const form = ref(emptyAccountForm())

async function onCreate() {
  const username = form.value.username.trim()
  if (!username || !form.value.password) {
    state.adminNote = '用户名和初始密码都要填'
    state.adminNoteWarn = true
    return
  }
  const ok = await createUser({
    username,
    password: form.value.password,
    role: form.value.role,
    nickname: form.value.nickname,
    fullName: form.value.fullName,
    phone: form.value.phone,
    avatarUrl: form.value.avatarUrl,
    // 空串就干脆不传：传了会让服务端去跑一遍邮箱校验，而"没填"不是"填了个空的"
    ...(form.value.email.trim() ? { email: form.value.email.trim() } : {}),
    ...(form.value.groupId === undefined ? {} : { groupId: form.value.groupId }),
  })
  if (ok) {
    form.value = emptyAccountForm()
    creating.value = false
  }
}

/** 默认分组的名字，写在新建表单那个下拉的第一项里 —— 别让人去别的页面查 */
const defaultGroupName = computed(() => state.adminGroups.find((group) => group.isDefault)?.name || '')

/* ═══════════════ 行内动作 ═══════════════ */

/**
 * 禁用要问一次，启用不用。
 *
 * 不对称是有意的：禁用会把一个人挡在门外（他正在用的话，下一次请求就 401），
 * 而启用只是把门打开 —— 前者值得停一下，后者停一下只是碍事。
 */
async function onToggleDisabled(user) {
  if (!user.disabled) {
    const ok = await askConfirm({
      title: `禁用 ${userLabel(user)}`,
      message: '他将无法登录，但**数据全部保留**（会话、作品、记忆都还在），随时可以启用回来。',
      confirmText: '禁用',
      danger: true,
    })
    if (!ok) return
  }
  await setUserDisabled(user, !user.disabled)
}

async function onToggleRole(user) {
  const toAdmin = user.role !== 'admin'
  const ok = await askConfirm({
    title: toAdmin ? `把 ${userLabel(user)} 设为管理员` : `取消 ${userLabel(user)} 的管理员`,
    message: toAdmin
      ? '管理员能创建账号、禁用别人、重置任何人的密码。'
      : '他将只能管理自己的账号。',
    confirmText: toAdmin ? '设为管理员' : '取消管理员',
    danger: !toAdmin,
  })
  if (ok) await setUserRole(user, toAdmin ? 'admin' : 'user')
}

/**
 * 重置密码就地展开一个输入框，而不是弹一个对话框。
 *
 * 对话框那套只有单行文本一种形状，密码要 `type="password"`（别让新密码明晃晃
 * 留在屏幕上给旁边的人看）。就地展开还有个好处：这一行上方就是用户名，
 * 不会出现"弹框弹出来忘了自己点的是谁"。
 */
const resetting = ref('')
const newPassword = ref('')
const editingProfile = ref('')
const profileForm = ref({ nickname: '', fullName: '', email: '', phone: '', avatarUrl: '' })

function startReset(user) {
  editingProfile.value = ''
  resetting.value = resetting.value === user.username ? '' : user.username
  newPassword.value = ''
}

async function onReset(user) {
  if (!newPassword.value) return
  const ok = await resetUserPassword(user, newPassword.value)
  if (ok) {
    resetting.value = ''
    newPassword.value = ''
  }
}

function startProfileEdit(user) {
  resetting.value = ''
  editingProfile.value = editingProfile.value === user.username ? '' : user.username
  profileForm.value = {
    nickname: user.nickname || '',
    fullName: user.fullName || '',
    email: user.email || '',
    phone: user.phone || '',
    avatarUrl: user.avatarUrl || '',
  }
}

async function onSaveProfile(user) {
  const patch = {}
  for (const field of ['nickname', 'fullName', 'email', 'phone', 'avatarUrl']) {
    if (profileForm.value[field] !== (user[field] || '')) patch[field] = profileForm.value[field]
  }
  if (!Object.keys(patch).length) {
    editingProfile.value = ''
    return
  }
  const ok = await updateUserProfile(user, patch)
  if (ok) editingProfile.value = ''
}

/**
 * 这一行的动作是不是该禁掉。
 *
 * 服务端也拦（不许禁用自己、不许撤销自己的管理员身份），这里禁掉按钮是为了
 * 别让人点一下才知道不行。**两边都要有**：只有前端拦等于没拦，
 * 只有后端拦则是每次都要靠一条报错来学规则。
 */
const isMe = (user) => user.username === me.value
/** 最后一个管理员不能被降级或禁用 —— 降完就没人能再把它改回来了 */
const isLastAdmin = (user) => user.role === 'admin' && !user.disabled && adminCount.value <= 1

/* ═══════════════ 分组（账号页与模型页共用的查表） ═══════════════ */

/** id → 分组名。两张表都要把存着的 id 显示成人看得懂的名字 */
const groupName = (id) => state.adminGroups.find((group) => group.id === id)?.name || ''
/**
 * 指着一个已经不存在的分组时不显示空白。
 *
 * 正常路径上不会出现（删分组时服务端把引用一起摘了），但只要出现过一次，
 * 空白格会让人以为"这个人没分组"，而实际上他的可用模型与无分组的人相同却
 * 显示不同 —— 写出来比藏起来好排查。
 */
const groupLabel = (id) => (id ? (groupName(id) || `未知分组（${id}）`) : '')

/* ═══════════════ 模型 ═══════════════ */

/**
 * 新建时的初值。
 *
 * contextWindow 给 128000 而不是留空：绝大多数当代模型都在这个量级，
 * 填错了只是浪费一点上下文预算；而 maxTokens 留 0（= 这个字段整个不发，
 * 让上游用自己的默认值）—— 编一个偏小的上限会把模型的输出在**工具参数中间**
 * 截断，现象是模型"犯傻"而不是"被掐了"，极难认。
 */
const emptyModel = () => ({
  name: '',
  model: '',
  baseUrl: '',
  key: '',
  contextWindow: 128000,
  maxTokens: 0,
  image: false,
  reasoning: false,
  maxTokensField: '',
  /**
   * 三个单价一律**留空**，而不是给 0。
   *
   * 空 = 没定价（服务端存 null，用量页写"未定价"）；0 = 免费。给了 0 的话，
   * 每一条新建的模型都会被当成"免费"，账单上不多不少地少掉它那一份 ——
   * 而少掉的那部分和"这个模型真的不要钱"在页面上长得一模一样。
   */
  priceInput: '',
  priceOutput: '',
  priceCacheRead: '',
  groups: [],
  enabled: true,
  sort: 0,
})

const modelForm = ref(emptyModel())

function startCreateModel() {
  state.adminModelEditing = state.adminModelEditing === 'new' ? '' : 'new'
  modelForm.value = emptyModel()
}

function startEditModel(model) {
  if (state.adminModelEditing === model.id) {
    state.adminModelEditing = ''
    return
  }
  state.adminModelEditing = model.id
  modelForm.value = {
    ...emptyModel(),
    ...model,
    // 界面上「支持读图」是一个开关，存储里是 input 数组。text 永远在，不给它开关
    image: (model.input || []).includes('image'),
    /**
     * key 一律留空。服务端只回掩码，把掩码填进输入框会让它在保存时**被当成新 key
     * 写回去** —— 那时候库里存的就是一串 `sk-••••1234`，而模型开始报 401。
     */
    key: '',
    /**
     * `null`（没定价）要变回空串，不能原样塞进 input。
     *
     * `v-model` 到一个 number 输入框上的 null 会显示成空 —— 看着没问题 ——
     * 但它回来时还是 null，而 `emptyModel()` 里那三项是空串。两种"空"混在一起，
     * 判"用户动过没有"的地方就会分叉。统一成空串，只留一种空。
     */
    priceInput: model.priceInput ?? '',
    priceOutput: model.priceOutput ?? '',
    priceCacheRead: model.priceCacheRead ?? '',
    groups: [...(model.groups || [])],
  }
}

/** 表单 → 接口 body。`input` 在这一层拼，别让存储层去猜界面上的开关 */
function modelBody() {
  const form = modelForm.value
  return {
    name: form.name.trim(),
    model: form.model.trim(),
    baseUrl: form.baseUrl.trim(),
    contextWindow: Number(form.contextWindow) || 0,
    maxTokens: Number(form.maxTokens) || 0,
    input: form.image ? ['text', 'image'] : ['text'],
    reasoning: Boolean(form.reasoning),
    maxTokensField: form.maxTokensField || '',
    /**
     * 单价**原样传字符串**，不做 `Number(x) || 0`。
     *
     * 那个写法会把空串变成 0，也就是把"没填"悄悄变成"免费"；而服务端那边
     * 空串与 null 都归到"没定价"，数字（含 0）才叫定价。这里少做一次转换，
     * 那条区分才活得下来。
     */
    priceInput: form.priceInput,
    priceOutput: form.priceOutput,
    priceCacheRead: form.priceCacheRead,
    groups: [...form.groups],
    enabled: Boolean(form.enabled),
    sort: Number(form.sort) || 0,
    // 空 = 不动（新建时服务端按"没配 key"处理），见 api.js 上的说明
    ...(form.key.trim() ? { key: form.key.trim() } : {}),
  }
}

async function onSubmitModel() {
  const form = modelForm.value
  if (!form.name.trim() || !form.model.trim() || !form.baseUrl.trim()) {
    state.adminNote = '名称、模型 ID、接口地址都要填'
    state.adminNoteWarn = true
    return
  }
  const ok = state.adminModelEditing === 'new'
    ? await createModel(modelBody())
    : await updateModel(state.adminModelEditing, modelBody())
  if (ok) state.adminModelEditing = ''
}

async function onDeleteModel(model) {
  const ok = await askConfirm({
    title: `删除模型 ${model.name}`,
    message: '正在用它的对话会立刻失败（下一条消息就报"模型不在你可用的清单里"）。'
      + '**历史用量记录会保留** —— 账还要对得上。只是想临时停用的话，用「停用」。',
    confirmText: '删除',
    danger: true,
  })
  if (ok) await deleteModel(model.id, model.name)
}

/** 勾一个分组进/出可用范围。表单内的操作，保存时才写回服务端 */
function toggleModelGroup(groupId) {
  const list = modelForm.value.groups
  const index = list.indexOf(groupId)
  if (index >= 0) list.splice(index, 1)
  else list.push(groupId)
}

/** 一条模型的可用范围，写成一句话。空 = 所有分组（与服务端 visibleTo 的约定一致） */
const modelScope = (model) => (model.groups.length
  ? model.groups.map((id) => groupLabel(id) || id).join('、')
  : '所有分组')

const shownModels = computed(() => {
  const keyword = state.adminSearch.trim().toLowerCase()
  if (!keyword) return state.adminModels
  return state.adminModels.filter((model) => `${model.name} ${model.model} ${model.baseUrl}`
    .toLowerCase().includes(keyword))
})

/* ═══════════════ 分组的增删改 ═══════════════ */

/**
 * 两个额度在表单里是**字符串**（数字输入框给的就是字符串），空串 = 不限。
 *
 * 不在前端转成数字：0 和空串在这个位置是同一个意思（不限），而 `Number('')`
 * 是 0、`Number('abc')` 是 NaN —— 转早了就分不清"他清空了"和"他打错了"。
 * 收口在服务端一处做（group-store 的 assertQuota），错了会回一条说得清的 400。
 */
const groupForm = ref({ name: '', description: '', isDefault: false, tokenQuota: '', dailyTokenQuota: '' })

/** 存着的 0（不限）在输入框里要显示成空，而不是一个碍眼的 0 */
const quotaInput = (value) => (Number(value) > 0 ? String(value) : '')

function startCreateGroup() {
  state.adminGroupEditing = state.adminGroupEditing === 'new' ? '' : 'new'
  groupForm.value = { name: '', description: '', isDefault: false, tokenQuota: '', dailyTokenQuota: '' }
}

function startEditGroup(group) {
  if (state.adminGroupEditing === group.id) {
    state.adminGroupEditing = ''
    return
  }
  state.adminGroupEditing = group.id
  groupForm.value = {
    name: group.name,
    description: group.description,
    isDefault: group.isDefault,
    tokenQuota: quotaInput(group.tokenQuota),
    dailyTokenQuota: quotaInput(group.dailyTokenQuota),
  }
}

async function onSubmitGroup() {
  if (!groupForm.value.name.trim()) {
    state.adminNote = '分组名不能为空'
    state.adminNoteWarn = true
    return
  }
  const body = {
    name: groupForm.value.name.trim(),
    description: groupForm.value.description.trim(),
    isDefault: Boolean(groupForm.value.isDefault),
    tokenQuota: String(groupForm.value.tokenQuota ?? '').trim(),
    dailyTokenQuota: String(groupForm.value.dailyTokenQuota ?? '').trim(),
  }
  const ok = state.adminGroupEditing === 'new'
    ? await createGroup(body)
    : await updateGroup(state.adminGroupEditing, body)
  if (ok) state.adminGroupEditing = ''
}

async function onDeleteGroup(group) {
  const ok = await askConfirm({
    title: `删除分组 ${group.name}`,
    message: `组里的 ${group.userCount} 个人会退回「无分组」，只剩下那些不限可用范围的模型；`
      + '模型的可用范围里也会把它摘掉。**账号和模型本身都不会被删。**',
    confirmText: '删除分组',
    danger: true,
  })
  if (ok) await deleteGroup(group.id, group.name)
}

/* ═══════════════ Token 用量 ═══════════════ */

/**
 * 时间窗。三个够了：一周（这阵子谁在跑）、一个月（对账周期）、全部（这个部署总共用了多少）。
 * 0 = 全部，与服务端的约定一致。
 */
const RANGES = [{ days: 7, label: '近 7 天' }, { days: 30, label: '近 30 天' }, { days: 0, label: '全部' }]

/**
 * 两个维度。
 *
 * 「按用户」回答分账的问题（这个人该付多少），「按模型」回答定价和选型的问题
 * （哪个模型吃掉了量）。两边是同一份「用户 × 模型」交叉表的转置，服务端一次查完，
 * 所以两页的合计一定相等 —— 不会出现"换个维度总数就变了"。
 */
const GROUPS = [{ key: 'user', label: '按用户' }, { key: 'model', label: '按模型' }]

const byModel = computed(() => state.adminUsage?.group === 'model')

/** 这一维的取值就是行的 key：用户名或模型 id。表格与展开都用它 */
const rowKey = (row) => (byModel.value ? row.modelId : row.username)
/** 每行里另一维的拆分（用户行 → 他用过的模型；模型行 → 用了它的人） */
const rowChildren = (row) => (byModel.value ? row.users : row.models) || []
const childKey = (child) => (byModel.value ? child.username : child.modelId)
/** 模型 id 可能是空串（老数据、或者哪天网关没给），别在界面上留一片空白 */
const label = (value) => value || '（未记录）'

const usageRows = computed(() => {
  const source = state.adminUsage || {}
  const rows = (byModel.value ? source.models : source.users) || []
  const keyword = state.adminSearch.trim().toLowerCase()
  if (!keyword) return rows
  /**
   * 搜索框在两个维度上搜的东西不一样，但都**连另一维一起搜**：
   * 按用户时输 `opus` 能筛出"用过 opus 的人"，按模型时输 `zhangsan` 能筛出
   * "张三用过的模型"。只搜主维的话，这个框在另一页上就像坏了。
   *
   * ⚠️ 这一页的筛选**只作用在已经加载的行上**，与账号页不同（那边是服务端搜的）。
   * 原因是这张表按 token 数排序，"搜索 + 按聚合值分页"要在 SQL 里同时做，
   * 得给聚合结果再套一层筛选 —— 而用量页的用法是"从多到少看前几名"，
   * 不是"找某一个人"（找人该去账号页）。所以界面上会明说还有没加载的行，
   * 见下面 searchScopeNote。
   */
  return rows.filter((row) => String(rowKey(row) || '').toLowerCase().includes(keyword)
    || String(row.identity?.displayName || '').toLowerCase().includes(keyword)
    || rowChildren(row).some((child) => (
      String(childKey(child) || '').toLowerCase().includes(keyword)
      || String(child.identity?.displayName || '').toLowerCase().includes(keyword)
    )))
})

/**
 * "还有没加载的行"这句提示。
 *
 * 只在**一边搜一边还有下一页**时出现。不写的话，一次搜不到结果的搜索
 * 与"这个人真的没有用量"长得一模一样，而前者只要再点两下「加载更多」就有了。
 */
const searchScopeNote = computed(() => (state.adminSearch.trim() && state.adminUsageHasMore
  ? '只在已加载的行里筛。还有更多没加载 —— 找某一个人请去「账号」页。'
  : ''))

/**
 * 只把用过的算进这句话：0 那些行在表里有意义（"他没用过"），在这句话里没有。
 *
 * 服务端给的全局数（`COUNT(DISTINCT username)`），不是数当前这些行 ——
 * 后者在分页之后是"当前加载了几行"，每点一次「加载更多」表头就涨一截。
 */
const activeCount = computed(() => state.adminUsage?.userCount || 0)
/**
 * 服务端给的数（两个视图都有）。不用 `models.length` —— 那个只在按模型看时才存在，
 * 于是「模型」这一格会在切到按用户看时凭空消失。
 */
const modelCount = computed(() => state.adminUsage?.modelCount || 0)

/**
 * 表头那句话。
 *
 * 合计与统计块**始终是整个时间窗的**（搜索不改变它们：那是这个部署真的花掉的量）。
 * 所以一旦在搜，就必须把"现在列出来的只是一部分"写出来 —— 否则
 * "合计 677,101 tokens · 1 个模型"读起来像是这一个模型花掉了 67 万。
 */
const listedNote = computed(() => {
  const total = byModel.value ? modelCount.value : activeCount.value
  const unit = byModel.value ? '个模型' : '人在用'
  if (!state.adminSearch.trim()) return `${total} ${unit}`
  return `筛出 ${usageRows.value.length} / ${total} ${byModel.value ? '个模型' : '人'}`
})

/**
 * 条形图的标尺。
 *
 * 按**当前这张表里的最大值**归一，而不是按合计 —— 一个部署里最多的那个人常常
 * 占不到总量的三成，按合计归一之后所有条都短得看不出差别，而"谁比谁多"正是
 * 这一列存在的唯一理由。数字本身照样印在旁边，条只是让排序看得更快。
 */
const barMax = (rows) => Math.max(1, ...rows.map((row) => row.tokens || 0))
/** 非零的最小宽度是 2%：一个"有一点点"的人不该和"完全没用过"长得一样 */
const barWidth = (value, max) => `${Math.max(value > 0 ? 2 : 0, Math.round((value / max) * 100))}%`

const usageMax = computed(() => barMax(usageRows.value))
const trend = computed(() => state.adminUsageTrend)
const trendMax = computed(() => barMax(trend.value?.daily || []))

/* ═══════════════ 金额 ═══════════════ */

/** 模型页那三个单价框上标的币种。服务端没回就不标，别编一个 */
const modelCurrency = computed(() => state.adminModelsMeta?.currency || '')

/**
 * 模型列表里那一格单价，写成 `3 / 15 / 0.3` 的紧凑形式。
 *
 * 顺序固定是 输入 / 输出 / 缓存读入，与表单里三个框的顺序一致 —— 换了顺序，
 * 一眼扫过去就会把输出价当成输入价（两者常常差五倍）。没填的那一档写 `—`
 * 而不是 0：它按 0 计，但那是我们的兜底，不是管理员填的数。
 */
function priceText(model) {
  const one = (value) => (typeof value === 'number' ? String(value) : '—')
  return `${one(model.priceInput)} / ${one(model.priceOutput)} / ${one(model.priceCacheRead)}`
}

/**
 * 用量页的计价总开关：**一条模型都没定价时整页不画金额**。
 *
 * 服务端在那种情况下压根不回 `pricing`（见 http/routes/accounts.js:pricingArgs）。
 * 画一列全是"—"只会让人以为是数据没加载出来，然后去刷新。
 */
const pricing = computed(() => state.adminUsage?.pricing || null)
const priced = computed(() => Boolean(pricing.value?.enabled))
const currency = computed(() => pricing.value?.currency || '')

/**
 * 金额 → 一串给人看的字。
 *
 * `null` 是**未定价**，写成「未定价」而不是 0 —— 这两句话在一张账单上差别极大
 * （见 src/telemetry/pricing.js 的文件头第 2 条）。
 *
 * 小数位随大小变：几十块的行看两位就够，而一次几百 token 的对话是 0.0009，
 * 保留两位它就成了 0.00 —— 一整列 0.00 说明不了任何问题。
 */
function formatMoney(amount) {
  if (typeof amount !== 'number') return '未定价'
  if (amount === 0) return '0'
  const digits = amount >= 1 ? 2 : amount >= 0.01 ? 4 : 6
  return amount.toFixed(digits)
}

/**
 * "这个数是偏小的"该怎么说。
 *
 * 用量里混着没定价的模型时，金额只是**已定价那部分**的合计。不写出来的话，
 * 它看起来就是一个完整的数字 —— 而偏小的账单是最不容易被质疑的那种错。
 */
function partialNote(row) {
  const missing = row?.unpricedModels || []
  if (!missing.length) return ''
  return `不含未定价的模型：${missing.map(label).join('、')}`
}
</script>

<template>
  <main class="admin">
    <header class="ad-head">
      <!--
        这一页占满整个窗口，没有会话列表，所以**这个按钮是唯一的出口** ——
        它不能是一个只有图标的小按钮（那种在满屏的表格旁边找不着），
        写清"返回对话"，并且是顶栏最左边第一个东西。Esc 也能退（见 App.vue）。
      -->
      <button type="button" class="ghost-btn back-btn" title="返回对话（Esc）" @click="closeAdmin">
        <AppIcon name="chevron-right" :size="14" class="back" />返回对话
      </button>
      <h1><AppIcon name="shield" :size="15" />管理员控制台</h1>

      <nav ref="tabs" class="tabs" aria-label="管理台导航">
        <button type="button" :class="{ on: state.adminTab === 'users' }" @click="setAdminTab('users')">账号</button>
        <button type="button" :class="{ on: state.adminTab === 'models' }" @click="setAdminTab('models')">模型</button>
        <button type="button" :class="{ on: state.adminTab === 'groups' }" @click="setAdminTab('groups')">分组</button>
        <button type="button" :class="{ on: state.adminTab === 'usage' }" @click="setAdminTab('usage')">Token 用量</button>
        <button type="button" :class="{ on: state.adminTab === 'connectors' }" @click="setAdminTab('connectors')">连接器</button>
        <button v-if="canManageAgentMarket()" type="button" :class="{ on: state.adminTab === 'market' }" @click="setAdminTab('market')">智能体市场</button>
        <button type="button" :class="{ on: state.adminTab === 'audit' }" @click="setAdminTab('audit')">审计</button>
        <button type="button" :class="{ on: state.adminTab === 'diagnostics' }" :aria-current="state.adminTab === 'diagnostics' ? 'page' : null" @click="setAdminTab('diagnostics')">运行诊断</button>
        <button type="button" :class="{ on: state.adminTab === 'settings' }" @click="setAdminTab('settings')">系统设置</button>
        <button type="button" :class="{ on: state.adminTab === 'menu' }" @click="setAdminTab('menu')">菜单</button>
      </nav>

      <div class="head-tools">
      <!--
        表头这几个数一律用**服务端回的全局数**，不是 `xxx.length`。
        分页之后数组长度的含义是"当前加载了几条" —— 每点一次「加载更多」
        表头就跟着涨一截，而管理员看这一行是为了知道这个部署一共有多少。
      -->
      <span v-if="state.adminTab === 'users'" class="head-count">
        {{ state.adminStats.total }} 个账号 · {{ adminCount }} 个管理员
      </span>
      <span v-else-if="state.adminTab === 'models'" class="head-count">
        {{ state.adminModelStats.enabled }} 个启用 · 共 {{ state.adminModelStats.total }} 个
      </span>
      <span v-else-if="state.adminTab === 'groups'" class="head-count">
        {{ state.adminGroupTotal }} 个分组 · {{ state.adminUngrouped }} 人无分组
      </span>
      <span v-else-if="state.adminTab === 'menu'" class="head-count">
        {{ state.adminMenu.filter((item) => item.enabled).length }} 项显示 · 共 {{ state.adminMenu.length }} 项
      </span>
      <span v-else-if="state.adminTab === 'usage' && state.adminUsage?.enabled" class="head-count">
        合计 {{ formatTokens(state.adminUsage.total.tokens) }} tokens · {{ listedNote }}
      </span>
      <span v-else-if="state.adminTab === 'settings' && state.adminSettings.length" class="head-count">
        {{ state.adminSettings.length }} 项配置
      </span>

      <div v-if="!['diagnostics', 'connectors'].includes(state.adminTab)" class="head-right">
        <!--
          同一个搜索框，两种行为，故意不统一：

          账号页  **服务端搜**（`setUserSearch` 压 250ms 再发请求）。账号是唯一
                  一个会无上限增长的清单，在已加载的那几页上 filter 等于
                  "只搜当前这一页"，而搜不到的人看起来就像不存在。
          其余页  在已加载的行上就地 filter。模型天然有界（一页就装完了）；
                  用量页按 token 排序，服务端搜要在聚合结果上再套一层筛选，
                  而那一页的用法是"看前几名"不是"找某一个人" ——
                  所以它会在筛不全时明说（见 searchScopeNote）。
        -->
        <div v-if="!['groups', 'audit', 'market', 'settings', 'menu'].includes(state.adminTab)" class="search" data-control-boundary>
          <AppIcon name="search" :size="14" />
          <input
            :value="state.adminSearch"
            type="search"
            :placeholder="state.adminTab === 'usage' ? '搜用户名或模型'
              : state.adminTab === 'models' ? '搜模型名 / ID / 地址'
                : state.adminTab === 'users' ? '搜账号、昵称、姓名、邮箱或手机号' : '搜用户名'"
            @input="onSearch($event.target.value)"
          />
        </div>
        <!-- 维度与时间窗紧挨着刷新：它们是同一类动作（换一份要看的数） -->
        <template v-if="state.adminTab === 'usage'">
          <div class="ranges">
            <button
              v-for="group in GROUPS"
              :key="group.key"
              type="button"
              :class="{ on: state.adminUsageGroup === group.key }"
              :disabled="state.adminUsageLoading"
              @click="setUsageGroup(group.key)"
            >{{ group.label }}</button>
          </div>
          <div class="ranges">
            <button
              v-for="range in RANGES"
              :key="range.days"
              type="button"
              :class="{ on: state.adminUsageDays === range.days }"
              :disabled="state.adminUsageLoading"
              @click="setUsageDays(range.days)"
            >{{ range.label }}</button>
          </div>
        </template>
        <button
          type="button"
          class="icon-btn"
          title="刷新"
          :disabled="state.adminTab === 'settings' ? (state.adminSettingsLoading || state.adminSettingsBusy) : state.adminTab === 'market' && (!canManageAgentMarket() || market.busy)"
          @click="state.adminTab === 'market' ? refreshMarket() : state.adminTab === 'usage' ? refreshUsage()
            : state.adminTab === 'models' ? refreshModels()
              : state.adminTab === 'groups' ? refreshGroups() : state.adminTab === 'audit' ? refreshAudit()
                : state.adminTab === 'settings' ? refreshSettings({ reloadCache: true })
                  : state.adminTab === 'menu' ? refreshAdminMenu() : refreshUsers()"
        >
          <AppIcon name="refresh" :size="16" />
        </button>
        <button v-if="state.adminTab === 'users'" type="button" class="primary-btn" @click="creating = !creating">
          <AppIcon name="plus" :size="14" />新建账号
        </button>
        <button v-else-if="state.adminTab === 'models'" type="button" class="primary-btn" @click="startCreateModel">
          <AppIcon name="plus" :size="14" />添加模型
        </button>
        <button v-else-if="state.adminTab === 'groups'" type="button" class="primary-btn" @click="startCreateGroup">
          <AppIcon name="plus" :size="14" />新建分组
        </button>
      </div>
      </div>
    </header>

    <section class="ad-body">
      <p v-if="!['market', 'settings', 'diagnostics', 'connectors'].includes(state.adminTab) && state.adminNote" class="note" :class="{ warn: state.adminNoteWarn }">{{ state.adminNote }}</p>

      <!-- ══════════ 账号 ══════════ -->
      <template v-if="state.adminTab === 'market'">
        <template v-if="canManageAgentMarket()">
          <p v-if="market.error" role="alert" class="note warn">{{ market.error }} · 请刷新后重试</p>
          <p v-if="market.busy" role="status" class="note">正在同步市场清单…</p>
          <table v-if="market.agents.length" class="users">
            <thead><tr><th>智能体</th><th>作者</th><th>市场精选</th></tr></thead>
            <tbody><tr v-for="agent in market.agents" :key="agent.id">
              <td>{{ agent.name }}</td>
              <td><UserIdentity :user="agent.authorIdentity" fallback="平台" small /></td>
              <td>
                <button type="button" class="ghost-btn" :aria-label="`${agent.name}：市场精选`"
                  :aria-pressed="!!agent.featured" :disabled="market.busy" @click="refreshMarket(agent)">
                  {{ agent.featured ? '取消精选' : '设为精选' }}
                </button>
              </td>
            </tr></tbody>
          </table>
          <p v-else-if="!market.busy && !market.error" class="note">暂无市场智能体</p>
        </template>
      </template>
      <template v-else-if="state.adminTab === 'audit'">
        <!--
          两种台账而不是一张更宽的表：管理操作问的是"谁在什么时候改了什么"，
          任务运行问的是"那一次定时/云端运行为什么失败"。筛选维度几乎不重叠
          （一个按对象与操作类型，一个按任务与运行状态），硬合成一张表的话
          两边的筛选项会互相变成噪声。
        -->
        <div class="ranges audit-modes" role="tablist" aria-label="审计台账类型">
          <button
            v-for="mode in AUDIT_MODES"
            :key="mode.key"
            type="button"
            role="tab"
            :class="{ on: auditMode === mode.key }"
            :aria-selected="auditMode === mode.key"
            @click="setAuditMode(mode.key)"
          >{{ mode.label }}</button>
        </div>

        <p
          v-if="auditNote"
          :role="auditNoteWarn ? 'alert' : 'status'"
          class="note"
          :class="{ warn: auditNoteWarn }"
        >{{ auditNote }}</p>
        <p v-if="state.adminAuditDetailError" role="alert" class="note warn">{{ state.adminAuditDetailError }}</p>

        <!-- ── 管理操作 ── -->
        <template v-if="auditMode === 'operations'">
          <form class="audit-filters" role="search" aria-label="管理操作筛选" @submit.prevent="submitAuditFilters('operations')">
            <input
              :value="auditFilters.operator"
              type="search" aria-label="操作者" placeholder="操作者账号 / 姓名"
              @input="onAuditFilter('operator', $event.target.value)"
            />
            <select :value="auditFilters.objectType" aria-label="对象类型" @change="onAuditFilter('objectType', $event.target.value)">
              <option value="">全部对象类型</option>
              <option v-for="(label, value) in AUDIT_OBJECT_TYPES" :key="value" :value="value">{{ label }}</option>
            </select>
            <input
              :value="auditFilters.object"
              type="search" aria-label="对象" placeholder="对象 id 或名称"
              @input="onAuditFilter('object', $event.target.value)"
            />
            <select :value="auditFilters.action" aria-label="操作类型" @change="onAuditFilter('action', $event.target.value)">
              <option value="">全部操作类型</option>
              <option v-for="(label, value) in AUDIT_OPERATION_ACTIONS" :key="value" :value="value">{{ label }}</option>
            </select>
            <label class="audit-time">
              <span>开始</span>
              <input :value="auditFilters.startTime" type="datetime-local" aria-label="开始时间" @change="onAuditFilter('startTime', $event.target.value)" />
            </label>
            <label class="audit-time">
              <span>结束</span>
              <input :value="auditFilters.endTime" type="datetime-local" aria-label="结束时间" @change="onAuditFilter('endTime', $event.target.value)" />
            </label>
            <button type="submit" class="primary-btn" :disabled="auditLoading">查询</button>
            <button type="button" class="ghost-btn" :disabled="auditLoading" @click="resetAuditFilters('operations')">重置</button>
          </form>
        </template>

        <!-- ── 任务运行 ── -->
        <template v-else-if="auditMode === 'taskRuns'">
          <form class="audit-filters" role="search" aria-label="任务运行筛选" @submit.prevent="submitAuditFilters('taskRuns')">
            <input
              :value="auditFilters.taskId"
              type="search" aria-label="任务 ID" placeholder="任务 ID"
              @input="onAuditFilter('taskId', $event.target.value)"
            />
            <select :value="auditFilters.taskType" aria-label="任务类型" @change="onAuditFilter('taskType', $event.target.value)">
              <option value="">全部任务类型</option>
              <option v-for="(label, value) in AUDIT_TASK_TYPES" :key="value" :value="value">{{ label }}</option>
            </select>
            <select :value="auditFilters.status" aria-label="运行状态" @change="onAuditFilter('status', $event.target.value)">
              <option value="">全部状态</option>
              <option v-for="(label, value) in AUDIT_RUN_STATUS" :key="value" :value="value">{{ label }}</option>
            </select>
            <input
              :value="auditFilters.operator"
              type="search" aria-label="操作者" placeholder="操作者账号 / 姓名"
              @input="onAuditFilter('operator', $event.target.value)"
            />
            <label class="audit-time">
              <span>开始</span>
              <input :value="auditFilters.startTime" type="datetime-local" aria-label="开始时间" @change="onAuditFilter('startTime', $event.target.value)" />
            </label>
            <label class="audit-time">
              <span>结束</span>
              <input :value="auditFilters.endTime" type="datetime-local" aria-label="结束时间" @change="onAuditFilter('endTime', $event.target.value)" />
            </label>
            <button type="submit" class="primary-btn" :disabled="auditLoading">查询</button>
            <button type="button" class="ghost-btn" :disabled="auditLoading" @click="resetAuditFilters('taskRuns')">重置</button>
          </form>
        </template>

        <!-- ── 系统配置 ── -->
        <template v-else>
          <!--
            这一种模式读的是旧 `/v1/admin/audit`（ap_audit_event），筛选键是
            actor / action / from / to —— 与上面两套的 operator / startTime 不同名，
            因为它们本来就不是同一条接口。硬套成一样的名字只会让人以为后端改了契约。
          -->
          <form class="audit-filters" role="search" aria-label="系统配置筛选" @submit.prevent="submitAuditFilters('settings')">
            <input
              :value="auditFilters.actor"
              type="search" aria-label="操作者" placeholder="操作者账号"
              @input="onAuditFilter('actor', $event.target.value)"
            />
            <select :value="auditFilters.action" aria-label="操作类型" @change="onAuditFilter('action', $event.target.value)">
              <option value="">全部操作类型</option>
              <option v-for="(label, value) in AUDIT_SETTINGS_ACTIONS" :key="value" :value="value">{{ label }}</option>
            </select>
            <label class="audit-time">
              <span>开始</span>
              <input :value="auditFilters.from" type="datetime-local" aria-label="开始时间" @change="onAuditFilter('from', $event.target.value)" />
            </label>
            <label class="audit-time">
              <span>结束</span>
              <input :value="auditFilters.to" type="datetime-local" aria-label="结束时间" @change="onAuditFilter('to', $event.target.value)" />
            </label>
            <button type="submit" class="primary-btn" :disabled="auditLoading">查询</button>
            <button type="button" class="ghost-btn" :disabled="auditLoading" @click="resetAuditFilters('settings')">重置</button>
          </form>
          <p class="note muted">
            记录的是管理接口调用（谁改了哪一项配置），不是配置项的前后值 ——
            前后值只有账号 / 分组变更才落台账。
          </p>
        </template>

        <p v-if="auditLoading && !auditItems.length" role="status" class="note"><span class="spinner" />加载中…</p>
        <!--
          失败时**不画"没有符合条件的记录"**：列表可能只是被清空过一次，
          画出来就等于告诉管理员"这段时间真的什么都没发生"，而那是另一件事。
          分页同理 —— 0 条的时候「第 1/1 页 · 共 0 条」看起来像一份取到的空结果。
        -->
        <template v-else-if="auditItems.length">
          <!--
            两套表共用一个 `<table>` 的样式，列按模式分开写：列头就是这一页要回答的问题，
            共用一套的话「对象」那一列在任务运行里没有对应的东西。
          -->
          <table v-if="auditMode === 'operations'" class="users audit-table">
            <thead><tr><th>时间</th><th>操作者</th><th>对象</th><th>操作类型</th><th>结果</th><th class="acts-col">详情</th></tr></thead>
            <tbody>
              <template v-for="item in auditItems" :key="item.id">
                <tr>
                  <td class="time">{{ formatDateTime(item.createdAt) || '—' }}</td>
                  <td>
                    <UserIdentity :user="item.operatorIdentity" fallback="未知用户" small />
                  </td>
                  <td>
                    <span class="name">{{ auditObjectName(item) }}</span>
                    <span v-if="item.objectType" class="tag">{{ auditLabel(AUDIT_OBJECT_TYPES, item.objectType) }}</span>
                  </td>
                  <td :title="item.action">{{ auditLabel(AUDIT_OPERATION_ACTIONS, item.action) }}</td>
                  <td>{{ item.result || '—' }}</td>
                  <td class="acts-col">
                    <button
                      type="button" class="ghost-btn"
                      :aria-expanded="auditIsOpen('operations', item.id)"
                      :aria-controls="`audit-detail-operations-${item.id}`"
                      @click="openAuditDetail('operations', item.id)"
                    >{{ auditIsOpen('operations', item.id) ? '收起' : '详情' }}</button>
                  </td>
                </tr>
                <tr v-if="auditIsOpen('operations', item.id)" class="audit-detail-row">
                  <td :id="`audit-detail-operations-${item.id}`" colspan="6">
                    <div class="audit-detail">
                      <dl>
                        <div><dt>记录 ID</dt><dd class="mono">{{ item.id }}</dd></div>
                        <div><dt>操作者</dt><dd><UserIdentity :user="item.operatorIdentity" fallback="未知用户" show-id small /></dd></div>
                        <div>
                          <dt>对象</dt>
                          <dd>
                            <UserIdentity v-if="item.objectIdentity" :user="item.objectIdentity" fallback="未知用户" show-id small />
                            <template v-else>{{ auditObjectName(item) }}</template>
                            · {{ auditLabel(AUDIT_OBJECT_TYPES, item.objectType) }}
                          </dd>
                        </div>
                        <div><dt>时间</dt><dd>{{ formatDateTime(item.createdAt) || '—' }}</dd></div>
                      </dl>
                      <p v-if="auditDetailBusy('operations', item.id)" role="status" class="note"><span class="spinner" />正在读取详情…</p>
                      <table v-else-if="auditDetail[item.id]" class="users audit-diff">
                        <thead><tr><th>字段</th><th>变更前</th><th>变更后</th></tr></thead>
                        <tbody>
                          <tr v-for="row in auditDiff(auditDetail[item.id])" :key="row.field" :class="{ changed: row.before !== row.after }">
                            <td class="mono">{{ row.field }}</td>
                            <td class="mono">{{ auditValue(row.before) }}</td>
                            <td class="mono">{{ auditValue(row.after) }}</td>
                          </tr>
                          <tr v-if="!auditDiff(auditDetail[item.id]).length">
                            <td colspan="3" class="muted">这次操作没有可对照的字段值</td>
                          </tr>
                        </tbody>
                      </table>
                      <p v-else class="note muted">详情尚未取到{{ state.adminAuditDetailError ? '，可再点一次「详情」重试' : '' }}。</p>
                    </div>
                  </td>
                </tr>
              </template>
            </tbody>
          </table>

          <table v-else-if="auditMode === 'taskRuns'" class="users audit-table">
            <thead><tr><th>开始时间</th><th>任务</th><th>状态</th><th>触发者</th><th>耗时</th><th>失败原因</th><th class="acts-col">详情</th></tr></thead>
            <tbody>
              <template v-for="item in auditItems" :key="item.id">
                <tr>
                  <td class="time">{{ formatDateTime(item.startedAt) || '—' }}</td>
                  <td>
                    <span class="name">{{ item.taskName || item.taskId || '—' }}</span>
                    <span class="tag">{{ auditLabel(AUDIT_TASK_TYPES, item.taskType) }}</span>
                  </td>
                  <td :class="{ warnnum: item.status === 'failed' }">{{ auditLabel(AUDIT_RUN_STATUS, item.status) }}</td>
                  <td><UserIdentity :user="item.operatorIdentity" fallback="未知用户" small /></td>
                  <td class="time">{{ formatAuditDuration(item.durationMs) }}</td>
                  <td class="audit-reason" :title="item.reason || ''">{{ item.reason || '—' }}</td>
                  <td class="acts-col">
                    <button
                      type="button" class="ghost-btn"
                      :aria-expanded="auditIsOpen('taskRuns', item.id)"
                      :aria-controls="`audit-detail-taskRuns-${item.id}`"
                      @click="openAuditDetail('taskRuns', item.id)"
                    >{{ auditIsOpen('taskRuns', item.id) ? '收起' : '详情' }}</button>
                  </td>
                </tr>
                <tr v-if="auditIsOpen('taskRuns', item.id)" class="audit-detail-row">
                  <td :id="`audit-detail-taskRuns-${item.id}`" colspan="7">
                    <div class="audit-detail">
                      <p v-if="auditDetailBusy('taskRuns', item.id)" role="status" class="note"><span class="spinner" />正在读取详情…</p>
                      <template v-else-if="auditDetail[item.id]">
                        <dl>
                          <div><dt>记录 ID</dt><dd class="mono">{{ item.id }}</dd></div>
                          <div><dt>任务 ID</dt><dd class="mono">{{ item.taskId || '—' }}</dd></div>
                          <div><dt>运行 ID</dt><dd class="mono">{{ auditDetail[item.id].runId || item.runId || '—' }}</dd></div>
                          <div><dt>任务名称</dt><dd>{{ item.taskName || '—' }} · {{ auditLabel(AUDIT_TASK_TYPES, item.taskType) }}</dd></div>
                          <div><dt>状态</dt><dd>{{ auditLabel(AUDIT_RUN_STATUS, item.status) }}</dd></div>
                          <div>
                            <dt>触发者</dt>
                            <dd>
                              <UserIdentity
                                :user="item.operatorIdentity"
                                fallback="未知用户"
                                :show-id="!['schedule', 'cloud'].includes(item.triggeredBy)"
                                small
                              />
                            </dd>
                          </div>
                          <div><dt>错误码</dt><dd class="mono">{{ auditDetail[item.id].errorCode || '—' }}</dd></div>
                          <div><dt>Trace ID</dt><dd class="mono">{{ auditDetail[item.id].traceId || '—' }}</dd></div>
                          <div><dt>开始</dt><dd>{{ formatDateTime(item.startedAt) || '—' }}</dd></div>
                          <div><dt>结束</dt><dd>{{ formatDateTime(item.finishedAt) || '—' }}</dd></div>
                          <div><dt>耗时</dt><dd>{{ formatAuditDuration(item.durationMs) }}</dd></div>
                        </dl>
                        <p class="audit-reason-full">{{ auditDetail[item.id].reason || item.reason || '无失败原因记录' }}</p>
                      </template>
                      <p v-else class="note muted">详情尚未取到{{ state.adminAuditDetailError ? '，可再点一次「详情」重试' : '' }}。</p>
                    </div>
                  </td>
                </tr>
              </template>
            </tbody>
          </table>

          <!--
            系统配置：ap_audit_event 的一行。没有 before / after，也**没有详情接口** ——
            旧接口一次就把整条记录回来了，展开只是把 metadata / ipAddress / requestId
            这些列表里放不下的字段摊开，不发请求（见 stores/admin.js:openAuditDetail）。
          -->
          <table v-else class="users audit-table">
            <thead><tr><th>时间</th><th>操作者</th><th>操作类型</th><th>对象</th><th>结果</th><th>IP 地址</th><th class="acts-col">详情</th></tr></thead>
            <tbody>
              <template v-for="item in auditItems" :key="item.id">
                <tr>
                  <td class="time">{{ formatDateTime(item.createdAt) || '—' }}</td>
                  <td><UserIdentity :user="item.actorIdentity" fallback="未知用户" small /></td>
                  <td :title="item.action">{{ auditLabel(AUDIT_SETTINGS_ACTIONS, item.action) }}</td>
                  <td class="mono">{{ item.target || '—' }}</td>
                  <td :class="{ warnnum: item.result && item.result !== 'success' }">{{ auditLabel(AUDIT_RESULTS, item.result) }}</td>
                  <td class="mono">{{ item.ipAddress || '—' }}</td>
                  <td class="acts-col">
                    <button
                      type="button" class="ghost-btn"
                      :aria-expanded="auditIsOpen('settings', item.id)"
                      :aria-controls="`audit-detail-settings-${item.id}`"
                      @click="openAuditDetail('settings', item.id)"
                    >{{ auditIsOpen('settings', item.id) ? '收起' : '详情' }}</button>
                  </td>
                </tr>
                <tr v-if="auditIsOpen('settings', item.id)" class="audit-detail-row">
                  <td :id="`audit-detail-settings-${item.id}`" colspan="7">
                    <div class="audit-detail">
                      <dl>
                        <div><dt>记录 ID</dt><dd class="mono">{{ item.id }}</dd></div>
                        <div><dt>操作者</dt><dd><UserIdentity :user="item.actorIdentity" fallback="未知用户" show-id small /></dd></div>
                        <div><dt>操作类型</dt><dd><span class="mono">{{ item.action }}</span> · {{ auditLabel(AUDIT_SETTINGS_ACTIONS, item.action) }}</dd></div>
                        <div><dt>对象</dt><dd class="mono">{{ item.target || '—' }}</dd></div>
                        <div><dt>结果</dt><dd>{{ auditLabel(AUDIT_RESULTS, item.result) }}</dd></div>
                        <div><dt>时间</dt><dd>{{ formatDateTime(item.createdAt) || '—' }}</dd></div>
                        <div><dt>IP 地址</dt><dd class="mono">{{ item.ipAddress || '—' }}</dd></div>
                        <div><dt>Request ID</dt><dd class="mono">{{ item.requestId || '—' }}</dd></div>
                      </dl>
                      <table v-if="auditMetaRows(item).length" class="users audit-diff">
                        <thead><tr><th>字段</th><th>值</th></tr></thead>
                        <tbody>
                          <tr v-for="row in auditMetaRows(item)" :key="row.field">
                            <td class="mono">{{ row.field }}</td>
                            <td class="mono">{{ auditValue(row.value) }}</td>
                          </tr>
                        </tbody>
                      </table>
                      <p v-else class="note muted">这条记录没有附加字段。</p>
                    </div>
                  </td>
                </tr>
              </template>
            </tbody>
          </table>
        </template>
        <p v-else-if="!auditLoading && !auditNoteWarn" class="empty">没有符合条件的记录。</p>

        <!--
          页码而不是游标：这两个接口是页码分页，所以「共 N 条」和「第 x/y 页」都是
          服务端给的数，不是数当前这一页。加载中禁用翻页 —— 连点两下会跳过一页。

          一次都没取到过（`auditLoaded` 为假）时不画它：那时候的 0 与 1/1 是状态初值，
          不是服务端说的话。
        -->
        <div v-if="state.adminAuditLoaded[auditMode]" class="audit-pager">
          <button type="button" class="ghost-btn" :disabled="auditLoading || auditPage <= 1" @click="auditPageJump(-1)">上一页</button>
          <!--
            系统配置那一种没有 total（旧接口是游标分页），所以只说"第 x 页"，
            不编一个"共 N 条" —— 那会是一个下界，而读者会当成精确值。
          -->
          <span v-if="auditMode === 'settings'" class="muted">第 {{ auditPage }} 页</span>
          <span v-else class="muted">第 {{ auditPage }} / {{ auditPages }} 页 · 共 {{ auditTotal }} 条</span>
          <button type="button" class="ghost-btn" :disabled="auditLoading || !auditHasNext" @click="auditPageJump(1)">下一页</button>
        </div>
      </template>
      <ConnectorsPanel v-else-if="state.adminTab === 'connectors'" />
      <DiagnosticsPanel v-else-if="state.adminTab === 'diagnostics'" />
      <SettingsPanel v-else-if="state.adminTab === 'settings'" />
      <template v-else-if="state.adminTab === 'users'">
        <!-- ── 新建 ── -->
        <form v-if="creating" class="create" @submit.prevent="onCreate">
          <div class="create-row">
            <label>
              <span>用户名</span>
              <input v-model="form.username" placeholder="字母、数字、点、下划线、连字符" autocomplete="off" />
            </label>
            <label>
              <span>初始密码</span>
              <input v-model="form.password" type="password" placeholder="至少 8 位" autocomplete="new-password" />
            </label>
            <!--
              邮箱选填。管理员建的账号**一律直接可用**，不用等验证码 ——
              人就在他面前，身份已经确认过了；这一栏留的是"以后联系得上"。
            -->
            <label>
              <span>邮箱<span class="opt">（选填）</span></span>
              <input v-model="form.email" type="email" placeholder="用于联系" autocomplete="off" />
            </label>
            <label>
              <span>昵称<span class="opt">（选填）</span></span>
              <input v-model="form.nickname" maxlength="64" autocomplete="off" />
            </label>
            <label>
              <span>姓名<span class="opt">（选填）</span></span>
              <input v-model="form.fullName" maxlength="100" autocomplete="off" />
            </label>
            <label>
              <span>手机号<span class="opt">（选填）</span></span>
              <input v-model="form.phone" type="tel" placeholder="+8613800138000" autocomplete="off" />
            </label>
            <label class="wide">
              <span>头像地址<span class="opt">（选填）</span></span>
              <input v-model="form.avatarUrl" type="text" inputmode="url" placeholder="https://… 或 /avatars/…" autocomplete="off" />
            </label>
            <label class="narrow">
              <span>角色</span>
              <select v-model="form.role">
                <option value="user">普通用户</option>
                <option value="admin">管理员</option>
              </select>
            </label>
            <label class="narrow">
              <span>分组</span>
              <select v-model="form.groupId">
                <!-- :value="undefined" = 不传这个字段，由服务端落到默认分组 -->
                <option :value="undefined">
                  {{ defaultGroupName ? `默认（${defaultGroupName}）` : '默认（暂无默认分组）' }}
                </option>
                <option value="">不进任何分组</option>
                <option v-for="group in state.adminGroups" :key="group.id" :value="group.id">{{ group.name }}</option>
              </select>
            </label>
          </div>
          <div class="create-foot">
            <!--
              这句必须写在建号的地方，而不是等出了事再解释：初始密码是**管理员设的**，
              他知道它是什么，直到对方改掉为止。
            -->
            <p class="hint">
              初始密码由你设定，请通过可靠渠道告诉对方，并让他登录后在「我的账号」里自行修改。
            </p>
            <button type="button" class="ghost-btn" @click="creating = false">取消</button>
            <button type="submit" class="primary-btn" :disabled="state.adminBusy">创建</button>
          </div>
        </form>

        <!--
          `!state.booted` 也算加载中：直接刷新 /admin 时，这一页在第一帧就画出来了
          （见 stores/app.js:initRoute），而请求要等 boot 那一串排完才发得出去。
          不算的话，中间那段会显示成"一个账号都没有"—— 一个纯粹由时序造成的假象。
        -->
        <div v-if="(state.adminLoading || !state.booted) && !state.adminUsers.length" class="empty">
          <span class="spinner" />正在加载…
        </div>

        <table v-else-if="shown.length" class="users accounts">
          <thead>
            <tr>
              <th>用户</th>
              <th>姓名</th>
              <th>联系方式</th>
              <th>外部 ID</th>
              <th>角色</th>
              <th>分组</th>
              <th>状态</th>
              <th>创建时间</th>
              <th class="acts-col">操作</th>
            </tr>
          </thead>
          <tbody>
            <template v-for="user in shown" :key="user.username">
              <tr :class="{ off: user.disabled }">
                <td class="name">
                  <UserIdentity :user="user" fallback="未命名用户" show-id />
                  <span v-if="isMe(user)" class="tag me">这是你</span>
                </td>
                <td>{{ user.fullName || '—' }}</td>
                <td class="contact">
                  <span v-if="user.email">{{ user.email }}</span>
                  <span v-if="user.phone">{{ user.phone }}</span>
                  <span v-if="!user.email && !user.phone" class="muted">—</span>
                </td>
                <!--
                  外部用户 ID：OIDC 登录时按 auth.oidc.id_claim 从 id_token 取的（默认 sub），
                  只给管理员按 IdP 那边的 id 反查账号用。**不是** username 的副本，
                  也不是绑定状态 oidcBinding.sub；非 OIDC 账号没有这个值，留空显示 —。
                -->
                <td class="mono muted">{{ user.oidcId || '—' }}</td>
                <td>
                  <span v-if="user.role === 'admin'" class="tag admin">管理员</span>
                  <span v-else class="muted">普通用户</span>
                </td>
                <!--
                  分组直接在行里改，不用进另一个页面。
                  它是这一列**唯一**的动作，而且是可逆的（改错了再改回来，
                  代价只是那个人的可选模型变了一次），所以不值得一次确认对话框。
                -->
                <td>
                  <select
                    class="row-select"
                    :value="user.groupId"
                    :disabled="state.adminBusy"
                    @change="setUserGroup(user, $event.target.value)"
                  >
                    <option value="">无分组</option>
                    <option v-for="group in state.adminGroups" :key="group.id" :value="group.id">
                      {{ group.name }}
                    </option>
                    <!-- 指着一个已删除的分组时，别让 select 显示成空 -->
                    <option v-if="user.groupId && !groupName(user.groupId)" :value="user.groupId">
                      {{ groupLabel(user.groupId) }}
                    </option>
                  </select>
                </td>
                <td>
                  <span v-if="user.disabled" class="tag off-tag">已禁用</span>
                  <!--
                    未激活 = 自助注册了但还没填验证码。要单独标出来：
                    否则管理员看到的是一个"正常"的账号，而那个人根本登不进去，
                    来问的时候两边都说不清是怎么回事。
                  -->
                  <span v-else-if="!user.activated" class="tag off-tag">未激活</span>
                  <span v-else class="muted">正常</span>
                </td>
                <td class="muted time">{{ user.createdAt ? formatDateTime(user.createdAt) : '—' }}</td>
                <td class="acts">
                  <button
                    type="button"
                    class="ghost-btn"
                    :disabled="state.adminBusy"
                    @click="startProfileEdit(user)"
                  >编辑资料</button>
                  <button
                    type="button"
                    class="ghost-btn"
                    :disabled="state.adminBusy"
                    @click="startReset(user)"
                  >重置密码</button>
                  <button
                    type="button"
                    class="ghost-btn"
                    :disabled="state.adminBusy || isMe(user) || isLastAdmin(user)"
                    :title="isMe(user) ? '不能改自己的角色' : isLastAdmin(user) ? '这是最后一个管理员，降级之后就没人能改回来了' : ''"
                    @click="onToggleRole(user)"
                  >{{ user.role === 'admin' ? '取消管理员' : '设为管理员' }}</button>
                  <button
                    type="button"
                    class="ghost-btn"
                    :class="{ danger: !user.disabled }"
                    :disabled="state.adminBusy || (isMe(user) && !user.disabled) || (isLastAdmin(user) && !user.disabled)"
                    :title="isMe(user) ? '不能禁用自己 —— 那样就再没人能把它打开了' : isLastAdmin(user) ? '这是最后一个管理员' : ''"
                    @click="onToggleDisabled(user)"
                  >{{ user.disabled ? '启用' : '禁用' }}</button>
                </td>
              </tr>
              <tr v-if="editingProfile === user.username" class="reset-row">
                <td colspan="9">
                  <form class="profile-edit" @submit.prevent="onSaveProfile(user)">
                    <label>
                      <span>昵称</span>
                      <input v-model="profileForm.nickname" maxlength="64" />
                    </label>
                    <label>
                      <span>姓名</span>
                      <input v-model="profileForm.fullName" maxlength="100" />
                    </label>
                    <label>
                      <span>邮箱</span>
                      <input v-model="profileForm.email" type="email" />
                    </label>
                    <label>
                      <span>手机号</span>
                      <input v-model="profileForm.phone" type="tel" placeholder="+8613800138000" />
                    </label>
                    <label class="wide">
                      <span>头像地址</span>
                      <input v-model="profileForm.avatarUrl" type="text" inputmode="url" placeholder="https://… 或 /avatars/…" />
                    </label>
                    <div class="profile-actions">
                      <button type="submit" class="primary-btn" :disabled="state.adminBusy">保存资料</button>
                      <button type="button" class="ghost-btn" @click="editingProfile = ''">取消</button>
                    </div>
                  </form>
                </td>
              </tr>
              <tr v-if="resetting === user.username" class="reset-row">
                <td colspan="9">
                  <form class="reset" @submit.prevent="onReset(user)">
                    <span class="reset-label">给 <strong><UserIdentity :user="user" fallback="未知用户" small /></strong> 设一个新密码：</span>
                    <input
                      v-model="newPassword"
                      type="password"
                      placeholder="至少 8 位"
                      autocomplete="new-password"
                    />
                    <button type="submit" class="primary-btn" :disabled="state.adminBusy || !newPassword">确定</button>
                    <button type="button" class="ghost-btn" @click="resetting = ''">取消</button>
                  </form>
                </td>
              </tr>
            </template>
          </tbody>
        </table>

        <p v-else class="empty">
          {{ state.adminSearch.trim() ? '没有匹配的账号。' : '还没有账号。' }}
        </p>

        <!--
          翻页入口。`hasMore` 由服务端说了算，不靠"这一页装满了没"猜 ——
          那种猜法在"最后一页恰好装满"时会多画一个点了没反应的按钮。
        -->
        <button
          v-if="state.adminUsersHasMore"
          type="button"
          class="load-more"
          :disabled="state.adminUsersLoadingMore"
          @click="loadMoreUsers"
        >
          {{ state.adminUsersLoadingMore ? '加载中…' : '加载更多账号' }}
        </button>

        <!--
          ── 本部署 ──
          管理员最常问的下一个问题是"这台跑的是什么配置"。这些值全部来自 /healthz
          （首屏已经取过），不需要任何新的接口，也不含任何用户数据。
        -->
        <section v-if="state.health" class="deploy">
          <h2>本部署</h2>
          <dl>
            <div><dt>存储</dt><dd>{{ state.health.storage || '—' }}</dd></div>
            <div><dt>身份</dt><dd>{{ state.health.authMode }}</dd></div>
            <div><dt>模型</dt><dd>{{ state.health.llmMode }}</dd></div>
            <div><dt>沙盒</dt><dd>{{ state.health.sandbox }}</dd></div>
            <div><dt>自助注册</dt><dd>{{ state.features.register ? '开' : '关' }}</dd></div>
            <div><dt>作品分享</dt><dd>{{ state.features.artifactShare ? (state.features.artifactMarket ? '开（含市场）' : '开') : '关' }}</dd></div>
            <div><dt>定时任务</dt><dd>{{ state.features.cron ? (state.features.cronScheduler ? '开（本副本调度）' : '开（本副本不调度）') : '关' }}</dd></div>
            <div><dt>并发上限</dt><dd>{{ state.health.budget ?? '—' }}</dd></div>
          </dl>
        </section>
      </template>

      <!-- ══════════ 模型 ══════════ -->
      <template v-else-if="state.adminTab === 'models'">
        <!--
          ── 这份清单现在生不生效 ──
          一个配得完全正确的模型，在 LLM_MODE≠db 的部署上是**一点作用都没有**的，
          而界面上看不出任何区别。这条提示是唯一能防住"配完了以为好了"的东西，
          所以它排在最上面，而不是折在某个说明文字里。
        -->
        <p v-if="!state.adminModelsMeta.effective" class="note warn">
          本部署当前的模型来源是 <strong>LLM_MODE={{ state.adminModelsMeta.llmMode || '未知' }}</strong>，
          这里配置的模型<strong>不会生效</strong>。改成 <code>LLM_MODE=db</code> 并重启后，
          用户能用的就是下面这份清单。现在可以先把模型配好，再切换 —— 顺序反过来会有一段
          「所有人都没有模型可用」的空窗。
        </p>
        <p v-else-if="!state.adminModelsMeta.encrypted" class="note">
          模型的 API Key 以<strong>明文</strong>存在数据库里，挡住它的只有数据库的访问控制。
          配置 <code>LLM_CONFIG_SECRET</code> 后新保存的 Key 会加密入库（AES-256-GCM）；
          换掉或丢掉这个密钥，已加密的 Key 就解不开了。
        </p>

        <!-- ── 新建 / 编辑（同一个表单，只有提交去处不同）── -->
        <form v-if="state.adminModelEditing === 'new'" class="create" @submit.prevent="onSubmitModel">
          <div class="create-row">
            <label>
              <span>名称</span>
              <input v-model="modelForm.name" placeholder="给人看的名字，如「生产 Claude」" autocomplete="off" />
            </label>
            <label>
              <span>模型 ID</span>
              <input v-model="modelForm.model" placeholder="发给上游的那个名字，如 claude-sonnet-5" autocomplete="off" />
            </label>
          </div>
          <div class="create-row">
            <label class="wide">
              <span>接口地址</span>
              <input
                v-model="modelForm.baseUrl"
                placeholder="OpenAI 兼容端点，如 https://api.example.com/v1（不要带 /chat/completions）"
                autocomplete="off"
              />
            </label>
            <label>
              <span>API Key</span>
              <input v-model="modelForm.key" type="password" placeholder="留空表示这个端点不需要 Key" autocomplete="new-password" />
            </label>
          </div>
          <div class="create-row">
            <label class="narrow">
              <span>上下文长度</span>
              <input v-model="modelForm.contextWindow" type="number" min="1024" />
            </label>
            <label class="narrow">
              <span>单次输出上限</span>
              <input v-model="modelForm.maxTokens" type="number" min="0" placeholder="0 = 不发这个字段" />
            </label>
            <label class="narrow">
              <span>上限字段名</span>
              <select v-model="modelForm.maxTokensField">
                <option value="">自动探测</option>
                <option value="max_tokens">max_tokens</option>
                <option value="max_completion_tokens">max_completion_tokens</option>
              </select>
            </label>
            <label class="narrow">
              <span>排序</span>
              <input v-model="modelForm.sort" type="number" />
            </label>
          </div>
          <div class="create-row">
            <label class="narrow">
              <span>输入单价</span>
              <input v-model="modelForm.priceInput" type="number" min="0" step="any" placeholder="留空 = 不定价" />
            </label>
            <label class="narrow">
              <span>输出单价</span>
              <input v-model="modelForm.priceOutput" type="number" min="0" step="any" placeholder="留空 = 不定价" />
            </label>
            <label class="narrow">
              <span>缓存读入单价</span>
              <input v-model="modelForm.priceCacheRead" type="number" min="0" step="any" placeholder="留空 = 按 0 计" />
            </label>
            <p class="hint price-hint">
              单价单位是<b>每百万 token</b>（{{ modelCurrency }}）—— 上游价目表怎么报的就怎么填，不要换算成每 token。
              三项<b>全部留空 = 这条模型不定价</b>，它的用量在用量页上显示为「未定价」，不会被当 0 算进金额。
            </p>
          </div>
          <div class="create-row switches">
            <label class="switch"><input v-model="modelForm.image" type="checkbox" /><span>支持读图</span></label>
            <label class="switch"><input v-model="modelForm.reasoning" type="checkbox" /><span>思维链模型</span></label>
            <label class="switch"><input v-model="modelForm.enabled" type="checkbox" /><span>启用</span></label>
          </div>
          <!--
            ── 可用范围 ──
            一个都不勾 = 所有分组可用。这个默认值是有取舍的：管理员配第一个模型时
            多半还没建任何分组，如果"不勾 = 谁也用不了"，他配完之后打开对话框会
            发现一个模型都没有，而界面上完全看不出问题在哪。
          -->
          <div class="scope">
            <span class="scope-label">可用分组</span>
            <div class="scope-list">
              <label v-for="group in state.adminGroups" :key="group.id" class="switch">
                <input
                  type="checkbox"
                  :checked="modelForm.groups.includes(group.id)"
                  @change="toggleModelGroup(group.id)"
                />
                <span>{{ group.name }}</span>
              </label>
              <span v-if="!state.adminGroups.length" class="hint">
                还没有任何分组。不建分组也能用 —— 那样所有人都能用所有启用的模型。
              </span>
            </div>
            <p class="hint">一个都不勾 = 所有分组（含没有分组的人）都能用。</p>
          </div>
          <div class="create-foot">
            <p class="hint">保存后<strong>立刻生效</strong>，不需要重启。</p>
            <button type="button" class="ghost-btn" @click="state.adminModelEditing = ''">取消</button>
            <button type="submit" class="primary-btn" :disabled="state.adminBusy">添加</button>
          </div>
        </form>

        <!-- `!state.booted` 的理由同账号页 -->
        <div v-if="(state.adminModelsLoading || !state.booted) && !state.adminModels.length" class="empty">
          <span class="spinner" />正在加载…
        </div>

        <table v-else-if="shownModels.length" class="users models">
          <thead>
            <tr>
              <th>名称</th>
              <th>模型 ID</th>
              <th>接口地址</th>
              <th>Key</th>
              <th>单价</th>
              <th>可用分组</th>
              <th>状态</th>
              <th class="acts-col">操作</th>
            </tr>
          </thead>
          <tbody>
            <template v-for="model in shownModels" :key="model.id">
              <tr :class="{ off: !model.enabled }">
                <td class="name">
                  <AppIcon name="sparkle" :size="13" filled />{{ model.name }}
                  <span v-if="model.reasoning" class="tag">思维链</span>
                  <span v-if="model.input.includes('image')" class="tag">读图</span>
                </td>
                <td class="mono">{{ model.model }}</td>
                <td class="muted mono url">{{ model.baseUrl }}</td>
                <td>
                  <!--
                    只显示掩码。管理员在这一列要回答的问题只有"配没配、是不是我以为
                    的那一把"，前四位加后四位足够 —— 而完整的 Key 一旦渲染出来，
                    就会进浏览器缓存、进截图、进录屏。
                  -->
                  <span v-if="model.keyBroken" class="tag off-tag" title="LLM_CONFIG_SECRET 与写入时不一致，或这条记录被改过">
                    解不开
                  </span>
                  <span v-else-if="model.hasKey" class="mono muted">{{ model.keyMask }}</span>
                  <span v-else class="muted">—</span>
                </td>
                <!--
                  单价一列。没定价的写「未定价」而不是留空 —— 留空看起来像
                  "这一列还没做"，而这恰恰是管理员需要去补的那个动作。
                  只填了一部分（缺缓存读入价）时标出来：那一档会按 0 计，成本偏小。
                -->
                <td class="mono price-cell">
                  <template v-if="model.priced">
                    {{ priceText(model) }}
                    <span v-if="!model.priceComplete" class="tag off-tag" title="没填的那一档按 0 计，算出来的成本偏小">缺一档</span>
                  </template>
                  <span v-else class="muted">未定价</span>
                </td>
                <td class="muted">{{ modelScope(model) }}</td>
                <td>
                  <span v-if="model.enabled" class="muted">已启用</span>
                  <span v-else class="tag off-tag">已停用</span>
                </td>
                <td class="acts">
                  <button type="button" class="ghost-btn" :disabled="state.adminBusy" @click="startEditModel(model)">
                    {{ state.adminModelEditing === model.id ? '收起' : '编辑' }}
                  </button>
                  <button
                    type="button"
                    class="ghost-btn"
                    :disabled="state.adminBusy"
                    @click="setModelEnabled(model.id, !model.enabled)"
                  >{{ model.enabled ? '停用' : '启用' }}</button>
                  <button
                    type="button"
                    class="ghost-btn danger"
                    :disabled="state.adminBusy"
                    @click="onDeleteModel(model)"
                  >删除</button>
                </td>
              </tr>

              <!-- 就地展开编辑：上一行就是它的名字，不会出现"弹框弹出来忘了点的是谁" -->
              <tr v-if="state.adminModelEditing === model.id" class="reset-row">
                <td colspan="8">
                  <form class="create" @submit.prevent="onSubmitModel">
                    <div class="create-row">
                      <label><span>名称</span><input v-model="modelForm.name" autocomplete="off" /></label>
                      <label><span>模型 ID</span><input v-model="modelForm.model" autocomplete="off" /></label>
                    </div>
                    <div class="create-row">
                      <label class="wide"><span>接口地址</span><input v-model="modelForm.baseUrl" autocomplete="off" /></label>
                      <label>
                        <span>API Key</span>
                        <input
                          v-model="modelForm.key"
                          type="password"
                          :placeholder="model.hasKey ? `留空 = 不改（当前 ${model.keyMask}）` : '留空 = 不配 Key'"
                          autocomplete="new-password"
                        />
                      </label>
                    </div>
                    <div class="create-row">
                      <label class="narrow"><span>上下文长度</span><input v-model="modelForm.contextWindow" type="number" min="1024" /></label>
                      <label class="narrow"><span>单次输出上限</span><input v-model="modelForm.maxTokens" type="number" min="0" /></label>
                      <label class="narrow">
                        <span>上限字段名</span>
                        <select v-model="modelForm.maxTokensField">
                          <option value="">自动探测</option>
                          <option value="max_tokens">max_tokens</option>
                          <option value="max_completion_tokens">max_completion_tokens</option>
                        </select>
                      </label>
                      <label class="narrow"><span>排序</span><input v-model="modelForm.sort" type="number" /></label>
                    </div>
                    <div class="create-row">
                      <label class="narrow">
                        <span>输入单价</span>
                        <input v-model="modelForm.priceInput" type="number" min="0" step="any" placeholder="留空 = 不定价" />
                      </label>
                      <label class="narrow">
                        <span>输出单价</span>
                        <input v-model="modelForm.priceOutput" type="number" min="0" step="any" placeholder="留空 = 不定价" />
                      </label>
                      <label class="narrow">
                        <span>缓存读入单价</span>
                        <input v-model="modelForm.priceCacheRead" type="number" min="0" step="any" placeholder="留空 = 按 0 计" />
                      </label>
                      <p class="hint price-hint">
                        每百万 token（{{ modelCurrency }}）。三项全空 = 不定价，用量页显示「未定价」而不是 0。
                      </p>
                    </div>
                    <div class="create-row switches">
                      <label class="switch"><input v-model="modelForm.image" type="checkbox" /><span>支持读图</span></label>
                      <label class="switch"><input v-model="modelForm.reasoning" type="checkbox" /><span>思维链模型</span></label>
                      <label class="switch"><input v-model="modelForm.enabled" type="checkbox" /><span>启用</span></label>
                    </div>
                    <div class="scope">
                      <span class="scope-label">可用分组</span>
                      <div class="scope-list">
                        <label v-for="group in state.adminGroups" :key="group.id" class="switch">
                          <input
                            type="checkbox"
                            :checked="modelForm.groups.includes(group.id)"
                            @change="toggleModelGroup(group.id)"
                          />
                          <span>{{ group.name }}</span>
                        </label>
                        <span v-if="!state.adminGroups.length" class="hint">还没有任何分组。</span>
                      </div>
                      <p class="hint">一个都不勾 = 所有分组（含没有分组的人）都能用。</p>
                    </div>
                    <div class="create-foot">
                      <p class="hint">保存后立刻生效。</p>
                      <button type="button" class="ghost-btn" @click="state.adminModelEditing = ''">取消</button>
                      <button type="submit" class="primary-btn" :disabled="state.adminBusy">保存</button>
                    </div>
                  </form>
                </td>
              </tr>
            </template>
          </tbody>
        </table>

        <p v-else class="empty">
          {{ state.adminSearch.trim() ? '没有匹配的模型。'
            : '还没有配置任何模型。点右上角「添加模型」，填上 OpenAI 兼容端点的地址与 Key 即可。' }}
        </p>

        <button
          v-if="state.adminModelsHasMore"
          type="button"
          class="load-more"
          :disabled="state.adminModelsLoadingMore"
          @click="loadMoreModels"
        >
          {{ state.adminModelsLoadingMore ? '加载中…' : '加载更多模型' }}
        </button>

        <!--
          排序不是装饰：**列表里的第一个就是用户没有指定模型时用的那个**。
          这句话必须写在页面上，否则"默认模型是哪个"只能靠试。
        -->
        <p v-if="state.adminModels.length" class="hint">
          排序值小的排在前面。<strong>启用的第一个就是默认模型</strong> ——
          用户在对话框里不选模型时用的就是它。
        </p>
      </template>

      <!-- ══════════ 分组 ══════════ -->
      <template v-else-if="state.adminTab === 'groups'">
        <!--
          这两句要写在页面上，不能只写在代码注释里 —— 它们是管理员**填之前**
          就必须知道的事，填完再从别处发现"原来是每人一份"就晚了。
        -->
        <div class="note group-guide">
          <ul>
            <li>
              <strong>分组只决定模型范围与额度</strong>，不改变管理员角色，也不是账号隔离边界；
              无分组使用不限范围的模型，且不受额度限制。
            </li>
            <li>
              <strong>额度按人计算</strong>：填 100 万表示组里每人各有 100 万，不是全组共用；
              口径为输入 + 输出（不含缓存读入），与「用量」页那张表一致。总额度永不重置；
              每日额度按 {{ state.adminQuotaTimezone || 'Asia/Shanghai' }} 的零点归零。留空或 0 表示不限。
            </li>
          </ul>
        </div>

        <form v-if="state.adminGroupEditing === 'new'" class="create" @submit.prevent="onSubmitGroup">
          <div class="create-row">
            <label>
              <span>分组名</span>
              <input v-model="groupForm.name" placeholder="如「研发」「试用」" autocomplete="off" />
            </label>
            <label class="wide">
              <span>说明（可选）</span>
              <input v-model="groupForm.description" placeholder="这个分组是给谁的、为什么这么分" autocomplete="off" />
            </label>
          </div>
          <div class="create-row">
            <label>
              <span>总额度（tokens）</span>
              <input v-model="groupForm.tokenQuota" type="number" min="0" step="10000" placeholder="留空 = 不限" />
            </label>
            <label>
              <span>每日额度（tokens）</span>
              <input v-model="groupForm.dailyTokenQuota" type="number" min="0" step="10000" placeholder="留空 = 不限" />
            </label>
          </div>
          <div class="create-row switches">
            <label class="switch">
              <input v-model="groupForm.isDefault" type="checkbox" />
              <span>设为默认分组（新建的账号自动进这里）</span>
            </label>
          </div>
          <div class="create-foot">
            <p class="hint">最多只有一个默认分组：设了新的，旧的会自动取消。</p>
            <button type="button" class="ghost-btn" @click="state.adminGroupEditing = ''">取消</button>
            <button type="submit" class="primary-btn" :disabled="state.adminBusy">新建</button>
          </div>
        </form>

        <div v-if="(state.adminGroupsLoading || !state.booted) && !state.adminGroups.length" class="empty">
          <span class="spinner" />正在加载…
        </div>

        <table v-else-if="state.adminGroups.length" class="users groups">
          <thead>
            <tr>
              <th>分组</th>
              <th>说明</th>
              <th class="num">人数</th>
              <th class="num">可用模型</th>
              <th class="num">总额度</th>
              <th class="num">每日额度</th>
              <th class="acts-col">操作</th>
            </tr>
          </thead>
          <tbody>
            <template v-for="group in state.adminGroups" :key="group.id">
              <tr>
                <td class="name">
                  <AppIcon name="user" :size="13" />{{ group.name }}
                  <span v-if="group.isDefault" class="tag admin">默认</span>
                </td>
                <td class="muted">{{ group.description || '—' }}</td>
                <td class="num">{{ group.userCount }}</td>
                <!--
                  这一格回答的是"这个组的人现在有没有模型可用"。0 要显眼：
                  那个组里的人打开对话框会是空的，而他们不会知道为什么。
                -->
                <td class="num" :class="{ warnnum: !group.modelCount }">{{ group.modelCount }}</td>
                <!--
                  「不限」写成灰字而不是 0 或空白：0 在这一列上会被读成"一点都不给"，
                  而空白看起来像是这一格没加载出来。
                -->
                <td class="num" :class="{ muted: !group.tokenQuota }">
                  {{ group.tokenQuota ? formatTokens(group.tokenQuota) : '不限' }}
                </td>
                <td class="num" :class="{ muted: !group.dailyTokenQuota }">
                  {{ group.dailyTokenQuota ? formatTokens(group.dailyTokenQuota) : '不限' }}
                </td>
                <td class="acts">
                  <button type="button" class="ghost-btn" :disabled="state.adminBusy" @click="startEditGroup(group)">
                    {{ state.adminGroupEditing === group.id ? '收起' : '编辑' }}
                  </button>
                  <button
                    type="button"
                    class="ghost-btn"
                    :disabled="state.adminBusy || group.isDefault"
                    :title="group.isDefault ? '默认分组不能直接设回非默认：把别的分组设为默认即可' : ''"
                    @click="updateGroup(group.id, { isDefault: true })"
                  >设为默认</button>
                  <button type="button" class="ghost-btn danger" :disabled="state.adminBusy" @click="onDeleteGroup(group)">
                    删除
                  </button>
                </td>
              </tr>
              <tr v-if="state.adminGroupEditing === group.id" class="reset-row">
                <td colspan="7">
                  <form class="create" @submit.prevent="onSubmitGroup">
                    <div class="create-row">
                      <label><span>分组名</span><input v-model="groupForm.name" autocomplete="off" /></label>
                      <label class="wide"><span>说明</span><input v-model="groupForm.description" autocomplete="off" /></label>
                    </div>
                    <div class="create-row">
                      <label>
                        <span>总额度（tokens）</span>
                        <input v-model="groupForm.tokenQuota" type="number" min="0" step="10000" placeholder="留空 = 不限" />
                      </label>
                      <label>
                        <span>每日额度（tokens）</span>
                        <input v-model="groupForm.dailyTokenQuota" type="number" min="0" step="10000" placeholder="留空 = 不限" />
                      </label>
                    </div>
                    <div class="create-foot">
                      <!--
                        调高额度对已经被拦住的人是**立刻生效**的：闸门每一轮都重新查一次，
                        没有任何缓存。这句话要写在这里 —— 否则管理员改完会去猜"要不要让他重新登录"。
                      -->
                      <p class="hint">改名不影响成员：模型和账号存的是分组 id，不是名字。改额度下一轮对话就生效。</p>
                      <button type="button" class="ghost-btn" @click="state.adminGroupEditing = ''">取消</button>
                      <button type="submit" class="primary-btn" :disabled="state.adminBusy">保存</button>
                    </div>
                  </form>
                </td>
              </tr>
            </template>
            <!--
              无分组的人也占一行。不列的话，各分组人数加起来对不上账号总数，
              而那个差额没有任何地方解释得了。
            -->
            <tr v-if="state.adminUngrouped" class="ungrouped">
              <td class="name muted"><AppIcon name="user" :size="13" />无分组</td>
              <td class="muted">只能用那些不限可用范围的模型</td>
              <td class="num">{{ state.adminUngrouped }}</td>
              <td class="num">{{ state.adminModels.filter((m) => m.enabled && !m.groups.length).length }}</td>
              <!-- 无分组 = 没有额度可言。额度挂在分组上，没有分组就没有那两个数 -->
              <td class="num muted">不限</td>
              <td class="num muted">不限</td>
              <td />
            </tr>
          </tbody>
        </table>

        <p v-else class="empty">
          还没有分组。不建分组也能用 —— 那样所有人都能用所有启用的模型。
          要区别对待时（比如只给一部分人开贵的模型），在这里建一个。
        </p>

        <button
          v-if="state.adminGroupsHasMore"
          type="button"
          class="load-more"
          :disabled="state.adminGroupsLoadingMore"
          @click="loadMoreGroups"
        >
          {{ state.adminGroupsLoadingMore ? '加载中…' : '加载更多分组' }}
        </button>
      </template>

      <!-- ══════════ 界面菜单 ══════════ -->
      <template v-else-if="state.adminTab === 'menu'">
        <!--
          这一页改的是**左下角那几行入口**，改完立刻对所有人生效（包括管理员自己）。

          清单不能在这里增删 —— 每一项都对应界面里一段真东西（点下去去哪一页），
          所以可配的只有“显不显示”和“排第几”（理由见 src/menu/store.js）。
        -->
        <p class="hint menu-note">
          这些开关只管<b>画不画那个入口</b>，不管权限：藏起来不等于拦得住，
          管理接口依旧每次都查角色。另外，本部署没启用的功能（比如没开长期记忆）
          在这里也能看见，但它对谁都不显示 —— 标在下面那一行里。
        </p>

        <div v-if="state.adminMenuLoading && !state.adminMenu.length" class="empty">
          <span class="spinner" />正在读取…
        </div>

        <ol v-else class="menu-list">
          <li v-for="item in state.adminMenu" :key="item.id" class="menu-item" :class="{ off: !item.enabled }">
            <!--
              上移 / 下移。两头各自变灰，省得点了一个必然无效的东西。
              判定走 moveTargetIndex：落点必须是**侧栏上真看得见的那一项** ——
              本部署没有的功能、以及被关掉的项都不在侧栏里，跟它们换位在界面上
              等于没动，而"点了没反应"会被当成按钮坏了。
            -->
            <div class="menu-order">
              <button
                type="button"
                class="icon-btn"
                title="上移"
                :disabled="state.adminBusy || moveTargetIndex(state.adminMenu, item.id, -1) < 0"
                @click="moveMenuItem(item, -1)"
              >
                <AppIcon name="arrow-up" :size="13" />
              </button>
              <button
                type="button"
                class="icon-btn"
                title="下移"
                :disabled="state.adminBusy || moveTargetIndex(state.adminMenu, item.id, 1) < 0"
                @click="moveMenuItem(item, 1)"
              >
                <AppIcon name="arrow-down" :size="13" />
              </button>
            </div>

            <span class="menu-label"><MenuIcon :item-id="item.id" :icon="item.icon" :size="15" />{{ item.label }}</span>

            <span class="menu-hint">
              {{ item.hint }}
              <!--
                本部署没启用 / 只有管理员能看：开关仍然画出来但置灰。
                藏掉它的话，管理员会以为这一项被自己删了，
                然后去找一个根本不存在的“添加菜单项”。
              -->
              <span v-if="!item.available" class="menu-unavailable">
                {{ item.unavailableReason }}（开关不生效）
              </span>
            </span>

            <label
              class="switch"
              :title="item.canHide ? '' : '这一项不能隐藏 —— 它是回到这个配置页的入口'"
            >
              <input
                type="checkbox"
                :checked="item.enabled"
                :disabled="state.adminBusy || !item.available || !item.canHide"
                @change="setMenuVisible(item, $event.target.checked)"
              />
              <span>{{ item.enabled ? '显示' : '隐藏' }}</span>
            </label>
          </li>
        </ol>

        <div class="menu-foot">
          <p class="hint">顺序就是侧栏里的顺序。改完立刻生效（刷新页面也一样）。</p>
          <button type="button" class="ghost-btn" :disabled="state.adminBusy" @click="resetMenu">
            恢复默认
          </button>
        </div>
      </template>

      <!-- ══════════ Token 用量 ══════════ -->
      <template v-else>
        <div v-if="(state.adminUsageLoading || !state.booted) && !state.adminUsage" class="empty">
          <span class="spinner" />正在统计…
        </div>

        <!--
          这个部署没在记账（没接结构化存储时）。说清楚"从什么时候起才有数"很重要 ——
          否则升级上来的部署会显示一张几乎全 0 的表，看起来像是没人在用。
        -->
        <p v-else-if="!state.adminUsage?.enabled" class="empty">
          本部署没有开启用量台账，看不到 token 用量。
        </p>

        <template v-else>
          <!--
            四个数：总量在最前面（它是这一页的答案），输入/输出/缓存读入在后面。
            缓存读入单列而不是并进总量：它是另一档计价（便宜一个数量级），
            加进去会让"总用量"既不等于花的钱、也不等于模型看的字数。
          -->
          <dl class="tiles">
            <div class="tile lead">
              <dt>总 token</dt>
              <dd>{{ formatTokens(state.adminUsage.total.tokens) }}</dd>
            </div>
            <div class="tile"><dt>输入</dt><dd>{{ formatTokens(state.adminUsage.total.input) }}</dd></div>
            <div class="tile"><dt>输出</dt><dd>{{ formatTokens(state.adminUsage.total.output) }}</dd></div>
            <div class="tile">
              <dt>缓存读入</dt>
              <dd>{{ formatTokens(state.adminUsage.total.cacheRead) }}</dd>
            </div>
            <div class="tile"><dt>run 次数</dt><dd>{{ formatTokens(state.adminUsage.total.runs) }}</dd></div>
            <!-- 用到了几个模型：多模型切换开起来之后，这个数本身就是一条信息 -->
            <div v-if="modelCount" class="tile"><dt>模型</dt><dd>{{ modelCount }}</dd></div>
            <!--
              金额只在真有模型定了价时才出现（见 pricing 那个 computed）。
              `partial` 时标一个"≥"：那个数是**已定价部分**的合计，比真实花费小。
            -->
            <div v-if="priced" class="tile money" :class="{ partial: pricing.partial }">
              <dt>{{ currency }} 成本{{ pricing.partial ? '（不完整）' : '' }}</dt>
              <dd>{{ pricing.partial ? '≥ ' : '' }}{{ formatMoney(pricing.cost) }}</dd>
            </div>
          </dl>

          <!--
            未定价的模型必须点名，不能只标一个"不完整"。
            管理员要做的动作是"去模型页给这几条填上价"，而那需要知道是哪几条。
          -->
          <p v-if="priced && pricing.partial" class="hint warn-note">
            有模型还没定价，上面的金额只算了已定价的那部分（<b>偏小</b>）：
            {{ pricing.unpricedModels.map(label).join('、') }}。
            到「模型」页把单价填上，或者确认它们确实免费 —— 填 0 与留空是两回事。
          </p>

          <p class="hint range-note">
            {{ state.adminUsage.since ? `统计自 ${formatDateTime(state.adminUsage.since)}` : '统计全部历史' }}
            · 只统计跑成功且真的花了 token 的 run，失败的那些不在其中
            · 每一行都按模型分开记账（模型单价差一个数量级，不分开就是笔糊涂账）
          </p>

          <table v-if="usageRows.length" class="users usage">
            <thead>
              <tr>
                <th>{{ byModel ? '模型' : '用户' }}</th>
                <th class="dim-col">{{ byModel ? '使用者' : '模型' }}</th>
                <th class="num">合计</th>
                <th v-if="priced" class="num">成本（{{ currency }}）</th>
                <th class="num">输入</th>
                <th class="num">输出</th>
                <th class="num">缓存读入</th>
                <th class="num">run</th>
                <th>最近一次</th>
              </tr>
            </thead>
            <tbody>
              <template v-for="row in usageRows" :key="rowKey(row)">
                <!--
                  整行可点：点开是这一行的按天曲线 + 另一维的完整拆分。
                  一行 0 的也能点（点开是一句"这段时间没有用量"），不特殊处理 ——
                  "点了没反应"比"点开是空的"更让人怀疑是不是坏了。
                -->
                <tr
                  class="clickable"
                  :class="{ off: row.disabled, on: state.adminUsageOpen === rowKey(row) }"
                  @click="openUsageRow(rowKey(row))"
                >
                  <td class="name">
                    <!-- sparkle 是这个界面里代表"模型/助手"的那个记号（见 AssistantMessage） -->
                    <template v-if="byModel">
                      <AppIcon name="sparkle" :size="13" filled />
                      <span class="row-name" :title="rowKey(row)">{{ label(rowKey(row)) }}</span>
                    </template>
                    <UserIdentity v-else :user="row.identity" fallback="未知用户" show-id small />
                    <span v-if="!byModel && row.role === 'admin'" class="tag admin">管理员</span>
                    <span v-if="row.disabled" class="tag off-tag">已禁用</span>
                    <!-- 账号已经不在了，但它的账还在台账里。藏起来只会让合计对不上 -->
                    <span v-if="row.orphan" class="tag off-tag" title="这个账号已经不存在了，用量是它留下的">账号已删除</span>
                  </td>
                  <!--
                    ── 另一维就在行上，不用点开 ──
                    这一列是这次改动的重点：以前模型只在展开之后才出现，于是"用量和
                    模型的关系"在表上根本看不见。现在每一行都写着占比最大的那个，
                    多于一个时后面缀 `+N`，点开看全部。
                  -->
                  <td class="dim-cell muted">
                    <template v-if="rowChildren(row).length">
                      <span class="chip" :title="childKey(rowChildren(row)[0])">
                        {{ label(childKey(rowChildren(row)[0])) }}
                      </span>
                      <span v-if="rowChildren(row).length > 1" class="more">+{{ rowChildren(row).length - 1 }}</span>
                    </template>
                    <span v-else>—</span>
                  </td>
                  <td class="num total-cell">
                    <span class="num-text">{{ formatTokens(row.tokens) }}</span>
                    <!--
                      条只是让"谁比谁多"一眼看出来，数字本身照样印着 ——
                      所以它 aria-hidden，读屏的人读到的是那个数，不是一个装饰。
                    -->
                    <span class="bar" aria-hidden="true">
                      <span class="bar-fill" :style="{ width: barWidth(row.tokens, usageMax) }" />
                    </span>
                  </td>
                  <!--
                    未定价的行写「未定价」而不是 0（formatMoney 负责），偏小的行标一个
                    "≥" 并把缺哪几个模型放进 title —— 一列数字里，一个静悄悄偏小的
                    数字是最不容易被质疑的。
                  -->
                  <td v-if="priced" class="num money-cell" :class="{ unpriced: typeof row.cost !== 'number' }">
                    <span :title="partialNote(row)">{{ row.costPartial ? '≥ ' : '' }}{{ formatMoney(row.cost) }}</span>
                  </td>
                  <td class="num muted">{{ formatTokens(row.input) }}</td>
                  <td class="num muted">{{ formatTokens(row.output) }}</td>
                  <td class="num muted">{{ formatTokens(row.cacheRead) }}</td>
                  <td class="num muted">{{ formatTokens(row.runs) }}</td>
                  <td class="muted time">{{ formatSince(row.lastAt) }}</td>
                </tr>

                <!-- colspan 跟着金额列走：写死 8 的话，开了计价之后展开区会少一格 -->
                <tr v-if="state.adminUsageOpen === rowKey(row)" class="detail-row">
                  <td :colspan="priced ? 9 : 8">
                    <div v-if="!row.runs" class="empty small">这段时间没有用量。</div>
                    <div v-else class="detail">
                      <!--
                        ── 拆分 ──
                        数字直接来自总表那一行（服务端一次查询里带下来的），不再打一次
                        接口。所以它与上面那一行**一定加得起来** —— 分两次取的话，
                        中间又跑了一轮就会出现"表里 450,092、展开后 450,318"。
                      -->
                      <section>
                        <h3>{{ byModel ? '这个模型被谁用了' : '这个人用了哪些模型' }}</h3>
                        <ul class="bars" :class="{ models: !byModel }">
                          <li v-for="child in rowChildren(row)" :key="childKey(child)">
                            <span class="bar-label wide" :title="childKey(child)">
                              <UserIdentity v-if="byModel" :user="child.identity" fallback="未知用户" small />
                              <template v-else>{{ label(childKey(child)) }}</template>
                            </span>
                            <span class="bar" aria-hidden="true">
                              <span class="bar-fill" :style="{ width: barWidth(child.tokens, barMax(rowChildren(row))) }" />
                            </span>
                            <span class="bar-value">{{ formatTokens(child.tokens) }}</span>
                            <span v-if="priced" class="bar-money" :class="{ unpriced: typeof child.cost !== 'number' }">
                              {{ formatMoney(child.cost) }}
                            </span>
                            <span class="bar-runs">{{ child.runs }} run</span>
                          </li>
                        </ul>
                      </section>

                      <section>
                        <h3>按天</h3>
                        <div v-if="state.adminUsageTrendLoading" class="empty small">
                          <span class="spinner" />正在取趋势…
                        </div>
                        <ul v-else-if="trend?.daily?.length" class="bars">
                          <li v-for="day in trend.daily" :key="day.day">
                            <span class="bar-label">{{ day.day.slice(5) }}</span>
                            <span class="bar" aria-hidden="true">
                              <span class="bar-fill" :style="{ width: barWidth(day.tokens, trendMax) }" />
                            </span>
                            <span class="bar-value">{{ formatTokens(day.tokens) }}</span>
                            <!--
                              这一天里混着没定价的模型时标 "≥"：那天的金额是偏小的，
                              而在一条曲线上，偏小的点看起来只是"那天用得少"。
                            -->
                            <span v-if="priced" class="bar-money" :class="{ unpriced: typeof day.cost !== 'number' }">
                              {{ day.costPartial ? '≥ ' : '' }}{{ formatMoney(day.cost) }}
                            </span>
                            <span class="bar-runs">{{ day.runs }} run</span>
                          </li>
                        </ul>
                        <div v-else class="empty small">取不到按天数据。</div>
                      </section>
                    </div>
                  </td>
                </tr>
              </template>
            </tbody>
          </table>

          <!--
            按模型这一维**只列用过的模型**：服务端没有"本部署有哪些模型"的权威清单
            （每个人的可用模型是各自从 llminfo 拿的），所以这里空就是"这段时间还没人
            用过任何模型"，而不是"模型清单取不到"。
          -->
          <p v-else class="empty">
            {{ state.adminSearch.trim() ? '没有匹配的行。' : byModel ? '这段时间还没有任何模型产生用量。' : '没有账号。' }}
          </p>

          <!--
            搜索只在已加载的行里做（这一页按 token 排序，服务端搜要在聚合结果上
            再套一层筛选）。所以一边搜一边还有下一页时必须说出来 ——
            否则"搜不到"与"这个人真的没有用量"长得一模一样。
          -->
          <p v-if="searchScopeNote" class="hint">{{ searchScopeNote }}</p>

          <button
            v-if="state.adminUsageHasMore"
            type="button"
            class="load-more"
            :disabled="state.adminUsageLoadingMore"
            @click="loadMoreUsage"
          >
            {{ state.adminUsageLoadingMore ? '加载中…' : (byModel ? '加载更多模型' : '加载更多账号') }}
          </button>
        </template>
      </template>
    </section>
  </main>
</template>

<style scoped>
/*
  ── 整个窗口都是这一页 ──────────────────────────────────────────────────
  App.vue 里它与「侧栏 + 正文」那套外壳并列，不在正文区里。所以这里要自己
  撑满高度（外壳的 .layout 给了 100dvh，flex:1 拿到全部宽度）。
*/
.admin {
  display: flex;
  flex-direction: column;
  flex: 1;
  min-width: 0;
  background: var(--background);
}

.ad-head {
  display: flex;
  align-items: center;
  gap: 10px;
  flex-wrap: wrap;
  flex: 0 0 auto;
  min-height: var(--head-h);
  padding: 8px 20px;
  row-gap: 8px;
  border-bottom: 1px solid var(--border);
}
.ad-head h1 {
  display: flex;
  align-items: center;
  gap: 7px;
  margin: 0;
  font-size: 14.5px;
  font-weight: 600;
  white-space: nowrap;
}
/* 出口要看得见：给它一道边，别让它像一句可点的说明文字 */
.back-btn {
  border: 1px solid var(--border);
}
.head-count {
  color: var(--muted-foreground);
  font-size: 12px;
  white-space: nowrap;
}
.head-tools {
  display: flex;
  align-items: center;
  gap: 10px;
  flex-wrap: wrap;
  min-width: 0;
  margin-left: auto;
}
.head-right {
  display: flex;
  align-items: center;
  gap: 6px;
  min-width: 0;
  margin-left: auto;
}
.back {
  transform: rotate(180deg);
}

.tabs {
  display: flex;
  overflow-x: auto;
  white-space: nowrap;
  gap: 2px;
  padding: 2px;
  border-radius: var(--radius-sm);
  background: color-mix(in srgb, var(--secondary) 55%, transparent);
}
.tabs button {
  padding: 4px 11px;
  border: 0;
  border-radius: calc(var(--radius-sm) - 2px);
  background: transparent;
  color: var(--muted-foreground);
  font-size: 12.5px;
  cursor: pointer;
}
.tabs button:hover {
  color: var(--foreground);
}
.tabs button.on {
  background: var(--background);
  color: var(--foreground);
  font-weight: 500;
}

/* 时间窗：与 .tabs 同一个形状，因为它也是"这一组里选一个" */
.ranges {
  display: flex;
  gap: 2px;
  padding: 2px;
  border-radius: var(--radius-sm);
  background: color-mix(in srgb, var(--secondary) 55%, transparent);
}
.ranges button {
  padding: 3px 9px;
  border: 0;
  border-radius: calc(var(--radius-sm) - 2px);
  background: transparent;
  color: var(--muted-foreground);
  font-size: 12px;
  cursor: pointer;
}
.ranges button.on {
  background: var(--background);
  color: var(--foreground);
}
.ranges button:disabled {
  opacity: 0.6;
  cursor: default;
}

.search {
  display: flex;
  align-items: center;
  gap: 6px;
  padding: 0 9px;
  height: 30px;
  border: 1px solid var(--border);
  border-radius: var(--radius-sm);
  color: var(--muted-foreground);
}
.search input {
  width: 150px;
  border: 0;
  background: transparent;
  color: var(--foreground);
  font-size: 12.5px;
  outline: none;
}

/*
  ── 正文的宽度 ──────────────────────────────────────────────────────────

  从 1080px 放到 1560px。这不是"能宽就宽"：

  用量表有 8 列（主维 + 另一维 + 五个数字 + 时间），账号表的操作列里有三个按钮。
  1080px 下这两张表都在**互相挤**：模型名被截成 `claude-sonn…`、三个操作按钮换行。
  1560px 之后两张表都能一行放完，而这正是表格存在的理由 —— 横向比较。

  仍然留一个上限、并且居中：一张表在 3440px 的屏上铺满，眼睛要从屏幕最左扫到
  最右才能把一行读完，那比挤更难读。
*/
.ad-body {
  display: flex;
  flex-direction: column;
  gap: 14px;
  flex: 1;
  min-height: 0;
  width: min(1560px, 100%);
  margin: 0 auto;
  padding: 20px 24px 32px;
  overflow-y: auto;
}

.note {
  margin: 0;
  padding: 9px 11px;
  border: 1px solid var(--border);
  border-radius: var(--radius-sm);
  background: color-mix(in srgb, var(--secondary) 40%, var(--background));
  color: var(--muted-foreground);
  font-size: 12.5px;
  line-height: 1.65;
}
.note.warn {
  border-color: color-mix(in srgb, var(--warning) 40%, var(--border));
  color: var(--warning);
}
.group-guide {
  width: min(1080px, 100%);
}
.group-guide ul {
  display: grid;
  gap: 4px;
  margin: 0;
  padding-left: 1.25em;
}
.group-guide li {
  padding-left: 2px;
}

/* ── 新建表单 ── */
.create {
  display: flex;
  flex-direction: column;
  gap: 10px;
  padding: 14px;
  border: 1px solid color-mix(in srgb, var(--brand-accent) 34%, var(--border));
  border-radius: var(--radius-md);
  background: color-mix(in srgb, var(--brand-accent) 5%, var(--background));
}
.create-row {
  display: flex;
  gap: 10px;
  flex-wrap: wrap;
}
.create label {
  display: flex;
  flex-direction: column;
  gap: 5px;
  flex: 1;
  min-width: 180px;
  font-size: 12px;
  color: var(--muted-foreground);
}
.create label.narrow {
  flex: 0 0 140px;
  min-width: 0;
}
/* 「（选填）」比字段名淡一档：它是补充说明，不该和标题抢注意力 */
.create label .opt {
  opacity: 0.7;
}
/* 接口地址比别的字段长得多，给它两倍的份额，否则 URL 永远只看得见前半截 */
.create label.wide {
  flex: 2;
  min-width: 260px;
}

/* ── 开关一排 ── */
.create-row.switches {
  gap: 18px;
  align-items: center;
}
.switch {
  display: flex;
  flex-direction: row;
  align-items: center;
  gap: 6px;
  flex: 0 0 auto;
  min-width: 0;
  font-size: 12.5px;
  color: var(--foreground);
  cursor: pointer;
}
.create label.switch {
  flex: 0 0 auto;
  min-width: 0;
  flex-direction: row;
  align-items: center;
  gap: 6px;
}
.switch input {
  width: 14px;
  height: 14px;
  accent-color: var(--brand-accent);
}

/* ── 可用分组 ── */
.scope {
  display: flex;
  flex-direction: column;
  gap: 7px;
  padding: 10px 11px;
  border: 1px solid var(--border);
  border-radius: var(--radius-sm);
  background: var(--background);
}
.scope-label {
  font-size: 12px;
  color: var(--muted-foreground);
}
.scope-list {
  display: flex;
  flex-wrap: wrap;
  gap: 8px 18px;
}
.scope .hint {
  flex: none;
}
.create textarea { resize: vertical; }
.create textarea,
.create input,
.create select {
  padding: 7px 9px;
  border: 1px solid var(--border);
  border-radius: var(--radius-sm);
  background: var(--background);
  color: var(--foreground);
  font-size: 13px;
}
.create input:focus,
.create select:focus {
  outline: none;
  border-color: color-mix(in srgb, var(--brand-accent) 50%, var(--border));
}
.create-foot {
  display: flex;
  align-items: center;
  gap: 8px;
}
.hint {
  flex: 0 0 auto;
  margin: 0;
  color: var(--muted-foreground);
  font-size: 11.5px;
  line-height: 1.6;
}
.create-foot > .hint {
  flex: 1;
}

/*
  ── 翻页按钮 ──
  四张表共用。样式与侧栏那个「加载更早的对话」一致（AppSidebar.vue）：
  它是一个低调的整行按钮，不该看起来像页面上的主操作 ——
  管理台真正的动作是禁用、改角色、删模型那几个。
*/
.load-more {
  width: 100%;
  margin: 8px 0 2px;
  padding: 9px 10px;
  border: 1px dashed var(--border);
  border-radius: 8px;
  background: transparent;
  color: var(--muted-foreground);
  font-size: 12.5px;
  text-align: center;
  cursor: pointer;
}
.load-more:hover:not(:disabled) {
  background: var(--muted);
  color: var(--foreground);
}
.load-more:disabled {
  cursor: default;
  opacity: 0.6;
}

/* ── 用户表 ── */
.users {
  width: 100%;
  border-collapse: collapse;
  font-size: 13px;
}
.users th {
  padding: 8px 10px;
  border-bottom: 1px solid var(--border);
  color: var(--muted-foreground);
  font-size: 11.5px;
  font-weight: 500;
  text-align: left;
  white-space: nowrap;
}
.users td {
  padding: 9px 10px;
  border-bottom: 1px solid color-mix(in srgb, var(--border) 60%, transparent);
  vertical-align: middle;
}
/* 禁用的行整体压暗：一眼看得出"这个人现在进不来" */
.users tr.off td {
  opacity: 0.55;
}
.name {
  display: flex;
  align-items: center;
  gap: 6px;
  font-weight: 500;
}
.muted {
  color: var(--muted-foreground);
}
.time {
  font-size: 12px;
  font-variant-numeric: tabular-nums;
  white-space: nowrap;
}

.tag {
  padding: 1px 7px;
  border-radius: 999px;
  background: var(--secondary);
  color: var(--muted-foreground);
  font-size: 11px;
  white-space: nowrap;
}

/* ── 行内下拉（账号表里的分组）── */
.row-select {
  max-width: 150px;
  padding: 3px 6px;
  border: 1px solid var(--border);
  border-radius: var(--radius-sm);
  background: var(--background);
  color: var(--foreground);
  font-size: 12.5px;
}
.row-select:disabled {
  opacity: 0.6;
}

/* 模型 ID 和地址是要一个字一个字核对的东西，等宽字体让"看错一位"变难 */
.mono {
  font-family: var(--font-mono, ui-monospace, SFMono-Regular, Menlo, monospace);
  font-size: 12px;
}
.url {
  max-width: 300px;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
/* 「可用模型 0」要显眼：那个分组的人打开对话框是空的，而他们不会知道为什么 */
.warnnum {
  color: var(--warning);
  font-weight: 600;
}
.ungrouped td {
  border-top: 1px dashed var(--border);
}
.tag.admin {
  background: color-mix(in srgb, var(--brand-accent) 16%, transparent);
  color: var(--brand-accent);
}
.tag.me {
  background: var(--secondary);
  color: var(--muted-foreground);
}
.tag.off-tag {
  background: color-mix(in srgb, var(--destructive) 14%, transparent);
  color: var(--destructive);
}

.acts-col {
  width: 1%;
}
.acts {
  display: flex;
  gap: 4px;
  justify-content: flex-end;
  white-space: nowrap;
}
.acts .ghost-btn {
  padding: 4px 9px;
  font-size: 12px;
}
.acts .ghost-btn.danger:hover:not(:disabled) {
  color: var(--destructive);
}
.contact {
  display: flex;
  flex-direction: column;
  gap: 2px;
  font-size: 12px;
}

/* ── 就地重置密码 ── */
.reset-row td {
  padding: 0 10px 10px;
  border-bottom: 1px solid color-mix(in srgb, var(--border) 60%, transparent);
}
.reset {
  display: flex;
  align-items: center;
  gap: 8px;
  padding: 10px 11px;
  border: 1px solid color-mix(in srgb, var(--brand-accent) 34%, var(--border));
  border-radius: var(--radius-sm);
  background: color-mix(in srgb, var(--brand-accent) 5%, var(--background));
}
.reset-label {
  color: var(--muted-foreground);
  font-size: 12.5px;
}
.reset-label strong {
  color: var(--foreground);
}
.reset input {
  flex: 1;
  max-width: 240px;
  padding: 6px 9px;
  border: 1px solid var(--border);
  border-radius: var(--radius-sm);
  background: var(--background);
  color: var(--foreground);
  font-size: 13px;
}
.reset input:focus {
  outline: none;
  border-color: color-mix(in srgb, var(--brand-accent) 50%, var(--border));
}
.reset .primary-btn,
.reset .ghost-btn {
  padding: 5px 11px;
  font-size: 12.5px;
}
.profile-edit {
  display: flex;
  align-items: end;
  flex-wrap: wrap;
  gap: 8px;
  padding: 10px 11px;
  border: 1px solid color-mix(in srgb, var(--brand-accent) 34%, var(--border));
  border-radius: var(--radius-sm);
  background: color-mix(in srgb, var(--brand-accent) 5%, var(--background));
}
.profile-edit label {
  display: flex;
  flex: 1 1 170px;
  flex-direction: column;
  gap: 4px;
  min-width: 0;
  color: var(--muted-foreground);
  font-size: 11.5px;
}
.profile-edit label.wide {
  flex-basis: 260px;
}
.profile-edit input {
  min-width: 0;
  padding: 6px 9px;
  border: 1px solid var(--border);
  border-radius: var(--radius-sm);
  background: var(--background);
  color: var(--foreground);
  font-size: 12.5px;
}
.profile-edit input:focus {
  outline: none;
  border-color: color-mix(in srgb, var(--brand-accent) 50%, var(--border));
}
.profile-actions {
  display: flex;
  gap: 5px;
  padding-bottom: 1px;
}
.profile-actions .primary-btn,
.profile-actions .ghost-btn {
  padding: 5px 11px;
  font-size: 12.5px;
}

.empty {
  display: flex;
  align-items: center;
  justify-content: center;
  gap: 8px;
  padding: 34px 0;
  color: var(--muted-foreground);
  font-size: 13px;
}
.empty.small {
  padding: 16px 0;
  font-size: 12.5px;
}

/* ══════════ 审计台账 ══════════ */

/* 子页签与用量页的时间窗同一个形状：也是"这一组里选一个" */
.audit-modes {
  align-self: flex-start;
}

/*
  筛选条是一行能换行的表单，不是一排固定列：两个 datetime-local 天生就宽，
  固定列在窄屏上会把它们挤成只看得见日期看不见时间。
*/
.audit-filters {
  display: flex;
  flex-wrap: wrap;
  align-items: flex-end;
  gap: 8px;
}
.audit-filters input,
.audit-filters select {
  height: 30px;
  min-width: 150px;
  padding: 0 9px;
  border: 1px solid var(--border);
  border-radius: var(--radius-sm);
  background: var(--background);
  color: var(--foreground);
  font-size: 12.5px;
}
.audit-filters input:focus,
.audit-filters select:focus {
  outline: none;
  border-color: color-mix(in srgb, var(--brand-accent) 50%, var(--border));
}
.audit-filters .primary-btn,
.audit-filters .ghost-btn {
  height: 30px;
  padding: 0 12px;
  font-size: 12.5px;
}
/* 「开始 / 结束」两字要留在控件上方：datetime-local 的占位是浏览器语言，不可靠 */
.audit-time {
  display: flex;
  flex-direction: column;
  gap: 3px;
  font-size: 11.5px;
  color: var(--muted-foreground);
}
.audit-time input {
  min-width: 190px;
}

/* 对象列里名字和类型标签并排，与账号表里"用户名 + 徽标"一致 */
.audit-table .name {
  display: inline;
  margin-right: 6px;
}

/* 失败原因在列表里只占一行：全文在 title 和详情里 —— 一列被撑到十行的表格没法横向比较 */
.audit-reason {
  max-width: 320px;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

/* 展开的那一行不画上下边框：它属于上面那一行，中间断一道线看起来像另一条记录 */
.audit-detail-row td {
  padding: 0 10px 12px;
  border-bottom: 1px solid color-mix(in srgb, var(--border) 60%, transparent);
}
.audit-detail {
  display: flex;
  flex-direction: column;
  gap: 10px;
  padding: 12px;
  border: 1px solid color-mix(in srgb, var(--brand-accent) 28%, var(--border));
  border-radius: var(--radius-sm);
  background: color-mix(in srgb, var(--brand-accent) 4%, var(--background));
}
.audit-detail dl {
  display: grid;
  grid-template-columns: repeat(auto-fill, minmax(260px, 1fr));
  gap: 6px 16px;
  margin: 0;
}
.audit-detail dl > div {
  display: flex;
  gap: 8px;
  font-size: 12.5px;
  min-width: 0;
}
.audit-detail dt {
  flex: 0 0 76px;
  color: var(--muted-foreground);
}
.audit-detail dd {
  margin: 0;
  min-width: 0;
  overflow-wrap: anywhere;
}
.audit-detail .note {
  display: flex;
  align-items: center;
  gap: 7px;
}
/* 前后值对照：变了的那一行加粗，没变的照常 —— 一次改三个字段时，先看见的是那三个 */
.audit-diff td {
  max-width: 360px;
  overflow-wrap: anywhere;
}
.audit-diff tr.changed td {
  color: var(--foreground);
  font-weight: 500;
}
.audit-reason-full {
  margin: 0;
  padding: 9px 11px;
  border: 1px solid color-mix(in srgb, var(--warning) 30%, var(--border));
  border-radius: var(--radius-sm);
  background: color-mix(in srgb, var(--warning) 6%, var(--background));
  color: var(--foreground);
  font-size: 12.5px;
  line-height: 1.7;
  white-space: pre-wrap;
  overflow-wrap: anywhere;
}

/* 翻页：与 .load-more 同一类低调控件，但两头各一个按钮，中间那句数在正中 */
.audit-pager {
  display: flex;
  align-items: center;
  justify-content: center;
  gap: 12px;
  padding: 6px 0 2px;
  font-size: 12.5px;
}
.audit-pager .ghost-btn {
  padding: 5px 12px;
  font-size: 12.5px;
}

/* ══════════ Token 用量 ══════════ */

/* 四个数一排。总量那一格字大一号：它是这一页的答案，其余三个是它的拆分 */
.tiles {
  display: grid;
  grid-template-columns: repeat(auto-fit, minmax(120px, 1fr));
  gap: 10px;
  margin: 0;
}
.tile {
  padding: 10px 12px;
  border: 1px solid var(--border);
  border-radius: var(--radius-md);
}
.tile dt {
  color: var(--muted-foreground);
  font-size: 11.5px;
}
.tile dd {
  margin: 3px 0 0;
  font-size: 16px;
  font-weight: 600;
  font-variant-numeric: tabular-nums;
}
.tile.lead {
  border-color: color-mix(in srgb, var(--brand-accent) 34%, var(--border));
  background: color-mix(in srgb, var(--brand-accent) 5%, var(--background));
}
.tile.lead dd {
  font-size: 19px;
}
.range-note {
  margin: -4px 0 0;
}

/* ── 金额 ── */

/**
 * 成本那一格。不做成 `lead` 那种强调色：它和总 token 是并列的两个答案，
 * 抢过去反而会让人以为这一页是账单（它不是，见 pricing.js 文件头）。
 */
.tile.money dd {
  font-size: 17px;
}
/* 只算了一部分 —— 用警示色，因为这个数**偏小**，而偏小的数没人会质疑 */
.tile.money.partial {
  border-color: color-mix(in srgb, var(--warning, #d97706) 40%, var(--border));
}
.tile.money.partial dd {
  color: var(--warning, #d97706);
}
.warn-note {
  margin: -4px 0 0;
  color: var(--warning, #d97706);
}
.money-cell {
  font-variant-numeric: tabular-nums;
}
/* "未定价"是一句话不是一个数，别让它跟着数字列去等宽右对齐后显得像个金额 */
.money-cell.unpriced,
.bar-money.unpriced {
  color: var(--muted-foreground);
  font-size: 11.5px;
}
.bar-money {
  min-width: 62px;
  color: var(--muted-foreground);
  text-align: right;
  font-variant-numeric: tabular-nums;
}
.price-cell {
  white-space: nowrap;
  font-size: 12px;
}
.price-hint {
  flex-basis: 100%;
  margin: 2px 0 0;
}

/* 数字列右对齐 + 等宽数字：位数对齐之后，长短本身就是"谁多谁少" */
.users .num,
.usage .num {
  text-align: right;
  font-variant-numeric: tabular-nums;
  white-space: nowrap;
}
.usage tr.clickable {
  cursor: pointer;
}
.usage tr.clickable:hover td {
  background: color-mix(in srgb, var(--secondary) 45%, transparent);
}
.usage tr.on td {
  background: color-mix(in srgb, var(--brand-accent) 7%, transparent);
}
.total-cell {
  min-width: 148px;
}
.num-text {
  display: block;
  font-weight: 500;
}

/* 主维那一列的名字：模型 id 可以很长，给它一个上限并 hover 看全 */
.row-name {
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  max-width: 320px;
}

/*
  ── 另一维那一列 ──
  只写占比最大的那一个 + `+N`。写全部会把行撑成两行高，而这一列的作用是
  "扫一眼就知道这行主要花在什么上"，不是替代展开后的完整拆分。
*/
.dim-col {
  width: 1%;
}
.dim-cell {
  white-space: nowrap;
}
.chip {
  display: inline-block;
  max-width: 240px;
  overflow: hidden;
  text-overflow: ellipsis;
  vertical-align: bottom;
  padding: 1px 7px;
  border-radius: 999px;
  background: color-mix(in srgb, var(--secondary) 60%, transparent);
  color: var(--foreground);
  font-size: 11.5px;
}
.more {
  margin-left: 4px;
  font-size: 11px;
  font-variant-numeric: tabular-nums;
}

/*
  条形：单色、贴着基线、圆头。
  用 --brand-accent 而不是给每个人分一个颜色 —— 这一列表达的是**大小**，
  不是身份；按人上色会让"颜色"看起来像在说什么，而它什么也没说。
*/
.bar {
  display: block;
  height: 4px;
  margin-top: 4px;
  border-radius: 999px;
  background: color-mix(in srgb, var(--secondary) 70%, transparent);
  overflow: hidden;
}
.bar-fill {
  display: block;
  height: 100%;
  border-radius: 999px;
  background: color-mix(in srgb, var(--brand-accent) 75%, transparent);
}

/* ── 展开的明细 ── */
.detail-row td {
  padding: 0 10px 12px;
  background: color-mix(in srgb, var(--brand-accent) 4%, transparent);
}
.detail {
  display: grid;
  grid-template-columns: repeat(auto-fit, minmax(280px, 1fr));
  gap: 18px;
  padding: 12px 13px;
  border: 1px solid color-mix(in srgb, var(--brand-accent) 28%, var(--border));
  border-radius: var(--radius-sm);
  background: var(--background);
}
.detail h3 {
  margin: 0 0 8px;
  color: var(--muted-foreground);
  font-size: 11.5px;
  font-weight: 500;
}
.bars {
  display: flex;
  flex-direction: column;
  gap: 5px;
  margin: 0;
  padding: 0;
  list-style: none;
  /* 一个人跑了三个月就是 90 行，让它自己滚，不要把整页顶长 */
  max-height: 232px;
  overflow-y: auto;
}
.bars li {
  display: grid;
  grid-template-columns: 46px 1fr auto auto;
  align-items: center;
  gap: 8px;
  font-size: 12px;
}
.bar-label {
  color: var(--muted-foreground);
  font-variant-numeric: tabular-nums;
}
/* 模型 id 比日期长得多，给它宽一点的那一列（`hover` 上有完整的） */
.bars.models li {
  grid-template-columns: minmax(80px, 130px) 1fr auto auto;
}
.bar-label.wide {
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.bars .bar {
  margin: 0;
}
.bar-value {
  min-width: 62px;
  text-align: right;
  font-variant-numeric: tabular-nums;
}
.bar-runs {
  min-width: 46px;
  color: var(--muted-foreground);
  text-align: right;
  font-variant-numeric: tabular-nums;
}

/* ── 本部署 ── */
.deploy {
  margin-top: 6px;
  padding-top: 14px;
  border-top: 1px solid var(--border);
}
.deploy h2 {
  margin: 0 0 10px;
  font-size: 13px;
  font-weight: 600;
}
.deploy dl {
  display: grid;
  grid-template-columns: repeat(auto-fill, minmax(220px, 1fr));
  gap: 8px 16px;
  margin: 0;
}
.deploy dl > div {
  display: flex;
  gap: 8px;
  font-size: 12.5px;
}
.deploy dt {
  flex: 0 0 76px;
  color: var(--muted-foreground);
}
.deploy dd {
  margin: 0;
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
}

/* ══════════ 界面菜单 ══════════ */

.menu-note {
  max-width: 720px;
  margin-bottom: 14px;
}
/*
  一行一个菜单项，不是一张表：这一页改的是"几行入口"，行与行之间要能一眼比出
  先后（顺序本身就是可改的），而表格的列头在这里只有"开关"一个好写的。
*/
.menu-list {
  display: flex;
  flex-direction: column;
  gap: 2px;
  max-width: 820px;
  margin: 0;
  padding: 0;
  list-style: none;
}
.menu-item {
  display: flex;
  align-items: center;
  gap: 12px;
  padding: 9px 12px;
  border: 1px solid var(--border);
  border-radius: var(--radius-sm);
  background: var(--background);
}
/* 隐藏的那几行压暗，但**仍然可点**：灰得看不见的话，想把它打开的人会找不到它 */
.menu-item.off .menu-label,
.menu-item.off .menu-hint {
  opacity: 0.5;
}
.menu-order {
  display: flex;
  flex-direction: column;
  gap: 1px;
  flex: 0 0 auto;
}
.menu-order .icon-btn {
  height: 15px;
  padding: 0 2px;
}
.menu-label {
  display: inline-flex;
  align-items: center;
  gap: 7px;
  flex: 0 0 148px;
  font-size: 13px;
  font-weight: 500;
  white-space: nowrap;
}
.menu-hint {
  flex: 1;
  min-width: 0;
  color: var(--muted-foreground);
  font-size: 11.5px;
  line-height: 1.5;
}
/* "开了也不会出现"要单独一行且带颜色：它是这一页唯一一件"开关不生效"的事 */
.menu-unavailable {
  display: block;
  margin-top: 2px;
  color: var(--warning);
}
.menu-foot {
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: 12px;
  max-width: 820px;
  margin-top: 14px;
}
.menu-foot .hint {
  flex: 1 1 220px;
}

/*
  1440px 也容纳不下管理台的全部导航、统计和用量筛选。
  到 1720px 就允许拆成两层：第一层保留返回/标题/主导航，第二层放
  当前页统计、搜索、范围切换和操作。不要再把文字压成逐字竖排。
*/
@media (max-width: 1720px) {
  .ad-head {
    padding-inline: 16px;
  }
  .tabs {
    flex: 1 1 auto;
    min-width: 0;
  }
  .head-tools {
    flex: 1 0 100%;
    flex-wrap: wrap;
    margin-left: 0;
  }
  .head-count {
    margin-right: auto;
  }
}
@media (max-width: 1100px) {
  .tabs {
    order: 2;
    width: 100%;
    flex-basis: 100%;
  }
  .head-tools {
    order: 3;
  }
}
@media (max-width: 860px) {
  .head-tools { align-items: stretch; }
  .head-count { flex: 1 0 100%; margin-right: 0; }
  .head-right {
    width: 100%;
    margin-left: 0;
    flex-wrap: wrap;
  }
  .head-right .search { flex: 1 1 100%; }
  .head-right .ranges { flex: 0 0 auto; }
  .ad-body {
    padding: 16px;
    overflow-x: auto;
    overscroll-behavior-x: contain;
  }
  /*
    数据表在手机宽度保留各列的真实含义，让横向滚动承担溢出；
    不再通过压缩列宽把名称、说明和操作逐字竖排。
  */
  .users {
    min-width: 760px;
  }
  .users.accounts,
  .users.audit-table {
    min-width: 960px;
  }
  .users.groups {
    min-width: 820px;
  }
  .users.usage {
    min-width: 680px;
  }
  .users:not(.audit-diff) th,
  .users:not(.audit-diff) > tbody > tr:not(.audit-detail-row) > td {
    white-space: nowrap;
  }
  .acts {
    flex-wrap: wrap;
  }
  .time {
    display: none;
  }
  /*
    账号表：藏掉外部 ID 和「创建时间」。
    表格的类名必须写具体 —— 靠 `:not(.usage)` 排除的写法在多了模型表和分组表
    之后就不成立了：那两张表的第 5 列分别是「可用分组」和「操作」。
  */
  .users.accounts th:nth-child(4),
  .users.accounts td:nth-child(4):not([colspan]),
  .users.accounts th:nth-child(8),
  .users.accounts td:nth-child(8):not([colspan]) {
    display: none;
  }
  /* 模型表窄屏砍掉「接口地址」和「Key」：核对配置是坐下来做的事，不是路上做的 */
  .users.models th:nth-child(3),
  .users.models td:nth-child(3):not([colspan]),
  .users.models th:nth-child(4),
  .users.models td:nth-child(4):not([colspan]) {
    display: none;
  }
  /*
    用量表窄屏只留「主维 / 另一维 / 合计 / 输入」。
    先砍输出、缓存读入、run 次数、最近一次：它们是"再看一眼"的信息。
    **另一维那一列不砍** —— 用量和模型的关联正是这张表要说的事，
    砍掉它就退回成一列不知道花在哪的数字了。展开之后照样看得到全部。
  */
  .usage th:nth-child(n + 5),
  .usage td:nth-child(n + 5):not([colspan]) {
    display: none;
  }
  .row-name,
  .chip {
    max-width: 120px;
  }
  .detail {
    grid-template-columns: 1fr;
  }
}

</style>
