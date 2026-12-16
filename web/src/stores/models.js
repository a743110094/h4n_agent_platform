/**
 * 模型选择：用户明确选过的模型、当前运行期模式，以及发请求前的可用模型刷新。
 *
 * ── 为什么不能只看 `state.modelId` ──────────────────────────────────────
 *
 * 模型来源可以被管理员在运行期切到假模型再切回来，而旧页面不会重新启动。
 * 页面里留着的 `state.modelId` 可能是切走之前的真模型 ID；直接拿它发对话或压缩，
 * 服务端会按当前清单校验并回 400。另一方面，UI 里那个"没选过时默认显示第一个"
 * 的值不是用户的明确选择 —— 假模型切回真模型时把它当成选择恢复，等于静默换了模型。
 *
 * 所以这里把四件事分开：
 *   - 当前页面登录期间用户明确选过的真实模型，不继承其他页面或旧全局记录
 *   - `state.models` / `state.modelId`：服务端同一次 /v1/models 响应给出的可用清单与当前选择
 *   - `state.modelMode`：同一次响应顶层的 `faux`（假模式 'faux' / 真模式 'real'）
 *   - `state.modelNeedsReselect`：明确选择在刷新后不可用/失权，必须重新选择才能继续
 *
 * 启动加载、聊天与压缩都以 `GET /v1/models`（含 `refresh=1`）的**同一次响应**为准，
 * 顶层必须同时带 `faux:boolean` 与 `fauxModelId:string|null`：
 *   - 真 → 假：本次请求改用 `fauxModelId`（实际假模型），保留用户原来的明确真实选择
 *   - 假 → 真：只恢复用户明确选过且刷新后仍在清单里的真实模型；否则阻止并要求重选，
 *     绝不回落清单里的第一个真实模型，默认值也不能当明确选择
 *   - 模式/清单错配、缺失字段、stale 缓存或请求失败：不修改模式、不盲发
 *   - 未指定模型的压缩由调用方按 `explicit` 决定不传 `model`，保留服务端原语义与权限检查
 */
import { api, captureIdentity } from '../lib/api.js'
import { state } from './state.js'
import { reportLoadError, showBanner } from './ui.js'

let pageIdentity
let pageUsername
let choice = ''

export function resetModelIdentity() {
  pageIdentity = null
  pageUsername = ''
  choice = ''
}

export function currentModelIdentity() {
  if (pageIdentity?.current() && !state.needLogin && pageUsername &&
      state.user?.username === pageUsername && (!state.account || state.account.username === pageUsername)) {
    return pageIdentity
  }
  showBanner('登录身份已变化，请刷新页面后再试')
  return null
}

export function explicitModelId() {
  return state.user?.username === pageUsername ? choice : ''
}

function hasModel(models, id) {
  return Boolean(id) && models.some((model) => model.id === id)
}

function invalid(message) {
  return { ok: false, message: `模型清单响应无效：${message}，未发送请求，请稍后重试` }
}

/**
 * 校验 /v1/models 响应：模式和清单必须来自同一次 access 快照。
 * 缺失字段、类型不对或 faux / fauxModelId / models 互相矛盾都拒绝。
 */
export function validateModelResponse(data) {
  if (!data || typeof data !== 'object') return invalid('响应不是对象')
  if (!Array.isArray(data.models)) return invalid('缺少模型清单')
  if (typeof data.faux !== 'boolean') return invalid('缺少顶层 faux 模式标记')
  if (!Object.prototype.hasOwnProperty.call(data, 'fauxModelId')) return invalid('缺少顶层 fauxModelId')
  if (data.fauxModelId !== null && (typeof data.fauxModelId !== 'string' || !data.fauxModelId.trim())) {
    return invalid('fauxModelId 必须是字符串或 null')
  }
  const ids = data.models.map((model) => model?.id).filter((id) => typeof id === 'string' && id)
  if (ids.length !== data.models.length) return invalid('模型清单里有无效条目')
  if (data.faux) {
    if (typeof data.fauxModelId !== 'string') return invalid('假模式缺少实际假模型 ID')
    if (!ids.length || ids.some((id) => id !== data.fauxModelId)) return invalid('假模式清单与 fauxModelId 不一致')
  } else if (data.fauxModelId !== null) {
    return invalid('真模式不应返回 fauxModelId')
  }
  if (data.stale) return { ok: false, stale: true, message: '模型清单来自缓存（平台暂时取不到最新的），未发送请求，请稍后重试' }
  return {
    ok: true,
    models: data.models,
    faux: data.faux,
    fauxModelId: data.fauxModelId,
    user: data.user || null,
  }
}

function applyAccess(parsed) {
  state.models = parsed.models
  state.modelMode = parsed.faux ? 'faux' : 'real'
}

function readSavedChoice(models) {
  const saved = explicitModelId()
  return saved && hasModel(models, saved) ? saved : ''
}

/**
 * 启动时读取模型清单：模式、清单与假模型 ID 都只认这一次响应，不拼接 /healthz。
 */
export async function loadModels() {
  resetModelIdentity()
  const identity = captureIdentity()
  pageIdentity = identity
  try {
    const data = await api.models(false, identity)
    if (pageIdentity !== identity || !identity.current()) return false
    const parsed = validateModelResponse(data)
    if (!parsed.ok) {
      state.models = []
      state.modelId = ''
      state.modelMode = ''
      state.modelNeedsReselect = true
      showBanner(parsed.message)
      return false
    }
    applyAccess(parsed)
    pageUsername = parsed.user?.username
    state.user = parsed.user
    state.modelId = parsed.faux ? parsed.fauxModelId : parsed.models[0]?.id || ''
    state.modelNeedsReselect = false
    return true
  } catch (error) {
    if (pageIdentity !== identity || !identity.current()) return false
    state.models = []
    state.modelId = ''
    state.modelMode = ''
    state.modelNeedsReselect = true
    reportLoadError(
      '模型清单获取失败',
      // requestId 拼进消息里：用户拿一条报错来问时，凭它就能在服务端日志里定位那次请求
      { ...error, message: `${error.message}${error.requestId ? `（requestId ${error.requestId}）` : ''}` },
    )
    return false
  }
}

/**
 * 用户明确换了一个真实模型。假模型期间清单里只有假模型，不覆盖之前明确选过的真模型。
 */
export function setModel(id) {
  if (!currentModelIdentity() || !hasModel(state.models, id)) return
  state.modelId = id
  state.modelNeedsReselect = false
  if (state.modelMode === 'real') choice = id
}

async function fetchModelAccess(refresh) {
  try {
    const identity = currentModelIdentity()
    if (!identity) return { ok: false }
    const data = await api.models(refresh, identity)
    if (identity !== pageIdentity || identity !== currentModelIdentity()) return { ok: false }
    const parsed = validateModelResponse(data)
    if (parsed.ok && parsed.user?.username !== pageUsername) return invalid('账号不一致')
    return parsed
  } catch (error) {
    if (error?.status === 401 || error?.redirecting) return { ok: false, silent: true }
    return {
      ok: false,
      message: `模型清单刷新失败：${error.message}${error.requestId ? `（requestId ${error.requestId}）` : ''}，未发送请求，请稍后重试`,
    }
  }
}

/**
 * 发对话 / 压缩前刷新可用模型与模式（只调用 /v1/models?refresh=1）。
 * @returns {Promise<{ok: true, mode: string} | {ok: false, cancelled?: boolean}>}
 */
export async function refreshModelAccess({ isCurrent = () => true } = {}) {
  const parsed = await fetchModelAccess(true)
  if (!parsed.ok) {
    if (isCurrent() && parsed.message) showBanner(parsed.message)
    return { ok: false, cancelled: !isCurrent() }
  }
  if (!isCurrent()) return { ok: false, cancelled: true }
  applyAccess(parsed)
  return { ok: true, mode: state.modelMode }
}

/**
 * 刷新并解析出这次操作可以使用的模型。
 *
 * @param {{isCurrent?: () => boolean}} [options] 等待刷新期间归属是否仍然有效；
 *   失效时立即取消，不提交响应、不弹提示、不返回可用模型。
 * @returns {Promise<{ok: true, modelId: string, explicit: boolean, mode: string} | {ok: false, cancelled?: boolean}>}
 *   `explicit` 表示用户是否明确选过模型；没明确选过时，普通对话按当前默认模型发送，
 *   而压缩保持不传 `model` 的原语义。
 */
export async function resolveModelForAction({ isCurrent = () => true } = {}) {
  const previousMode = state.modelMode
  const parsed = await fetchModelAccess(true)
  if (!parsed.ok) {
    if (!isCurrent()) return { ok: false, cancelled: true }
    if (parsed.message) showBanner(parsed.message)
    return { ok: false }
  }
  if (!isCurrent()) return { ok: false, cancelled: true }

  applyAccess(parsed)
  const models = state.models
  const saved = readSavedChoice(models)
  const hadSaved = Boolean(explicitModelId())
  const mode = state.modelMode

  if (parsed.faux) {
    state.modelId = parsed.fauxModelId
    state.modelNeedsReselect = false
    return { ok: true, modelId: parsed.fauxModelId, explicit: hadSaved, mode }
  }

  if (!models.length) {
    state.modelId = ''
    if (previousMode !== 'real') state.modelNeedsReselect = true
    showBanner('没有可用于本次操作的模型，请重新选择模型或联系管理员')
    return { ok: false }
  }

  /**
   * 从假模型切回真模型（或上次明确选择已失效 / 启动清单曾无效）：
   * **只能**恢复用户明确选过、刷新后仍有权的真实模型。列表第一个真实模型绝不能兜底。
   */
  if (previousMode === 'faux' || state.modelNeedsReselect || previousMode === '') {
    if (saved) {
      state.modelId = saved
      state.modelNeedsReselect = false
      return { ok: true, modelId: saved, explicit: true, mode }
    }
    state.modelId = ''
    state.modelNeedsReselect = true
    showBanner(
      previousMode === 'faux'
        ? '模型已从假模型切回真实模型，但之前没有明确选择可用的真实模型（或原模型已失权）—— 请先重新选择模型再继续'
        : '之前选择的模型已不可用或已失权，请重新选择可用模型后再继续',
    )
    return { ok: false }
  }

  // 仍是真模型模式：保留刷新后仍然有效的明确选择；默认选择失效时可沿用原来的默认语义
  if (saved) {
    state.modelId = saved
    return { ok: true, modelId: saved, explicit: true, mode }
  }
  if (hadSaved) {
    state.modelId = ''
    state.modelNeedsReselect = true
    showBanner('之前选择的模型已不可用或已失权，请重新选择可用模型后再继续')
    return { ok: false }
  }
  if (previousMode === 'real' && hasModel(models, state.modelId)) {
    return { ok: true, modelId: state.modelId, explicit: false, mode }
  }
  // 启动时没读到有效清单（或清单没变但当前显示值失效）：只允许刷新后重新确认默认模型
  state.modelId = models[0].id
  state.modelNeedsReselect = false
  return { ok: true, modelId: state.modelId, explicit: false, mode }
}
