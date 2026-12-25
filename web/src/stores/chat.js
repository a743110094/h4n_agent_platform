/**
 * 一轮对话在界面上的全过程：发出去、收帧、断了接回来、收尾。
 *
 * ── 这个文件里最要紧的一件事 ────────────────────────────────────────────
 *
 * **`driveRun` 是唯一一处处理帧的地方。** 有两条入口会用到它 ——
 * 新发起的一轮（POST /v1/chat/stream）和断线后接回来的一轮
 * （GET /v1/runs/:id/events）—— 它们只在"怎么把流拉起来"这一点上不同，
 * 收到帧之后要做的事一模一样。各写一份的话，两边迟早只改了其中一边，
 * 而差异只会在真的断过线的用户身上现形，是最难被发现的那一类。
 *
 * 与 sessions.js / artifacts.js 互相 import（一轮跑完要刷列表、要刷作品；
 * 那边"问问这块元素"要直接发一轮）。环为什么是安全的、以及那条
 * "不许在模块顶层跨模块调用"的纪律，见 sessions.js 开头。
 */
import { reactive } from 'vue'
import { resumeOffset } from '../lib/resume-offset.js'

import { api, streamChat, resumeRun, ApiError } from '../lib/api.js'
import { checkGenuiStatus, checkInteraction } from '../modules/genui/guard.js'
import { checkAskStatus, checkAskPayload } from '../modules/ask/guard.js'
import { sanitizeValuesForDisplay } from '../modules/genui/shared.js'
import { sanitizeAnswersForDisplay as sanitizeAskAnswersForDisplay } from '../modules/ask/shared.js'
import { formatTurnStats } from '../lib/format.js'
import { toWire } from '../modules/chat/attachments.js'
import { composeElementPrompt } from '../modules/artifacts/artifact-view.js'
import { state } from './state.js'
import { hideBanner } from './ui.js'
import { clearDraft, openSession, refreshSessions, toTurns } from './sessions.js'
import { refreshArtifacts } from './artifacts.js'
import { loadMemory } from './app.js'
import { currentModelIdentity, resolveModelForAction } from './models.js'
import { captureOwner, isComposerCurrent, isOwnerCurrent } from './ownership.js'

/* ═══════════════ 发送与流式 ═══════════════ */

/**
 * 把一帧 text / thinking 落到块上。
 *
 * 服务端首帧发 `text`（全文，整体替换），之后发 `delta`（追加）—— 两个字段互斥。
 * 从前每帧都是全文，传输量是 O(n²)：1.6KB 的回复实测发了 491KB，
 * 现象就是"开头顺畅、越往后越卡、最后一大段一起蹦出来"。见 src/agent/events.js。
 *
 * 先判 `text`：它是权威值，服务端在内容不是纯追加时（模型重写、重试摘掉半条消息）
 * 会退回一次全文替换，那一帧必须覆盖而不是追加。
 */
function applyChunk(block, data) {
  if (typeof data.text === 'string') block.text = data.text
  else if (typeof data.delta === 'string') block.text += data.delta
}

/**
 * 往 live.blocks 里加一块，**并把数组里那个响应式代理还回来**。
 *
 * ── 不这么写会怎样 ────────────────────────────────────────────────────
 *
 * `const b = { type:'text', text:'' }; live.blocks.push(b)` 之后手里的 `b`
 * 仍然是**原始对象**：`reactive()` 是在读取时才包代理的，push 进去的东西
 * 原样存着。而响应式只在代理的 set 陷阱里触发 —— 直接改原始对象，
 * **一次重绘都不会发生**。（实测：3 次赋值，0 次重绘。）
 *
 * 这个 bug 的表现极具迷惑性，因为它不是"完全不更新"：
 *   - push 本身是数组变更，会触发一次重绘 → 第一帧看得见
 *   - 之后每一帧都是原始对象赋值 → **界面冻住**
 *   - 一轮结束时 `live.meta = …`、`state.turns.push(live)` 又触发 → **整段一起蹦出来**
 *
 * 于是用户看到的正是："输出了思考、输出了「你好」，卡住，然后突然全吐出来"。
 * 而工具卡片一直是好的 —— 那条路走的是 `live.blocks.find(…)`，
 * 数组的 get 陷阱会把元素包成代理，所以改的是代理。正因为工具是好的，
 * 这个问题很容易被误判成"网络/上游在憋"。
 */
function pushBlock(live, block) {
  live.blocks.push(block)
  return live.blocks[live.blocks.length - 1]
}

/** 同一时刻只允许一个进行中的发送；取消/迟到的旧动作不能清掉新动作的锁 */
let activeSend = null

export function targetUnavailable() {
  const id = state.targetAgentId
  if (id === null) return ''
  if (state.loadingSession) return '正在加载智能体…'
  if (!id || state.targetStatus === 'invalid') return '智能体链接无效。'
  if (state.targetStatus === 'private') return '这是私有智能体，不允许访问。'
  if (state.targetStatus === 'offline') return '智能体已下线。'
  if (state.targetStatus === 'missing') return '智能体不存在。'
  if (state.targetStatus === 'archived') return '智能体已归档。'
  const cards = id.startsWith('market_') ? state.marketAgents : state.agents
  if (state.targetStatus === 'available' && state.agentId === id && cards.some(agent => agent.id === id && !agent.archived)) return ''
  return '智能体加载失败，请重试。'
}

export async function send() {
  if (targetUnavailable() || ((state.targetAgentId !== null || !state.history) && state.loadingSession)) return
  const draft = state.draft
  const typed = draft.trim()
  const attachments = state.attachments.slice()
  const context = state.composerContext
  if ((!typed && !attachments.length) || state.live) return

  const owner = captureOwner()
  const stillMine = () => isComposerCurrent(owner)

  // 同一归属、同一份输入下重复点击忽略；编辑或切换归属后旧发送已取消，允许重新发送
  if (activeSend?.stillMine()) return
  if (activeSend && !activeSend.stillMine()) activeSend = null

  const ticket = { owner, stillMine }
  activeSend = ticket
  try {
    const chosen = await resolveModelForAction({ isCurrent: stillMine })
    // 等待期间换了会话/账号/项目/智能体，或继续编辑/改了附件：取消且不碰当前草稿
    if (!chosen.ok || !stillMine() || activeSend !== ticket || state.live) return
    const identity = currentModelIdentity()
    if (!identity) return

    /**
     * 引用上下文在**这一刻**才拼进正文。
     *
     * 发出去的是完整提示词（模型要那些标记才知道改哪儿），而界面上留下的是
     * "一句话 + 一枚 chip" —— 两者形状不同是有意的，折回来的规则见 parsePickedElement。
     */
    const prompt = context ? composeElementPrompt({ ...context, instruction: typed }) : typed

    state.draft = ''
    state.attachments = []
    state.composerContext = null
    state.composerError = ''
    clearDraft(owner.activeKey) // 已经发出去了，草稿不该再留着
    hideBanner()

    state.turns.push({
      role: 'user',
      text: typed,
      images: 0,
      files: attachments,
      element: context ? { label: context.pick.label, info: '', html: context.pick.html } : null,
      timestamp: Date.now(),
    })

    await driveRun({
      start: (onFrame, signal) => streamChat(
        {
          prompt,
          sessionKey: owner.activeKey,
          identity,
          model: chosen.modelId || undefined,
          // 只在会话第一轮生效，服务端以存储里的归属为准
          projectId: owner.projectId,
          // 同上：已有会话的 agent 在服务端钉死了（见会话表的 agent_id / agent_version）
          agentId: owner.agentId,
          embed: state.embed,
          attachments: attachments.map(toWire),
          signal,
        },
        onFrame,
      ),
    })
  } finally {
    if (activeSend === ticket) activeSend = null
  }
}

/**
 * 一轮对话在界面上的生命周期：建气泡 → 收帧 → 断了就接回去 → 收尾。
 *
 * **怎么把流拉起来由调用方注入**（`start`），因为有两条入口，而它们只在这一点上不同：
 *   send()             POST /v1/chat/stream —— 跑一轮新的
 *   resumeActiveRun()  GET  /v1/runs/:id/events —— 接回刷新页面之前就在跑的那一轮
 *
 * 除此之外两条路要做的事一模一样：同一套帧处理、同一套重连退避、同一套收尾。
 * 各写一份的话，它们迟早只改了其中一边 —— 而差异只会在真的断过线、
 * 或者真的刷新过页面的用户身上现形，是最难被发现的那一类。
 *
 * @param {(onFrame: Function, signal: AbortSignal) => Promise<void>} params.start
 * @param {string} [params.runId] 已知的 runId。重连那条路一开始就知道；
 *   新发起的那条要等服务端的 run_start 帧才知道，所以默认空。
 */
async function driveRun({ start, runId = '', from = 0, isRejection = null }) {
  const controller = new AbortController()
  /**
   * 被拒的 genui 提交（4xx）：这一轮没有真正跑起来，不能留下一个空助手气泡，
   * 由调用方（submitGenuiAnswer）拿错误去标红字段或转只读。
   */
  let rejection = null
  let accepted = false
  const owner = captureOwner()
  let completed = false
  const live = reactive({
    role: 'assistant',
    blocks: [],
    error: '',
    warning: '',
    requestId: '',
    done: false,
    runId,
    /**
     * 收到的最后一帧序号（SSE 的 `id:`，也就是服务端 run 缓冲里的序号）。
     * 断线重连时把它当断点带回去，服务端只重放它之后的 —— 见
     * src/agent/run-registry.js。
     */
    lastSeq: from,
    /** 正在重连时的 { attempt, max }，给气泡上那行"连接断开，正在重连…"用 */
    reconnecting: null,
    retry: null,
    retriedCount: 0,
    /**
     * 正在压缩上下文时的 `{ reason }`，压完清空。
     *
     * 与 `retry` 是同一类东西：一段**没有任何输出的等待**。压缩要另外调一次模型
     * 写摘要，几秒到十几秒，期间一个字都不出 —— 不说出来的话，用户看到的是
     * "卡住了"，多半会去点停止。
     */
    compacting: null,
    /** 这一轮压缩过几次。压完 `compacting` 就清了，但这件事值得留在气泡上 */
    compactedCount: 0,
    timestamp: Date.now(),
    controller,
  })
  state.live = live

  /** 当前敞着的那个文本/思考块；text_end 一到就封口，下一段另起一块 */
  let openText = null
  let openThinking = null

  /**
   * 收尾：停转圈、把这一轮挪进历史、放开输入框。
   *
   * **`final` 帧一到就调，不等流关闭。** 服务端在发完 final 之后还要抓记忆
   * （另一次模型调用），从前这里只在流关闭时收尾，于是正文早就停了、
   * final 也到了，界面还要再转好几秒 —— 实测 4.3 秒，而 final 距最后一个
   * 正文帧只有 14ms。信息一直在，是这里没用。
   *
   * 幂等，因为两条路都要走：正常收到 final 走这里；出错、中止、连接断了
   * 收不到 final，就由 finally 兜底。
   */
  let settled = false
  function settle() {
    if (settled) return
    settled = true
    live.done = true
    // 跑到一半断掉的工具，状态停在"执行中"会一直转圈，改成"未完成"
    for (const block of live.blocks) if (block.status === 'running') block.status = 'aborted'
    // 已落库轮次只接到 final 时，不再追加空助手气泡。
    if ((!isRejection || accepted) && (!from || live.blocks.length || live.error || live.warning)) state.turns.push(live)
    state.live = null
  }

  /** 收到 resync 帧时置上：收尾之后整条会话重新加载一次 */
  let resyncRequested = false

  /**
   * 一帧到手要做的事。
   *
   * **提成具名函数是为了让重连能复用它** —— 断线之后接回来的那条流
   * （`/v1/runs/:id/events`）发的是同样的帧，处理逻辑必须是同一份。
   * 各写一份的话，两边迟早只改了其中一边，而"重连回来之后某种帧不认了"
   * 这种毛病只会在真的断过线的用户身上出现。
   */
  function handleFrame(type, data, seq) {
    // 断点要在处理这一帧**之前**记下：处理途中抛错的话，这一帧已经到手了，
    // 重连时不该再要一遍（要了就会重复渲染）
    if (seq > 0) live.lastSeq = seq
    {
        switch (type) {
          case 'run_start':
            accepted = true
            live.runId = data.runId
            // 服务端已确认此键，即使首轮尚未落库，刷新也能按地址续接。
            if (data.sessionKey === state.activeKey && state.features.runResume) state.pendingNew = false
            break
          case 'model':
            live.meta = data.id
            break
          case 'thinking':
            // 必须用 pushBlock 的返回值（数组里的响应式代理）—— 见它的说明，
            // 拿着 push 进去的那个原始对象改，界面从第二帧起就不动了
            if (!openThinking) openThinking = pushBlock(live, { type: 'thinking', text: '' })
            applyChunk(openThinking, data)
            break
          case 'text':
            if (!openText) openText = pushBlock(live, { type: 'text', text: '' })
            applyChunk(openText, data)
            break
          case 'text_end':
            openText = null
            openThinking = null
            // 模型/网关出错时 pi 不抛异常，只是结束一条 stopReason='error' 的消息。
            // 不在这里接住，界面上就是个空气泡。
            if (data.errorMessage) live.error = data.errorMessage
            // 截断（stopReason='length'）不是错误：这一轮有输出、还会继续调工具。
            // 但结果可能是残的，用户必须看见 —— 否则表现就是"模型突然变笨了"。
            if (data.warning) live.warning = data.warning
            break
          case 'retry':
            if (data.state === 'start') {
              live.retry = { attempt: data.attempt, maxAttempts: data.maxAttempts, delayMs: data.delayMs }
              // 记总次数：重试结束后 live.retry 会清掉，但"这轮重试过"值得留在气泡上 ——
              // 用户回头看耗时为什么是 20 秒时，这是唯一的解释。
              live.retriedCount += 1
            } else {
              live.retry = null
            }
            break
          /**
           * 上下文压缩。自动压缩默认开着，所以这一帧在长会话里是常态，不是异常。
           *
           * 失败且**还会重试**时不清 `compacting` —— 清了的话界面会闪一下
           * "压缩结束"，紧接着又是"正在压缩"，看起来像卡在循环里。
           */
          case 'compaction':
            if (data.state === 'start') {
              live.compacting = { reason: data.reason }
              live.compactedCount += 1
            } else if (!data.willRetry) {
              live.compacting = null
              /**
               * 压缩失败了要说出来，但**不算这一轮失败**：pi 压不动时照样把这一轮
               * 跑完（除非是 overflow 那种压缩本来就是在救场的）。所以走 warning
               * 而不是 error —— 用 error 的话，一条正常答完的回复会顶着一条红字。
               */
              if (data.errorMessage) live.warning = `上下文压缩失败：${data.errorMessage}`
            }
            break
          case 'tool_call':
            live.blocks.push({
              type: 'tool',
              toolCallId: data.toolCallId,
              toolName: data.toolName,
              args: data.args || {},
              status: 'running',
              preview: '',
              images: [],
            })
            break
          case 'tool_result': {
            const block = live.blocks.find(
              (item) => item.type === 'tool' && item.toolCallId === data.toolCallId,
            )
            if (!block) break
            block.status = data.isError ? 'error' : 'done'
            block.preview = data.preview || ''
            block.previewTruncated = Boolean(data.previewTruncated)
            block.resultLength = data.resultLength || 0
            block.images = data.images || []
            /**
             * 作品是刚刚才存下来的，清单得当场跟上 —— 等到这一轮结束再刷的话，
             * 模型一边写第二份、用户一边看着侧栏只有第一份，会以为没存上。
             */
            if (block.toolName === 'artifact' && !data.isError) refreshArtifacts()
            break
          }
          case 'final':
            // 与历史走同一个格式化函数、同一份服务端算出来的数 —— 刷新前后不会变样
            live.meta = formatTurnStats(data.turnStats)
            live.stats = data.turnStats
            completed = true
            // final 就是最后一帧，这一轮到此为止 —— 不要再等流关闭（见 settle）
            settle()
            break
          case 'error':
            live.error = data.message || '执行失败'
            if (isRejection) {
              if (data.genuiOutcome === 'rolled_back') rejection = { code: 'busy', message: live.error }
              else if (data.genuiOutcome === 'saved') completed = true
              else rejection = { uncertain: true, outcome: data.genuiOutcome }
            }
            break
          /**
           * 服务端说"接不上了"：缓冲撑爆过，中间少了帧。
           *
           * 这时**不能装作接上了继续往下渲染** —— 少掉的那几帧里可能有整段
           * 文本，补不上却继续画，用户看到的是一段中间缺了几句的回答，
           * 而没有任何迹象表明它缺过。整条会话重新加载一次是唯一诚实的处理。
           */
          case 'resync':
            live.reconnecting = null
            resyncRequested = true
            break
          /**
           * GenUI 表单卡片。与其它帧走同一条路径（新发起与断线重连共用本函数），
           * 只把数据落到块上，不触发任何动作 —— 重放/重连永远不会自动提交。
           */
          case 'genui': {
            const checked = checkInteraction(data)
            if (!checked.ok) {
              pushBlock(live, {
                type: 'genui',
                invalid: true,
                reason: checked.reason,
                title: data?.title || '表单',
              })
              break
            }
            /**
             * 只有明确 status==='pending' 才可交互；缺失/未知状态绝不回落成 pending，
             * 直接按失效文字降级（不绑定任何 action）。
             */
            const lifecycle = checkGenuiStatus(data)
            if (!lifecycle.ok) {
              pushBlock(live, {
                type: 'genui',
                invalid: true,
                reason: lifecycle.reason,
                title: data?.title || '表单',
              })
              break
            }
            // 刷新后历史可能已包含这张卡。只允许 pending 前进，不能被旧帧复活。
            if (runId) {
              let prior
              for (const turn of state.turns) {
                prior = turn.blocks?.find((block) => block.type === 'genui' && block.interactionId === data.interactionId)
                if (prior) break
              }
              if (prior) {
                if (prior.status === 'pending' && !lifecycle.interactive) Object.assign(prior, data)
                break
              }
            }
            pushBlock(live, { ...data, type: 'genui' })
            break
          }
          /**
           * 提问（ask_user_question）。与 genui 帧走同一条路径（新发起与断线重连共用），
           * 只把数据落到块上 —— 重放/重连永远不会自动提交。
           *
           * 提问条本身**不渲染在消息流里**（它贴在输入框上方，见 ChatPage.vue），
           * 这里的块只是这次提问的载体：状态、题目、提交结果都挂在它身上。
           */
          case 'ask': {
            const checked = checkAskPayload(data)
            if (!checked.ok) {
              pushBlock(live, { type: 'ask', invalid: true, status: 'invalidated', reason: checked.reason })
              break
            }
            const lifecycle = checkAskStatus(data)
            if (!lifecycle.ok) {
              pushBlock(live, { type: 'ask', invalid: true, status: 'invalidated', reason: lifecycle.reason })
              break
            }
            // 刷新后历史可能已包含这次提问。只允许 pending 前进，不能被旧帧复活。
            if (runId) {
              let prior
              for (const turn of state.turns) {
                prior = turn.blocks?.find((block) => block.type === 'ask' && block.interactionId === data.interactionId)
                if (prior) break
              }
              if (prior) {
                if (prior.status === 'pending' && !lifecycle.interactive) Object.assign(prior, data)
                break
              }
            }
            pushBlock(live, { ...data, type: 'ask' })
            break
          }
          default:
            break
        }
    }
  }

  /**
   * 断线之后把这一轮接回来。
   *
   * 这是这个功能的全部意义：从前流一断，服务端的 run 照样跑到结束、token
   * 照样烧完，而客户端**没有任何入口**回到那条流上；会话正文又要等这一轮
   * 结束才落库，所以连刷新页面都救不回来。用户看到的就是"我刚才那句话
   * 发出去之后就没了"。
   *
   * 退避着重试几次而不是只试一次：断线常常伴随着一小段网络不可用
   * （切 Wi-Fi、进电梯），第一次重连多半也连不上。
   */
  async function resumeAfterDrop() {
    if (!state.features.runResume || !live.runId) return

    const maxAttempts = 5
    for (let attempt = 1; attempt <= maxAttempts; attempt += 1) {
      if (settled || resyncRequested || controller.signal.aborted) return

      live.reconnecting = { attempt, max: maxAttempts }
      // 1s / 2s / 4s / 8s / 16s
      await new Promise((resolve) => setTimeout(resolve, 1000 * 2 ** (attempt - 1)))
      if (settled || resyncRequested || controller.signal.aborted) return

      try {
        await resumeRun({ runId: live.runId, from: live.lastSeq, signal: controller.signal }, handleFrame)
        live.reconnecting = null
        /**
         * 流正常读完了。**但这不等于这一轮结束了** —— 也可能是刚接上又断了。
         * 只有 settle 过（收到 final）才算完，否则继续下一次重试。
         */
        if (settled || resyncRequested || live.error) return
      } catch (error) {
        if (error.name === 'AbortError') return
        /**
         * 404 = run 已经不在了（跑完超过保留期，或者服务端重启过）。
         * 再试多少次都是这个结果，别拿五次注定失败的请求耗着用户。
         */
        if (error instanceof ApiError && error.status === 404) break
        // 其余（网络不通、502…）继续退避重试
      }
    }

    live.reconnecting = null
    if (!settled && !resyncRequested) live.error = live.error || '连接已断开，且没能接回这一轮'
  }

  try {
    await start(handleFrame, controller.signal)
  } catch (error) {
    /**
     * 已经收到 final 就不再记错误。
     *
     * 这一轮已经成功了，之后连接上再出什么岔子（收尾阶段断线之类）都与结果无关，
     * 记上去就是在一条好好的回复下面挂一条红字。往上抛也不行 —— send() 没人
     * 接，那就是一个未捕获的 rejection。丢掉是对的。
     */
    if (!settled) {
      if (!accepted && isRejection?.(error)) rejection = error
      else if (error.name === 'AbortError') live.error = live.error || '已停止'
      else if (error instanceof ApiError && error.status) { live.error = error.message; live.requestId = error.requestId }
      else {
        /**
         * **没有 status 的 ApiError / TypeError = 连接本身断了**（不是服务端
         * 回了一个错误码）。这正是可以接回去的那一类，先别急着报错。
         */
        await resumeAfterDrop()
        if (!settled && !resyncRequested && !live.error) live.error = error.message || String(error)
      }
    }
  } finally {
    /**
     * 流"正常"读完却没收到 final，同样是断线的一种表现（服务端进程被回收、
     * 中间的反代掐了长连接）—— fetch 那边不会抛，它只是读到了流末尾。
     * 这一类从前完全没人管，表现是气泡停在半路然后被 settle 收掉。
     */
    if (!settled && !resyncRequested && !controller.signal.aborted && !live.error && !rejection) {
      await resumeAfterDrop()
    }
    if (isRejection && !completed && !rejection) rejection = { uncertain: true }
    // 刷新接流时历史可能读到临时消费；旧帧不能覆盖后续重试的状态。
    if (runId && !resyncRequested && isOwnerCurrent(owner)) {
      const detail = await api.getSession(owner.activeKey).catch(() => null)
      if (detail && isOwnerCurrent(owner) && (!state.live || state.live === live)) {
        const cards = new Map()
        for (const turn of [...state.turns, live]) {
          for (const block of turn.blocks || []) if (block.type === 'genui') cards.set(block.interactionId, block)
        }
        // 超窗作品卡在预留期间不进历史，回滚后才重新出现在窗口前。
        const missing = []
        for (const message of detail.messages || []) {
          for (const call of message.toolCalls || []) {
            const latest = call.genui
            if (!latest) continue
            const card = cards.get(latest.interactionId)
            if (card) syncGenuiCard(card, latest)
            else if (latest.kind === 'artifact-config' && latest.status === 'pending') missing.push(call)
          }
        }
        if (missing.length) state.turns.unshift(...toTurns([{ role: 'assistant', toolCalls: missing }]))
      }
    }
    // 兜底：出错、中止、连接断了都收不到 final
    settle()
    /**
     * 接不上，整条会话重新加载一次 —— 权威记录在服务端，
     * 界面上这份残缺的不如直接换掉。
     */
    if (resyncRequested) await openSession(state.activeKey, { gap: { runId: live.runId, seq: live.lastSeq } })
    await refreshSessions()
    /**
     * 这一轮可能刚往记忆里写了几条，侧栏那个数字要跟上。
     *
     * 助手自己调 memory 工具写的那些，在 final 之前就落库了，这里一定读得到。
     * 但**自动抓取**是排在 final 之后的（另一次模型调用），这时候多半还没跑完 ——
     * 那个数字会晚一轮。这是为了不让界面陪着它多转几秒而付的代价，
     * 而且用户真去开记忆管理页时会重新拉一次，看到的是准的。
     */
    if (state.features.memory) loadMemory('personal', true)
  }
  return rejection
}

function syncGenuiCard(card, latest) {
  Object.assign(card, { submittedValues: undefined, cancelled: false, unconfirmed: false, executed: false }, latest)
}

/** 只接会话查询选中的那一轮。不能 await 整条流，否则历史会一直显示加载中。 */
export function resumeActiveRun(run, checkpoint) {
  const from = resumeOffset(run, checkpoint)
  return driveRun({
    runId: run.runId,
    from,
    start: (onFrame, signal) => resumeRun({ runId: run.runId, from, signal }, onFrame),
  })
}

/**
 * 提交 / 取消一张 GenUI 表单：`genuiAnswer` 走 `/v1/chat/stream`。
 *
 * 校验失败（4xx）分两类：
 *   invalid_values        可修复 —— 返回 fieldErrors，卡片保持可编辑、草稿在内存里
 *   其余（已消费/已失效/不存在/无权限/技能不可用）—— 卡片转只读失效并带上原因
 *
 * 成功时把卡片本身置为 submitted/cancelled 只读态；不往界面里塞一条"用户消息"
 * （服务端 transcript 里的控制项由 toTurns 识别，不渲染成自然语言气泡）。
 */
async function answerGenui(block, answer) {
  if (!block || block.status !== 'pending') {
    return { ok: false, code: 'interaction_consumed', message: '该表单已处理，不能重复操作' }
  }
  if (state.live) {
    return { ok: false, code: 'busy', message: '当前有一轮对话正在进行，请稍后再试' }
  }
  const owner = captureOwner()
  const stillMine = () => isOwnerCurrent(owner) && block.status === 'pending'
  const retry = () => ({ ok: false, code: 'busy', message: state.banner || '请确认会话与模型后重试' })
  if (activeSend?.stillMine()) return retry()
  const ticket = { owner, stillMine }
  activeSend = ticket
  let chosen
  try {
    chosen = await resolveModelForAction({ isCurrent: stillMine })
    if (!chosen.ok || !stillMine() || activeSend !== ticket || state.live) return retry()
  } finally {
    if (activeSend === ticket) activeSend = null
  }
  const identity = currentModelIdentity()
  if (!identity) return retry()
  const key = owner.activeKey
  const rejection = await driveRun({
    start: (onFrame, signal) => streamChat(
      {
        prompt: '',
        sessionKey: key,
        identity,
        model: chosen.modelId,
        projectId: owner.projectId,
        agentId: owner.agentId,
        // 表单提交也是内嵌页的一轮 —— 不带 embed，服务端会当成普通对话，
        // 私有智能体读不到就悄悄按通用智能体跑（角色就错了）
        embed: state.embed,
        genuiAnswer: answer,
        signal,
      },
      onFrame,
    ),
    isRejection: (error) => error instanceof ApiError && error.status >= 400 && error.status < 500 && !error.redirecting,
  })

  if (rejection?.uncertain) {
    if (!isOwnerCurrent(owner)) return retry()
    const detail = await api.getSession(key).catch(() => null)
    const saved = detail?.messages?.flatMap(m => m.toolCalls || []).find(c => c.genui?.interactionId === answer.interactionId)?.genui
    if (!isOwnerCurrent(owner)) return retry()
    if (!saved && (rejection.outcome === 'executed' || rejection.outcome === 'unconfirmed')) {
      block.status = answer.cancelled ? 'cancelled' : 'submitted'
      block[rejection.outcome] = true
      return { ok: false, code: 'rejected', message: '请刷新会话确认执行结果' }
    }
    if (saved && saved.status !== 'pending') {
      syncGenuiCard(block, saved)
      if (saved.unconfirmed) return { ok: false, code: 'busy', message: '表单状态未确认，请稍后刷新会话' }
      if (saved.executed || saved.status === 'invalidated') {
        return { ok: false, code: 'rejected', message: saved.executed ? '工具已执行，历史未确认，请检查执行结果' : '表单已失效' }
      }
      return { ok: true }
    }
    return { ok: false, code: 'busy', message: saved ? '未收到确认，请重试' : '结果未知，请检查网络后刷新确认' }
  }
  if (rejection) {
    const code = rejection.details?.code || rejection.code || ''
    const fieldErrors = rejection.details?.fieldErrors || {}
    if (rejection.status === 429 || code === 'busy' || code === 'run_busy' || code === 'run_not_started' ||
        (rejection.status === 400 && !rejection.details?.code)) {
      return { ok: false, code: 'busy', message: rejection.message }
    }
    if (code === 'invalid_values') {
      return { ok: false, code, fieldErrors, message: rejection.message }
    }
    block.status = 'invalidated'
    block.invalidReason = rejection.message || '表单已失效'
    return { ok: false, code: code || 'rejected', message: rejection.message }
  }

  if (answer.cancelled) {
    block.status = 'cancelled'
  } else {
    block.status = 'submitted'
    block.submittedValues = sanitizeValuesForDisplay(block.fields || [], answer.values || {})
  }
  return { ok: true }
}

/** 提交表单（值由 GenUICard 从渲染器状态里取出） */
export function submitGenuiAnswer(block, values) {
  return answerGenui(block, { interactionId: block?.interactionId, values: values || {} })
}

/** 取消表单（结构化控制项 `{interactionId, cancelled:true}`，随 transcript 回放） */
export function cancelGenuiInteraction(block) {
  return answerGenui(block, { interactionId: block?.interactionId, cancelled: true })
}

/**
 * 回答一次提问：`askAnswer` 走 `/v1/chat/stream`。
 *
 * 与表单提交的差别只在载荷（answers 而不是 values）与错误分类：
 *   invalid_values  可修复 —— 按题目 id 返回 fieldErrors，提问条保持可编辑
 *   其余            转只读失效（已被回答/跳过/不存在/无权）
 *
 * 成功后把这次提问置为 submitted；不往界面里塞一条"用户消息"（服务端 transcript
 * 里的控制项由 toTurns 识别，不渲染成自然语言气泡）。
 */
async function answerAsk(block, answer) {
  if (!block || block.status !== 'pending') {
    return { ok: false, code: 'interaction_consumed', message: '该提问已处理，不能重复操作' }
  }
  if (state.live) {
    return { ok: false, code: 'busy', message: '当前有一轮对话正在进行，请稍后再试' }
  }
  const owner = captureOwner()
  const stillMine = () => isOwnerCurrent(owner) && block.status === 'pending'
  const retry = () => ({ ok: false, code: 'busy', message: state.banner || '请确认会话与模型后重试' })
  if (activeSend?.stillMine()) return retry()
  const ticket = { owner, stillMine }
  activeSend = ticket
  let chosen
  try {
    chosen = await resolveModelForAction({ isCurrent: stillMine })
    if (!chosen.ok || !stillMine() || activeSend !== ticket || state.live) return retry()
  } finally {
    if (activeSend === ticket) activeSend = null
  }
  const identity = currentModelIdentity()
  if (!identity) return retry()
  const key = owner.activeKey
  const rejection = await driveRun({
    start: (onFrame, signal) => streamChat(
      {
        prompt: '',
        sessionKey: key,
        identity,
        model: chosen.modelId,
        projectId: owner.projectId,
        agentId: owner.agentId,
        embed: state.embed,
        askAnswer: answer,
        signal,
      },
      onFrame,
    ),
    isRejection: (error) => error instanceof ApiError && error.status >= 400 && error.status < 500 && !error.redirecting,
  })

  if (rejection?.uncertain) {
    if (!isOwnerCurrent(owner)) return retry()
    const detail = await api.getSession(key).catch(() => null)
    const saved = detail?.messages?.flatMap(m => m.toolCalls || []).find(c => c.ask?.interactionId === answer.interactionId)?.ask
    if (!isOwnerCurrent(owner)) return retry()
    if (!saved && (rejection.outcome === 'executed' || rejection.outcome === 'unconfirmed')) {
      block.status = answer.cancelled ? 'cancelled' : 'submitted'
      return { ok: false, code: 'rejected', message: '请刷新会话确认执行结果' }
    }
    if (saved && saved.status !== 'pending') {
      Object.assign(block, { status: saved.status, submittedAnswers: saved.submittedAnswers, cancelled: saved.cancelled })
      if (saved.unconfirmed) return { ok: false, code: 'busy', message: '提问状态未确认，请稍后刷新会话' }
      return { ok: true }
    }
    return { ok: false, code: 'busy', message: saved ? '未收到确认，请重试' : '结果未知，请检查网络后刷新确认' }
  }
  if (rejection) {
    const code = rejection.details?.code || rejection.code || ''
    const fieldErrors = rejection.details?.fieldErrors || {}
    if (rejection.status === 429 || code === 'busy' || code === 'run_busy' || code === 'run_not_started' ||
        (rejection.status === 400 && !rejection.details?.code)) {
      return { ok: false, code: 'busy', message: rejection.message }
    }
    if (code === 'invalid_values') {
      return { ok: false, code, fieldErrors, message: rejection.message }
    }
    block.status = 'invalidated'
    block.invalidReason = rejection.message || '提问已失效'
    return { ok: false, code: code || 'rejected', message: rejection.message }
  }

  if (answer.cancelled) {
    block.status = 'cancelled'
  } else {
    block.status = 'submitted'
    block.submittedAnswers = sanitizeAskAnswersForDisplay(block.questions || [], answer.answers || {})
  }
  return { ok: true }
}

/** 提交提问的回答（answers 按题目 id 组织） */
export function submitAskAnswer(block, answers) {
  return answerAsk(block, { interactionId: block?.interactionId, answers: answers || {} })
}

/** 跳过这次提问（结构化控制项 `{interactionId, cancelled:true}`） */
export function cancelAskQuestion(block) {
  return answerAsk(block, { interactionId: block?.interactionId, cancelled: true })
}

export async function stop() {
  const live = state.live
  if (!live) return
  try {
    // 先让服务端中止（沙盒里的进程要停），流会自己收尾
    if (live.runId) await api.abort(live.runId)
    else live.controller.abort()
  } catch {
    live.controller.abort()
  }
}
