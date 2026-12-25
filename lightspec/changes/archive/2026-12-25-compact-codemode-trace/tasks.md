## 1. 实现
- [x] 1.1 在 `web/src/modules/chat/tools.js` 聚合包含 `codemode` 的连续“代码执行 + 思考”段，生成带调用数、失败数和运行状态的轨迹项；其他 block 作为聚合边界并保持顺序。
- [x] 1.2 在 `web/src/modules/chat/components/AssistantMessage.vue` 将轨迹默认渲染为一行摘要，展开后按原顺序复用现有思考块和 `ToolCard`。

## 2. 验证
- [x] 2.1 增加布局测试，覆盖多次 `codemode` 与思考穿插、正文或其他工具截断、失败及运行中状态。
- [x] 2.2 运行定向测试和 `npm --prefix web run build`，确认历史消息和实时消息均能渲染。
- [x] 2.3 运行 `lightspec validate compact-codemode-trace --strict`。
