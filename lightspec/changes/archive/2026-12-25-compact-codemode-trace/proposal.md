# Change: 折叠连续代码执行轨迹

## Why
一次回复中可能连续出现多次 `codemode`，每次调用及其间的思考摘要各占一行。调用次数增加后，执行记录会挤占聊天空间，用户难以看到回复正文和最终状态。

## What Changes
- 将相邻的 `codemode` 调用及穿插其间的思考块聚合为一条“代码执行”轨迹。
- 轨迹默认折叠，摘要显示调用次数、失败数和执行状态；展开后按原顺序显示现有思考块与工具卡片。
- 仅在 `codemode` 执行段内聚合，正文、计划、作品、GenUI、提问和其他工具调用的位置与展示保持不变。

## Impact
- Affected specs: `assistant-tool-trace`
- Affected code: `web/src/modules/chat/tools.js`、`web/src/modules/chat/components/AssistantMessage.vue` 及对应布局测试。
- 无后端、API、会话存储或数据库变更。
