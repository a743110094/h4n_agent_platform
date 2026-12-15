/**
 * 审计台账的**脱敏与截断**。写库前唯一的一道闸。
 *
 * ── 为什么需要它，而不是"调用方自己注意" ────────────────────────────────
 *
 * 审计记录的价值在于它是**另一张表里的一份副本**：账号改了什么、任务为什么失败，
 * 事后都能独立查。而"另一份副本"正是敏感数据最容易扩散的地方 —— 一次改密、
 * 一次模型报错（上游经常在错误体里回显请求头），原文顺手落进来，就等于把
 * 口令派生结果、网关密钥复制到了审计表，并且复制到**所有读审计的人**手里。
 *
 * 所以这里不依赖调用方自觉：键名与文本都过一遍。
 *
 * ── 它挡得住什么、挡不住什么 ────────────────────────────────────────────
 *
 * 挡得住：键名里带 password / token / secret / key 的字段（直接丢弃）、
 * 文本里形如 `Bearer xxx`、`sk-xxxx`、`token=xxx` 的片段（替换成 ***）。
 * 挡不住：一段**看起来像普通句子**的密钥（比如某个上游把 key 拼在中文里返回）。
 * 那需要按密钥清单做精确匹配，而审计层不该知道任何密钥的值。
 *
 * 截断是为了让一行审计有上界：错误信息可以是几 MB 的 HTML 错误页。
 */

/** 错误原因最多留多长。够读完一次失败的来龙去脉，又不至于让一条记录撑爆响应体 */
export const REASON_MAX = 2000

/** 单个结构化字段值最多留多长（账号名、分组名这些都远小于它） */
const FIELD_VALUE_MAX = 200

/**
 * 这些键一律**不落库**（整个键丢掉，不是把值打码）。
 *
 * 打码会留下"这里有一个值"的形状，而审计要的是"这次改了什么" ——
 * 一个 `password: '***'` 只会让人以为密码是这次变更的一部分。
 *
 * ⚠️ **逐字匹配，不做子串匹配。** 早一版用的是 `/token/` 这类子串规则，
 * 于是 `tokenQuota`（分组额度，正是审计要记的字段）也被当成凭据丢掉了 ——
 * 一条"改了总额度"的记录里，before/after 全空。凭据的键名是有限的一批，
 * 逐个列出来比"猜哪些名字里带 token"可靠。
 */
const SENSITIVE_KEYS = new Set([
  'password', 'passwd', 'passwordhash', 'salt',
  'secret', 'secrets', 'token', 'accesstoken', 'refreshtoken', 'idtoken',
  'credential', 'credentials', 'apikey', 'api_key', 'authorization', 'cookie',
])

const isSensitiveKey = (key) => SENSITIVE_KEYS.has(String(key || '').toLowerCase())

/**
 * 顺序有讲究。
 *
 * `Authorization: Bearer x` 必须**整条**匹配掉：交给通用的 `key=value` 那条，
 * 它只会遮住 `Bearer` 这个词，令牌本体原样留在后面 —— 那正是要挡的东西。
 * 所以 Authorization 排在通用规则之前，并且把可选的 `bearer ` 一起吃掉。
 */
const TEXT_RULES = [
  // 各类网关/模型的密钥形态：sk-xxx、pk_live_xxx…
  [/\b(sk|pk|rk|ak)[-_][A-Za-z0-9_-]{8,}/gi, '***'],
  // Authorization: Bearer <token> / Authorization=<token>：键名保留，值整条遮掉
  [/(authorization\s*[=:]\s*)(?:bearer\s+)?[A-Za-z0-9._~+/=-]+/gi, '$1***'],
  // 其它位置的 Bearer <token>（键名换了写法时上面那条匹配不到）
  [/(bearer\s+)[A-Za-z0-9._~+/=-]{8,}/gi, '$1***'],
  // key=value / key: value 形态
  [/((?:token|api[_-]?key|secret|password|passwd|cookie)\s*[=:]\s*)[A-Za-z0-9._~+/=-]+/gi, '$1***'],
]

/**
 * 文本脱敏 + 截断。**先脱敏再截断**：反过来的话，一个刚好被截断的密钥
 * 可能只剩下前缀，而前缀照样是密钥的一部分。
 */
export function redactText(input, max = REASON_MAX) {
  let text = String(input ?? '')
  if (!text) return ''
  for (const [pattern, replacement] of TEXT_RULES) text = text.replace(pattern, replacement)
  return text.length <= max ? text : `${text.slice(0, Math.max(0, max - 1))}…`
}

/**
 * 把一份变更快照收口成**扁平**的结构化字段。
 *
 * 只留原始值（字符串 / 数字 / 布尔 / null）：before/after 的契约是
 * "键 = 字段名，值 = 变更前后的原始值"，嵌一层对象就没人能按字段比较了。
 * 敏感键整个丢掉（理由见 SENSITIVE_KEY）。
 *
 * @returns {object|null} 一个键都没有时回 null —— 与"不适用"同一个形状，
 *   前端据此画"—"，而不是画一个空对象。
 */
export function sanitizeFields(value) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return null
  const out = {}
  for (const [key, item] of Object.entries(value)) {
    if (isSensitiveKey(key)) continue
    if (item === null || typeof item === 'boolean') out[key] = item
    else if (typeof item === 'number' && Number.isFinite(item)) out[key] = item
    else if (typeof item === 'string') out[key] = item.length <= FIELD_VALUE_MAX ? item : `${item.slice(0, FIELD_VALUE_MAX - 1)}…`
    // 其余（对象、数组、函数、undefined）一律跳过：扁平契约装不下它们
  }
  return Object.keys(out).length ? out : null
}
