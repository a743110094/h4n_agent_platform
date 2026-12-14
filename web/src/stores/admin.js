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

export function setUserGroup(username, groupId) {
  return runAdminAction(
    () => api.adminPatchUser(username, { groupId }),
    groupId ? `${username} 的分组已更新` : `${username} 已退出分组`,
  )
}

/** 切页。每一页第一次进来才取数，来回切不重复请求 */
export async function refreshAudit() {
  state.adminAuditLoading = true
  try {
    const data = await api.adminListAudit(state.adminAuditFilters)
    state.adminAuditEvents = data.events || []
  } catch (error) {
    state.adminNote = `审计记录加载失败：${error.message}`
    state.adminNoteWarn = true
  } finally {
    state.adminAuditLoading = false
  }
}

export async function setAdminTab(tab) {
  state.adminTab = tab
  if (tab === 'usage' && !state.adminUsage) await refreshUsage()
  if (tab === 'audit') await refreshAudit()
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
export function createUser({ username, password, role, groupId }) {
  return runAdminAction(
    () => api.adminCreateUser({ username, password, role, ...(groupId === undefined ? {} : { groupId }) }),
    `已创建账号 ${username}`,
  )
}

export function setUserDisabled(username, disabled) {
  return runAdminAction(
    () => api.adminPatchUser(username, { disabled }),
    disabled ? `${username} 已禁用（数据保留，随时可以启用）` : `${username} 已启用`,
  )
}

export function setUserRole(username, role) {
  return runAdminAction(
    () => api.adminPatchUser(username, { role }),
    role === 'admin' ? `${username} 已设为管理员` : `${username} 已改回普通用户`,
  )
}

export function resetUserPassword(username, newPassword) {
  return runAdminAction(
    () => api.adminPatchUser(username, { newPassword }),
    `${username} 的密码已重置 —— 请通过可靠渠道告诉他，并让他登录后自行修改`,
  )
}
