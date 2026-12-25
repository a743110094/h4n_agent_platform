# web-ui-quality Specification

## Purpose
确保登录后的应用外壳、管理台工具栏、创建表单、弹窗和数据摘要在不同视口与主题下保持可读、可操作且层级一致。
## Requirements
### Requirement: Responsive authenticated application shell
登录后的应用外壳 SHALL 在移动端优先保证主内容可用，并将会话侧栏作为可关闭的覆盖式抽屉而不是固定占宽。

#### Scenario: Open an authenticated page on mobile
- **WHEN** 用户以 390px 视口打开对话、智能体、作品、连接器、记忆、定时任务或技能页面
- **THEN** 主内容区域使用可用视口宽度且不因侧栏固定占宽而被压缩
- **AND** 用户能通过清晰可见的控件打开和关闭会话侧栏
- **AND** 抽屉关闭后页面滚动和内容操作恢复正常
- **AND** 抽屉打开时具备模态语义，键盘焦点限制在抽屉内，关闭后回到触发控件
- **AND** 背景滚动被锁定并在关闭后恢复
- **AND** 移动和平板宽度下模型选择及会话操作仍然可达

### Requirement: Non-overlapping admin toolbars
管理台 SHALL 在常见桌面宽度下完整展示当前页导航、统计、搜索和筛选控件，不得出现文字竖排、重叠、负坐标或裁切。

#### Scenario: Open Token usage at desktop width
- **WHEN** 管理员在 1440px 视口打开 `/admin/usage`
- **THEN** 导航、统计、搜索、维度和时间范围控件均保持可读
- **AND** 所有控件位于顶栏可见边界内
- **AND** 窄屏时可切换为分层或可滚动布局而不隐藏当前操作

### Requirement: Consistent form controls and dialogs
创建和管理表单 SHALL 使用统一的设计令牌、弹窗外壳和控件对齐方式；复选框、单选控件及标签必须作为一个整体可点击和识别。

#### Scenario: Create an agent
- **WHEN** 用户打开“新建智能体应用”弹窗
- **THEN** 弹窗、字段、连接器选择区和底部操作使用与站内其他弹窗一致的样式
- **AND** 用户在深色和浅色主题下都能辨认控件状态
- **AND** 创建失败时弹窗内显示可修正的可见错误
- **AND** 提交期间弹窗不能被关闭或重复提交

#### Scenario: Create a model or group as admin
- **WHEN** 管理员打开模型或分组新建表单
- **THEN** 复选框与其标签在同一行并保持紧凑对齐
- **AND** 控件不会被通用表单列样式拉伸成无边界的大块区域

### Requirement: Intentional content spacing and guidance
页面说明 SHOULD 保持自然高度，同一页面 MUST NOT 重复展示同一引导文案；辅助说明不得通过 flex 增长挤压主要内容。

#### Scenario: Inspect usage and menu pages
- **WHEN** 管理员打开用量页或菜单页
- **THEN** 说明文字与其后的卡片、表格或列表保持合理间距
- **AND** 没有由说明元素自身造成的整屏空白

#### Scenario: Open an empty cron page
- **WHEN** 定时任务列表为空
- **THEN** 页面只保留一处相同用途的引导文案
- **AND** 主要“新建定时任务”操作保持清晰可见

### Requirement: Balanced selectors and scannable observability
选择器和观测面板 SHALL 按内容数量保持平衡布局，并优先展示用户决策所需的摘要信息。

#### Scenario: Choose an artifact type
- **WHEN** 用户打开新建作品弹窗
- **THEN** 六个作品类型在桌面和移动端都不会形成孤立单卡片行
- **AND** 每个类型保持可点击尺寸

#### Scenario: Inspect session observability
- **WHEN** 用户展开会话观测
- **THEN** 消息、输入输出 token、运行状态等核心指标先于技术 ID 和展开详情展示
- **AND** “最近运行”来自不受当前分页影响的精确记录
- **AND** 未采集状态合并为明确说明而不是在多个字段重复堆叠
- **AND** 无运行记录时显示清晰空状态
- **AND** 视图标签和热力矩阵支持键盘操作并暴露完整 grid 语义
- **AND** 热力矩阵采用 roving tabindex，并支持方向键、Home/End、Enter/Space、焦点移动和选中状态同步
- **AND** 观测组件卸载时只恢复自身持有的 body 滚动锁，不覆盖应用外壳或其他组件恢复的滚动状态

