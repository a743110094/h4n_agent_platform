# agent-tools Specification

## Purpose
TBD - created by archiving change add-genui-tool-picker. Update Purpose after archive.
## Requirements
### Requirement: 智能体可用工具的界面配置
系统 SHALL 在管理台智能体编辑界面提供插件工具的勾选列表，列表 SHALL 覆盖已注册的全部可选插件工具，其中 SHALL 包含 GenUI 表单工具 `render_ui`（展示名「GenUI 表单」）。列表项 SHALL 由前端统一的工具元数据表驱动，使界面勾选项与运行时注册的工具名一致。

#### Scenario: 勾选 GenUI 表单工具
- WHEN 管理员在智能体编辑界面勾选「GenUI 表单」并保存
- THEN 智能体的工具白名单包含 `render_ui`，重新打开该智能体编辑界面时该项呈选中态。

#### Scenario: 未勾选的智能体行为不变
- WHEN 智能体的工具白名单不含 `render_ui`
- THEN 其运行时不注册表单工具、不产生表单卡片，行为与改动前完全一致。

#### Scenario: 勾选项与运行时能力闸门的关系
- WHEN 智能体已勾选「GenUI 表单」但系统设置中 `genui.enabled` 关闭或当前用户不在 `genui.allow_users` 内
- THEN 运行期不注册表单工具；界面 SHALL 说明该工具还需在系统设置中开启 GenUI 后生效。

### Requirement: 工具白名单语义的界面提示
系统 SHALL 在智能体编辑界面的工具区明确说明白名单语义：勾选的工具对该智能体可用，未勾选的插件工具该智能体不可用，**一个都不勾选即不给任何插件工具**；沙箱侧的 `bash` / `read` / `write` / `edit` 始终可用。

#### Scenario: 用户查看工具区提示
- WHEN 管理员打开智能体编辑界面的工具区
- THEN 界面同时说明「勾选＝可用」「不勾＝不可用」「全不勾＝无插件工具」以及 bash / 读写文件始终可用，避免误以为默认全给。

