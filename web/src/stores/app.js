/**
 * 全局状态与动作。
 *
 * 一条设计线贯穿全文：**历史与流式共用同一套数据形状**。
 * 服务端 `/v1/sessions/:key` 回的消息形状与 SSE 帧刻意对齐，这里再把两者都
 * 归一成同一种 turn / block 序列（thinking / text / tool），所以"刚发完好好的、
 * 一刷新就变样"这类问题在结构上就不会出现 —— 组件只有一套渲染逻辑。
 *
 * 用 reactive 单例而不是 Pinia：这个界面只有一份状态、没有服务端渲染，
 * 引一个状态库要换来的只是多一层 API。
 */
import { reactive, watch } from 'vue'

import {
  api, getDevUsername, setDevUsername, getAuthToken, setAuthToken,
  loginMethods, takeOidcCallback, startOidcLogin, markOidcAttempt, clearOidcAttempt,
  saveLoginTarget, takeLoginTarget, onNeedLogin, isRedirectingToLogin,
} from '../lib/api.js'
import { ADMIN_TABS, parsePath, pathFor } from '../lib/route.js'

// 常量与全局 state 已搬到 ./state.js —— 它是所有领域模块的共同依赖，
// 留在这儿会让任何拆分都撞上循环 import（见那个文件的开头）
export { state } from './state.js'
import { state } from './state.js'
import { AGENT_KEY, PROJECT_KEY, THEME_KEY, newSessionKey } from './state.js'

// Agent（带专长技能的角色）搬到了 ./agents.js，理由同项目与会话
export {
  currentAgent, refreshAgents, switchAgent, loadAgent, createAgent, saveAgent, deleteAgent,
} from './agents.js'
import { refreshAgents } from './agents.js'

// 横幅与加载失败的处理搬到了 ./ui.js —— 几乎每个领域模块都要用它，
// 留在这儿会让它们全都反过来依赖 app.js（见那个文件的开头）
export { showBanner, hideBanner } from './ui.js'
import { showBanner, hideBanner, reportLoadError } from './ui.js'


export function toggleTheme() {
  state.theme = state.theme === 'dark' ? 'light' : 'dark'
  document.documentElement.dataset.theme = state.theme
  localStorage.setItem(THEME_KEY, state.theme)
}

export function togglePanel(name) {
  state.panel = state.panel === name ? '' : name
  if (state.panel === 'artifact') refreshArtifacts()
}
export function closePanel() {
  state.panel = ''
}

/**
 * 会话（历史归一化 / 草稿 / 列表翻页 / 打开、新建、删除、搜索）搬到了 ./sessions.js。
 * 与作品、对话之间互相 import 的理由见那个文件的开头。
 */
export {
  toTurns, saveDraft, currentSession, findSession, threadTitle, refreshSessions, loadMoreSessions,
  openSession, startNewSession, clearActiveSession, deleteSession, renameSession, patchSession,
  scheduleSearch, compactCurrentSession,
} from './sessions.js'
import { refreshSessions, openSession, startNewSession, loadDraft } from './sessions.js'

/* ═══════════════ 项目 ═══════════════ */

export function currentProject() {
  return state.projects.find((project) => project.id === state.projectId) || null
}

export async function refreshProjects() {
  if (!state.features.projects) return
  try {
    const { projects } = await api.listProjects()
    state.projects = projects || []
    // 上次选的项目被删了：退回"全部对话"，而不是卡在一个查不到的 id 上
    if (state.projectId && !state.projects.some((project) => project.id === state.projectId)) {
      state.projectId = ''
      localStorage.removeItem(PROJECT_KEY)
    }
  } catch (error) {
    reportLoadError('项目列表加载失败', error)
  }
}

export async function switchProject(projectId) {
  if (state.live) return
  state.projectId = projectId
  if (projectId) localStorage.setItem(PROJECT_KEY, projectId)
  else localStorage.removeItem(PROJECT_KEY)
  await refreshSessions()
  // 切项目就是换了个工作面，停在一条属于别的项目的会话上会很困惑
  startNewSession()
}

export async function createProject(name) {
  if (!name?.trim()) return null
  try {
    const { project } = await api.createProject({ name: name.trim() })
    await refreshProjects()
    await switchProject(project.id)
    return project
  } catch (error) {
    showBanner(`创建项目失败：${error.message}`)
    return null
  }
}

export async function saveProject(patch) {
  const project = currentProject()
  if (!project) return false
  try {
    await api.updateProject(project.id, patch)
    await refreshProjects()
    return true
  } catch (error) {
    showBanner(`保存项目失败：${error.message}`)
    return false
  }
}

export async function deleteProject() {
  const project = currentProject()
  if (!project) return
  try {
    await api.deleteProject(project.id)
    closePanel()
    await refreshProjects()
    await switchProject('')
  } catch (error) {
    showBanner(`删除项目失败：${error.message}`)
  }
}

/* ═══════════════ 记忆管理 ═══════════════ */

/**
 * 个人 / 项目 / 会话三层记忆搬到了 ./memory.js。
 * 与项目、会话互相 import 的理由同其它领域模块（见 memory.js 开头）。
 */
export {
  MEMORY_SCOPES, SCOPE_LABEL, memoryTarget, scopeAvailable, memoryDoc, memoryCount, memoryFacts,
  loadMemory, loadAllMemory, setMemoryScope, addMemoryFact, updateMemoryFact, removeMemoryFact,
  promoteMemoryFacts,
} from './memory.js'
import { loadMemory } from './memory.js'

/* ═══════════════ 定时任务 ═══════════════ */

export async function refreshCrons() {
  if (!state.features.cron) return
  state.cronsLoading = true
  try {
    const data = await api.listCrons()
    state.crons = data.crons || []
    /**
     * 调度没开 / 没有凭据来源时必须说清楚。
     *
     * 否则表现是"任务建好了、时间也对，就是永远不响"——用户会以为是 bug，
     * 而实际上是一个部署开关。这类"配置没开"的沉默失败最费排查时间。
     */
    if (!data.scheduler?.running) {
      state.cronNote = '本副本未开启调度（CRON_SCHEDULER=0），任务不会自动触发。'
      state.cronNoteWarn = true
    } else if (data.scheduler?.credentialMode === 'none' && state.health?.llmMode === 'platform') {
      state.cronNote = '服务端未开启定时任务凭据留存（CRON_CREDENTIAL_MODE=stored），无人值守时拿不到登录态，触发会失败。'
      state.cronNoteWarn = true
    } else {
      state.cronNote = '到点后系统会自动叫醒助手执行。也可以直接在对话里说「以后每周一帮我…」。'
      state.cronNoteWarn = false
    }
  } catch (error) {
    state.cronNote = `定时任务加载失败：${error.message}`
    state.cronNoteWarn = true
  } finally {
    state.cronsLoading = false
  }
}

export async function createCron(body) {
  try {
    await api.createCron({ ...body, projectId: state.projectId || undefined })
    await refreshCrons()
    return true
  } catch (error) {
    // 排期写错时服务端的报错里已经写清了该怎么改，原样显示，别包成"创建失败"
    state.cronNote = error.message
    state.cronNoteWarn = true
    return false
  }
}

export async function cronAction(cron, action) {
  try {
    if (action === 'toggle') await api.updateCron(cron.id, { enabled: !cron.enabled })
    if (action === 'delete') await api.deleteCron(cron.id)
    if (action === 'run') {
      state.cronNote = '正在执行…'
      state.cronNoteWarn = false
      const outcome = await api.runCron(cron.id)
      state.cronNote = outcome.ok
        ? '已执行一次，结果见下方「上次」和会话列表'
        : `执行未成功：${outcome.status}`
      state.cronNoteWarn = !outcome.ok
      await refreshSessions()
    }
    await refreshCrons()
  } catch (error) {
    state.cronNote = `操作失败：${error.message}`
    state.cronNoteWarn = true
  }
}

/**
 * 作品（清单 / 向导 / 元素拾取 / 分享 / 市场）搬到了 ./artifacts.js。
 * 它与 sessions.js 互相 import，理由见 sessions.js 开头。
 */
export {
  refreshArtifacts, openArtifact, deleteArtifact, openArtifactSession, openLibrary, closeLibrary,
  startArtifactFrom, openWizard, closeWizard, setWizardKind, toggleArtifactFull, setArtifactWidth,
  closeArtifactDetail, setPicking, clearPick, setPick, askAboutElement,
  shareArtifact, unshareArtifact, setArtifactMarket, openMarket, closeMarket, refreshMarket,
} from './artifacts.js'
import { refreshArtifacts, openLibrary, openMarket, openArtifact } from './artifacts.js'

/**
 * 侧栏菜单（显示 / 隐藏、顺序、以及管理台那一页）搬到了 ./menu.js。
 * 清单本身在服务端（src/menu/store.js），这里只是**再导出**给组件用。
 */
export {
  loadMenu, menuBadge, isMenuActive, refreshAdminMenu, setMenuVisible, moveMenuItem, moveTargetIndex,
  resetMenu,
} from './menu.js'
import { loadMenu } from './menu.js'

/* ═══════════════ 侧栏菜单 ═══════════════ */

/**
 * 点菜单项。**这里是唯一把 `target` 翻成动作的地方。**
 *
 * 侧栏不再写死那几行按钮（见 src/menu/store.js 开头），于是"点下去做什么"
 * 必须有个落点：服务端只说"去 `memory` 那一页"，由这里分派给对应的 open 函数。
 * 加一项要同时改服务端清单和这一张表 —— 漏改的表现是点了没反应，
 * 而那是能一眼看出来的（比两份清单慢慢不一致好查得多）。
 *
 * 表里的函数都是**整页**（`state.view`）：侧栏那几项在 develop 上都已经从抽屉
 * 换成一页了，连技能也是 —— 抽屉现在只给"边聊边看"的东西留着
 * （项目 / 调试 / 作品详情 / 账号）。
 */
const MENU_OPENERS = {
  skills: () => openSkills(),
  memory: () => openMemory(),
  cron: () => openCron(),
  artifacts: () => openLibrary(),
  market: () => openMarket(),
  agents: () => openAgents(),
  connectors: () => openConnectors(),
  admin: () => openAdmin(),
}

export function openMenuItem(item) {
  return item ? MENU_OPENERS[item.target]?.() : undefined
}

/* ═══════════════ 模型 / 技能 / 身份 ═══════════════ */

export { loadModels, setModel, refreshModelAccess, resolveModelForAction, explicitModelId } from './models.js'
import { loadModels, resetModelIdentity } from './models.js'

export async function loadSkills() {
  try {
    const data = await api.skills()
    state.skills = data.skills || []
    state.skillsUsable = data.usable !== false

    if (!state.skills.length) {
      state.skillsNote = '没有装载任何技能（检查服务端 SKILL_DIRS）'
      state.skillsNoteWarn = true
      return
    }
    if (!state.skillsUsable) {
      // 技能正文全是沙盒命令，没有执行端时 runTurn 压根不会把它们宣告给模型
      state.skillsNote = `当前 SANDBOX_MODE=${data.sandboxMode}，没有执行端，技能不会宣告给模型`
      state.skillsNoteWarn = true
    } else if (data.canCreate) {
      state.skillsNote = '模型会按描述自行判断是否使用；点开一条可以带回对话。想要新技能，直接说「帮我做一个……技能」。'
      state.skillsNoteWarn = false
    } else {
      // 没有用户工作空间时，模型在沙盒里做出来的技能会随 slot 一起销毁
      state.skillsNote = '模型会按描述自行判断是否使用。当前未配置用户工作空间，无法保存自建技能。'
      state.skillsNoteWarn = false
    }
  } catch (error) {
    state.skillsNote = `技能清单获取失败：${error.message}`
    state.skillsNoteWarn = true
  }
}

export function identityName() {
  // 展示名由服务端统一派生；这里绝不再从登录 ID 猜一个名字。
  return state.account?.displayName || state.user?.fullname || '未命名用户'
}

/* ═══════════════ 账号 ═══════════════ */

/** 我是谁、什么角色。失败不弹横幅 —— 拿不到角色只是不画管理员入口，别的照常用 */
export async function loadAccount() {
  try {
    state.account = (await api.me()).account || null
  } catch {
    state.account = null
  }
}

export const isAdmin = () => state.account?.role === 'admin'
export const canManageAgentMarket = () => Boolean(state.authReady && !state.needLogin && isAdmin() && state.features.agents)

// Page-scoped: leaving the tab or changing identity invalidates pending responses.
export function useAdminAgentMarket() {
  const market = reactive({ agents: [], busy: false, error: '' })
  const owner = () => canManageAgentMarket() && state.view === 'admin' && state.adminTab === 'market' ? state.account.username : ''
  let generation = 0
  async function refresh(agent) {
    if (!owner() || market.busy) return
    const ticket = generation
    market.busy = true
    market.error = ''
    try {
      if (agent !== undefined) {
        const result = await api.setAgentFeatured(agent.id, !agent.featured)
        if (ticket !== generation) return
        if (!result?.ok) throw new Error('精选状态未保存')
      }
      const { agents } = await api.agentMarket()
      if (ticket === generation) market.agents = agents
    } catch (err) {
      if (ticket === generation) {
        market.error = err?.message || '请求失败，请刷新后重试'
        market.agents = [] // The write may have succeeded even if the read failed.
      }
    } finally {
      if (ticket === generation) market.busy = false
    }
  }
  watch(owner, (username, _, onCleanup) => {
    onCleanup(() => { generation++ })
    Object.assign(market, { agents: [], busy: false, error: '' })
    if (username) void refresh()
  }, { immediate: true, flush: 'sync' })
  return { market, refresh }
}

/** 改自己的密码。**要旧密码** —— 服务端也这么要求，这里只是提前把话说清楚 */
export async function changePassword(oldPassword, newPassword) {
  state.accountBusy = true
  state.accountNote = ''
  state.accountNoteWarn = false
  try {
    const result = await api.changePassword(oldPassword, newPassword)

    /**
     * ⚠️ **必须收下这张新令牌**。
     *
     * 改密会把账号的 tokenVersion 推一格，于是**所有**已签发的令牌当场作废 ——
     * 包括本页正拿着的这一张。服务端为此回了一张新的（它知道发起改密的人刚
     * 证明过自己知道旧密码）。不换的话，下一个请求就是 401，表现是"改完密码
     * 界面突然把我踢出去了"，而用户什么也没做错。
     */
    if (result?.token) setAuthToken(result.token)

    state.accountNote = result?.tokensRevoked
      ? '密码已更新。其它设备上的登录已全部退出'
      : '密码已更新'
    return true
  } catch (error) {
    state.accountNote = error.message
    state.accountNoteWarn = true
    return false
  } finally {
    state.accountBusy = false
  }
}

/** 保存本人的非登录资料。邮箱不在这里修改，服务端也会拒绝。 */
export async function saveProfile(profile) {
  state.accountBusy = true
  state.accountNote = ''
  state.accountNoteWarn = false
  try {
    const result = await api.updateProfile(profile)
    state.account = result?.user || state.account
    state.accountNote = '个人资料已更新'
    state.accountNoteWarn = false
    return true
  } catch (error) {
    state.accountNote = error.message
    state.accountNoteWarn = true
    return false
  } finally {
    state.accountBusy = false
  }
}

/**
 * 管理员控制台（账号 / 分组 / 模型 / 用量）搬到了 ./admin.js。
 *
 * 这里**原样再导出一遍**，是为了让组件的 import 一行都不用改 ——
 * 组件那边一律从本文件（stores/app.js）取。拆分要解决的是"这个文件太大没人敢动"，
 * 不该顺带变成一次几十个文件的 import 大搬家。
 *
 * openAdmin / setAdminTab 另外 import 一次：本文件的路由那一段要调它们。
 */
export {
  refreshUsers, loadMoreUsers, setUserSearch, openAdmin, closeAdmin,
  refreshUsage, loadMoreUsage, setUsageDays, setUsageGroup, openUsageRow,
  refreshModels, loadMoreModels, createModel, updateModel, setModelEnabled, deleteModel,
  refreshGroups, loadMoreGroups, createGroup, updateGroup, deleteGroup, setUserGroup,
  setAdminTab, createUser, updateUserProfile, setUserDisabled, setUserRole, resetUserPassword,
  refreshSettings, saveSetting, clearSetting, resetSetting, testSettingsEmail,
  refreshAudit, refreshAuditOperations, refreshAuditTaskRuns, refreshAuditSettings,
  setAuditMode, setAuditPage,
  setAuditFilter, submitAuditFilters, resetAuditFilters, openAuditDetail, closeAuditDetail,
} from './admin.js'
import { openAdmin, resetAuditState, setAdminTab } from './admin.js'


export async function login(username, password) {
  state.loginError = ''
  try {
    const data = await api.login(username, password)
    setAuthToken(data.token)
    state.loginError = ''
    await finishLogin()
  } catch (error) {
    /**
     * 密码是对的，只是账号还没激活（服务端回 403 + details.activationRequired）。
     *
     * 这**不是**一次登录失败，是流程还差一步：回给调用方，让登录框切到
     * 填验证码那一屏。当成普通错误显示的话，用户会对着一个正确的密码反复重试。
     */
    if (error?.details?.activationRequired) {
      return { needActivation: true, username, email: error.details.email || '' }
    }
    state.loginError = error.message || '登录失败'
  }
  return { ok: !state.loginError }
}

/**
 * 注册。
 *
 * 两种结局，由**服务端**决定（前端不猜）：
 *   - 直接发了令牌  → 当场登进去，与登录一条路；
 *   - pendingActivation → 账号建好了但没激活，得再填一次验证码。
 */
export async function register(username, password, email = '') {
  state.loginError = ''
  try {
    const data = await api.register(username, password, email)
    if (data.pendingActivation) {
      return { pendingActivation: true, username, email: data.email || '', expiresAt: data.expiresAt || 0 }
    }
    setAuthToken(data.token)
    await finishLogin()
    return { ok: true }
  } catch (error) {
    state.loginError = error.message || '注册失败'
    return { ok: false }
  }
}

/** 拿验证码换激活。成功即登入 —— 服务端在这一步就把令牌发了 */
export async function activateAccount(username, code) {
  state.loginError = ''
  try {
    const data = await api.activateAccount(username, code)
    setAuthToken(data.token)
    await finishLogin()
    return { ok: true }
  } catch (error) {
    state.loginError = error.message || '激活失败'
    return { ok: false }
  }
}

/** 重发验证码。发信间隔没到时服务端回 429，原样显示给用户（他要知道还得等多久） */
export async function resendActivationCode(username) {
  state.loginError = ''
  try {
    const data = await api.resendActivationCode(username)
    return { ok: true, message: data.message || '验证码已重新发送' }
  } catch (error) {
    state.loginError = error.message || '验证码发送失败'
    return { ok: false }
  }
}

export async function logout() {
  // 先让服务端清理 IdP 令牌（用当前登录态发请求）；失败要明确告知，不能静默当成已登出
  let logoutError = ''
  try {
    await api.logout()
  } catch (error) {
    // showLogin() 会清 banner，所以错误必须交给登录页的错误态，而不是 showBanner
    logoutError = `服务端登出清理失败：${error?.message || '请稍后重试'}`
  }
  resetModelIdentity()
  setAuthToken('')
  state.user = null
  // 角色跟着清：不清的话，换个人登录进来会先看到上一个人的管理员入口
  state.account = null
  state.adminUsers = []
  /**
   * 游标、搜索词和那两个全局计数跟着账号清单一起清。
   *
   * 尤其是游标：留着的话，换个人登录进来第一次"加载更多"会从上一个人翻到的
   * 位置接着往下 —— 于是他看到的第一页账号是从字母 M 开始的。
   */
  state.adminUsersCursor = ''
  state.adminUsersHasMore = false
  state.adminSearch = ''
  state.adminStats = { total: 0, admins: 0 }
  // 用量是按人名列出来的，属于上一个人才看得到的东西：跟账号清单一起清
  state.adminUsage = null
  state.adminUsageCursor = ''
  state.adminUsageHasMore = false
  state.adminUsageOpen = ''
  state.adminUsageTrend = null
  state.adminUsageGroup = 'user'
  /**
   * 审计台账也归零：筛选条件、页码、列表和详情缓存**全都要清**。
   * 不清的话，换个人登录进来会先看到上一个人筛过的那一屏记录 ——
   * 而详情里可能就带着上一个人改过的字段值。
   */
  resetAuditState()
  state.adminTab = 'users'
  state.view = 'chat'
  state.sessions = []
  state.turns = []
  /**
   * 会话也归零，顺带把地址退回 `/`。
   * 不退的话地址栏上还挂着上一个人的会话 id —— 换个人登录进来第一眼看到的
   * 就是别人的链接，而刷新一下还会真的去请求它（然后 404 或者 403）。
   */
  state.activeKey = newSessionKey()
  state.pendingNew = true
  state.models = []
  state.modelId = ''
  state.modelMode = ''
  state.modelNeedsReselect = false
  state.skills = []
  state.draft = ''
  state.attachments = []
  state.composerContext = null
  state.composerError = ''
  state.compacting = false
  showLogin(logoutError)
}

export { getDevUsername, setDevUsername }

/**
 * 本地有没有身份的痕迹。**同步**，只用来在 `/market` 上分岔（见 App.vue）。
 *
 * 它回答不了"这个人现在登录着没有" —— sso 模式的登录态是一个 HttpOnly Cookie，
 * JS 看不见。所以它只在 password / dev 两种模式下说得准，而这正好是需要它的场合：
 * 分不清的时候按访客算，代价是 sso 用户在市场页刷新会看到那个不带侧栏的版本，
 * 内容一模一样，页上也有回应用的入口。反过来猜错的代价大得多 ——
 * 一个真访客会被 401 踢去 SSO 登录页，而那一页存在的意义就是不用登录也能看。
 */
export function hasStoredIdentity() {
  return Boolean(getAuthToken() || getDevUsername())
}

/**
 * 发送与流式（含断线重连）搬到了 ./chat.js。
 * 它与 sessions.js / artifacts.js 互相 import，理由见 sessions.js 开头。
 */
export { send, stop } from './chat.js'

/* ═══════════════ 地址栏 ═══════════════ */

/**
 * 正在按地址改状态。**这期间不许反向写地址**：
 * 切一次会话要经过好几个中间态（先 view='chat'，再换 activeKey），
 * 每个中间态都写一次的话，用户按一下返回键，历史里会多出两三条他没去过的地址。
 */
let applyingUrl = false

/**
 * 状态 → 地址。
 *
 * 这里只同步 pathname，保留查询和片段。
 */
function syncUrl({ replace = false } = {}) {
  if (state.needLogin || isRedirectingToLogin()) return
  const path = pathFor(state)
  if (path === location.pathname) return
  history[replace ? 'replaceState' : 'pushState'](null, '', `${path}${location.search}${location.hash}`)
}

/**
 * 状态一变就把地址跟上。**在这里盯着，而不是在每个入口后面补一行 pushState** ——
 * 能改变去处的地方有十几个（侧栏、作品卡片上的"继续改它"、Esc、向导、删除当前会话…），
 * 逐个补一定会漏，而漏掉的那条的表现是"地址栏在说一个我已经离开的页面"。
 *
 * 取值函数直接用 pathFor：它读哪几个字段，这个 watch 就跟哪几个字段，不用另抄一份依赖清单。
 */
watch(
  /**
   * 加载中不算数。
   *
   * 会话是"先切过去、再等历史回来"的（见 openSession），而切过去的那一刻
   * `pendingNew` 可能还是 true —— 本地列表里没有它（搜索结果、别的项目、已归档）。
   * 这时候写地址会写出一条 `/`，等历史回来再写一条 `/c/<key>`：
   * 用户点了一次，历史里多出两条，按返回键第一下像是没反应。
   */
  () => (state.loadingSession ? '' : pathFor(state)),
  (path) => {
    // booted 之前地址是**输入**不是输出（见 bootAfterLogin 末尾那次 replace）
    if (path && state.booted && !applyingUrl) syncUrl()
  },
)

export function openAgents() {
  state.panel = ''
  state.artifactDetail = null
  state.view = 'agents'
}

export function openConnectors() {
  state.panel = ''
  state.artifactDetail = null
  state.view = 'connectors'
}

export function openMemory() {
  state.panel = ''
  state.artifactDetail = null
  state.view = 'memory'
}

/**
 * 定时任务。**和记忆、连接器一样是一页**，不再是抽屉。
 * 进页时顺手刷新清单 —— 那是这一页的全部内容，空着等刷新比让用户自己去点好。
 */
export function openCron() {
  state.panel = ''
  state.artifactDetail = null
  state.view = 'cron'
  refreshCrons()
}

export function openSkills() {
  state.panel = ''
  state.artifactDetail = null
  state.view = 'skills'
}

/**
 * 地址 → 状态。冷启动、登录之后、浏览器前进/后退都走这一条。
 *
 * 认不出或者去不了（功能没开、不是管理员）时一律落回对话：
 * 一个打不开的地址应该退化成"进到了首页"，而不是一块空白。
 */
async function applyRoute(route) {
  applyingUrl = true
  try {
    if (route.name === 'agents' && state.features.agents) {
      openAgents()
      return
    }
    if (route.name === 'connectors') {
      openConnectors()
      return
    }
    if (route.name === 'memory' && state.features.memory) {
      openMemory()
      return
    }
    if (route.name === 'cron' && state.features.cron) {
      openCron()
      return
    }
    if (route.name === 'skills') {
      openSkills()
      return
    }
    if (route.name === 'artifacts' && state.features.artifacts) {
      await openLibrary()
      // 直接摊开某一份。取不到（删了、换了账号）时 openArtifact 自己会在库里留一句话
      if (route.artifactId) await openArtifact(route.artifactId)
      return
    }
    if (route.name === 'market' && state.features.artifactMarket) {
      await openMarket()
      return
    }
    /**
     * 管理台要**先确认自己是管理员**再进。
     * 判定当然在服务端（这里少判一次只是界面难看，服务端少判一次是越权），
     * 但不判的话，普通用户手敲 /admin 会进到一个所有接口都 403 的空表 ——
     * 那比"回到对话"更让人以为是坏了。
     */
    if (route.name === 'admin' && state.account?.role === 'admin') {
      state.adminTab = ADMIN_TABS.includes(route.tab) && (route.tab !== 'market' || canManageAgentMarket()) ? route.tab : ADMIN_TABS[0]
      await openAdmin()
      await setAdminTab(state.adminTab)
      return
    }

    state.view = 'chat'
    state.panel = ''
    const key = route.name === 'chat' ? route.sessionKey : ''
    if (key && key === state.activeKey) return
    /**
     * 这一轮还在跑：openSession 和 startNewSession 都会拒绝（切走会把流式结果丢在半路）。
     * **必须在这里说一声**，否则用户按了返回键什么都没发生，看起来就是页面卡住了。
     * 地址由调用方改回状态真正在的那一条（见 onPopState）。
     */
    if (state.live) {
      showBanner('这一轮还在跑，想切走的话先按停止')
      return
    }
    if (key) {
      if (!await openSession(key)) showBanner('这条对话打不开了 —— 可能已被删除，或者服务重启后它没有留存')
      return
    }
    /**
     * `/` = 新对话。**已经在一条没落库的新对话上时什么都不做** ——
     * 那时候再开一条只会把刚打了一半的草稿换到另一个键下面，看起来就是"字没了"。
     */
    if (!state.pendingNew) startNewSession()
  } finally {
    applyingUrl = false
  }
}

/**
 * 冷启动：**在挂载之前**（见 main.js）把地址栏读进状态。
 *
 * ── 为什么必须同步、必须在 mount 之前 ──────────────────────────────────
 *
 * 从前地址是在 boot() 的**末尾**才被读的（bootAfterLogin → applyRoute），而 boot 要等
 * healthz、模型、技能、会话列表…一串请求。这中间界面已经画出来了，画的是
 * `state.view` 的初值 —— 也就是聊天页。于是刷新 /admin/models 的观感是
 * "先开聊天页，再跳过去"，跟"地址是假的"没有区别。
 *
 * 这个函数把那件事提前到第一帧：地址说哪一页，第一帧就是哪一页。**它只搬状态、
 * 不发请求** —— 数据仍然由 boot 去取，各页自己画"正在加载"。
 *
 * 拿不准的那些（这个人是不是管理员、作品库有没有开）**这里一律不判**：
 * 判定要等 healthz 和 /me，而那是 applyRoute 的活。乐观地先画上，boot 之后
 * 发现去不了再落回对话 —— 反过来（先画对话，确认能去再切）就是现在这个 bug。
 *
 */
export function initRoute() {
  const route = parsePath()
  const params = new URLSearchParams(location.search)
  state.embed = params.get('embed') === '1'
  state.history = params.get('history') !== '0'
  state.targetAgentId = params.has('agentId') || state.embed ? params.get('agentId') ?? '' : null

  // 分享页和访客市场页由 App.vue 直接按地址接管，不经过这份状态
  if (route.name === 'share') return

  if (route.name === 'login' && !state.embed) {
    state.needLogin = true
  } else if (state.embed) {
    state.view = 'chat'
    state.loadingSession = true
  } else if (route.name === 'admin') {
    state.view = 'admin'
    state.adminTab = ADMIN_TABS.includes(route.tab) ? route.tab : ADMIN_TABS[0]
  } else if (route.name === 'artifacts') {
    state.view = 'artifacts'
  } else if (route.name === 'agents') {
    openAgents()
  } else if (route.name === 'connectors') {
    openConnectors()
  } else if (route.name === 'memory') {
    openMemory()
  } else if (route.name === 'cron') {
    openCron()
  } else if (route.name === 'skills') {
    openSkills()
  } else if (route.name === 'market') {
    state.view = 'market'
  } else {
    /**
     * 对话页。`loadingSession` 一开始就是 true —— 不论 `/c/<key>` 还是 `/`，
     * boot 都会去开一条会话，这中间该显示"正在加载"，而不是新对话那屏引导语
     * （那屏一闪而过之后被历史消息顶掉，看起来同样像是画错了页）。
     * 真的没有会话可开时由 bootAfterLogin 关掉它。
     */
    state.loadingSession = true
    if (state.history && route.sessionKey) {
      state.activeKey = route.sessionKey
      // 地址里点名了某条会话，就不是"还没发出第一条消息的新对话"
      state.pendingNew = false
    }
  }

}

export function authUnknown() {
  return (!state.authReady && !state.needLogin && !hasStoredIdentity()) || isRedirectingToLogin()
}

/** 浏览器的前进/后退。地址已经变好了，这里只负责把状态搬过去 */
async function onPopState() {
  if (state.needLogin || parsePath().name === 'login') {
    location.reload()
    return
  }
  await applyRoute(parsePath())
  /**
   * 状态没跟上时把地址改回来（这一轮还在跑时 openSession 会拒绝切换）。
   * 不改的话，地址栏在说一件没有发生的事 —— 而下一次刷新就会当真。
   */
  syncUrl({ replace: true })
}

/* ═══════════════ 启动 ═══════════════ */

function showLogin(error = '') {
  history.replaceState(null, '', '/login')
  state.loginError = error
  state.needLogin = true
  state.loadingSession = false
  hideBanner()
}

function requireLogin() {
  const methods = loginMethods(state.health)
  if (state.embed) {
    if (methods.oidc) {
      saveLoginTarget()
      if (startOidcLogin({ automatic: true })) return '正在跳转到 SSO 登录…'
    }
    const message = '登录已失效，请在宿主应用中重新登录'
    showBanner(message)
    return message
  }
  if (location.pathname === '/login') {
    setAuthToken('')
    state.account = null
    return ''
  }
  if (state.needLogin) return ''
  if (!methods.password && !methods.oidc) return ''
  setAuthToken('')
  state.account = null
  saveLoginTarget()
  if (methods.oidc && startOidcLogin({ automatic: true })) return '正在跳转到 SSO 登录…'
  showLogin()
  return '需要登录'
}

async function finishLogin(identity) {
  identity ??= await api.me({ handleLogin: false })
  clearOidcAttempt()
  if (location.pathname === '/login') {
    history.replaceState(null, '', takeLoginTarget())
    initRoute()
  }
  state.needLogin = false
  await bootAfterLogin(identity)
}

/**
 * healthz 之后拉取全部数据的公共逻辑。
 * 登录成功后和首次 boot 都走这里。
 *
 * `route` 是这次要落到哪一页。默认读地址栏 —— 冷启动读的是用户粘进来的那条链接，
 * 登录后由 finishLogin 先恢复被拦下的目标地址。
 */
async function bootAfterLogin(identity) {
  const route = parsePath()
  if (identity) {
    state.account = identity.account || null
    state.user = identity.user || null
  }
  state.features = state.health?.features || {}
  state.projectId = localStorage.getItem(PROJECT_KEY) || ''
  state.agentId = state.targetAgentId === null ? localStorage.getItem(AGENT_KEY) || '' : ''
  if (state.targetAgentId !== null) state.agents = []

  await refreshProjects()
  if (state.needLogin || isRedirectingToLogin()) return
  await Promise.all([
    loadModels(),
    loadSkills(),
    // 侧栏画哪几行由服务端说了算（见 src/menu/store.js）。**跟着这一批取**，
    // 不另起一个 await：它和别的清单一样只是"首屏要的东西"，多等一下没有好处
    loadMenu(),
    refreshSessions(),
    // 拿自己的角色。管理员入口画不画靠它 —— 而**判定在服务端**，
    // 这里少判一次只是界面难看，服务端少判一次是越权
    state.features.accounts && !identity ? loadAccount() : null,
    state.features.memory ? loadMemory() : null,
    state.features.cron ? refreshCrons() : null,
    // 不拉的话，侧栏「作品」后面那个数字要等用户点进作品库才变准
    state.features.artifacts ? refreshArtifacts() : null,
  ])

  if (state.needLogin || isRedirectingToLogin()) return

  // 模型清单会初始化当前身份，之后再取该账号的市场徽标与私有应用。
  await refreshAgents()
  if (state.needLogin || isRedirectingToLogin()) return
  if (state.targetAgentId !== null) state.agentId = state.targetAgentId

  /**
   * 先把对话摆好，再盖上要去的那一页。
   *
   * 顺序不能反：作品库、市场、管理台都不是"另一个应用"，从它们退回来（Esc、关闭按钮）
   * 落到的是对话 —— 那时候后面得有东西，不能是一片空白。
   * （也不能反过来先 applyRoute：`/artifacts/<id>` 已经摊开的那一份会被
   * openSession 的"切会话就收起详情"清掉。）
   *
   * `keepView` 是这个顺序能成立的前提：目标不是对话时，这一步只是**在背后备一份**，
   * 不许把 initRoute 已经立好的那一页掰回聊天页 —— 那正是"每次都先闪一下对话"的由来。
   */
  const background = !state.embed && route.name !== 'chat'
  if (!state.history || (state.targetAgentId !== null && !route.sessionKey)) {
    startNewSession()
    state.loadingSession = false
  } else if (route.name === 'chat' && route.sessionKey) {
    if (!await openSession(route.sessionKey)) {
      showBanner('这条对话打不开了 —— 可能已被删除，或者服务重启后它没有留存')
    }
  } else {
    const last = state.sessions[0]
    if (last) await openSession(last.sessionKey, { keepView: background })
    // 一条会话都没有：没人会去关 initRoute 点起来的那盏"正在加载"，这儿得自己关
    else { loadDraft(); state.loadingSession = false }
  }
  if (background) await applyRoute(route)

  state.booted = true
  /**
   * 对齐一次：`/admin` 补成 `/admin/users`、功能没开的那些落回 `/`、
   * 落在 `/` 上时补成刚打开的那条会话的地址（于是这一页从此可以复制给别人）。
   *
   * **replace 而不是 push**：这仍然是用户的同一次进入，不该在历史里多出一条 ——
   * 不然按一下返回键会回到"同一个页面的上一个写法"，看起来像什么都没发生。
   */
  syncUrl({ replace: true })
}

export async function boot() {
  // 前进/后退。只在应用外壳里挂 —— 分享页没有第二个去处可去
  window.addEventListener('popstate', onPopState)

  const callback = takeOidcCallback()
  onNeedLogin(requireLogin)

  try {
    state.health = await api.health()
  } catch {
    state.loginError = '服务端连不上，检查 agent 是否在跑'
    showBanner(state.loginError)
  }

  if (state.health?.authMode === 'dev' && !getDevUsername()) setDevUsername('dev')
  const methods = loginMethods(state.health)
  if (callback) {
    markOidcAttempt()
    try {
      if (!methods.oidc || callback.error !== null || !callback.code) throw new Error(callback.error || 'SSO 登录失败，请重试')
      const data = await api.oidcExchange(callback.code)
      if (!data?.token) throw new Error('SSO 登录未返回令牌，请重试')
      setAuthToken(data.token)
      history.replaceState(null, '', '/login')
      await finishLogin()
    } catch (error) {
      setAuthToken('')
      if (state.embed) showBanner(error.message || 'SSO 登录失败，请重试')
      else showLogin(error.message || 'SSO 登录失败，请重试')
    } finally {
      state.authReady = true
    }
    return
  }

  try {
    if (!state.embed && location.pathname === '/login' && !getAuthToken() && (methods.password || methods.oidc)) {
      state.needLogin = true
      return
    }
    if (state.embed || methods.password || methods.oidc) {
      const identity = await api.me({ handleLogin: false })
      if (location.pathname === '/login' && !state.embed) {
        takeLoginTarget()
        history.replaceState(null, '', '/')
        initRoute()
      }
      await finishLogin(identity)
    } else if (location.pathname === '/login' && !state.embed) {
      if (state.health?.authMode === 'dev' || state.health?.authMode === 'none') {
        history.replaceState(null, '', '/')
        state.needLogin = false
        await bootAfterLogin()
      } else if (state.health) {
        state.loginError = '本部署未启用登录方式'
      }
    } else {
      await bootAfterLogin()
    }
  } catch (error) {
    if (error.status === 401) requireLogin()
    else if (state.needLogin) state.loginError = `身份验证失败：${error.message}`
    else showBanner(`身份验证失败：${error.message}`)
  } finally {
    state.authReady = true
    state.loadingSession = false
  }
}
