## ADDED Requirements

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
