import { DEFAULT_PLATFORM_NAME } from '../../shared/platform.js'

/** 系统配置的类型、校验规则与环境变量映射。 */
export const SCHEMA = [
  {
    module: 'platform', code: 'platform.name', type: 'string', env: 'PLATFORM_NAME', default: DEFAULT_PLATFORM_NAME,
    required: true, maxLength: 64, pattern: /^[^\p{Cc}]+$/u, secret: false, description: '用于页面标题、界面和邮件，刷新页面后显示新名称',
  },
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
    module: 'auth', code: 'auth.oidc.scopes', type: 'string', default: 'openid profile email phone',
    required: false, secret: false, description: '请求的 scope（空格分隔；同步标准手机号需包含 phone）',
  },
  {
    module: 'auth', code: 'auth.oidc.username_claim', type: 'string', default: 'preferred_username',
    required: false, secret: false, description: '用哪个 claim 作为平台用户名',
  },
  {
    module: 'auth', code: 'auth.oidc.nickname_claim', type: 'string', default: 'nickname',
    required: false, secret: false, description: '用哪个 claim 作为显示昵称（留空＝不映射；Keycloak 只填姓名时用 name）',
  },
  {
    module: 'auth', code: 'auth.oidc.full_name_claim', type: 'string', default: 'name',
    required: false, secret: false, description: '用哪个 claim 作为姓名（留空＝不映射）',
  },
  {
    module: 'auth', code: 'auth.oidc.phone_claim', type: 'string', default: 'phone_number',
    required: false, secret: false, description: '用哪个 claim 作为手机号（留空＝不映射）',
  },
  {
    module: 'auth', code: 'auth.oidc.avatar_claim', type: 'string', default: 'picture',
    required: false, secret: false, description: '用哪个 claim 作为头像地址（留空＝不映射）',
  },
  {
    module: 'auth', code: 'auth.oidc.id_claim', type: 'string', default: 'sub',
    required: false, secret: false, description: '用哪个 claim 作为外部用户 ID（默认 sub，留空＝不映射）',
  },
  {
    module: 'auth', code: 'auth.oidc.provisioning', type: 'enum', values: ['auto', 'reject'], default: 'auto',
    required: false, secret: false, description: '无账号时：auto=自动建普通用户，reject=拒绝403',
  },
  {
    module: 'llm', code: 'llm.faux.enabled', type: 'bool', default: 'false',
    required: true, secret: false, description: '假模型：不开真的模型，直接返回固定回复（仅用于开发联调，改完即时生效）',
  },
  ...[
    ['auth.allow_register','auth','bool','false','AUTH_ALLOW_REGISTER','开放自助注册'],
    ['auth.register.require_email','auth','bool','false','REGISTER_REQUIRE_EMAIL','注册时要求邮箱'],
    ['auth.register.verify_email','auth','bool','false','REGISTER_VERIFY_EMAIL','注册时验证邮箱'],
    ['auth.register.code_length','auth','int','6','REGISTER_CODE_LENGTH','验证码位数'],
    ['auth.register.code_ttl_minutes','auth','int','15','REGISTER_CODE_TTL_MINUTES','验证码有效分钟数'],
    ['auth.register.max_attempts','auth','int','5','REGISTER_CODE_MAX_ATTEMPTS','验证码最大尝试次数'],
    ['auth.register.resend_interval_seconds','auth','int','60','REGISTER_CODE_RESEND_SECONDS','验证码重发间隔秒数'],
    ['auth.register.email_domains','auth','list','','REGISTER_EMAIL_DOMAINS','注册邮箱域名白名单（空为不限）'],
    ['auth.password.session_ttl_hours','auth','int','24','SESSION_TTL_HOURS','登录会话有效小时数'],
    ['auth.rate_limit.enabled','auth','bool','true','AUTH_RATE_LIMIT','登录限流开关'],
    ['auth.rate_limit.ip_window_ms','auth','int','60000','AUTH_RATE_LIMIT_IP_WINDOW_MS','登录 IP 限流窗口'],
    ['auth.rate_limit.ip_max','auth','int','20','AUTH_RATE_LIMIT_IP_MAX','登录 IP 窗口次数上限'],
    ['auth.rate_limit.user_window_ms','auth','int','900000','AUTH_RATE_LIMIT_USER_WINDOW_MS','登录用户限流窗口'],
    ['auth.rate_limit.user_max','auth','int','5','AUTH_RATE_LIMIT_USER_MAX','登录用户失败次数上限'],
    ['auth.rate_limit.base_block_ms','auth','int','30000','AUTH_RATE_LIMIT_BLOCK_MS','限流初次封禁时长'],
    ['auth.rate_limit.max_block_ms','auth','int','900000','AUTH_RATE_LIMIT_MAX_BLOCK_MS','限流最大封禁时长'],
    ['mail.host','mail','string','','MAIL_SMTP_HOST','SMTP 主机'],['mail.port','mail','int','465','MAIL_SMTP_PORT','SMTP 端口'],
    ['mail.secure','mail','bool','true','MAIL_SMTP_SECURE','SMTP 隐式 TLS'],['mail.user','mail','string','','MAIL_SMTP_USER','SMTP 用户名'],
    ['mail.pass','mail','string','','MAIL_SMTP_PASS','SMTP 密码'],['mail.from','mail','string','','MAIL_FROM','发件人地址'],
    ['mail.from_name','mail','string','','MAIL_FROM_NAME','发件人名称，留空跟随平台名称'],['mail.reject_unauthorized','mail','bool','true','MAIL_TLS_REJECT_UNAUTHORIZED','验证 SMTP TLS 证书'],
    ['mail.timeout_ms','mail','int','15000','MAIL_TIMEOUT_MS','SMTP 超时毫秒'],
    ['artifacts.enabled','artifacts','bool','true','ARTIFACTS_ENABLED','作品功能开关'],['artifacts.max_bytes','artifacts','int','524288','ARTIFACT_MAX_BYTES','作品单版本字节上限'],
    ['artifacts.max_files','artifacts','int','40','ARTIFACT_MAX_FILES','作品文件数上限'],['artifacts.max_versions','artifacts','int','20','ARTIFACT_MAX_VERSIONS','作品历史版本数'],
    ['artifacts.allowed_origins','artifacts','list','','ARTIFACT_ALLOWED_ORIGINS','作品预览允许加载的来源'],['artifacts.sharing','artifacts','bool','true','ARTIFACT_SHARING_ENABLED','作品分享开关'],['artifacts.market','artifacts','bool','true','ARTIFACT_MARKET_ENABLED','作品市场开关'],
    ['mcp.enabled','mcp','bool','false','MCP_ENABLED','MCP 功能开关'],['mcp.max_servers','mcp','int','10','MCP_MAX_SERVERS','MCP 服务器上限'],['mcp.startup_wait_ms','mcp','int','10000','MCP_STARTUP_WAIT_MS','等待 MCP 连接毫秒'],
    ['mcp.token_exchange.enabled','mcp','bool','false','MCP_TOKEN_EXCHANGE_ENABLED','连接器令牌自动交换开关'],
    ['mcp.token_exchange.audience','mcp','string','','MCP_TOKEN_EXCHANGE_AUDIENCE','连接器令牌交换目标 audience（Keycloak 共享 client）'],
    ['mcp.token_exchange.scope','mcp','string','','MCP_TOKEN_EXCHANGE_SCOPE','连接器令牌交换 scope（可选）'],
    ['mcp.token_exchange.servers','mcp','list','','MCP_TOKEN_EXCHANGE_SERVERS','启用令牌交换的连接器 code（逗号分隔；* = 全部，空 = 禁用）'],
    ['genui.enabled','features','bool','false',null,'Agent 结构化交互（表单 / 提问）开关'],['genui.allow_users','features','list','','','结构化交互 username 白名单（空为不限）'],
    ['memory.enabled','features','bool','true','MEMORY_ENABLED','长期记忆开关'],['memory.capture','features','bool','false','MEMORY_CAPTURE','自动记忆开关'],['memory.capture_quiet_ms','features','int','180000','MEMORY_CAPTURE_QUIET_MS','记忆攒批静默毫秒'],['memory.capture_max_turns','features','int','10','MEMORY_CAPTURE_MAX_TURNS','记忆最大攒批轮数'],
    ['projects.enabled','features','bool','true','PROJECTS_ENABLED','项目功能开关'],['agents.enabled','features','bool','true','AGENTS_ENABLED','智能体功能开关'],['sessions.auto_title','features','bool','true','SESSION_AUTO_TITLE','自动生成会话标题'],
    ['llm.compaction.enabled','features','bool','true','COMPACTION_ENABLED','上下文压缩开关'],['llm.compaction.reserve_tokens','features','int','0','COMPACTION_RESERVE_TOKENS','压缩摘要 token 预算'],['llm.compaction.keep_recent_tokens','features','int','0','COMPACTION_KEEP_RECENT_TOKENS','压缩时保留近期 token'],['cron.enabled','features','bool','true','CRON_ENABLED','定时任务开关'],['cron.tick_ms','features','int','30000','CRON_TICK_MS','定时任务轮询间隔毫秒'],
    ['limits.max_concurrent_runs','limits','int','8','MAX_CONCURRENT_RUNS','最大并发运行数'],['limits.max_runs_per_user','limits','int','2','MAX_RUNS_PER_USER','每用户并发运行上限'],['limits.run_timeout_ms','limits','int','600000','RUN_TIMEOUT_MS','单轮运行超时毫秒'],['limits.body_limit_bytes','limits','int','262144','REQUEST_BODY_LIMIT_BYTES','普通请求体字节上限'],['limits.chat_body_limit_bytes','limits','int','12582912','REQUEST_BODY_LIMIT_CHAT_BYTES','聊天请求体字节上限'],['limits.quota_timezone','limits','string','Asia/Shanghai','QUOTA_TIMEZONE','每日额度时区'],['limits.usage_currency','limits','string','USD','USAGE_CURRENCY','用量展示币种'],
    ['llm.retry.enabled','llm','bool','true','LLM_RETRY_ENABLED','模型失败重试开关'],['llm.retry.max_retries','llm','int','3','LLM_RETRY_MAX','模型最大重试次数'],['llm.retry.base_delay_ms','llm','int','2000','LLM_RETRY_BASE_MS','模型重试基础间隔毫秒'],['llm.retry.extra_patterns','llm','list','Already borrowed','LLM_RETRY_EXTRA_PATTERNS','额外可重试错误特征'],['llm.image_capable_models','llm','list','','LLM_IMAGE_MODELS','读图模型名称兜底列表'],['llm.max_tokens_field','llm','enum','','LLM_MAX_TOKENS_FIELD','上游 token 字段'],
  ].map(([code,module,type,defaultValue,env,description]) => ({
    module, code, type, default: defaultValue, env,
    ...(type === 'int' ? integerBounds(code) : {}),
    ...(code === 'llm.retry.extra_patterns' ? { maxItems: 20, maxLength: 64, pattern: /^[^\r\n]+$/ } : {}),
    ...(code === 'auth.register.email_domains' ? { lowerCase: true, pattern: /^[a-z0-9.-]+\.[a-z]{2,}$/ } : {}),
    ...(code === 'genui.allow_users' ? { maxItems: 500, maxLength: 64, pattern: /^[A-Za-z0-9._-]+$/ } : {}),
    ...(code === 'mail.from_name' ? { pattern: /^[^\p{Cc}]+$/u } : {}),
    ...(code === 'limits.usage_currency' ? { required: true, maxLength: 8 } : {}),
    ...(type === 'list' && code === 'artifacts.allowed_origins' ? { maxItems: 50, maxLength: 256 } : {}),
    ...(code === 'llm.max_tokens_field' ? { values: ['', 'max_tokens', 'max_completion_tokens'] } : {}),
    secret: code === 'mail.pass', description,
  })),
]

function integerBounds(code) {
  const [min, max] = ({
    'auth.register.code_length': [4, 12],
    'auth.register.resend_interval_seconds': [0, 2147483],
    'mail.port': [1, 65535],
    'artifacts.max_bytes': [1024, 2147483647],
    'mcp.max_servers': [1, 50],
    'mcp.startup_wait_ms': [0, 120000],
    'memory.capture_quiet_ms': [0, 2147483647],
    'llm.compaction.reserve_tokens': [0, 2147483647],
    'llm.compaction.keep_recent_tokens': [0, 2147483647],
    'llm.retry.max_retries': [0, 10],
    'llm.retry.base_delay_ms': [0, 2097151],
    'cron.tick_ms': [1000, 2147483647],
  })[code] || [1, 2147483647]
  return { min, max }
}

export function configPathFor(code) {
  if (code === 'llm.faux.enabled') return 'llm.faux'
  if (code.startsWith('mcp.') || code.startsWith('auth.oidc.') || code.startsWith('llm.compaction.') || code.startsWith('genui.')) {
    return code.replace(/_([a-z])/g, (_, letter) => letter.toUpperCase())
  }
  return ({
    'auth.allow_register':'auth.password.allowRegister','auth.register.require_email':'auth.password.register.requireEmail','auth.register.verify_email':'auth.password.register.verifyEmail',
    'auth.register.code_length':'auth.password.register.codeLength','auth.register.code_ttl_minutes':'auth.password.register.codeTtlMinutes','auth.register.max_attempts':'auth.password.register.maxAttempts','auth.register.resend_interval_seconds':'auth.password.register.resendIntervalSeconds','auth.register.email_domains':'auth.password.register.emailDomains','auth.password.session_ttl_hours':'auth.password.sessionTtlHours',
    'auth.rate_limit.enabled':'auth.password.rateLimit.enabled','auth.rate_limit.ip_window_ms':'auth.password.rateLimit.ipWindowMs','auth.rate_limit.ip_max':'auth.password.rateLimit.ipMax','auth.rate_limit.user_window_ms':'auth.password.rateLimit.userWindowMs','auth.rate_limit.user_max':'auth.password.rateLimit.userMax','auth.rate_limit.base_block_ms':'auth.password.rateLimit.baseBlockMs','auth.rate_limit.max_block_ms':'auth.password.rateLimit.maxBlockMs',
    'mail.from_name':'mail.fromName','mail.reject_unauthorized':'mail.rejectUnauthorized','mail.timeout_ms':'mail.timeoutMs','artifacts.max_bytes':'artifacts.maxBytes','artifacts.max_files':'artifacts.maxFiles','artifacts.max_versions':'artifacts.maxVersions','artifacts.allowed_origins':'artifacts.allowedOrigins','artifacts.sharing':'artifacts.sharing','artifacts.market':'artifacts.market',
    'memory.capture_quiet_ms':'memory.captureQuietMs','memory.capture_max_turns':'memory.captureMaxTurns','sessions.auto_title':'sessions.autoTitle','llm.retry.max_retries':'llm.retry.maxRetries','llm.retry.base_delay_ms':'llm.retry.baseDelayMs','llm.retry.extra_patterns':'llm.retry.extraPatterns','llm.image_capable_models':'llm.imageCapableModels','llm.max_tokens_field':'llm.maxTokensField',
    'limits.max_concurrent_runs':'limits.maxConcurrentRuns','limits.max_runs_per_user':'limits.maxRunsPerUser','limits.run_timeout_ms':'limits.runTimeoutMs','limits.body_limit_bytes':'limits.bodyLimitBytes','limits.chat_body_limit_bytes':'limits.chatBodyLimitBytes','limits.quota_timezone':'limits.quotaTimezone','limits.usage_currency':'limits.usageCurrency','cron.tick_ms':'cron.tickMs',
  })[code] || code
}

export const BY_CODE = new Map(SCHEMA.map(item => [item.code, item]))

function parseBool(raw) {
  const value = String(raw ?? '').trim().toLowerCase()
  return value === 'true' || value === '1' || value === 'yes' || value === 'on'
}

function rawText(value) {
  return Array.isArray(value) ? value.join(',') : String(value ?? '')
}

export function normalizeSetting(def, value) {
  if (!def) throw new Error('未知配置项')
  if (value !== null && value !== undefined && !['string', 'number', 'boolean'].includes(typeof value) && !(def.type === 'list' && Array.isArray(value) && value.every(item => typeof item === 'string'))) {
    throw new Error(`${def.code} 类型无效`)
  }
  let next = def.secret ? rawText(value) : rawText(value).trim()
  if (def.type === 'bool') {
    if (!['true', 'false', '1', '0', 'yes', 'no', 'on', 'off'].includes(next.toLowerCase())) throw new Error(`${def.code} 只能是 true/false`)
    next = parseBool(next) ? 'true' : 'false'
  } else if (def.type === 'int') {
    if (!/^-?\d+$/.test(next)) throw new Error(`${def.code} 必须是整数`)
    const number = Number(next)
    if (!Number.isSafeInteger(number) || number < def.min || number > def.max) throw new Error(`${def.code} 必须在 ${def.min}~${def.max} 范围内`)
    next = String(number)
  } else if (def.type === 'enum' && !def.values.includes(next)) {
    throw new Error(`${def.code} 只能是 ${def.values.join('|')}`)
  } else if (def.type === 'list') {
    if (def.pattern && /[\r\n]/.test(rawText(value))) throw new Error(`${def.code} 列表项格式无效`)
    if (def.lowerCase) next = next.toLowerCase()
    const values = next ? next.split(',').map(item => item.trim()).filter(Boolean) : []
    if (values.length > (def.maxItems ?? Infinity)) throw new Error(`${def.code} 最多 ${def.maxItems} 项`)
    for (const item of values) {
      if (item.length > (def.maxLength ?? Infinity) || (def.pattern && !new RegExp(def.pattern).test(item))) throw new Error(`${def.code} 列表项格式无效`)
    }
    next = values.join(',')
  } else {
    if (next.length > (def.maxLength ?? Infinity)) throw new Error(`${def.code} 最长 ${def.maxLength} 字符`)
    if (def.pattern && next && !new RegExp(def.pattern).test(next)) throw new Error(`${def.code} 格式无效`)
  }
  if (def.required && !next.trim()) throw new Error(`${def.code} 必填`)
  return next
}

export function coerceSetting(def, raw) {
  const value = rawText(raw)
  if (def.type === 'bool') return parseBool(value)
  if (def.type === 'int') return Number(value)
  if (def.type === 'list') return value ? value.split(',').map(item => item.trim()).filter(Boolean) : []
  return value
}

