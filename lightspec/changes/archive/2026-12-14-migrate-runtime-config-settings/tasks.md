## 1. 配置模型与存储

- [x] 1.1 在 `prisma/schema.prisma` 增加 `SystemSettingRevision` 模型（单例 `id=1`、`version BigInt`），生成向后兼容迁移并初始化单例行
- [x] 1.2 扩展 `src/settings/store.js` 的 `SCHEMA` 类型：`int`（min/max）、`string`（maxLength/pattern）、`list`（maxItems/pattern）、`enum`，保留 `bool`/`secret`
- [x] 1.3 按设计文档的映射表登记全部迁移配置项，包含 code、模块、环境变量来源、默认值、范围/枚举、描述与 `secret`
- [x] 1.4 实现统一的归一化与校验函数（类型转换、范围、枚举、列表项、URL、时区）与跨字段规则
- [x] 1.5 写入事务内递增 `system_settings_revision.version`；`set` / `resetToDefault` 提交后返回最新快照状态

## 2. 运行期配置缓存

- [x] 2.1 新建 `src/settings/runtime-config.js`：不可变快照、`get`/`bool`/`int`/`string`/`list`/`meta`/`status`/`snapshot` 同步读取接口
- [x] 2.2 实现 `loadInitial()`：同一次读取中获取 revision 与全部配置行，构建完整快照并校验；失败时启动失败
- [x] 2.3 实现 `refresh()`：单飞 Promise、完整候选构建、校验通过后原子替换；失败保留旧快照并记录 `lastError`
- [x] 2.4 实现 5 秒版本号轮询与 5 分钟全量 TTL 重拉；定时器 `unref()`，提供 `start()`/`stop()`
- [x] 2.5 实现 `subscribe(listener)`，快照替换后通知订阅者，单个监听器异常不影响其他监听器
- [x] 2.6 将 `src/config.js` 的环境变量解析结果作为默认值来源；业务读取改为运行期入口，移除 `applyAuthSettings` 写回 `config` 的做法
- [x] 2.7 在 `src/index.js` 中调整启动顺序：加载环境变量 → 安全边界校验 → 加载初始快照 → 创建服务 → 启动刷新循环；停机时停止循环
- [x] 2.8 日志与 `/healthz` 暴露配置版本、最后加载时间、刷新失败状态（不泄露敏感值）

## 3. 认证与注册

- [x] 3.1 注册开关、邮箱要求、验证码参数、邮箱域名白名单改为运行期读取
- [x] 3.2 登录限流参数改为运行期读取；参数变化时更新/重建 IP 与用户名限流器
- [x] 3.3 会话有效期 `session_ttl_hours` 在签发令牌时读取
- [x] 3.4 保留“至少一种登录方式”的写入与启动校验
- [x] 3.5 验证注册/限流/会话有效期修改后无需重启即生效

## 4. 邮件

- [x] 4.1 `createMailer` 的 `enabled` 改为实时计算；`send()` 每次读取 `mail.*`
- [x] 4.2 `mail.pass` 按敏感项加密存储、只回掩码；留空保存表示不修改，显式清除有独立语义
- [x] 4.3 增加管理员“发送测试邮件”接口与设置页按钮，返回可读的成功/失败原因
- [x] 4.4 校验 `verify_email=true` 时邮件配置完整；`MAIL_TRANSPORT` 仍只来自环境变量

## 5. 作品、分享与市场

- [x] 5.1 `createArtifactStore` 的 `enabled`、`maxBytes`、`maxFiles`、`maxVersions` 改为每次操作读取
- [x] 5.2 `createShareStore` 的 `enabled`、`marketEnabled` 改为 getter；关闭分享后公开路由与已有链接立即失效
- [x] 5.3 设置页切换分享/市场后，前端导航与公开页面行为同步更新
- [x] 5.4 校验作品容量上限与允许来源列表

## 6. MCP

- [x] 6.1 `createMcpStore` 的 `enabled`、`maxServers` 改为运行期读取；关闭时管理接口与运行时行为与现状一致
- [x] 6.2 `startup_wait_ms` 在每轮连接时读取
- [x] 6.3 校验 `max_servers` 范围与 `startup_wait_ms` 范围；空端点白名单仍拒绝所有调用

## 7. 功能开关与会话策略

- [x] 7.1 记忆：`memory.enabled`、`memory.capture`、攒批静默窗口与最大轮数改为运行期读取
- [x] 7.2 项目、智能体：`projects.enabled`、`agents.enabled` 改为 getter，关闭时接口行为与现状一致
- [x] 7.3 会话标题：`sessions.auto_title` 在每轮开始时读取
- [x] 7.4 上下文压缩：`llm.compaction.*` 在每轮开始时读取，手动压缩同样生效
- [x] 7.5 定时任务：`cron.enabled` 实时生效；`cron.tick_ms` 变化时重建调度定时器

## 8. 资源限制与用量展示

- [x] 8.1 并发上限、每用户上限、运行超时改为每轮/每次获取时读取
- [x] 8.2 普通与聊天请求体上限改为每请求读取
- [x] 8.3 额度时区与用量币种改为运行期读取；时区非法值在写入时拒绝
- [x] 8.4 校验 `chat_body_limit_bytes >= body_limit_bytes` 与各项正数范围

## 9. 模型策略

- [x] 9.1 重试开关、次数、基准间隔、额外错误特征改为每轮读取
- [x] 9.2 读图模型兜底列表与 `max_tokens` 字段选择改为每轮读取
- [x] 9.3 校验重试次数范围、间隔范围、列表项长度与数量、字段枚举

## 10. 接口

- [x] 10.1 `GET /v1/admin/settings` 返回 `items` 与 `meta`（版本、最后加载时间、刷新间隔、失败状态），每项带 `source`
- [x] 10.2 `POST /v1/admin/settings` 写入后立即刷新并返回同样结构
- [x] 10.3 新增 `POST /v1/admin/settings/refresh`，仅管理员可调用，强制全量重拉
- [x] 10.4 写入、刷新与敏感项操作写入审计事件

## 11. 设置页

- [x] 11.1 `web/src/lib/api.js` 增加主动刷新接口
- [x] 11.2 `admin` store 保存并展示 `meta`、每项来源与刷新状态
- [x] 11.3 `AdminPage` 支持 `int`、`list`、`secret` 输入控件与 min/max 提示
- [x] 11.4 增加“刷新缓存”按钮，展示最后加载时间、版本与刷新失败提示
- [x] 11.5 保存、恢复默认、刷新后更新整页数据，不把掩码当明文提交

## 12. 测试与验证

- [x] 12.1 单测：初始加载失败拒绝启动；缺行回落到环境变量/默认值；未知 code 抛错
- [x] 12.2 单测：刷新期间并发读取始终返回完整旧快照；刷新成功后原子切换；刷新失败保留旧值
- [x] 12.3 单测：5 分钟 TTL 触发重拉、版本号变化触发刷新、单飞去重
- [x] 12.4 接口测试：管理员读取/写入/主动刷新；非管理员 403；敏感项只回掩码
- [x] 12.5 各模块测试：修改配置后无需重启即生效（认证、邮件、作品、MCP、功能开关、限制、模型策略）
- [x] 12.6 前端测试：设置页渲染新类型、来源标签、刷新按钮与保存流程
- [ ] 12.7 全仓检查：未完成。定向测试、隔离检查与前端构建已通过；全仓 lint 和 MCP codemode-deferred 测试仍失败。

## 13. 文档与收尾

- [x] 13.1 更新 `.env.example`：迁移项标注“仅作为默认值”，保留项说明不可迁移原因
- [x] 13.2 更新 `README.md` / `README.zh-CN.md`：配置表、缓存语义、5 秒/5 分钟刷新、主动刷新与回滚说明
- [x] 13.3 运行 `lightspec validate migrate-runtime-config-settings --strict --no-interactive`
- [ ] 13.4 PR 已提交；等待合并到 develop 后完成收尾。
