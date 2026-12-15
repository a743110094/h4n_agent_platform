/**
 * Run 服务：并发预算、每用户配额、活跃 run 登记、任务台账钩子。
 *
 * 为什么单独一层：HTTP 只是入口之一，后面还有定时任务、京ME 通道、OpenAPI。
 * 它们都要走同一套配额与台账，不能各写一遍。
 */
import { randomUUID } from 'node:crypto'

import { AppError, Errors } from '../errors.js'
import { isAbnormalStop } from '../stop-reason.js'
import { runTurn } from './run-turn.js'
import { compactSession } from './compact-turn.js'
import { buildSandboxCredentialEnv } from './sandbox-credentials.js'
import { loadSkills, describeSkills, selectSkills } from './skills.js'
import { buildModel, pickModel } from '../models/model-factory.js'
import { buildApTools } from '../tools/index.js'
import { genuiEnabledFor } from '../genui/flag.js'
import { encodeGenuiControl } from '../sessions/transcript.js'
import { validateValues } from '../../shared/genui/fields.js'
import { genuiSystemPrompt } from '../genui/prompt.js'
import { resolveSkillUiSchema } from '../genui/skills.js'

import { memoryPrompt } from '../memory/capture.js'
import { projectPrompt } from '../projects/store.js'
import { agentSystemPrompt, selectAgentSkills, selectAgentTools } from '../agents/prompt.js'
import { generateTitle } from '../sessions/title.js'

/** 错误码 → HTTP 状态（G3）。400/409/410/403 分别对应"改一改再交"/"已消费"/"已失效"/"不是你的" */
export const GENUI_HTTP_STATUS = {
  invalid_values: 400,
  interaction_not_found: 404,
  interaction_consumed: 409,
  schema_changed: 409,
  forbidden: 403,
  genui_disabled: 400,
  skill_unavailable: 409,
  run_busy: 429,
}

/**
 * GenUI 提交在"没被接受"时的错误。**与普通业务错误分开**：这些是结构化的、
 * 要带 code 与 fieldErrors 给前端区分"可修复（保留草稿）"与"转只读失效"。
 */
class GenuiRejection extends Error {
  constructor(code, message, { fieldErrors = {}, status } = {}) {
    super(message)
    this.name = 'GenuiRejection'
    this.code = code
    this.fieldErrors = fieldErrors
    this.httpStatus = status || GENUI_HTTP_STATUS[code] || 400
  }
}

export function createRunService({
  config, logger, store, sandbox, broker, metrics, workspace = null,
  skillManager = null, memory = null, memoryCapture = null, projects = null, crons = null,
  artifacts = null, usage = null, registry = null, quota = null, agents = null,
  genuiStore = null,
}) {
  const active = new Map() // runId -> { username, abort, startedAt, source }
  const perUser = new Map() // username -> count

  /**
   * 事件缓冲。传了才开断线重连（见 src/agent/run-registry.js）。
   *
   * 做成可选依赖而不是内建：定时任务和 OpenAPI 那两条入口没有"客户端"这回事，
   * 给它们也缓冲一份帧，纯粹是白占内存。今天只有 HTTP 那条路传它进来。
   */
  const runRegistry = registry

  /**
   * 技能在启动时读一次，不是每 run 读一遍：SKILL_DIRS 指向的是随镜像发布的只读资产，
   * 每轮重扫一遍磁盘只是白白的 IO。真正每 run 要做的是把它们铺进沙盒（见 skill-materializer.js）。
   */
  const skillDirs = config.skills?.dirs || []
  const { skills } = loadSkills({ dirs: skillDirs, logger })
  if (skills.length) {
    logger.info('已装载技能', { count: skills.length, names: skills.map((s) => s.name) })
  } else if (skillDirs.length) {
    // 配了目录却一个都没读到，多半是路径写错或 frontmatter 缺 description（pi 会跳过）。
    // 这种情况必须吵一声：表现出来只是"模型不知道有这个技能"，不会有任何报错。
    logger.warn('配置了 SKILL_DIRS 但没读到任何技能', { dirs: skillDirs })
  }

  /**
   * 个人技能：从共享盘上这个用户自己的目录里读。
   *
   * 与平台技能的区别只有"读的时机"：平台技能随镜像发布、不因人而异，启动读一次；
   * 个人技能因人而异，只能每轮按 username 解析。目录不存在是正常情况（新用户）。
   *
   * 读的是磁盘，所以搬进沙盒那条路一个字都不用改 —— `collectSkillFiles`
   * 本来就是从本地目录走 `baseDir`，共享盘对它来说就是本地目录。
   */
  function personalSkills(username) {
    if (!workspace?.enabled) return []
    try {
      const { skills: mine } = loadSkills({ dirs: workspace.skillDirs(username), logger })
      return mine
    } catch (error) {
      // 读不到个人技能不该让整轮跑不起来：平台技能还在，降级继续
      logger.warn('个人技能装载失败，本轮只用平台技能', { username, err: error?.message })
      return []
    }
  }

  /**
   * 平台技能 + 个人技能，**按名字去重，个人的赢**。
   *
   * 不能简单拼接：技能名同时是沙盒里的目录名（`skills/<name>/`）和系统提示里
   * 的标识。重名的话，提示里会出现两条同名条目让模型无从选择，而沙盒里两份
   * 文件会推到同一个目录互相覆盖 —— 最后跑的是哪一份取决于推送顺序。
   * 与其依赖这种隐式行为，不如明确定下"你自己的覆盖平台的"。
   */
  function mergeSkills(platform, personal, runLogger) {
    if (!personal.length) return platform
    const mine = new Set(personal.map((skill) => skill.name))
    const shadowed = platform.filter((skill) => mine.has(skill.name)).map((skill) => skill.name)
    if (shadowed.length) runLogger.debug?.('个人技能覆盖了同名平台技能', { skills: shadowed })
    return [...platform.filter((skill) => !mine.has(skill.name)), ...personal]
  }

  /**
   * 撤下这个用户停用的技能。
   *
   * 用 `selectSkills` 的 allowlist 而不是在这里 filter：那个函数本来就是为这件事
   * 写的，之前一直没人用。allowlist 语义是"传数组才生效"，所以没停用任何技能时
   * 传 undefined —— 与"停用了全部"（传空数组）区分得开。
   *
   * 读不到停用清单时**不撤任何技能**：把技能全关掉比多显示一个更糟。
   */
  async function applyDisabled(list, username, runLogger) {
    if (!skillManager?.enabled || !list.length) return list
    let disabled
    try {
      disabled = await skillManager.disabledNames(username)
    } catch (error) {
      runLogger.warn?.('读不到技能停用清单，本轮不做过滤', { username, err: error?.message })
      return list
    }
    if (!disabled.size) return list
    const allowlist = list.filter((skill) => !disabled.has(skill.name)).map((skill) => skill.name)
    if (allowlist.length !== list.length) {
      runLogger.debug?.('已按用户设置撤下技能', { username, count: list.length - allowlist.length })
    }
    return selectSkills({ skills: list, allowlist })
  }

  /**
   * 这一轮该带哪些上下文：项目指令 + 长期记忆。
   *
   * 会话归属哪个项目是**存储说了算**（会话 meta 上的 projectId），只有新会话才认
   * 请求里带来的 projectId —— 否则前端一个参数就能把一条老会话搬进别的项目，
   * 而那会连带改变它每轮看到的指令。
   *
   * 整段都包在 try 里：记忆读不出来不该让对话跑不起来。降级的表现是"这轮它不记得
   * 我是谁"，比"发不出消息"轻得多。
   */
  async function buildContext({ username, sessionKey, requestedProjectId, requestedAgentId = '' }) {
    const prompts = []
    let projectId = ''
    // 起标题只在会话的第一轮做一次。判据就在这儿：这次跑之前存储里还没有它。
    // **不能事后判**（跑完它一定存在了），所以顺着这次已经发生的 load 一起带出去
    let isNew = false
    /** 会话绑定的 agent 快照。空 = 通用 agent，本轮行为与没有这个功能时一致 */
    let agent = null
    try {
      const existing = await store.load({ username, sessionKey })
      isNew = !existing
      projectId = existing ? String(existing.projectId || '') : String(requestedProjectId || '')

      /**
       * agent 绑定与会话归属项目一样，**存储说了算** —— 只有新会话才认请求里带来的
       * agentId。否则前端一个参数就能把老会话换成一另一个角色，而历史对话是按
       * 原角色产生的，换角色等于让模型从中间开始演另一个人。
       */
      if (agents?.enabled) {
        const agentId = existing ? String(existing.agentId || '') : String(requestedAgentId || '')
        agent = await agents.resolveForRun({ username, agentId, version: existing?.agentVersion })
        // 角色说明排在最前面：它是这一轮的“你是谁”，项目与记忆是背景
        if (agent?.systemPrompt) prompts.push(agentSystemPrompt(agent))
      }

      let project = null
      if (projectId && projects?.enabled) {
        project = await projects.get({ username, projectId })
        // 项目被删了：会话上的 projectId 成了悬空引用，当作没有项目处理
        if (!project) projectId = ''
        else {
          const instructions = projectPrompt(project)
          if (instructions) prompts.push(instructions)
        }
      }

      if (memory?.enabled) {
        const personal = await memory.recall({ username })
        const projectMemory = projectId ? await memory.recall({ username, projectId }) : ''
        const block = memoryPrompt({
          personal,
          project: projectMemory,
          projectName: project?.name || '',
          /**
           * 没开自动抓取（默认）时，把"这份记忆归你管"讲给模型听。
           * 不讲的话关掉自动抓取就等于把记忆写入整个关掉了 —— 模型不会主动调。
           */
          curator: !memoryCapture?.enabled,
        })
        if (block) prompts.push(block)
      }
    } catch (error) {
      logger.warn('上下文装配失败，本轮不带项目与记忆', { username, sessionKey, err: error?.message })
    }
    return { prompts, projectId, isNew, agent }
  }

  function snapshot() {
    return {
      activeRuns: active.size,
      budget: config.limits.maxConcurrentRuns,
      perUserLimit: config.limits.maxRunsPerUser,
      users: [...perUser.entries()].map(([username, count]) => ({ username, count })),
    }
  }

  function acquire(username) {
    if (active.size >= config.limits.maxConcurrentRuns) {
      throw Errors.busy(`本副本并发已满（${active.size}/${config.limits.maxConcurrentRuns}），请稍后重试`)
    }
    const used = perUser.get(username) || 0
    if (used >= config.limits.maxRunsPerUser) {
      throw Errors.busy(`你已有 ${used} 个进行中的任务，请等其中一个结束`)
    }
    perUser.set(username, used + 1)
  }

  function release(username, runId) {
    active.delete(runId)
    const left = (perUser.get(username) || 1) - 1
    if (left <= 0) perUser.delete(username)
    else perUser.set(username, left)
  }

  /**
   * 本轮能不能真的跑起来（准入检查，不占槽位）。
   *
   * 必须在**消费交互之前**调用：acceptGenuiAnswer 会原子地把交互从 pending 改成
   * submitted。若随后 execute 因并发满/配额/繁忙被拒绝，那一轮压根没跑，用户却
   * 已经"提交过了"，业务永远不会执行。准入失败时抛 GenuiRejection('run_busy', …)，
   * 交互保持 pending，可重试。
   *
   * 与 execute 里真实的 acquire 之间没有加锁 —— 极端并发下仍可能在两步之间被别人
   * 抢光槽位；那种情况由 execute 的 429 承担（此时交互已消费，属于"确认后执行失败"，
   * 与模型报错同一语义）。这里挡的是最常见的那种"槽位本来就满"。
   */
  function assertRunAdmission(username) {
    if (active.size >= config.limits.maxConcurrentRuns) {
      throw new GenuiRejection('run_busy', `本副本并发已满（${active.size}/${config.limits.maxConcurrentRuns}），请稍后重试`)
    }
    const used = perUser.get(username) || 0
    if (used >= config.limits.maxRunsPerUser) {
      throw new GenuiRejection('run_busy', `你已有 ${used} 个进行中的任务，请等其中一个结束`)
    }
  }

  /**
   * 解析并消费一条 genuiAnswer（提交或取消），返回要交给模型的本轮用户消息。
   *
   * 校验顺序（任何一步失败都**不消费**，用户可改完重交；只有 schema_changed 会把交互
   * 置为 invalidated，因为旧表单已经对不上当前技能定义）：
   *   1. 开关（关掉后 genuiAnswer 明确拒绝，不做任何事）
   *   2. 交互存在且属于这个 username + sessionKey（跨用户/跨会话 404 语义）
   *   3. 尚未消费（pending）—— 已提交/已取消 → interaction_consumed
   *   4. kind=skill-params：重查当前技能状态（最终合并 + 启用 + agent 白名单），
   *      技能消失/停用 → skill_unavailable；schema 或技能内容 hash 变了 → schema_changed
   *   5. 提交：按**存储的** fields 校验 values（不套用新 schema）；失败 → invalid_values（可修复）
   *   6. 原子消费（map.update 行锁，并发最多一次）
   */
  async function resolveGenuiAnswer({ username, sessionKey, answer, logger: runLogger }) {
    if (!genuiEnabledFor(config, username) || !genuiStore) {
      throw new GenuiRejection('genui_disabled', '当前部署未启用 GenUI')
    }
    const interactionId = String(answer?.interactionId || '')
    if (!interactionId) throw new GenuiRejection('interaction_not_found', '缺少 interactionId')
    const record = await genuiStore.get({ username, interactionId })
    if (!record) throw new GenuiRejection('interaction_not_found', '交互不存在或不属于你')
    if (record.sessionKey !== sessionKey) throw new GenuiRejection('forbidden', '该交互不属于这个会话')
    if (record.status !== 'pending') {
      throw new GenuiRejection('interaction_consumed', `该表单已${record.status === 'cancelled' ? '取消' : '提交'}，不能重复操作`, { status: 409 })
    }

    const cancelled = answer?.cancelled === true
    if (cancelled && answer?.values !== undefined) {
      throw new GenuiRejection('invalid_values', '取消时不能同时提交 values')
    }

    // skill-params：提交时重查当前技能（按最终合并版本），hash 不一致拒绝
    if (!cancelled && record.kind === 'skill-params' && record.skill?.name) {
      const { runSkills } = await resolveRunSkills(username, sessionKey, runLogger)
      const current = runSkills.find((skill) => skill.name === record.skill.name)
      if (!current) {
        throw new GenuiRejection('skill_unavailable', `技能 ${record.skill.name} 已停用或不可用，请重新发起`)
      }
      const resolved = await resolveSkillUiSchema(current)
      if (resolved.status !== 'ok') {
        throw new GenuiRejection('skill_unavailable', `技能 ${record.skill.name} 的 UI 声明已失效，请重新发起`)
      }
      if (resolved.identityHash !== record.skill.identityHash) {
        await genuiStore.consume({ username, interactionId, sessionKey, action: 'submit', invalidReason: 'schema_changed' })
        throw new GenuiRejection('schema_changed', '技能已更新，旧表单已失效，请重新填写')
      }
    }

    let values
    if (!cancelled) {
      const checked = validateValues(record.fields, answer?.values)
      if (!checked.ok) {
        throw new GenuiRejection('invalid_values', '提交的值不符合表单约束', { fieldErrors: checked.fieldErrors })
      }
      values = checked.values || answer.values
    }

    /**
     * 准入检查在**消费之前**：并发满/配额满时不能把交互吃掉（见 assertRunAdmission）。
     * 取消不需要跑新一轮，不占槽位，所以不做准入。
     */
    if (!cancelled) {
      assertRunAdmission(username)
      if (quota?.enabled) {
        try {
          await quota.assert(username)
        } catch (error) {
          throw new GenuiRejection('run_busy', error?.message || '当前不可用', { status: error?.status || 429 })
        }
      }
    }

    const consumed = await genuiStore.consume({
      username, interactionId, sessionKey,
      action: cancelled ? 'cancel' : 'submit',
      ...(cancelled ? {} : { values }),
    })
    if (!consumed.ok) {
      if (consumed.code === 'interaction_not_found') throw new GenuiRejection('interaction_not_found', '交互不存在或不属于你')
      throw new GenuiRejection('interaction_consumed', '该表单已被处理，不能重复操作')
    }

    const control = cancelled
      ? { interactionId, cancelled: true }
      : { interactionId, values: consumed.record.values }
    return { promptText: encodeGenuiControl(control), record: consumed.record }
  }

  /**
   * 本轮最终生效的技能（平台 + 个人合并 → 用户停用清单 → agent 白名单）。
   * 抽出来给 execute 与 genuiAnswer 校验共用 —— 两边必须用同一个最终版本。
   */
  async function resolveRunSkills(username, sessionKey, runLogger) {
    let agent = null
    try {
      if (agents?.enabled) {
        const existing = await store.load({ username, sessionKey })
        agent = await agents.resolveForRun({ username, agentId: String(existing?.agentId || ''), version: existing?.agentVersion })
      }
    } catch (error) {
      runLogger.warn?.('genuiAnswer 读取会话 agent 失败，按通用 agent 校验技能', { err: error?.message })
    }
    const runSkills = selectAgentSkills(
      await applyDisabled(mergeSkills(skills, personalSkills(username), runLogger), username, runLogger),
      agent,
    )
    return { runSkills, agent }
  }

  return {
    snapshot,

    /**
     * 接受一条 GenUI 提交/取消（HTTP 层在开 SSE 之前调它，好把校验失败变成正经的
     * 4xx 结构化响应而不是一条 error 帧）。
     *
     * 成功：原子消费交互并返回 `{prompt, interactionId, status}` —— prompt 是
     * 要传给 execute 的本轮用户消息（`{"genuiAnswer":{…}}`）。失败：抛 AppError，
     * `details` 带 `code` 与 `fieldErrors`（invalid_values 可修复；其余转只读失效）。
     *
     * 消费后 execute 失败（并发满/模型报错）不回滚：交互已被用户确认，重新提交
     * 只会得到 interaction_consumed。这是有意的——"最多执行一次"优先于"失败可重试"。
     */
    async acceptGenuiAnswer({ subject, sessionKey = 'main', answer }) {
      const { username } = subject
      const runLogger = logger.child({ username, sessionKey, op: 'genui' })
      try {
        const resolved = await resolveGenuiAnswer({ username, sessionKey, answer, logger: runLogger })
        return {
          prompt: resolved.promptText,
          interactionId: answer?.interactionId,
          status: resolved.record?.status || (answer?.cancelled ? 'cancelled' : 'submitted'),
        }
      } catch (error) {
        if (error instanceof GenuiRejection) {
          const status = error.httpStatus
          throw new AppError(error.message, {
            code: error.code,
            status,
            details: {
              code: error.code,
              ...(Object.keys(error.fieldErrors || {}).length ? { fieldErrors: error.fieldErrors } : {}),
            },
          })
        }
        throw error
      }
    },

    /**
     * 提交已在跑起来之前被拒（准入失败）时把交互退回 pending，允许重试。
     * 只在 execute 一个帧都没发出时由 HTTP 层调用 —— 跑起来之后的失败不回滚。
     */
    async releaseGenuiAnswer({ subject, sessionKey = 'main', interactionId }) {
      if (!genuiStore || !interactionId) return { ok: false }
      return genuiStore.revertSubmitted({ username: subject.username, interactionId, sessionKey })
    },

    /**
     * 技能清单，给界面展示用。
     *
     * 注意它回的是"本实例装载了什么"，不是"这一轮模型能用什么" —— 没有沙盒时
     * runTurn 会把技能全部撤下（见 run-turn.js 的 usableSkills）。所以调用方
     * 要连 sandboxMode 一起看，否则会出现"界面上列着一排技能、模型却说不知道"。
     */
    async listSkills({ username } = {}) {
      const platform = describeSkills(skills).map((skill) => ({ ...skill, scope: 'platform' }))
      if (!username) return platform.map((skill) => ({ ...skill, enabled: true }))

      const all = [
        ...platform,
        ...describeSkills(personalSkills(username)).map((skill) => ({ ...skill, scope: 'personal' })),
      ]
      /**
       * `enabled` 必须跟着清单一起回。界面上要画开关，而"这个技能开着没有"
       * 只有服务端知道 —— 让前端自己去另一个接口拼，两处状态迟早对不上。
       */
      let disabled = new Set()
      try {
        if (skillManager?.enabled) disabled = await skillManager.disabledNames(username)
      } catch (error) {
        logger.warn('读不到技能停用清单，清单里一律按启用展示', { username, err: error?.message })
      }
      return all.map((skill) => ({ ...skill, enabled: !disabled.has(skill.name) }))
    },

    abort({ runId, username }) {
      const entry = active.get(runId)
      if (!entry) throw Errors.notFound('run 不存在或已结束')
      // 不许中止别人的 run
      if (entry.username !== username) throw Errors.forbidden('无权中止其他用户的任务')
      entry.abort()
      return { ok: true }
    },

    /**
     * 执行一轮。调用方通过 onFrame 拿流式事件。
     * @param {object} params
     * @param {{username: string, credential: string}} params.subject 服务端校验过的主体
     */
    async execute({
      subject, sessionKey = 'main', prompt, attachments = [], modelId, projectId = '', agentId = '',
      source = 'api', onFrame = () => {},
    }) {
      const { username } = subject
      const runId = `run_${Date.now().toString(36)}_${randomUUID().slice(0, 8)}`
      const runLogger = logger.child({ runId, username, source })
      const effectivePrompt = prompt

      /**
       * Token 额度（分组上配的那两个，见 telemetry/quota.js）。
       *
       * 排在 acquire 之前：额度是"这个人还能不能用"，并发槽位是"这会儿有没有位子"。
       * 反过来的话，一个额度已经烧光的账号还是会先占住一个槽位，
       * 再在下一行被拦下来还回去 —— 每次都白占一次，而并发满的时候
       * 那一下白占会把别人挤成 429。
       *
       * 也排在 emit('run_start') 之前：这一轮压根没开始，不该在界面上
       * 先冒出一个空的回答气泡再变成错误。
       */
      if (quota?.enabled) await quota.assert(username)

      acquire(username)
      active.set(runId, { username, abort: () => {}, startedAt: Date.now(), source })
      runRegistry?.open({ runId, username, sessionKey })

      /**
       * 所有出去的帧都走这里。
       *
       * 两件事：**先记进缓冲**（断线的人回来要重放它），**再把序号一起交给
       * 调用方** —— HTTP 层把它写成 SSE 的 `id:`，客户端据此知道自己收到第几帧了，
       * 重连时拿它当断点。顺序不能反：先发后记的话，客户端可能拿到一个
       * 缓冲里还不存在的序号，然后带着它回来问一段谁也给不出的历史。
       */
      const emit = (type, data) => {
        const seq = runRegistry?.append(runId, type, data) || 0
        onFrame(type, data, seq)
      }

      const startedAt = Date.now()
      try {
        emit('run_start', { runId, sessionKey })

        const access = await broker.getLlmAccess(subject)
        const llm = pickModel(access.models, modelId)
        if (!llm) {
          /**
           * 空清单的原因随 LLM_MODE 而不同，报错也要跟着不同 ——
           * db 模式下说"平台没有返回可用模型"会把管理员支到一个根本没在用的
           * 上游去查，而真正要做的只是在控制台里加一个模型、或者把它开给这个分组。
           */
          const emptyReason = config.llm?.mode === 'db'
            ? '你所在的分组没有可用模型，请让管理员在控制台的「模型」页配置'
            : '平台没有返回可用模型'
          throw Errors.badRequest(
            modelId ? `模型 ${modelId} 不在你可用的清单里` : emptyReason,
            { available: access.models.map((m) => m.model) },
          )
        }
        const model = buildModel(llm, {
          imageCapableModels: config.llm?.imageCapableModels || [],
          /**
           * 单条记录上的设置**盖过全局的那个环境变量**：db 模式下一个部署可以同时
           * 接好几个上游，而 max_tokens / max_completion_tokens 这件事恰恰是**按上游
           * 不同**的（老 schema 的只认前者）。全局开关在那种部署里必然有一半是错的。
           */
          maxTokensField: llm.maxTokensField || config.llm?.maxTokensField || '',
        })
        emit('model', { id: model.id, baseUrl: model.baseUrl, contextWindow: model.contextWindow, stale: access.stale })

        // 沙盒会话在这里创建而不是在 runTurn 里：工具（如 workstation_browser）也要用它，
        // 两边必须是同一个租约，否则浏览器开在一个副本、bash 跑在另一个副本上。
        // 租约仍然是懒申请的，真正用到才占槽位；释放由 runTurn 的 finally 负责。
        const sandboxSession = sandbox?.createSession ? sandbox.createSession({ runId, username }) : sandbox

        /**
         * 项目指令与长期记忆。
         *
         * 必须排在 buildApTools **之前**：memory 工具要知道本轮属于哪个项目
         * （决定它读写哪一份 MEMORY.md），而那个 projectId 正是这里算出来的。
         */
        const context = await buildContext({ username, sessionKey, requestedProjectId: projectId, requestedAgentId: agentId })

        /**
         * 本轮最终生效的技能（平台 + 个人合并 → 按用户停用清单 → 按 agent 白名单）。
         * 排在 buildApTools 之前：GenUI 的 skill-params 必须按**最终合并版本**解析
         * ui.schema.json（个人覆盖平台），不能按 skillName 缓存或只看平台那一份。
         */
        const runSkills = selectAgentSkills(
          await applyDisabled(mergeSkills(skills, personalSkills(username), runLogger), username, runLogger),
          context.agent,
        )
        const genuiOn = genuiEnabledFor(config, username)
        /**
         * 带来源 scope 的最终技能清单：个人目录里读出来的覆盖同名平台技能，所以
         * 同名时**以最终那份为准**（个人赢）；不在个人集合里的算 platform。
         */
        const personalNames = new Set(personalSkills(username).map((skill) => skill.name))
        const genuiConfig = {
          enabled: genuiOn,
          store: genuiStore,
          skills: runSkills.map((skill) => ({ ...skill, scope: personalNames.has(skill.name) ? 'personal' : 'platform' })),
          /**
           * artifact.create 的确认闸门：本会话还有未确认的 artifact-config 表单时拒绝创建。
           * 关掉 GenUI 时是 undefined，artifact 行为与从前完全一致。
           */
          artifactGate: genuiOn && genuiStore
            ? async () => {
              const pending = await genuiStore.pendingArtifactConfig({ username, sessionKey })
              if (!pending.length) return ''
              return `本会话还有一张未确认的作品配置表单（${pending[0].interactionId}），等用户提交确认后才能创建作品`
            }
            : undefined,
        }

        const toolGenui = genuiOn
          ? genuiConfig
          : { enabled: false }

        // 移植过来的 AP 工具：闭包里绑本 run 的上下文，凭据取不出来（见 src/tools/context.js）
        const { tools: apTools, skipped, hooks: toolHooks } = buildApTools({
          runId,
          username,
          credential: subject.credential || '',
          logger: runLogger,
          sandboxSession,
          workspace,
          memory,
          crons,
          artifacts,
          projectId: context.projectId,
          // 作品挂在会话下，所以 sessionKey 必须一路带到工具上下文里
          sessionKey,
          genui: toolGenui,
          config: {
            browserCookieDomains: config.sandbox?.browserCookieDomains || ['.xiaocaicai.com'],
            // 作品确认闸门也作用于 artifact 工具（genui 关掉时 undefined）
            genui: toolGenui,
            imageCapable: (model.input || []).includes('image'),
            webSearch: config.webSearch,
            // 预览 iframe 允许的外部源。工具描述要照着它告诉模型"能不能用 CDN"，
            // 说错了模型会产出一个在预览里必然白屏的页面
            artifacts: { allowedOrigins: config.artifacts?.allowedOrigins || [] },
          },
        })
        if (skipped.length) runLogger.debug('部分 AP 工具未启用', { skipped })

        /**
         * agent 的工具白名单只作用于**AP 插件工具**（artifact / browser / memory / cron 那几类）。
         *
         * 沙盒版 `bash` / `read` / `write` / `edit` 是在 runTurn 里才加上的四件套，
         * 不经过这里 —— 所以一份不含它们的白名单**挡不住**它们。这是有意的：
         * 没有 bash 与文件工具，这个 agent 连工作区里的东西都碰不到。
         * 白名单只能收窄，越不过 src/tools/index.js 的能力闸门。
         */
        const runTools = context.agent ? selectAgentTools(apTools, context.agent) : apTools

        /**
         * 起标题，**与本轮并行**。
         *
         * 不排在 runTurn 后面，是因为那样它的耗时会实打实地加在用户等待上 ——
         * memory capture 曾经就是这么干的，实测让界面在模型答完之后又转 4.3 秒。
         * 而标题只需要用户的第一句话，本来就不必等回复。等这一轮跑完时，
         * 它早就回来了，`await` 基本是零成本。
         *
         * 只在会话第一轮做一次；失败一律回空串，退回 runTurn 里那个截断标题。
         */
        const titling = context.isNew && config.sessions?.autoTitle !== false && config.llm?.mode !== 'faux'
          ? generateTitle({ model, apiKey: llm.key || access.apiKey, prompt: effectivePrompt, logger: runLogger })
          : null

        const result = await runTurn({
          runId,
          username,
          sessionKey,
          prompt: effectivePrompt,
          attachments,
          model,
          apTools: runTools,
          toolHooks,
          apiKey: llm.key || access.apiKey,
          store,
          sandbox: sandboxSession,
          sandboxCredentialEnv: buildSandboxCredentialEnv({
            credential: subject.credential || '',
            // `?.` 不是防御性冗余：测试里的 config 是手搭的局部对象，没有 sandbox 段。
            // 缺了就是"没开"，与 config.js 的默认值一致 —— 往安全那一侧倒。
            injectMeToken: config.sandbox?.injectMeToken === true,
          }),
          skillLibsDir: config.skills.libsDir,
          skills: runSkills,
          contextPrompts: genuiOn ? [...context.prompts, genuiSystemPrompt()] : context.prompts,
          workspace,
          /**
           * 一轮结束后要不要驻留沙盒（见 docs/SANDBOX-LIFECYCLE.md）。
           *
           * **定时任务一律不驻留**：它没有"下一轮"——下一次触发是几小时后，
           * 那时驻留窗口早过了，留下来的只是一个白占槽位到超时的 slot。
           * 驻留是为交互式会话设计的，判据里必须有这一条。
           */
          parkPolicy: source === 'cron' ? 'off' : (config.sandbox?.park || 'off'),
          timeoutMs: config.limits.runTimeoutMs,
          // `?.` 不是防御性冗余：测试里的 config 是手搭的局部对象，没有 llm 段。
          // 缺了就走 runTurn 签名上的默认值（与 config.js 的默认值一致）。
          retry: config.llm?.retry,
          compaction: config.llm?.compaction,
          logger: runLogger,
          // 截断这类问题在服务端也要留痕：等用户来报"助手变笨了"太晚了，
          // 而且他们没法把 stopReason 描述出来。只记原因，不记任何正文。
          onFrame: (type, data) => {
            if (type === 'text_end' && isAbnormalStop(data?.stopReason)) {
              runLogger.warn('模型输出非正常结束', {
                stopReason: data.stopReason,
                model: model.id,
                /**
                 * 网关回的原文要留下来 —— 排查 `400 模型服务调用失败` 这类问题时，
                 * 光有 stopReason 说明不了任何事。截断是因为有些网关会在错误体里
                 * 回显部分请求内容，那属于用户数据，不该整段进日志。
                 *
                 * 真正完整的上游错误在后端：workers/llm.lua 的
                 * `ctx.log.error("LLM Server Error: ...")`，以及 llm_requests
                 * 表的 error_message 字段（GET /api/llm/admin/requests 可查）。
                 */
                err: String(data.errorMessage || '').slice(0, 300),
              })
            }
            if (type === 'retry' && data?.state === 'start') {
              runLogger.warn('模型调用失败，退避重试', {
                attempt: data.attempt, maxAttempts: data.maxAttempts, delayMs: data.delayMs, model: model.id,
              })
            }
            emit(type, data)
          },
          onStart: ({ abort }) => {
            const entry = active.get(runId)
            if (entry) entry.abort = abort
          },
        })

        /**
         * 标题落库要排在 final **之前**：前端收到 final 就会去刷会话列表，
         * 晚一步的话侧栏上会先闪一下截断标题，过一会儿才变 —— 而这一下闪动
         * 看起来就像"标题被改错了又改回来"。
         */
        let title = ''
        if (titling) {
          title = await titling
          if (title) {
            await store.patch?.({ username, sessionKey, title })?.catch?.((error) => {
              runLogger.warn('标题落库失败，保留截断标题', { err: error?.message })
            })
            runLogger.debug('已为新会话起标题', { sessionKey })
          }
        }

        metrics?.recordRun({ username, source, status: 'ok', durationMs: result.durationMs, usage: result.usage, modelId: model.id })
        /**
         * 落一行 token 用量台账（管理台按人看用量要的就是它）。
         *
         * **不 await**：这是一条 INSERT，本身很快，但它排在 `final` 帧之前 ——
         * await 了就等于把库的抖动直接加到用户看到答案的时延上。`record` 自己
         * 永不抛（见 telemetry/usage-store.js），所以这里也不需要 catch。
         *
         * 代价说清楚：进程在这一瞬间被 kill，这一行账会丢。可归因的账不等于账单，
         * 计费的真源在模型网关那边（llm_requests 表）；这张表是**给管理员看趋势**的。
         */
        usage?.record({
          username,
          runId,
          source,
          modelId: model.id,
          input: result.usage?.input,
          output: result.usage?.output,
          cacheRead: result.usage?.cacheRead,
          durationMs: result.durationMs,
        })
        runLogger.info('run 完成', {
          durationMs: result.durationMs,
          entryCount: result.entryCount,
          model: model.id,
          usageInput: result.usage.input,
          usageOutput: result.usage.output,
        })
        emit('final', {
          runId,
          text: result.finalText,
          entryCount: result.entryCount,
          sessionId: result.sessionId,
          usage: result.usage,
          // 本轮耗时与工具调用次数，给界面显示。与刷新后历史里的那份**同源同算法**
          // （见 sessions/transcript.js 的 attachTurnStats），所以刷新前后一定一致。
          turnStats: result.turnStats,
          // 新会话这一轮起的标题（没起成就是空串）。界面照常会去刷会话列表，
          // 带上它是给 OpenAPI 这类拿不到列表的调用方看的
          title,
        })

        /**
         * 会话归入项目。
         *
         * 必须排在 runTurn **之后**：会话的 meta 是 store.save 在那一轮末尾才建出来的，
         * 提前 patch 会打在一条还不存在的记录上（返回 null，静默什么都没发生）。
         */
        if (context.projectId && store.patch) {
          await store.patch({ username, sessionKey, projectId: context.projectId }).catch((error) => {
            runLogger.warn('会话归入项目失败', { projectId: context.projectId, err: error?.message })
          })
        }

        /**
         * 新会话绑上这一轮用的 agent 快照。
         *
         * 与项目一样只在**真的选了一个 agent** 时才写：没选就不碰这两列，
         * 老会话的行为与没有这个功能时一致。写入的是**本轮的版本号**而不是
         * currentVersion —— 会话要钉在路上跑的那一版上（见 schema.sql 的注释）。
         */
        if (context.agent && store.patch) {
          await store.patch({
            username,
            sessionKey,
            agentId: context.agent.id,
            agentVersion: context.agent.version,
          }).catch((error) => {
            runLogger.warn('会话绑定 agent 失败', { agentId: context.agent.id, err: error?.message })
          })
        }

        /**
         * 自动抓记忆（默认**关**，写记忆走 memory 工具）。
         *
         * `onTurnEnd` 是同步的：它只把这一轮塞进攒批缓冲、重排一个定时器，
         * 真正的抓取跑在请求之外。**不要给它加 await** —— 从前这里 await 了
         * 一整次模型调用，实测让界面在模型答完之后又转 4.3 秒，还白占着
         * 这个用户的并发名额（release 在下面的 finally 里）。
         */
        if (memoryCapture?.enabled) {
          try {
            memoryCapture.onTurnEnd({
              username,
              projectId: context.projectId,
              input: prompt,
              reply: result.finalText,
              model,
              apiKey: llm.key || access.apiKey,
            })
          } catch (error) {
            runLogger.debug('记忆入队异常', { err: error?.message })
          }
        }

        return result
      } catch (error) {
        const durationMs = Date.now() - startedAt
        metrics?.recordRun({ username, source, status: error.code || 'ERROR', durationMs })
        runLogger.warn('run 失败', { code: error.code, message: error.message, durationMs })
        emit('error', { runId, code: error.code || 'INTERNAL', message: error.message, retryable: Boolean(error.retryable) })
        throw error
      } finally {
        release(username, runId)
        /**
         * 收掉缓冲要排在 release 之后、且在**所有帧都发完之后** ——
         * close 会给正在听的重连者推一个"结束了"的信号，早发一步的话，
         * 他们会在拿到 final 帧之前就被告知这一轮已经结束。
         *
         * 缓冲本身不会立刻消失（留 5 分钟，见 run-registry.js）：
         * 最容易断线的时刻恰恰是这一轮刚跑完。
         */
        runRegistry?.close(runId)
      }
    },

    /**
     * 手动压缩一条会话的上下文。
     *
     * ── 它和 execute 共享哪些闸门，为什么 ──────────────────────────────
     *
     * 压缩要**调一次模型**（写摘要），所以它和一轮对话在资源上是同一类东西：
     *
     *   额度   照常先问。记不进台账不等于可以不管 —— 一个额度烧光的账号
     *          不该还能靠压缩接着花钱（这笔消耗记不进 `ap_usage`，
     *          原因见 agent/compact-turn.js 的文件头）。
     *   并发   照常占一个槽位。它跟一轮对话一样会占住一个模型调用几十秒，
     *          不占的话，"压缩"就成了一条绕过 MAX_RUNS_PER_USER 的路。
     *
     * 不共享的是沙盒、工具、技能、工作区 —— 压缩一个都不需要，见那边的文件头。
     */
    async compact({ subject, sessionKey = 'main', modelId = '', instructions = '' }) {
      const { username } = subject
      const compactLogger = logger.child({ username, sessionKey, op: 'compact' })

      if (quota?.enabled) await quota.assert(username)
      acquire(username)
      const holdId = `compact_${Date.now().toString(36)}_${randomUUID().slice(0, 8)}`
      active.set(holdId, { username, abort: () => {}, startedAt: Date.now(), source: 'compact' })
      try {
        const access = await broker.getLlmAccess(subject)
        const llm = pickModel(access.models, modelId)
        if (!llm) throw Errors.badRequest('没有可用的模型，压缩需要调用模型来写摘要')
        const model = buildModel(llm, {
          imageCapableModels: config.llm?.imageCapableModels || [],
          maxTokensField: llm.maxTokensField || config.llm?.maxTokensField || '',
        })
        return await compactSession({
          username,
          sessionKey,
          model,
          apiKey: llm.key || access.apiKey,
          store,
          instructions,
          compaction: config.llm?.compaction || {},
          logger: compactLogger,
        })
      } finally {
        release(username, holdId)
      }
    },

    /**
     * 断线之后接回一条还在跑的流。HTTP 层用它实现 `GET /v1/runs/:id/events`。
     *
     * **归属校验在这里做**：registry 里只有 runId，而 runId 是会出现在
     * 前端日志、错误上报里的东西 —— 不校验就等于"知道 runId 的人能看这段对话"。
     */
    attach({ runId, username, from = 0, listener }) {
      if (!runRegistry) throw Errors.notFound('本部署未开启 run 重连')
      const runs = runRegistry.listFor(username)
      if (!runs.some((run) => run.runId === runId)) {
        // 不区分"不存在"和"不是你的" —— 区分开就成了一个探测别人 runId 的接口
        throw Errors.notFound('run 不存在、已过期或不属于你')
      }
      return runRegistry.subscribe(runId, from, listener)
    },

    /** 这个人手上有哪些还在跑（或刚跑完还留着）的 run。界面刷新后靠它找回断掉的那条 */
    listRuns({ username, sessionKey = '' }) {
      return runRegistry ? runRegistry.listFor(username, { sessionKey }) : []
    },
  }
}
