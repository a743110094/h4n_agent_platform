/**
 * 管理员控制台：账号、分组、模型、Token 用量。
 *
 * ── 为什么单独一个文件 ──────────────────────────────────────────────────
 *
 * 这一块与对话界面**没有任何共享状态**，它只是碰巧和对话住在同一个应用里。
 * 从前它和聊天、作品、记忆、定时任务一起挤在 stores/app.js 那两千行里，
 * 于是"改一下用量表的分组口径"这种改动，diff 会落在一个所有人都要读的文件上。
 *
 * 依赖只有两样：`state` 和 `api`。这不是巧合 —— 管理台做的事就是
 * "拿一份清单、改一条记录、把结果写回状态"，它不需要知道对话是怎么跑的。
 * 哪天这里开始 import 聊天那边的东西了，多半是有个功能放错了地方。
 *
 * 状态仍然挂在全局那个 `state` 上（`admin*` / `usage*` / `models` / `groups`
 * 那几组字段），没有跟着搬成局部 —— 组件读的是同一个单例，搬了就要动一批
 * 组件的 import，而那与本次拆分要解决的问题无关。
 */
import { api } from '../lib/api.js'
import { auditFilterParams, pageAuditEvents } from '../lib/audit.js'
import { state } from './state.js'
import { refreshAdminMenu } from './menu.js'

/* ── 管理员控制台 ── */

/**
 * 账号清单的第一页。
 *
 * 每一个改动之后都会重来一次（见 runAdminAction）—— **回到第一页**是有意的：
 * 改完之后停在第五页，而那一页的内容可能已经因为这次改动移了位。
 */
export async function refreshUsers() {
  if (!state.features.accounts) return
  state.adminLoading = true
  try {
    const page = await api.adminListUsers({ q: state.adminSearch.trim() })
    state.adminUsers = page.users || []
    state.adminUsersCursor = page.nextCursor || ''
    state.adminUsersHasMore = Boolean(page.hasMore)
    /**
     * 全局的两个数（总账号数、在岗管理员数）跟着每一页回。
     *
     * 尤其是 admins：界面靠它判断"这是不是最后一个管理员"。从 `adminUsers`
     * 里数的话，翻到第二页就会数出"只剩一个"，然后把几个本该能点的按钮变灰。
     */
    state.adminStats = page.stats || { total: 0, admins: 0 }
    state.adminNote = ''
    state.adminNoteWarn = false
  } catch (error) {
    state.adminNote = `账号清单加载失败：${error.message}`
    state.adminNoteWarn = true
  } finally {
    state.adminLoading = false
  }
}

/** 再来一页，接在后面。`hasMore` 由服务端说了算，不靠"这一页装满了没"猜 */
export async function loadMoreUsers() {
  if (!state.adminUsersHasMore || state.adminUsersLoadingMore) return
  state.adminUsersLoadingMore = true
  try {
    const page = await api.adminListUsers({ cursor: state.adminUsersCursor, q: state.adminSearch.trim() })
    state.adminUsers = [...state.adminUsers, ...(page.users || [])]
    state.adminUsersCursor = page.nextCursor || ''
    state.adminUsersHasMore = Boolean(page.hasMore)
    if (page.stats) state.adminStats = page.stats
  } catch (error) {
    state.adminNote = `加载更多账号失败：${error.message}`
    state.adminNoteWarn = true
  } finally {
    state.adminUsersLoadingMore = false
  }
}

/**
 * 搜索。**打一个字发一次请求是不行的**，所以这里压一下（250ms）。
 *
 * 为什么筛选不能留在前端：分页之后前端手里只有已经加载的那几页，
 * 在那上面 filter 等于"只搜当前这一页" —— 而搜不到的人看起来就像不存在，
 * 那比搜索慢一点糟糕得多。
 */
let searchTimer = 0
export function setUserSearch(keyword) {
  state.adminSearch = String(keyword ?? '')
  clearTimeout(searchTimer)
  searchTimer = setTimeout(() => { refreshUsers() }, 250)
}

export async function openAdmin() {
  state.view = 'admin'
  state.panel = ''
  if (state.adminTab === 'diagnostics' || state.adminTab === 'connectors') return
  /**
   * 分组和账号一起取：账号表里那一列要显示**分组名**，而账号记录上存的是 id。
   * 等切到分组页才取的话，账号表会先显示一串 `grp_8f2c…`，然后突然变成中文名 ——
   * 一个纯粹由加载顺序造成的、看起来像 bug 的闪烁。
   */
  await Promise.all([refreshUsers(), refreshGroups()])
}

export function closeAdmin() {
  state.view = 'chat'
}

/* ── Token 用量 ── */

/**
 * 总表。
 *
 * 账号清单与用量是**两次请求**，不是一次带回来的：管人那一页每做一次动作都要重取
 * 账号清单（服务端有它自己的规则），而用量是只读的、按时间窗算的，跟着一起重取
 * 只是白花一次聚合查询。服务端已经把两者对齐好了（没跑过的账号也有一行 0），
 * 所以这里不需要在前端做连接。
 */
export async function refreshUsage() {
  if (!state.features.accounts) return
  state.adminUsageLoading = true
  try {
    state.adminUsage = await api.adminUsage(state.adminUsageDays, state.adminUsageGroup)
    state.adminUsageCursor = state.adminUsage?.nextCursor || ''
    state.adminUsageHasMore = Boolean(state.adminUsage?.hasMore)
    state.adminNote = ''
    state.adminNoteWarn = false
  } catch (error) {
    state.adminNote = `用量加载失败：${error.message}`
    state.adminNoteWarn = true
  } finally {
    state.adminUsageLoading = false
  }
}

/**
 * 用量表的下一页。
 *
 * ⚠️ **只往行数组里追加**，`total` / `pricing` / `modelCount` 一个都不动 ——
 * 它们是整个时间窗的合计（服务端每一页都回同样的值），不是这些行的合计。
 * 顺手用新回来的那份覆盖也行，但写成"只动行"能挡住一类以后才会出现的错：
 * 哪天有人把合计改成按页算，这里就会立刻显出"翻一页总数变一次"。
 */
export async function loadMoreUsage() {
  if (!state.adminUsageHasMore || state.adminUsageLoadingMore) return
  state.adminUsageLoadingMore = true
  try {
    const page = await api.adminUsage(state.adminUsageDays, state.adminUsageGroup, {
      cursor: state.adminUsageCursor,
    })
    const key = state.adminUsageGroup === 'model' ? 'models' : 'users'
    state.adminUsage = { ...state.adminUsage, [key]: [...(state.adminUsage?.[key] || []), ...(page[key] || [])] }
    state.adminUsageCursor = page.nextCursor || ''
    state.adminUsageHasMore = Boolean(page.hasMore)
  } catch (error) {
    state.adminNote = `加载更多用量失败：${error.message}`
    state.adminNoteWarn = true
  } finally {
    state.adminUsageLoadingMore = false
  }
}

/**
 * 换时间窗 / 换维度。
 *
 * 两件事都要**收起展开的那一行**：它的曲线是按旧参数取的，留着就会出现
 * 表头写着"近 7 天"而下面那条曲线还是 30 天的。重取比在本地裁剪可靠 ——
 * 裁剪等于把服务端的时间窗规则在前端抄一份。
 */
export async function setUsageDays(days) {
  state.adminUsageDays = Number(days)
  closeUsageRow()
  await refreshUsage()
}

export async function setUsageGroup(group) {
  if (state.adminUsageGroup === group) return
  state.adminUsageGroup = group
  closeUsageRow()
  await refreshUsage()
}

function closeUsageRow() {
  state.adminUsageOpen = ''
  state.adminUsageTrend = null
}

/**
 * 展开/收起一行。再点同一行就是收起。
 *
 * 拆分（这个人用了哪些模型 / 这个模型被谁用了）已经在总表那一行里，界面直接画；
 * 这里只去取**按天曲线**，因为那是唯一一份总表没带的数据。
 */
export async function openUsageRow(key) {
  if (state.adminUsageOpen === key) return closeUsageRow()

  state.adminUsageOpen = key
  state.adminUsageTrend = null
  state.adminUsageTrendLoading = true
  try {
    state.adminUsageTrend = state.adminUsageGroup === 'model'
      ? await api.adminModelTrend(key, state.adminUsageDays)
      : await api.adminUserTrend(key, state.adminUsageDays)
  } catch (error) {
    state.adminUsageOpen = ''
    state.adminNote = `${key} 的用量趋势加载失败：${error.message}`
    state.adminNoteWarn = true
  } finally {
    state.adminUsageTrendLoading = false
  }
}

/* ── 模型配置 ── */

export async function refreshModels() {
  state.adminModelsLoading = true
  try {
    const data = await api.adminListModels()
    state.adminModels = data.models || []
    state.adminModelsCursor = data.nextCursor || ''
    state.adminModelsHasMore = Boolean(data.hasMore)
    // 表头那句"N 个启用 · 共 N 个"要的是全部，不是当前这一页
    state.adminModelStats = data.stats || { total: 0, enabled: 0 }
    state.adminModelsMeta = {
      effective: Boolean(data.effective),
      llmMode: data.llmMode || '',
      encrypted: Boolean(data.encrypted),
      // 单价输入框上标的币种（USAGE_CURRENCY）。让界面写死一个符号的话，
      // 换了部署就是"单位错了、数字全对"的一张账单
      currency: data.currency || '',
    }
    state.adminNote = ''
    state.adminNoteWarn = false
  } catch (error) {
    state.adminNote = `模型清单加载失败：${error.message}`
    state.adminNoteWarn = true
  } finally {
    state.adminModelsLoading = false
  }
}

export async function loadMoreModels() {
  if (!state.adminModelsHasMore || state.adminModelsLoadingMore) return
  state.adminModelsLoadingMore = true
  try {
    const data = await api.adminListModels({ cursor: state.adminModelsCursor })
    state.adminModels = [...state.adminModels, ...(data.models || [])]
    state.adminModelsCursor = data.nextCursor || ''
    state.adminModelsHasMore = Boolean(data.hasMore)
    if (data.stats) state.adminModelStats = data.stats
  } catch (error) {
    state.adminNote = `加载更多模型失败：${error.message}`
    state.adminNoteWarn = true
  } finally {
    state.adminModelsLoadingMore = false
  }
}

/**
 * 模型的增删改都走这里：跑完重取清单。
 *
 * 与 runAdminAction 分开只因为它刷的是另一份清单 —— 共用一个的话，
 * 改一次模型会顺带把账号清单也拉一遍，而那一页可能根本没打开过。
 */
async function runModelAction(call, okNote) {
  state.adminBusy = true
  state.adminNote = ''
  state.adminNoteWarn = false
  try {
    await call()
    await refreshModels()
    state.adminNote = okNote
    return true
  } catch (error) {
    state.adminNote = error.message
    state.adminNoteWarn = true
    return false
  } finally {
    state.adminBusy = false
  }
}

export function createModel(body) {
  return runModelAction(() => api.adminCreateModel(body), `已添加模型 ${body.model}`)
}

export function updateModel(id, body) {
  return runModelAction(() => api.adminPatchModel(id, body), '模型配置已保存')
}

export function setModelEnabled(id, enabled) {
  return runModelAction(
    () => api.adminPatchModel(id, { enabled }),
    enabled ? '模型已启用' : '模型已停用（立刻生效，正在进行的对话不受影响）',
  )
}

export function deleteModel(id, name) {
  return runModelAction(() => api.adminDeleteModel(id), `已删除模型 ${name}（历史用量记录保留）`)
}

/* ── 用户分组 ── */

export async function refreshGroups() {
  state.adminGroupsLoading = true
  try {
    const data = await api.adminListGroups()
    state.adminGroups = data.groups || []
    state.adminGroupsCursor = data.nextCursor || ''
    state.adminGroupsHasMore = Boolean(data.hasMore)
    state.adminGroupTotal = data.total || 0
    state.adminUngrouped = data.ungrouped || 0
    // 每日额度几点归零，由服务端说了算（QUOTA_TIMEZONE），界面不猜
    state.adminQuotaTimezone = data.quotaTimezone || ''
    state.adminNote = ''
    state.adminNoteWarn = false
  } catch (error) {
    state.adminNote = `分组加载失败：${error.message}`
    state.adminNoteWarn = true
  } finally {
    state.adminGroupsLoading = false
  }
}

export async function loadMoreGroups() {
  if (!state.adminGroupsHasMore || state.adminGroupsLoadingMore) return
  state.adminGroupsLoadingMore = true
  try {
    const data = await api.adminListGroups({ cursor: state.adminGroupsCursor })
    state.adminGroups = [...state.adminGroups, ...(data.groups || [])]
    state.adminGroupsCursor = data.nextCursor || ''
    state.adminGroupsHasMore = Boolean(data.hasMore)
  } catch (error) {
    state.adminNote = `加载更多分组失败：${error.message}`
    state.adminNoteWarn = true
  } finally {
    state.adminGroupsLoadingMore = false
  }
}

/**
 * 分组的增删改。
 *
 * 跑完**三份清单一起重取**：删一个分组会同时改到账号（那些人退回无分组）
 * 和模型（可用范围里摘掉它）。只刷分组的话，另外两页会停在删之前的样子，
 * 而用户要等到切过去才发现不对。
 */
async function runGroupAction(call, okNote) {
  state.adminBusy = true
  state.adminNote = ''
  state.adminNoteWarn = false
  try {
    await call()
    await Promise.all([refreshGroups(), refreshModels(), refreshUsers()])
    state.adminNote = okNote
    state.adminNoteWarn = false
    return true
  } catch (error) {
    state.adminNote = error.message
    state.adminNoteWarn = true
    return false
  } finally {
    state.adminBusy = false
  }
}

export function createGroup(body) {
  return runGroupAction(() => api.adminCreateGroup(body), `已新建分组 ${body.name}`)
}

export function updateGroup(id, body) {
  return runGroupAction(() => api.adminPatchGroup(id, body), '分组已保存')
}

export function deleteGroup(id, name) {
  return runGroupAction(
    () => api.adminDeleteGroup(id),
    `已删除分组 ${name}：组里的人退回「无分组」，模型的可用范围里也已摘掉它`,
  )
}

function userTarget(user) {
  return typeof user === 'string'
    ? { username: user, displayName: '该用户' }
    : { username: user.username, displayName: user.displayName || '未知用户' }
}

export function setUserGroup(user, groupId) {
  const target = userTarget(user)
  return runAdminAction(
    () => api.adminPatchUser(target.username, { groupId }),
    groupId ? `${target.displayName} 的分组已更新` : `${target.displayName} 已退出分组`,
  )
}

/* ── 审计台账 ── */

/**
 * 两种模式的取数入口。**共用同一条路径**，只有模式不同：
 * 筛选参数、页码、列表写入都必须落在自己那一个槽里，否则切一次页签就会
 * 把另一种模式看到一半的东西冲掉（见 state.js 里 adminAudit* 那一段）。
 */

const auditSeq = { operations: 0, taskRuns: 0, settings: 0 }
/** 文本筛选的防抖计时器，也是按模式分的：切页签不该取消另一种模式正在等的输入 */
const auditTimers = { operations: 0, taskRuns: 0, settings: 0 }
/** 只有这几个键是"一边打一边筛"的；下拉与时间一改就该立刻出结果 */
const AUDIT_TEXT_KEYS = new Set(['operator', 'object', 'taskId', 'actor'])
/** 三种模式的合法取值。写成一个函数，是因为下面每一处都要把外来值收口 */
const AUDIT_MODES = new Set(['operations', 'taskRuns', 'settings'])

function auditMode() {
  const mode = state.adminAuditMode
  return AUDIT_MODES.has(mode) ? mode : 'operations'
}

/**
 * @param {object} [extra] 额外分页参数。`settings` 只用它传 `limit`（旧接口是
 *   游标分页，不认 page / pageSize —— 见 lib/audit.js:auditFilterParams）
 */
function auditParams(mode, extra = {}) {
  return auditFilterParams(mode, state.adminAuditFilters[mode], {
    page: state.adminAuditPage[mode],
    pageSize: state.adminAuditPageSize,
    ...extra,
  })
}

async function loadAudit(mode) {
  const seq = ++auditSeq[mode]
  state.adminAuditLoading[mode] = true
  state.adminAuditNote[mode] = ''
  state.adminAuditNoteWarn[mode] = false
  try {
    if (mode === 'settings') {
      /**
       * 系统配置走旧 `/v1/admin/audit`：**游标分页、回 `{ events }`、没有 total**。
       *
       * 翻页不维护游标栈：一次把"到当前页为止"的前缀取回来（`page * pageSize + 1`，
       * 多要一条当哨兵），再在前端切片。代价是翻到第 3 页会重取前 40 条 ——
       * 而配置变更是低频操作，这个代价远小于为"上一页"维护一整叠游标
       * （还得处理筛选变化时的失效）。服务端把 limit 压在 200，
       * 所以第 10 页之后取不满前缀，那时 hasNext 会算成 false，翻页自然停住。
       *
       * 切片是 lib/audit.js:pageAuditEvents，纯函数、有单测。
       */
      const page = state.adminAuditPage[mode]
      const wanted = page * state.adminAuditPageSize + 1
      const data = await api.adminListAudit(auditParams('settings', { limit: Math.min(wanted, 200) }))
      if (seq !== auditSeq[mode]) return
      const { items, hasNext } = pageAuditEvents(data?.events, page, state.adminAuditPageSize)
      state.adminAuditItems[mode] = items
      state.adminAuditHasNext.settings = hasNext
      /**
       * 没有 total。只能给一个下界（前面的页 × 每页条数 + 本页条数），
       * 界面在 settings 模式下不画"共 N 条" —— 编一个精确数字比不画更糟。
       */
      state.adminAuditTotal[mode] = (page - 1) * state.adminAuditPageSize + items.length
      state.adminAuditLoaded[mode] = true
      return
    }
    const data = mode === 'taskRuns'
      ? await api.adminListAuditTaskRuns(auditParams(mode))
      : await api.adminListAuditOperations(auditParams(mode))
    // 连点筛选时后发的请求可能先回来：序号对不上就把这一份丢掉，
    // 否则界面会停在"上一次筛选"的结果上，而输入框里写的是新的条件
    if (seq !== auditSeq[mode]) return
    state.adminAuditItems[mode] = data?.items || []
    state.adminAuditTotal[mode] = Number(data?.total) || 0
    // 服务端会把自己的页码回来（第一页与越界夹取）：以它为准，界面上的"第 x/y 页"才和表一致
    if (Number.isFinite(Number(data?.page)) && Number(data.page) > 0) state.adminAuditPage[mode] = Number(data.page)
    state.adminAuditLoaded[mode] = true
  } catch (error) {
    if (seq !== auditSeq[mode]) return
    /**
     * 失败**不清列表**：把已经看到的几行抹掉，界面就变成"这段时间没有记录"，
     * 而那和"查询失败了"是完全不同的两件事。
     */
    state.adminAuditNote[mode] = `审计记录加载失败：${error.message}`
    state.adminAuditNoteWarn[mode] = true
  } finally {
    if (seq === auditSeq[mode]) state.adminAuditLoading[mode] = false
  }
}

export function refreshAuditOperations() {
  return loadAudit('operations')
}

export function refreshAuditTaskRuns() {
  return loadAudit('taskRuns')
}

/** 系统配置变更（读旧 /v1/admin/audit 的 ap_audit_event） */
export function refreshAuditSettings() {
  return loadAudit('settings')
}

/** 刷新当前模式。顶栏那个刷新按钮用它 —— 与"切页签"不同，它总是重新取一次 */
export function refreshAudit() {
  return loadAudit(auditMode())
}

/**
 * 切子页签。**只在第一次进入时请求** —— 来回切不该重复打接口，
 * 尤其是管理员正在两张表之间对照着看的时候。
 */
export async function setAuditMode(mode) {
  const next = AUDIT_MODES.has(mode) ? mode : 'operations'
  state.adminAuditMode = next
  state.adminAuditOpen = ''
  state.adminAuditDetailError = ''
  if (!state.adminAuditLoaded[next]) await loadAudit(next)
}

/** 翻页。加载中不重复发，越界（<1）直接忽略 */
export async function setAuditPage(page) {
  const mode = auditMode()
  if (state.adminAuditLoading[mode]) return
  const next = Math.floor(Number(page) || 0)
  if (next < 1 || next === state.adminAuditPage[mode]) return
  state.adminAuditPage[mode] = next
  await loadAudit(mode)
}

/**
 * 改一个筛选条件。**页码一律回到 1** —— 停在第 3 页上换筛选条件，
 * 换出来的结果常常不足 3 页，那时页面会显得像"没有记录"。
 *
 * 文本输入压 250ms（与 setUserSearch 同一个节奏），下拉与时间立即请求。
 */
export async function setAuditFilter(mode, key, value) {
  const target = AUDIT_MODES.has(mode) ? mode : 'operations'
  state.adminAuditFilters[target][key] = value
  state.adminAuditPage[target] = 1
  clearTimeout(auditTimers[target])
  if (AUDIT_TEXT_KEYS.has(key)) {
    auditTimers[target] = setTimeout(() => { loadAudit(target) }, 250)
    return
  }
  await loadAudit(target)
}

/** 查询/重置：不走防抖，把当前筛选立刻发出去（重置也用它，因为空筛选就是"全部"） */
export function submitAuditFilters(mode) {
  const target = AUDIT_MODES.has(mode) ? mode : 'operations'
  clearTimeout(auditTimers[target])
  state.adminAuditPage[target] = 1
  return loadAudit(target)
}

export function resetAuditFilters(mode) {
  const target = AUDIT_MODES.has(mode) ? mode : 'operations'
  const blank = target === 'taskRuns'
    ? { taskId: '', taskType: '', status: '', operator: '', startTime: '', endTime: '' }
    : target === 'settings'
      ? { actor: '', action: '', from: '', to: '' }
      : { operator: '', objectType: '', object: '', action: '', startTime: '', endTime: '' }
  for (const key of Object.keys(blank)) state.adminAuditFilters[target][key] = blank[key]
  return submitAuditFilters(target)
}

/**
 * 展开一条详情。`kind` 就是模式名（operations / taskRuns）。
 *
 * 点已展开的那一行 = 收起。命中缓存直接显示；没有才请求。
 * 失败**不写缓存**，所以再点一次就是重试 —— 详情可能因为后端还没部署那条路由
 * 而暂时取不到，那不是一条该被记住的"空详情"。
 */
export async function openAuditDetail(kind, id) {
  const mode = AUDIT_MODES.has(kind) ? kind : 'operations'
  /**
   * 系统配置行**没有详情接口**：旧 `/v1/admin/audit` 一次就把整条记录（含
   * `metadata` / `ipAddress` / `requestId`）回来了，没有第二段要取的东西。
   * 所以这一种模式只做展开/收起，不发请求 —— 发出去会打到
   * `/v1/admin/audit/operations/{id}` 上，把一条 ap_audit_event 的 id
   * 当成台账主键去查，结果是一个莫名其妙的 404。
   */
  if (mode === 'settings') {
    const openKey = `${mode}:${id}`
    state.adminAuditDetailError = ''
    state.adminAuditOpen = state.adminAuditOpen === openKey ? '' : openKey
    return
  }
  const openKey = `${mode}:${id}`
  /**
   * 再点同一行：**已经取到详情才收起**。取失败过的那一条再点一次是**重试** ——
   * 那正是界面上那句「可再点一次详情重试」的意思；点一下只把行收起来的话，
   * 用户得先收起再展开，而那时错误提示已经不见了。
   */
  const cached = Boolean(state.adminAuditDetail[mode][id])
  if (state.adminAuditOpen === openKey && cached) {
    state.adminAuditOpen = ''
    state.adminAuditDetailError = ''
    return
  }
  state.adminAuditOpen = openKey
  state.adminAuditDetailError = ''
  if (cached) return
  state.adminAuditDetailLoading = openKey
  try {
    const detail = mode === 'taskRuns'
      ? await api.adminGetAuditTaskRun(id)
      : await api.adminGetAuditOperation(id)
    state.adminAuditDetail[mode][id] = detail || {}
  } catch (error) {
    state.adminAuditDetailError = `详情加载失败：${error.message}`
  } finally {
    // 只关自己那一条的转圈：中间可能已经展开了另一行
    if (state.adminAuditDetailLoading === openKey) state.adminAuditDetailLoading = ''
  }
}

/** 收起详情。清展开态与错误；**缓存留着**（再点开不用重取） */
export function closeAuditDetail() {
  state.adminAuditOpen = ''
  state.adminAuditDetailError = ''
}

/**
 * 登出时把审计台账整个归零。
 *
 * 与账号清单同一个理由：换一个账号登录进来，不该先看到上一个人筛出来的那一屏，
 * 更不该看到详情缓存里带着的字段值。模式回到默认的「管理操作」。
 */
export function resetAuditState() {
  for (const mode of AUDIT_MODES) {
    clearTimeout(auditTimers[mode])
    auditSeq[mode] = 0
    state.adminAuditFilters[mode] = mode === 'taskRuns'
      ? { taskId: '', taskType: '', status: '', operator: '', startTime: '', endTime: '' }
      : mode === 'settings'
        ? { actor: '', action: '', from: '', to: '' }
        : { operator: '', objectType: '', object: '', action: '', startTime: '', endTime: '' }
    state.adminAuditItems[mode] = []
    state.adminAuditTotal[mode] = 0
    state.adminAuditPage[mode] = 1
    state.adminAuditLoaded[mode] = false
    state.adminAuditLoading[mode] = false
    state.adminAuditNote[mode] = ''
    state.adminAuditNoteWarn[mode] = false
    state.adminAuditDetail[mode] = {}
  }
  state.adminAuditHasNext.settings = false
  state.adminAuditMode = 'operations'
  state.adminAuditOpen = ''
  state.adminAuditDetailLoading = ''
  state.adminAuditDetailError = ''
}

export async function setAdminTab(tab) {
  const enteringUsers = tab === 'users' && state.adminTab !== 'users'
  state.adminTab = tab
  if (enteringUsers && !state.adminUsers.length && !state.adminLoading) await Promise.all([refreshUsers(), refreshGroups()])
  if (tab === 'usage' && !state.adminUsage) await refreshUsage()
  /**
   * 审计页：进来先看当前模式那一份。另两种模式等切过去时才取
   * （见 setAuditMode），所以这里不能把三种都打一遍。
   */
  if (tab === 'audit' && !state.adminAuditLoaded[auditMode()]) await refreshAudit()
  if (tab === 'settings') await refreshSettings()
  /**
   * 菜单页是单一份短清单（没有分页），一次取完就够了。
   * 每次进来都取也可以（六条记录），但“只第一次取”与其他页一致 —— 不一致的
   * 行为会让人以为这里有实时性，于是有人开始频繁切页来看它。
   */
  if (tab === 'menu' && !state.adminMenu.length) await refreshAdminMenu()
  /**
   * 模型页和分组页**互相需要对方的清单**：模型要按分组勾可用范围，
   * 分组要显示"这个组能用几个模型"。所以进任一页都把两份都备齐，
   * 而不是等切过去才发现勾选框里是一串陌生的 id。
   */
  if ((tab === 'models' || tab === 'groups') && !state.adminGroups.length) await refreshGroups()
  if ((tab === 'models' || tab === 'groups') && !state.adminModels.length) await refreshModels()
}

/* ── 系统设置 ── */

function settingsPending() {
  return state.adminSettingsBusy || state.adminSettingsLoading
}

function applySettings(data) {
  if (!Array.isArray(data?.items)) throw new Error('服务端未返回配置清单')
  state.adminSettings = data.items
  state.adminSettingsMeta = data.meta || null
}

export async function refreshSettings({ reloadCache = false } = {}) {
  if (settingsPending()) return
  state.adminSettingsLoading = true
  state.adminSettingsNote = ''
  state.adminSettingsNoteWarn = false
  try {
    if (reloadCache) await api.adminRefreshSettings()
    applySettings(await api.adminListSettings())
    if (reloadCache) {
      await refreshSettingsFeatures()
      state.adminSettingsNote = '配置已刷新并应用'
    }
  } catch (error) {
    if (error.payload?.meta) state.adminSettingsMeta = error.payload.meta
    state.adminSettingsNote = `系统设置${reloadCache ? '刷新' : '加载'}失败：${error.message}`
    state.adminSettingsNoteWarn = true
  } finally {
    state.adminSettingsLoading = false
  }
}

async function refreshSettingsFeatures() {
  try {
    const health = await api.health()
    state.health = health
    state.features = health.features || {}
  } catch (error) {
    return ` · 更新导航失败：${error.message}`
  }
  return ''
}

export async function saveSetting(code, value) {
  if (settingsPending()) return false
  state.adminSettingsBusy = true
  state.adminSettingsNote = ''
  state.adminSettingsNoteWarn = false
  try {
    const data = await api.adminSetSetting(code, value)
    applySettings(data)
    state.adminSettingsNote = '已保存' + await refreshSettingsFeatures()
    return true
  } catch (error) {
    state.adminSettingsNote = `保存失败：${error.message}`
    state.adminSettingsNoteWarn = true
    return false
  } finally {
    state.adminSettingsBusy = false
  }
}

export async function clearSetting(code) {
  if (settingsPending()) return false
  state.adminSettingsBusy = true
  state.adminSettingsNote = ''
  state.adminSettingsNoteWarn = false
  try {
    const data = await api.adminClearSetting(code)
    applySettings(data)
    state.adminSettingsNote = '已清除配置'
    return true
  } catch (error) {
    state.adminSettingsNote = `清除失败：${error.message}`
    state.adminSettingsNoteWarn = true
    return false
  } finally {
    state.adminSettingsBusy = false
  }
}

export async function testSettingsEmail(to) {
  if (settingsPending() || !to.trim()) return false
  state.adminSettingsBusy = true
  state.adminSettingsNote = ''
  state.adminSettingsNoteWarn = false
  try {
    await api.adminTestEmail(to.trim())
    state.adminSettingsNote = '测试邮件已发送'
    return true
  } catch (error) {
    state.adminSettingsNote = `测试邮件发送失败：${error.message}`
    state.adminSettingsNoteWarn = true
    return false
  } finally {
    state.adminSettingsBusy = false
  }
}

export async function resetSetting(code) {
  if (settingsPending()) return false
  state.adminSettingsBusy = true
  state.adminSettingsNote = ''
  state.adminSettingsNoteWarn = false
  try {
    const data = await api.adminResetSetting(code)
    applySettings(data)
    state.adminSettingsNote = '已恢复默认值' + await refreshSettingsFeatures()
    return true
  } catch (error) {
    state.adminSettingsNote = `恢复失败：${error.message}`
    state.adminSettingsNoteWarn = true
    return false
  } finally {
    state.adminSettingsBusy = false
  }
}

/**
 * 三个管理动作的公共出口：跑完都要刷新清单。
 *
 * 不在本地改一份状态而是重取，是因为服务端有它自己的规则（不许禁用自己、
 * 不许撤销自己的管理员身份）—— 本地猜一遍就等于把那套规则抄两份，迟早对不上。
 */
async function runAdminAction(call, okNote) {
  state.adminBusy = true
  state.adminNote = ''
  state.adminNoteWarn = false
  try {
    await call()
    await refreshUsers()
    state.adminNote = okNote
    state.adminNoteWarn = false
    return true
  } catch (error) {
    state.adminNote = error.message
    state.adminNoteWarn = true
    return false
  } finally {
    state.adminBusy = false
  }
}

/**
 * 建账号。`groupId` 不传 = 进默认分组（服务端去查哪个组标了默认），
 * 传空串 = 明确不进任何分组。两者不能混成一个值 —— 混了就没法表达"就是不要分组"。
 */
export function createUser({
  username, password, role, groupId, nickname, fullName, email, phone, avatarUrl,
}) {
  const label = nickname?.trim() || fullName?.trim() || '新用户'
  return runAdminAction(
    () => api.adminCreateUser({
      username,
      password,
      role,
      ...(groupId === undefined ? {} : { groupId }),
      ...(nickname?.trim() ? { nickname: nickname.trim() } : {}),
      ...(fullName?.trim() ? { fullName: fullName.trim() } : {}),
      ...(email?.trim() ? { email: email.trim() } : {}),
      ...(phone?.trim() ? { phone: phone.trim() } : {}),
      ...(avatarUrl?.trim() ? { avatarUrl: avatarUrl.trim() } : {}),
    }),
    `已创建账号 ${label}`,
  )
}

export function updateUserProfile(user, profile) {
  const target = userTarget(user)
  return runAdminAction(
    () => api.adminPatchUser(target.username, profile),
    `${target.displayName} 的资料已更新`,
  )
}

export function setUserDisabled(user, disabled) {
  const target = userTarget(user)
  return runAdminAction(
    () => api.adminPatchUser(target.username, { disabled }),
    disabled ? `${target.displayName} 已禁用（数据保留，随时可以启用）` : `${target.displayName} 已启用`,
  )
}

export function setUserRole(user, role) {
  const target = userTarget(user)
  return runAdminAction(
    () => api.adminPatchUser(target.username, { role }),
    role === 'admin' ? `${target.displayName} 已设为管理员` : `${target.displayName} 已改回普通用户`,
  )
}

export function resetUserPassword(user, newPassword) {
  const target = userTarget(user)
  return runAdminAction(
    () => api.adminPatchUser(target.username, { newPassword }),
    `${target.displayName} 的密码已重置 —— 请通过可靠渠道告诉他，并让他登录后自行修改`,
  )
}
