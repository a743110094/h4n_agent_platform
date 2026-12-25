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

### Requirement: Collection card grids keep row geometry consistent

多列卡片集合 SHALL 让同一行卡片保持等高，并在卡片具备页脚、元信息或主要操作时，将这些结束区域对齐到可用空间的共同底线。行高 MUST 由该行内容最高的卡片决定；实现 MUST NOT 为制造等高而设置固定高度、隐藏必要内容或裁切文字。

#### Scenario: Browse mixed agent cards

- **WHEN** 用户在智能体市场或“我的智能体”中以多列宽度浏览徽标、标签、简介、任务示例、资源或页脚内容长度不同的卡片
- **THEN** 同一行卡片的顶部和底部边界对齐
- **AND** 卡片页脚中的作者、使用量、版本、编辑、更多操作和“开始对话”位于共同底线
- **AND** 展开资源或打开操作菜单时，本行随最高内容一起增长，后续行不受牵连

#### Scenario: Browse other primary card collections

- **WHEN** 用户在多列宽度查看生态连接器、技能、作品库或作品市场
- **THEN** 同一行卡片外壳等高
- **AND** 已存在的页脚、版本与文件信息、发布或分享状态、作者与浏览信息沿共同底线排列
- **AND** 可选摘要或可选状态缺失时，卡片不会因此缩短或让底部信息上浮

#### Scenario: Collapse to a single column or encounter long content

- **WHEN** 视口变窄使卡片集合成为单列，或长文本与徽标换行使某张卡片变高
- **THEN** 每张卡片保持由自身内容决定的自然高度，不同行不被迫等高
- **AND** 卡片不设置统一最小高度来制造空白
- **AND** 文字、按钮、菜单和焦点轮廓不被裁切，卡片网格及卡片内容不产生横向溢出

