# system-settings Specification

## Purpose
TBD - created by archiving change add-oidc-sso-login. Update Purpose after archive.
## Requirements
### Requirement: 系统配置持久化
系统 SHALL 将运行期可改的配置项持久化到数据库系统配置表，表内每行至少包含：所属模块、配置编码、配置值、默认值、是否必填、是否敏感、描述。配置编码在模块内唯一。

#### Scenario: 读取配置
- WHEN 服务端启动或收到配置读取请求
- THEN 从系统配置表按键读取，未写入过的键回落到其默认值，缺失且必填且无默认时视为未配置。

#### Scenario: 更新配置
- WHEN 管理员通过后台接口修改某个配置值
- THEN 校验必填与格式后落库并刷新内存缓存，下一次读取立即生效。

### Requirement: 配置加载与缓存
系统 SHALL 在启动时加载系统配置到内存，读取路径不逐次查库；写入后同步刷新缓存。

#### Scenario: 写入即生效
- WHEN 一项配置被成功写入
- THEN 本次进程内该配置的读取立即返回新值，无需重启。

#### Scenario: 缺行与读库失败
- WHEN 系统配置表为空或缺行
- THEN 使用内置默认值继续启动，并在启动日志中声明来源；如果已配置的数据库读取失败则拒绝启动，不以默认密码开关覆盖未知的安全策略。

### Requirement: 敏感配置保护
系统 SHALL 对标记为敏感的配置项（如 OIDC client_secret）加密存储，且在读取接口中只返回掩码而非明文。

#### Scenario: 敏感的 secret 不被回显
- WHEN 管理员查询系统配置详情
- THEN 敏感项的响应为掩码（如 `sk-••••1234`），不返回明文；写入时接受明文并加密落库。

### Requirement: 后台配置接口
系统 SHALL 提供仅管理员可访问的接口读取与更新系统配置，按所属模块分组返回。

#### Scenario: 非管理员访问
- **WHEN** 非管理员调用系统配置读写接口
- **THEN** 返回 403，不泄露任何配置内容。

#### Scenario: 分组读取
- **WHEN** 管理员按模块拉取配置
- **THEN** 返回该模块下全部键、值（敏感项掩码）、默认值与描述，用于渲染设置页。

#### Scenario: 管理员使用设置页
- **WHEN** 管理员进入系统设置 tab 并修改一个配置项
- **THEN** 页面按模块显示配置项及描述，保存成功后显示新值；敏感项不会将掩码当作明文提交。

#### Scenario: 恢复默认值
- **WHEN** 管理员点击某配置项的恢复默认值并确认
- **THEN** 服务端将该配置恢复为 schema 默认值并返回更新后的配置。

#### Scenario: 保持至少一种登录方式
- **WHEN** 管理员保存将导致密码与 OIDC 登录均关闭的设置
- **THEN** 服务端拒绝更新且数据库与运行时配置都不变。

### Requirement: 假模型运行期开关
系统 SHALL 把"这次对话走假模型"表达为一项系统配置（模块 `llm`，编码 `llm.faux.enabled`，布尔，默认关闭），而不是模型来源模式的一个取值。模型来源模式 SHALL 只包含 `platform | db | direct`。

#### Scenario: 打开开关即时生效
- WHEN 管理员在系统设置里把假模型开关设为开
- THEN 此后每一次对话与压缩都返回假模型，无需重启进程，也无需改动环境变量。

#### Scenario: 关回真模型
- WHEN 管理员把假模型开关设为关
- THEN 下一次取凭据起回到 `LLM_MODE` 指定的真模型来源，正在运行的 run 不受影响。

#### Scenario: 不再接受假模型模式
- WHEN 部署以 `LLM_MODE=faux` 启动
- THEN 启动失败，报错指出该值已移除并给出改用系统设置开关的做法。

#### Scenario: 生效模式
- WHEN 开关为开
- THEN 健康检查、管理台健康面板与模型页展示的生效模式为 `faux`，且模型页不再宣称数据库清单正在生效。

#### Scenario: 默认关闭
- WHEN 系统配置表里还没有这一项
- THEN 开关按默认值关闭，服务照常用 `LLM_MODE` 指定的真模型来源启动。

### Requirement: 生产环境拒绝假模型
系统 SHALL 在生产环境拒绝启用假模型开关：启动校验与后台写入两处都要拦。

#### Scenario: 生产启动时开关已开
- WHEN `NODE_ENV=production` 且系统配置里假模型开关为真
- THEN 服务拒绝启动并报错说明生产环境不允许假模型。

#### Scenario: 生产后台试图打开
- WHEN 管理员在生产环境把开关设为真
- THEN 接口返回 400，数据库与运行时配置都不变。

