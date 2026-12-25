# 设计说明

## 现状与根因
管理台「可用工具」的勾选项来自前端静态表 `TOOL_LABELS`（`web/src/modules/chat/tools.js`）。运行时链路是：

1. `src/tools/index.js` 按能力位（`genui` = 系统设置 `genui.enabled` + `genui.allow_users` 命中当前用户）决定是否注册 `render_ui` 插件；
2. `src/agent/run-service.js:692` 用 `selectAgentTools(apTools, context.agent)` 按智能体白名单**再收窄一次**；
3. `src/agents/prompt.js:46-50` 是纯过滤：`tools.filter(t => allow.has(t.name))`，白名单为空 ⇒ 一个插件工具都不剩。

因此 `render_ui` 要真正出现在模型手上，需要同时满足：系统开关开 + 智能体白名单含 `render_ui`。第二步在前端没有入口，只能靠手写 API。

## 改动策略
只补「白名单能被勾到」这一环：把 `render_ui` 加进 `TOOL_LABELS`（顺带 `TOOL_ICONS`），管理台复用同一份映射渲染勾选项，无需新增接口或数据结构。

后端 `cleanNames`（`src/agents/store.js:74-77`）不校验工具名，`render_ui` 可直接落库；运行期按名字过滤，名字与插件注册名一致（`src/tools/genui.js` 的 `api.registerTool({ name: 'render_ui' })`），链路自洽。

## 保持不变的语义
- 白名单为空 = 零插件工具：**不改**。改成「空 = 全部」会让所有存量智能体一次性获得 artifact / browser / memory / cron 等工具，是不可接受的行为变更。本次仅用文案讲清。
- 勾上 `render_ui` 但系统设置里 GenUI 关着 ⇒ 运行时能力闸门不通过，工具不会注册（与现状一致，属预期）。
