# visual-identity-exploration Specification

## Purpose
TBD - created by archiving change add-icon-style-explorer. Update Purpose after archive.
## Requirements
### Requirement: 十套完整视觉方向
对比页面 SHALL 提供十个可以明确区分的视觉方向，每套同时定义产品图标规则、自定义品牌标、用户头像、智能体头像、颜色和圆角语言。

#### Scenario: 切换方向
- WHEN 用户选择任一方案
- THEN 品牌栏、头像和所有业务示例同时更新为该方案，而不是只更换通用图标颜色或字重。

### Requirement: 同内容横向比较
十套方案 SHALL 使用同一组导航、聊天、卡片、表格和身份内容，并使用相同的容器、尺寸、间距和圆角，使用户能在不猜测产品或布局差异的情况下只比较图标。

#### Scenario: 并排比较
- WHEN 用户打开整套对比模式
- THEN 十个品牌标及其侧栏、头像、图标样例按相同结构展示。

#### Scenario: 只改变图标
- WHEN 用户在十套方案之间切换
- THEN 侧栏、卡片、输入框、弹层、Table、头像外框和所有圆角保持完全一致
- AND 只改变品牌图形、头像内部图形、PulsoIcon 状态和强调色。

#### Scenario: 主题和宽度
- WHEN 用户切换浅色/深色或桌面/窄屏模式
- THEN 当前显示的所有方案应用同一模式，文字、图标、头像和容器均保持可辨认且不裁切。

### Requirement: 品牌标和头像独立设计
十套方案中的平台品牌标与头像 SHALL 是专为产品设计的视觉资产；CityPulso PulsoIcon MUST 只用于通用功能图标，不得直接充当平台品牌标。

#### Scenario: 使用指定图标库
- WHEN 对比页面展示导航、按钮、卡片或表格中的功能图标
- THEN 图标来自 `pulsoicon-vue@7.0.0` 的真实导出；不得用 Phosphor 或其他图标库替代。

#### Scenario: 头像回退
- WHEN 头像无法使用照片时
- THEN 显示由展示名首字和方案规则生成的稳定头像；助手或智能体仍使用该方案的品牌化身份，而不是通用人物轮廓。

#### Scenario: 小尺寸识别
- WHEN 品牌标或头像以 16px、24px 和 48px 展示
- THEN 轮廓仍可区分，不依赖只有在较大尺寸才可见的文字或细节。

### Requirement: 方案说明与选择
每套方案 SHALL 展示其图标字重、品牌概念、头像规则、色彩和适用判断，并允许用户记录或复制所选方案编号与名称。

#### Scenario: 做出选择
- WHEN 用户选择某个方向并点击复制选择
- THEN 页面提供可粘贴的方案编号与名称，且不会向服务端提交个人信息。
