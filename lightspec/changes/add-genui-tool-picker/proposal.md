# Change: 管理台支持勾选 GenUI 表单工具（render_ui）

## Why
GenUI 表单能力已经上线，但管理台「智能体 → 可用工具」里**没有 `render_ui` 这一项**：勾选项来自前端静态表 `web/src/modules/chat/tools.js` 的 `TOOL_LABELS`，其中只列了 `bash / read / write / edit / task_plan / workstation_browser / skill_save / artifact`。

后果是管理员**无法在界面上给智能体开表单**：
- 智能体的工具白名单（`agent.tools`）经 `selectAgentTools`（`src/agents/prompt.js:46-50`）做纯过滤，白名单里没有 `render_ui` → 工具在装配阶段就被剔掉，模型根本不知道有表单这回事；
- 唯一的开通办法是手工 `PATCH /v1/agents/:id` 塞 `"tools":["render_ui"]`，运维门槛过高，也没人会知道；
- 新建智能体默认不勾任何工具（空数组 = 一个插件工具都不给），存量智能体同样是空列表，于是「已有智能体完全不出表单」。

同时该处文案「只影响插件工具；bash / 读写文件始终可用」没有说明「一个都不勾 = 插件工具全没有」，容易让人以为不勾就是默认全给。

## What Changes
- 前端工具元数据补 `render_ui`：中文名「GenUI 表单」+ 图标（`web/src/modules/chat/tools.js` 的 `TOOL_LABELS` / `TOOL_ICONS`），管理台「可用工具」因此出现可勾选项。
- 智能体编辑面板的工具区文案改准：明确「勾选＝该智能体可用；一个都不勾＝不给任何插件工具」，并提示 GenUI 表单还需在系统设置里开启 `genui.enabled`。
- 后端不做工具名白名单校验（`src/agents/store.js` 的 `cleanNames` 只去重截断），`render_ui` 可直接写入 `agent.tools`，无需改接口。

## Non-Goals
- 不改「空白名单 = 零插件工具」这一既有语义（改了会让存量智能体突然获得全部插件工具，风险面太大），只把文案讲清楚。
- 不改 GenUI 渲染、SSE 协议、字段校验、提交/取消生命周期。
- 不改「GenUI 开关在系统设置里」这一入口（已在 add-genui-system-settings 落地）。
- 不做智能体级「优先用表单」开关；那是提示词/技能声明层面的事，本次不扩。

## Impact
- Affected specs: `agent-tools`（新增）
- Affected code: `web/src/modules/chat/tools.js`、`web/src/modules/panels/components/AgentPanel.vue`
- 风险：纯前端改动，后端接口与运行时逻辑不变；未勾选 `render_ui` 的智能体行为完全不变。
