## 1. 工具元数据
- [x] 1.1 `web/src/modules/chat/tools.js`：`TOOL_LABELS` 新增 `render_ui: 'GenUI 表单'`；`TOOL_ICONS` 新增 `render_ui` 图标（复用 `AppIcon` 已有图标 `file`）。
- [x] 1.2 确认聊天内 `render_ui` 工具卡片仍不重复渲染（`layoutBlocks` 已跳过 `render_ui` 的 JSON 预览，未改动该行为）。

## 2. 管理台勾选体验
- [x] 2.1 `web/src/modules/panels/components/AgentPanel.vue`：工具区文案改为说明「勾选＝该智能体可用；一个都不勾＝不给任何插件工具；bash / 读写文件始终可用」。
- [x] 2.2 同处补一句提示：GenUI 表单还需系统设置「功能模块 → GenUI 结构化表单」开启、且使用该智能体的用户在「GenUI 用户白名单」内（留空＝所有登录用户）才生效。
- [x] 2.3 确认勾选后 `PATCH /v1/agents/:id` 的 `tools` 数组正确带上 `render_ui`，保存后回显为选中态（`form.tools` 直接由勾选数组驱动，保存时原样提交）。

## 3. 验证
- [x] 3.1 `npm --prefix web run build` 通过（无新增告警；json-render 仍只在异步 chunk 里）。
- [x] 3.2 新增 `test/genui-tool-picker.test.js`：钉住 `render_ui` 可被勾选（有中文名 + 图标）、工具元数据中文名/图标齐全、工具区文案讲清白名单语义与 GenUI 生效前提。
- [x] 3.3 手工验证：管理台智能体编辑页出现「GenUI 表单」勾选项；勾选保存后重开仍为选中；未勾选的存量智能体行为不变。
- [x] 3.4 `lightspec validate add-genui-tool-picker --strict --no-interactive` 通过。
