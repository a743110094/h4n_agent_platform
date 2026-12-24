## ADDED Requirements
### Requirement: GenUI 运行期开关与灰度
系统 SHALL 把 GenUI 的总开关与灰度白名单表达为两项系统配置：`genui.enabled`（模块 `features`，布尔，默认关闭）与 `genui.allow_users`（模块 `features`，列表，默认空；空表示所有登录用户可用，否则为 username 白名单，每项仅允许字母、数字、点、下划线、连字符且不超过 64 字符）。两项 SHALL 走统一运行期配置快照读取，SHALL NOT 由环境变量读取；管理员保存后即时生效，无需重启（其他副本经配置轮询同步，最长约 5 秒）。部署启动时若仍设置旧环境变量，SHALL 打印废弃告警且不生效。

#### Scenario: 管理员打开 GenUI
- WHEN 管理员在系统设置里把 `genui.enabled` 设为开且白名单为空
- THEN 所有登录用户的后续请求与新一轮运行立即可用 GenUI，无需重启进程。

#### Scenario: 按用户灰度
- WHEN `genui.enabled` 为开且 `genui.allow_users` 为 `zhangsan,lisi`
- THEN 仅 `zhangsan` 与 `lisi` 获得 GenUI 能力，其他用户按关闭处理。

#### Scenario: 关闭 GenUI
- WHEN 管理员把 `genui.enabled` 设为关
- THEN 后续请求不注册 `render_ui` 工具、不产生 `genui` 帧、提交返回 `genui_disabled`；已落库的历史交互不参与渲染。

#### Scenario: 非法用户名
- WHEN 管理员在 `genui.allow_users` 写入不符合 username 规则的值
- THEN 服务端拒绝写入，数据库与运行时配置保持原值。

#### Scenario: 不再读取环境变量
- WHEN 部署启动时设置了 `GENUI_ENABLED=1` 或 `GENUI_ALLOW_USERS=zhangsan`
- THEN 配置默认仍为关闭，仅系统设置里的值生效，启动打印废弃告警。
