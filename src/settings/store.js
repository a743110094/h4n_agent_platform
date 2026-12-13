/**
 * 系统配置：运行期可改、后台可维护的配置项（表见 prisma/schema.prisma 的 SystemSetting）。
 *
 * 与 config.js 里那些环境变量不同：这些值后台能改、改完即时生效、不用重启。
 * 典型用途是登录方式开关（密码 / OIDC）和 OIDC 的对接参数。
 *
 * ── 为什么表 + 内存缓存 ──────────────────────────────────────────────────
 *
 * 读发生在每个请求上（判断"密码登录开没开""OIDC 开没开"），逐次查库会把这份
 * 开销摊到每一个接口上。所以启动时整表读进内存，读走内存；写入后同步刷这条。
 * 跨副本靠重启/下一次写入收敛 —— 与 identity 的账号状态缓存是同一个权衡。
 *
 * ── 代码内 SCHEMA 才是"有哪些配置"的真相 ────────────────────────────────
 *
 * 表里存的是**值**；某一项叫什么、默认多少、必不必填、是不是敏感，由下面的
 * SCHEMA 定义。表里没有的 code 回落到 SCHEMA 的 default —— 于是"加了新配置但
 * 老库还没那一行"不会崩，也不需要为每加一项都写一次数据迁移。
 * 迁移里那几条 INSERT 只是让管理台一进去就能看到行，不是必需的。
 */
import { createSecretBox, maskKey } from '../credentials/secret-box.js'

/**
 * 配置项定义。type: bool | string | enum。
 * secret=true 的项：入库前加密（secret-box），管理台读取只回掩码。
 */
export const SCHEMA = [
  {
    module: 'auth', code: 'auth.password.enabled', type: 'bool', default: 'true',
    required: true, secret: false, description: '是否开启账号密码登录',
  },
  {
    module: 'auth', code: 'auth.oidc.enabled', type: 'bool', default: 'false',
    required: true, secret: false, description: '是否开启 OIDC 单点登录',
  },
  {
    module: 'auth', code: 'auth.oidc.issuer', type: 'string', default: '',
    required: false, secret: false, description: 'OIDC Issuer（如 https://idp.example.com/realms/main）',
  },
  {
    module: 'auth', code: 'auth.oidc.client_id', type: 'string', default: '',
    required: false, secret: false, description: 'OIDC Client ID',
  },
  {
    module: 'auth', code: 'auth.oidc.client_secret', type: 'string', default: '',
    required: false, secret: true, description: 'OIDC Client Secret（敏感，加密存储）',
  },
  {
    module: 'auth', code: 'auth.oidc.redirect_uri', type: 'string', default: '',
    required: false, secret: false, description: '回调地址（如 https://app.example.com/v1/auth/oidc/callback）',
  },
  {
    module: 'auth', code: 'auth.oidc.scopes', type: 'string', default: 'openid profile email',
    required: false, secret: false, description: '请求的 scope（空格分隔）',
  },
  {
    module: 'auth', code: 'auth.oidc.username_claim', type: 'string', default: 'preferred_username',
    required: false, secret: false, description: '用哪个 claim 作为平台用户名',
  },
  {
    module: 'auth', code: 'auth.oidc.provisioning', type: 'enum', values: ['auto', 'reject'], default: 'auto',
    required: false, secret: false, description: '无账号时：auto=自动建普通用户，reject=拒绝403',
  },
]

const BY_CODE = new Map(SCHEMA.map((item) => [item.code, item]))

function parseBool(raw) {
  const value = String(raw ?? '').trim().toLowerCase()
  return value === 'true' || value === '1' || value === 'yes' || value === 'on'
}

/** 按 SCHEMA 的类型把原始字符串转成带类型的值 */
function coerce(def, raw) {
  if (!def) return raw
  if (def.type === 'bool') return parseBool(raw)
  return String(raw ?? '')
}

/** 写入前校验并归一化。必填为空 / 枚举越界 → 抛错（前端据此提示，不静默吞掉） */
function normalizeForWrite(def, value) {
  if (!def) throw new Error(`未知配置项：`)
  let next = value == null ? '' : String(value)
  if (def.type === 'bool') {
    if (!['true', 'false', '1', '0', 'yes', 'no', 'on', 'off'].includes(next.trim().toLowerCase())) {
      throw new Error(`${def.code} 只能是 true/false`)
    }
    next = parseBool(next) ? 'true' : 'false'
  }
  if (def.type === 'enum' && !def.values.includes(next)) {
    throw new Error(`${def.code} 只能是 ${def.values.join('|')}`)
  }
  if (def.required && !next.trim()) throw new Error(`${def.code} 必填`)
  return next
}

/**
 * @param {object} params
 * @param {object} params.client   PrismaClient（提供 client.systemSetting）
 * @param {string} [params.configSecret] 敏感项加密口令（复用 LLM_CONFIG_SECRET）
 */
export function createSettingsStore({ client, configSecret = '', logger = console }) {
  const box = createSecretBox({ passphrase: configSecret })
  const model = client?.systemSetting
  /** code -> 库里的原始字符串（敏感项为密文） */
  const cache = new Map()

  if (!box.enabled) {
    logger.warn?.('未配置 LLM_CONFIG_SECRET：系统配置里的敏感项（如 OIDC client_secret）将以明文入库')
  }

  /** 启动时读全表进内存。库不可用/无表时不抛，退回 SCHEMA 默认值继续跑 */
  async function load() {
    if (!model) return
    try {
      const rows = await model.findMany()
      cache.clear()
      for (const row of rows) cache.set(row.code, row.value)
    } catch (error) {
      logger.warn?.('系统配置读取失败，暂用默认值', { err: error?.message })
    }
  }

  function def(code) {
    return BY_CODE.get(code)
  }

  function raw(code) {
    const d = def(code)
    if (cache.has(code)) return cache.get(code)
    return d ? d.default : ''
  }

  /**
   * 内部取值：返回**带类型**的值；敏感项返回**解密后的明文**（只给服务端自己用，
   * 比如拿 client_secret 去换 token）。管理台展示请走 listForAdmin（会掩码）。
   */
  function get(code) {
    const d = def(code)
    let value = raw(code)
    if (d?.secret) {
      try { value = box.open(value) } catch { value = '' }
    }
    return coerce(d, value)
  }

  /** 管理台用：按模块列出（敏感项掩码，不回明文） */
  function listForAdmin(module) {
    return SCHEMA.filter((d) => !module || d.module === module).map((d) => {
      const value = raw(d.code)
      let shown = value
      if (d.secret) {
        let plain = ''
        try { plain = box.open(value) } catch { plain = '' }
        shown = plain ? maskKey(plain) : ''
      }
      return {
        module: d.module,
        code: d.code,
        type: d.type,
        values: d.values || null,
        value: shown,
        defaultValue: d.secret ? '' : d.default,
        required: d.required,
        secret: d.secret,
        description: d.description,
        hasValue: d.secret ? Boolean(value) : undefined,
      }
    })
  }

  async function upsertRow(d, storedValue) {
    if (!model) return
    await model.upsert({
      where: { module_code: { module: d.module, code: d.code } },
      update: { value: storedValue, defaultValue: d.default, required: d.required, secret: d.secret, description: d.description },
      create: { module: d.module, code: d.code, value: storedValue, defaultValue: d.default, required: d.required, secret: d.secret, description: d.description },
    })
  }

  /** 写一项。校验 → 敏感项加密 → 落库 → 刷缓存 */
  async function set(code, value) {
    const d = def(code)
    if (!d) throw new Error(`未知配置项：${code}`)
    const normalized = normalizeForWrite(d, value)
    // 敏感项：空串表示"清空"；非空才加密
    const stored = d.secret ? (normalized ? box.seal(normalized) : '') : normalized
    await upsertRow(d, stored)
    cache.set(code, stored)
    return { code, value: d.secret ? (normalized ? maskKey(normalized) : '') : normalized }
  }

  /** 恢复默认值 */
  async function resetToDefault(code) {
    const d = def(code)
    if (!d) throw new Error(`未知配置项：${code}`)
    return set(code, d.default)
  }

  return { load, get, raw, listForAdmin, set, resetToDefault, schema: SCHEMA }
}

/**
 * 把系统配置里的登录开关与 OIDC 参数覆盖到 config.auth 上。
 * 启动时用一次；后台改了设置之后也调一次 —— 这样改完即时生效，不用重启。
 */
export function applyAuthSettings(config, settings) {
  if (!settings || !config?.auth) return
  const pw = settings.get('auth.password.enabled')
  if (typeof pw === 'boolean') config.auth.password.enabled = pw
  config.auth.oidc = config.auth.oidc || {}
  config.auth.oidc.enabled = Boolean(settings.get('auth.oidc.enabled'))
  config.auth.oidc.issuer = settings.get('auth.oidc.issuer') || ''
  config.auth.oidc.clientId = settings.get('auth.oidc.client_id') || ''
  config.auth.oidc.clientSecret = settings.get('auth.oidc.client_secret') || ''
  config.auth.oidc.redirectUri = settings.get('auth.oidc.redirect_uri') || ''
  config.auth.oidc.scopes = settings.get('auth.oidc.scopes') || 'openid profile email'
  config.auth.oidc.usernameClaim = settings.get('auth.oidc.username_claim') || 'preferred_username'
  config.auth.oidc.provisioning = settings.get('auth.oidc.provisioning') || 'auto'
}
