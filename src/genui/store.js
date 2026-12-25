/**
 * GenUI 交互状态（持久化，按 username 隔离）。
 *
 * 为什么不放在内存 run buffer 里：run-registry 只保留 5 分钟 / 200 个 run / 4MiB，
 * 撑爆还会 truncation（见 src/agent/run-registry.js）。用户隔天回来点提交，或刷新后
 * 重放历史，都必须还能知道这张卡是 pending 还是已消费 —— 所以状态落 ap_kv
 * （collection=genui，owner=username，id=interactionId），与项目/作品同一个原语。
 *
 * 隔离：所有读写都带 username（走 storage.mapFor('genui', username)），所以拿别人的
 * interactionId 来提交只会得到"不存在"，与跨用户会话同一个 404 语义。
 *
 * 幂等：消费是一次**原子状态迁移** pending → submitted|cancelled|invalidated。
 * `map.update` 在 Postgres 上是事务 + `SELECT … FOR UPDATE`（见 persistence/prisma-map.js），
 * 并发两个提交只有一个能把 pending 改走；每个请求带一个随机 token 写进 `consumedBy`，
 * 迁移完比对 token 就知道自己是不是赢家。输的那个看到 status≠pending，不执行业务。
 */
import { randomUUID } from 'node:crypto'

const COLLECTION = 'genui'

export function createGenuiStore({ storage, logger = console }) {
  const mapFor = (username) => storage.mapFor(COLLECTION, username)

  return {
    /**
     * 新建一张 pending 交互。interactionId 由调用方生成（工具层），putIfAbsent 保证不会覆盖。
     * @returns {Promise<{ok: boolean, record?: object}>}
     */
    async create({ username, sessionKey, interaction, skill = null }) {
      if (!username) throw new Error('genui.create 缺少 username')
      const record = {
        interactionId: interaction.interactionId,
        sessionKey,
        kind: interaction.kind,
        title: interaction.title,
        fields: interaction.fields,
        // 提问（kind=ask-question）存的是 questions，不是 fields —— 两者形状不同，
        // 混在一张记录里会让"提交时按哪种形状校验"变成猜。
        ...(interaction.questions ? { questions: interaction.questions } : {}),
        status: 'pending',
        createdAt: new Date().toISOString(),
        updatedAt: new Date().toISOString(),
        ...(skill ? { skill } : {}),
      }
      const existing = await mapFor(username).putIfAbsent(record.interactionId, record)
      if (existing && existing.createdAt !== record.createdAt) {
        return { ok: false, reason: 'duplicate_interaction_id' }
      }
      return { ok: true, record }
    },

    async get({ username, interactionId }) {
      if (!username || !interactionId) return null
      const map = mapFor(username)
      const record = await map.get(String(interactionId))
      // 回滚期间数据库不可用或进程退出：只有未进入工具、未保存的预留会过期。
      if (record?.reservedUntil <= Date.now()) {
        const result = await this.revertConsumption({ username, interactionId, sessionKey: record.sessionKey, consumedBy: record.consumedBy, expiredOnly: true })
        return result.ok ? result.record : map.get(String(interactionId))
      }
      return record
    },

    // 初始化占用的是准入预留；模型开始时才确定运行截止时间。
    async startRun({ username, sessionKey, interactionId, consumedBy }, timeoutMs) {
      const record = await mapFor(username).update(interactionId, current => {
        if (current.sessionKey !== sessionKey || current.consumedBy !== consumedBy || !current.reservedUntil) {
          throw new Error('来源表单已失效')
        }
        return { ...current, reservedUntil: Date.now() + timeoutMs }
      })
      if (!record) throw new Error('来源表单已删除')
      return record.reservedUntil
    },

    async recordTool({ username, sessionKey, interactionId, consumedBy }, tool) {
      const record = await mapFor(username).update(interactionId, current => {
        if (current.sessionKey !== sessionKey || current.consumedBy !== consumedBy || current.historySaved) {
          throw new Error('来源表单已失效')
        }
        const { reservedUntil: _lease, ...rest } = current
        return { ...rest, execution: tool, ...(tool.artifactId ? { artifactId: tool.artifactId } : {}) }
      })
      if (!record) throw new Error('来源表单已删除')
    },

    /**
     * 消费一张交互（提交或取消）。原子迁移，最多成功一次。
     *
     * @param {object} params
     * @param {'submit'|'cancel'} params.action
     * @param {object} [params.values] submit 时已通过校验的值
     * @param {string} [params.invalidReason] 由调用方在 schema 已变时传 'schema_changed'
     * @returns {Promise<{ok: boolean, code?: string, status?: string, record?: object}>}
     */
    async consume({ username, interactionId, sessionKey, action, values, invalidReason, reservedUntil }) {
      if (!username) throw new Error('genui.consume 缺少 username')
      const map = mapFor(username)
      const token = randomUUID()
      let outcome = null
      const now = new Date().toISOString()

      const next = await map.update(String(interactionId), (current) => {
        if (!current) {
          outcome = { ok: false, code: 'interaction_not_found' }
          return current
        }
        if (current.sessionKey !== sessionKey) {
          outcome = { ok: false, code: 'forbidden' }
          return current
        }
        if (current.status !== 'pending') {
          outcome = { ok: false, code: current.reservedUntil ? 'run_busy' : 'interaction_consumed', status: current.status }
          return current
        }
        if (invalidReason) {
          outcome = { ok: false, code: invalidReason, status: 'invalidated' }
          return { ...current, status: 'invalidated', invalidReason, updatedAt: now }
        }
        outcome = { ok: true }
        return {
          ...current,
          status: action === 'cancel' ? 'cancelled' : 'submitted',
          consumedBy: token,
          ...(reservedUntil ? { reservedUntil } : {}),
          updatedAt: now,
          ...(action === 'cancel' ? { cancelledAt: now } : { submittedAt: now, values }),
        }
      })

      if (!next) return { ok: false, code: 'interaction_not_found' }
      if (!outcome?.ok) return { ok: false, code: outcome?.code || 'interaction_consumed', status: outcome?.status }
      // 只有赢家能拿到本次 token。
      if (next.consumedBy !== token) {
        return { ok: false, code: next.reservedUntil ? 'run_busy' : 'interaction_consumed', status: next.status }
      }
      return { ok: true, record: next }
    },

    /**
     * 把一次**尚未真正开始执行**的提交退回 pending。
     *
     * 只用于"消费成功、但这一轮在跑起来之前就被准入拒了"（并发满/配额满）：
     * 那时既没有写 transcript 也没有执行任何业务，退回 pending 用户才能重试。
     * 只退回同一 token 的提交或取消，避免旧请求撤销之后的消费。
     * 已经跑起来的 run 失败（模型报错）**不会**走这里（由调用方用"是否收到
     * run_start 帧"判定）。
     * 当前以持久化的工具执行标记和正文提交结果为准；仅启动但两者都没有时也可退回。
     */
    async revertConsumption({ username, interactionId, sessionKey, consumedBy, expiredOnly = false }) {
      if (!username || !consumedBy) throw new Error('genui.revertConsumption 缺少 username 或 consumedBy')
      const map = mapFor(username)
      let outcome = null
      const now = new Date().toISOString()
      const next = await map.update(String(interactionId), (current) => {
        if (!current) { outcome = { ok: false, code: 'interaction_not_found' }; return current }
        if (current.sessionKey !== sessionKey) { outcome = { ok: false, code: 'forbidden' }; return current }
        if (current.consumedBy !== consumedBy) { outcome = { ok: false, code: 'not_owner' }; return current }
        // 读取到过期预留以后，原请求可能已在行锁内续到运行截止时间。
        if (expiredOnly && !(current.reservedUntil <= Date.now())) {
          outcome = { ok: false, code: 'run_busy' }
          return current
        }
        if (current.execution || current.historySaved) {
          outcome = { ok: false, code: 'interaction_consumed' }
          return current
        }
        outcome = { ok: true }
        const { consumedBy: _c, submittedAt: _s, cancelledAt: _a, values: _v, reservedUntil: _lease, ...rest } = current
        return { ...rest, status: 'pending', updatedAt: now }
      })
      if (!next || !outcome?.ok) return { ok: false, code: outcome?.code || 'not_submitted' }
      return { ok: true, record: next }
    },

    /**
     * 本会话里还处于 pending 的 artifact-config 交互。
     * 用来挡住"用户还没确认，模型就先 artifact.create"。
     */
    async pendingArtifactConfig({ username, sessionKey }) {
      if (!username) return []
      const entries = await mapFor(username).entries()
      const cards = entries.map(([, value]) => value)
        .filter(row => row?.kind === 'artifact-config' && row.sessionKey === sessionKey)
      const current = await Promise.all(cards.map(row => row.reservedUntil <= Date.now()
        ? this.get({ username, interactionId: row.interactionId }) : row))
      return current.filter(row => row?.status === 'pending')
    },

    logger,
  }
}
