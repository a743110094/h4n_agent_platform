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
 * 所以这里把三件事分开：
 *   - localStorage 里的 `MODEL_KEY`：用户**明确**选过的真实模型（默认值不写盘）
 *   - `state.modelMode`：上一次刷新时服务端说的生效模式（`faux` / `db` / `platform` / `direct`）
 *   - `state.modelId`：当前界面和请求实际使用的模型
 *
 * 每次对话与显式指定模型的压缩前都刷新 `/healthz` 与 `/v1/models?refresh=1`：
 *   - 真 → 假：保留用户原来的明确真实选择，本次请求改用当前清单里的假模型
 *   - 假 → 真：只恢复用户明确选过且刷新后仍在清单里的真实模型；否则阻止并要求重选
 *   - 刷新失败（含接口报错、平台缓存兜底 stale）：不修改状态、不发对话/压缩请求
 */
import { api } from '../lib/api.js'
import { MODEL_KEY, state } from './state.js'
import { reportLoadError, showBanner } from './ui.js'

/** 用户明确选过的真实模型 ID。没选过时返回空串，默认值不算明确选择。 */
export function explicitModelId() {
  return localStorage.getItem(MODEL_KEY) || ''
}

function hasModel(models, id) {
  return Boolean(id) && models.some((model) => model.id === id)
}

/**
 * 启动时读取模型清单。只初始化状态，不强制刷新上游；模式来自首屏 `/healthz`。
 */
export async function loadModels() {
  try {
    const data = await api.models()
    // 对外的模型字段是 `id`（见 toPublicModels）；llmToken 那些永不下发
    state.models = data.models || []
    state.modelMode = state.health?.llmMode || ''
    const saved = explicitModelId()
    if (state.modelMode === 'faux') {
      // 假模型清单里只有假模型；用户原来明确选过的真模型仍然留在盘上
      state.modelId = state.models[0]?.id || ''
      state.modelNeedsReselect = false
    } else if (hasModel(state.models, saved)) {
      state.modelId = saved
      state.modelNeedsReselect = false
    } else if (saved) {
      // 明确选过的模型已经不在可用清单里：不静默退回默认模型
      state.modelId = ''
      state.modelNeedsReselect = true
    } else {
      state.modelId = state.models[0]?.id || ''
      state.modelNeedsReselect = false
    }
    state.user = data.user || null
    if (data.stale) showBanner('模型清单来自缓存（平台暂时取不到最新的），可继续使用')
  } catch (error) {
    reportLoadError(
      '模型清单获取失败',
      // requestId 拼进消息里：用户拿一条报错来问时，凭它就能在服务端日志里定位那次请求
      { ...error, message: `${error.message}${error.requestId ? `（requestId ${error.requestId}）` : ''}` },
    )
  }
}

/**
 * 用户明确换了一个真实模型。假模型期间清单里只有一个假模型，不覆盖之前明确选过的真模型。
 */
export function setModel(id) {
  state.modelId = id
  state.modelNeedsReselect = false
  if (state.modelMode !== 'faux') localStorage.setItem(MODEL_KEY, id)
}

/**
 * 发对话 / 压缩前刷新可用模型与生效模式。
 * @returns {Promise<{ok: true, mode: string} | {ok: false}>}
 */
export async function refreshModelAccess() {
  try {
    const [health, data] = await Promise.all([api.health(), api.models(true)])
    const models = data.models || []
    if (data.stale) {
      showBanner('模型清单刷新失败（平台暂时取不到最新的），未发送请求，请稍后重试')
      return { ok: false }
    }
    state.health = health || state.health
    state.features = health?.features || state.features
    state.models = models
    state.modelMode = health?.llmMode || ''
    return { ok: true, mode: state.modelMode }
  } catch (error) {
    if (error?.status === 401 || error?.redirecting) return { ok: false }
    showBanner(`模型清单刷新失败：${error.message}${error.requestId ? `（requestId ${error.requestId}）` : ''}，未发送请求，请稍后重试`)
    return { ok: false }
  }
}

/**
 * 刷新并解析出这次操作可以使用的模型。
 *
 * @returns {Promise<{ok: true, modelId: string, explicit: boolean} | {ok: false}>}
 *   `explicit` 表示请求是否应把 `modelId` 作为明确指定的模型带出去；
 *   没明确选过模型时，普通对话使用默认模型，而压缩保持不传 `model` 的原语义。
 */
export async function resolveModelForAction() {
  const previousMode = state.modelMode
  const refreshed = await refreshModelAccess()
  if (!refreshed.ok) return { ok: false }

  const { mode } = refreshed
  const models = state.models
  const saved = explicitModelId()
  const explicitAvailable = hasModel(models, saved) ? saved : ''

  if (!models.length) {
    state.modelId = ''
    showBanner('没有可用于本次操作的模型，请重新选择模型或联系管理员')
    return { ok: false }
  }

  if (mode === 'faux') {
    const fake = models[0].id
    state.modelId = fake
    state.modelNeedsReselect = false
    return { ok: true, modelId: fake, explicit: Boolean(saved) }
  }

  /**
   * 从假模型切回真模型（上一次刷新看到的是 faux / 当前被要求重选）：
   * **只能**恢复用户明确选过、刷新后仍有权的真实模型。默认值不能当明确选择。
   */
  if (previousMode === 'faux' || state.modelNeedsReselect) {
    if (explicitAvailable) {
      state.modelId = explicitAvailable
      state.modelNeedsReselect = false
      return { ok: true, modelId: explicitAvailable, explicit: true }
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

  // 仍是真模型模式：保留刷新后仍然有效的当前选择
  if (hasModel(models, state.modelId)) {
    return { ok: true, modelId: state.modelId, explicit: Boolean(saved) }
  }
  if (explicitAvailable) {
    state.modelId = explicitAvailable
    return { ok: true, modelId: explicitAvailable, explicit: true }
  }
  if (saved) {
    state.modelId = ''
    state.modelNeedsReselect = true
    showBanner('之前选择的模型已不可用或已失权，请重新选择可用模型后再继续')
    return { ok: false }
  }
  // 从没明确选过：沿用原来的默认模型语义
  state.modelId = models[0].id
  return { ok: true, modelId: state.modelId, explicit: false }
}
