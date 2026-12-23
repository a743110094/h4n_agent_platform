# resource-migration Specification

## Purpose
TBD - created by archiving change add-resource-migration. Update Purpose after archive.
## Requirements
### Requirement: 版本化迁移包
系统 SHALL 支持单个或批量导出 JSON 包，区分包格式版本、资源字段版本和来源内容版本，并校验资源摘要与引用。

#### Scenario: 不兼容的包
- **WHEN** 上传未知版本、摘要错误、重复键、超限或含悬空内部引用的包
- **THEN** 系统拒绝导入，指出错误位置，不写入任何资源

### Requirement: 连接器迁移
系统 SHALL 遵循 mcp-servers 的管理权限和目标地址规则，保留工具暴露策略，不导出请求头值、源地址或授权关系。

#### Scenario: 管理员迁移连接器
- **WHEN** 管理员导入配置并提供合规目标地址
- **THEN** 新连接器为私有且禁用，保留超时及工具配置，提示在目标端补齐凭据

#### Scenario: 非管理员导出智能体
- **WHEN** 智能体引用可见连接器
- **THEN** 包中仅含该连接器的绑定引用，不含连接器配置

### Requirement: 技能迁移
系统 SHALL 保留用户技能入口、脚本和资源文件字节，内置技能只允许引用。

#### Scenario: 文件往返
- **WHEN** 合法技能在另一环境新建
- **THEN** 文件相对路径及内容保持一致，不执行脚本，不复制用户状态

#### Scenario: 非法技能目录
- **WHEN** 包含越界路径、链接、重复文件、超限文件或缺少 SKILL.md
- **THEN** 拒绝整包且不写入工作区

### Requirement: 智能体快照与依赖
系统 SHALL 迁移选中版本的智能体配置，默认携带可导出的依赖，并依据 agent-mcp-binding 校验目标绑定权限。

#### Scenario: 多个智能体共用依赖
- **WHEN** 两个智能体共用同一技能和连接器，且目标环境的资源 ID 不同
- **THEN** 每个共享依赖只处理一次，两个智能体均使用目标引用，保留提示词和开场字段，各自从未发布的版本 1 开始

#### Scenario: 外部依赖缺失
- **WHEN** 知识库未映射或目标技能、连接器不可用或无权绑定
- **THEN** 预检列出阻塞项，不静默丢弃绑定，不允许提交

### Requirement: 无覆盖导入
系统 SHALL 在写入前展示字段差异及映射结果，提交时复核权限与目标版本，不自动覆盖现有资源。

#### Scenario: 重复导入
- **WHEN** 用户确认复用全部相同资源
- **THEN** 不创建副本或新版本；同名不同内容必须先明确复用或改名

#### Scenario: 预检后目标发生变化
- **WHEN** 提交时目标版本或权限与预检不符
- **THEN** 拒绝提交并要求重新预检

#### Scenario: 创建智能体失败
- **WHEN** 依赖已创建但智能体写入失败
- **THEN** 逆序撤销本次新增且未被修改的资源，保留复用项，报告未能撤销的残留项

