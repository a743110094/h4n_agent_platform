/**
 * 每人的 MCP 服务器清单。
 *
 * 落一份文档，形状就是 MCP 生态通用的 `{"mcpServers": {...}}`（外面套一个 `version`）：
 *
 *   ap_kv(collection=mcp_servers, owner=<username>, id=config)
 *     { version: 3, mcpServers: { docs: { url, headers, exposure } }, updatedAt }
 *
 * 为什么是"一份文档"而不是"一台服务器一行"：读的时候永远要整份（一轮 run 要连全部），
 * 写的时候 UI 也是整份保存；拆成行只换来 N 次查询和一套要维护的冲突规则。
 *
 * ── 三个必须留在这里的东西 ──────────────────────────────────────────────
 *
 * 1. 版本 CAS：两个标签页同时编辑，后提交的不能静默赢（与 src/agents/store.js 同款）
 * 2. 密钥掩码：读接口只回 `***`，写回来也是 `***` 时保留库里原值
 * 3. 按 username 隔离（隔离契约 #4）：storage.mapFor 的 owner 就是这个
 */
import { assertSegment } from '../persistence/paths.js'
import { requireStorage } from '../persistence/storage.js'
import { MASK, cleanServers } from './validate.js'

const COLLECTION = 'mcp_servers'
const DOC_ID = 'config'

/** 乐观锁冲突。上层据此回 409 —— 与 agent 那边分开一类，因为 details 里的东西不一样 */
export class McpVersionConflictError extends Error {
  constructor(currentVersion) {
    super('这份 MCP 配置已被别处修改，请刷新后重试')
    this.name = 'McpVersionConflictError'
    this.code = 'version_conflict'
    this.currentVersion = currentVersion
  }
}

/** 读出去的那份：headers 的值全部换成掩码 */
function maskEntry(entry) {
  const out = { ...entry }
  if (out.headers) out.headers = Object.fromEntries(Object.keys(out.headers).map((key) => [key, MASK]))
  return out
}

function maskedDoc(doc) {
  const servers = doc?.mcpServers || {}
  return {
    version: doc?.version || 0,
    mcpServers: Object.fromEntries(Object.entries(servers).map(([name, entry]) => [name, maskEntry(entry)])),
  }
}

/**
 * 写入时把 `***` 换回库里的原值。
 *
 * 读出去是掩码、写回来原样带着掩码，是最常见的编辑器行为 —— 不处理就等于
 * 用户每次"只改了个描述"都会把令牌洗成三个星号，而且没有任何提示。
 * 库里没有对应键就丢掉这个头，而不是把 `***` 当成真令牌存下来。
 */
function unmaskEntry(previous, next) {
  if (!next.headers) return next
  const before = previous?.url === next.url ? previous.headers || {} : {}
  const headers = {}
  for (const [key, value] of Object.entries(next.headers)) {
    if (value !== MASK) {
      headers[key] = value
      continue
    }
    if (Object.hasOwn(before, key)) headers[key] = before[key]
  }
  if (!Object.keys(headers).length) delete next.headers
  else next.headers = headers
  return next
}

function unmaskServers(previousServers, nextServers) {
  const out = {}
  for (const [name, entry] of Object.entries(nextServers)) {
    out[name] = unmaskEntry(previousServers?.[name], { ...entry })
  }
  return out
}

/**
 * @param {object} params
 * @param {object} params.storage 结构化存储后端（见 src/persistence/storage.js）
 * @param {boolean} [params.enabled] 能力开关（MCP_ENABLED）
 */
export function createMcpStore({ config = {}, storage, logger = console } = {}) {
  requireStorage(storage, 'createMcpStore')
  const enabled = config.mcp?.enabled === true
  const allowedUrls = config.mcp?.allowedUrls
  const maxServers = config.mcp?.maxServers || 10

  function map(username) {
    assertSegment(username, 'username')
    return storage.mapFor(COLLECTION, username)
  }

  return {
    enabled,

    /** 给界面看的：整份配置，密钥掩码 */
    async get({ username }) {
      return maskedDoc(await map(username).get(DOC_ID))
    },

    /**
     * 整份覆盖。`version` 必填：缺了就无法判断谁赢，而"不传就当覆盖"正是要消灭的行为。
     * 新用户第一次保存传 0。
     */
    async put({ username, version, mcpServers }) {
      const want = version
      if (!Number.isSafeInteger(want) || want >= Number.MAX_SAFE_INTEGER || want < 0) {
        throw new Error('保存 MCP 配置必须带上 version（客户端读到的版本号，首次保存为 0）')
      }
      const incoming = cleanServers(mcpServers, { maxServers, allowedUrls })
      const doc = map(username)

      if (want === 0) await doc.putIfAbsent(DOC_ID, { version: 0, mcpServers: {} })
      const written = await doc.update(DOC_ID, (current) => {
        const currentVersion = current.version || 0
        if (currentVersion !== want) {
          throw new McpVersionConflictError(currentVersion)
        }
        return {
          version: want + 1,
          mcpServers: cleanServers(unmaskServers(current.mcpServers, incoming), { maxServers, allowedUrls }),
          updatedAt: Date.now(),
        }
      })
      if (!written) throw new McpVersionConflictError(0)
      return maskedDoc(written)
    },

    /**
     * 运行时要的那份：**明文**。
     *
     * 与 `get` 分开是刻意的 —— 掩码只存在于"给人看的"那条路上。这里回的是
     * `{ <name>: entry }`，由 src/agent/mcp.js 转成 pi 的 LoadedMcpConfig。
     *
     * 顺带做一次运行时防御：库里如果残留带 `command` 的条目（手工改库、历史遗留），
     * 这里直接跳过并告警 —— 校验层已经在写入时拒过，这是第二道。
     */
    async loadForRun({ username }) {
      if (!enabled) return {}
      const doc = await map(username).get(DOC_ID)
      try {
        return cleanServers(doc?.mcpServers ?? {}, { maxServers, allowedUrls })
      } catch {
        logger.warn?.('跳过未通过当前安全策略的 MCP 配置', { username })
        return {}
      }
    },
  }
}
