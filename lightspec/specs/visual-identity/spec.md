# visual-identity Specification

## Purpose
TBD - created by archiving change adopt-puzzle-ai-visual-system. Update Purpose after archive.
## Requirements
### Requirement: PulsoIcon 统一产品图标
系统 SHALL 使用 `pulsoicon-vue` 提供的组件渲染通用导航、操作、状态和内容图标；应用 MUST 通过统一适配层保留既有语义名，不得继续维护第二套自绘路径。

#### Scenario: 渲染现有图标
- WHEN 页面请求任意已登记的 AppIcon 语义名
- THEN 适配层渲染对应的 PulsoIcon 组件并保持原有尺寸和颜色继承。

#### Scenario: 未知图标
- WHEN 菜单、扩展数据或未来调用方提供未登记、空值或原型链名称
- THEN 适配层渲染稳定的文件兜底图标且不中断页面子树。

#### Scenario: 图标状态
- WHEN 图标表示待机、当前项、运行中或成功完成
- THEN 待机使用 Outline，当前或关键状态使用 Solid，危险状态继续使用既有警示语义。

#### Scenario: 动效偏好
- WHEN 用户的系统启用 reduced-motion
- THEN PulsoIcon 不播放图标动画，交互和状态仍可辨认。

### Requirement: C「智拼」平台品牌
系统 SHALL 在所有平台品牌位置使用 C「智拼」双模块、连接缺口和 AI 节点图形，并与动态平台名一起呈现；品牌图形本身 MUST NOT 依赖固定平台名。

#### Scenario: 品牌一致
- WHEN 用户打开登录页、侧栏、新对话首页、市场、分享页或浏览器标签页
- THEN 各位置使用同一 C 品牌标，浏览器 favicon 与产品内品牌标可识别为同一标识。

#### Scenario: 动态平台名
- WHEN 管理员修改平台名称
- THEN 品牌图形保持不变，旁边文字使用当前平台名称，不残留 `AgentPod` 硬编码。

### Requirement: 用户与智能体头像分权
系统 SHALL 使用固定圆角方框统一头像容器；真实用户头像 MUST 仅显示照片或姓名首字，智能体和 AI 助手 MUST 使用 C 方案方耳可爱机器人头像。

#### Scenario: 用户头像
- WHEN 用户有可用头像图片
- THEN 在统一圆角方框中显示裁切后的图片。
- WHEN 图片为空或加载失败
- THEN 在同一方框内显示姓名首字或既有无姓名回退，不使用机器人冒充用户。

#### Scenario: 智能体身份
- WHEN 界面展示助手消息、智能体入口、智能体卡片、运行任务或自动选择智能体
- THEN 使用同一方耳机器人头像，不继续使用 PulsoIcon 的通用 Bot 或旧星光代替。

#### Scenario: 欢迎头像兼容
- WHEN 智能体作者配置图片、姓名首字或默认 AI 图标
- THEN 图片与首字配置继续生效，默认 AI 图标显示方耳机器人，既有版本数据不迁移。

### Requirement: 图标与品牌资产许可证
系统 SHALL 随项目保留 PulsoIcon 的 ISC 许可证和来源版本；PulsoIcon MUST 只承担通用功能图标，C 品牌标和智能体机器人 MUST 作为独立自绘品牌资产维护。

#### Scenario: 发行检查
- WHEN 构建并发布前端
- THEN 产物包含 PulsoIcon 许可证归属，许可证可通过服务端公开读取，且品牌标和智能体头像不是 PulsoIcon 图标替代品。
