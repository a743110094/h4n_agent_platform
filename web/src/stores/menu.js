/**
 * 侧栏菜单：**服务端给什么画什么**，以及管理台那一页的读写。
 *
 * ── 为什么清单不在这个文件里 ────────────────────────────────────────────
 *
 * 从前后台各存一份的做法有一个固定的坏结局：两边慢慢长出不一致，而现象是
 * "后台明明开了、界面上没有"（或者反过来，界面上挂着一个后台管不到的入口）。
 * 所以清单**只有一份**，在 src/menu/store.js 里；这里只做三件事：
 *
 *   1. 取回来放进 state（一个 boot 一次）；
 *   2. 告诉组件"这一项现在是不是所在的地方"、"后面那个数字是多少"；
 *   3. 管理台改完之后**立刻重取** —— 改的是自己眼下看的这条侧栏。
 *
 * 这个文件不认识任何一个具体的菜单项：`target` 怎么变成一次动作，在
 * stores/app.js:MENU_OPENERS 那一张表里（那是唯一需要它的地方）。
 *
 * ── 依赖只有 api 和 state ───────────────────────────────────────────────
 *
 * 与 stores/admin.js 同一个理由：菜单的活就是"拿一份清单、改一条记录"。
 * 哪天它开始 import 对话或作品那边的东西了，多半是有个功能放错了地方。
 * （反过来是允许的：admin.js 要调 refreshAdminMenu，它 import 这个文件。）
 */
import { api } from '../lib/api.js'
import { state } from './state.js'

/* ── 画侧栏 ── */

/**
 * 取这个人的菜单。
 *
 * 失败时**留空**而不是退回一份写死的默认菜单：写死一份就是把清单复制回前端
 * （见文件头），而"少画几行"至少是一个诚实的失败。
 * 这里也不弹横幅：侧栏空一截不挡住任何操作，而横幅会盖在正在进行的对话上。
 */
export async function loadMenu() {
  state.menuLoading = true
  try {
    const data = await api.menu()
    state.menu = data.items || []
  } catch {
    state.menu = []
  } finally {
    state.menuLoading = false
  }
}

/**
 * 菜单项后面那个数字从哪儿来。
 *
 * 服务端只给一个「徽标键」（`badge`），数来自前端自己手上已经加载的清单 ——
 * 那些数本来就在 state 里，为了一个角标再请求一次没有意义
 * （而且"技能有几个"这种事，服务端每次算一遍就是白花一次查询）。
 *
 * 不认识的键（后端加了新徽标、这份前端还没跟上）**不画数字**，而不是画个 0：
 * 0 在那条位置上的意思是很具体的（"一个都没有"），不能拿来当"不知道"。
 */
const BADGES = {
  skills: () => state.skills.length || '–',
  memory: () => state.memory.count || 0,
  crons: () => state.crons.filter((cron) => cron.enabled).length || 0,
  artifacts: () => state.libraryArtifacts.length,
  adminUsers: () => state.adminUsers.length || '',
}

/** 这一项那个数字该显示什么。`null` = 这一项不画数字 */
export function menuBadge(item) {
  const read = BADGES[item?.badge]
  return read ? read() : null
}

/**
 * 这一项现在是不是"当前所在的地方"。
 *
 * 只比 `state.view`：侧栏那几项都是**整页**（对话之外的一个去处），不是盖在对话上
 * 的抽屉 —— 抽屉那几件（项目 / 调试 / 作品详情 / 账号）不在菜单里，
 * 它们本来就没有"当前在哪一页"这回事。
 */
export function isMenuActive(item) {
  return Boolean(item) && state.view === item.target
}

/* ── 管理台「菜单」页 ── */

export async function refreshAdminMenu() {
  if (!state.features.accounts) return
  state.adminMenuLoading = true
  try {
    const data = await api.adminListMenu()
    state.adminMenu = data.items || []
    state.adminNote = ''
    state.adminNoteWarn = false
  } catch (error) {
    state.adminNote = `菜单配置加载失败：${error.message}`
    state.adminNoteWarn = true
  } finally {
    state.adminMenuLoading = false
  }
}

/**
 * 改完之后做两件事：换掉管理台那份清单，**并且重取自己的侧栏**。
 *
 * 少了后一半，管理员改完看到左下角纹丝不动，只能刷新页面才知道生没生效 ——
 * 而"改完没反应"和"改失败"在界面上长得一样。
 */
async function runMenuAction(call, okNote) {
  state.adminBusy = true
  state.adminNote = ''
  state.adminNoteWarn = false
  try {
    const data = await call()
    state.adminMenu = data.items || state.adminMenu
    await loadMenu()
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

export function setMenuVisible(item, enabled) {
  return runMenuAction(
    () => api.adminPatchMenu([{ id: item.id, enabled }]),
    // 说清"对谁生效"：这是部署级的开关，不是管理员自己的偏好
    enabled ? `「${item.label}」已显示（对所有用户）` : `「${item.label}」已隐藏（对所有用户）`,
  )
}

/**
 * 这一项在侧栏里画得出来吗。
 *
 * 两个条件缺一不可：`available`（本部署有没有这个功能）与 `enabled`（管理员开没开）。
 * **两个都得看** —— 只看前者的话，被管理员关掉的那些（库里有记录、但 `/v1/menu`
 * 不下发）还会被当成"看得见"，跨过它们换位，侧栏上照样一动不动。
 */
function showsInSidebar(entry) {
  return Boolean(entry?.available && entry.enabled)
}

/**
 * 上移 / 下移该落在哪一行上（下标）。没有可换的就回 -1。
 *
 * **落点必须是侧栏上真看得见的那一项。** 看不见的（本部署没这个功能、或者被关掉了）
 * 挪过去，侧栏上什么都没变 —— 而"点了没反应"会被当成这个按钮坏了，于是再点一下。
 *
 * 例外是"要挪的那一项自己就看不见"：它本来不在侧栏里，界面上不会有任何反馈可言，
 * 这时候跟相邻那一格换就行（等重新显示出来，位置才是你要的那个）。
 *
 * 纯函数（只吃传进来的数组），所以可以单独测：见 test/menu-move.test.js。
 */
export function moveTargetIndex(list, id, delta) {
  const entries = list || []
  const from = entries.findIndex((entry) => entry.id === id)
  if (from < 0) return -1

  const to = from + delta
  if (to < 0 || to >= entries.length) return -1
  // 自己就不在侧栏里：没有"看得见的变化"这回事，跟相邻那格换
  if (!showsInSidebar(entries[from])) return to

  let target = to
  while (target >= 0 && target < entries.length && !showsInSidebar(entries[target])) target += delta
  return target >= 0 && target < entries.length ? target : -1
}

/**
 * 上移 / 下移一格。
 *
 * 发的是**两项**：自己这一格和落点那一格。只改自己会跟邻居撞号，撞号的先后
 * 只能由服务端兜底（按目录顺序决胜），表现出来就是"点了，没动"。
 */
export function moveMenuItem(item, delta) {
  const list = state.adminMenu
  const from = list.findIndex((entry) => entry.id === item?.id)
  const to = moveTargetIndex(list, item?.id, delta)
  if (from < 0 || to < 0) return Promise.resolve(false)
  return runMenuAction(
    () =>
      api.adminPatchMenu([
        { id: list[from].id, order: to },
        { id: list[to].id, order: from },
      ]),
    '菜单顺序已保存',
  )
}

export function resetMenu() {
  return runMenuAction(
    () => api.adminResetMenu(),
    '菜单已恢复默认：全部显示，按默认顺序',
  )
}
