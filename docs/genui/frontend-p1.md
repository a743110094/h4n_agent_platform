# GenUI 前端 P1/P2 实现说明

工作区：`genui-frontend`（分支 `a743110094/genui-frontend`）。后端契约：`genui-backend/docs/genui/tech-contract.md`（提交 c5d9d49）。

## 1. 交付内容与文件

| 文件 | 作用 |
|---|---|
| `shared/genui/fields.js`、`shared/genui/catalog.js` | 共享 Catalog/schema，与后端 `genui-backend/shared/genui/` 逐字节一致（`diff -q` 通过） |
| `web/vite.config.js` | 新增 alias：`@genui → ../shared/genui`；`@json-render/vue/schema`、`@json-render/core`、`@json-render/vue`、`zod` 精确匹配到 `web/node_modules`（共享目录在 `web/` 之外，裸包名需显式解析到前端已装的同版本） |
| `web/src/modules/genui/shared.js` | 共享目录唯一引用点（只转发无依赖的 `fields.js`，可静态进入主包） |
| `web/src/modules/genui/guard.js` | `checkInteraction()`：schemaVersion、`validateInteraction`、`spec` 形状守卫 → 文字降级 |
| `web/src/modules/genui/context.js` | `GENUI_CONTEXT`（busy 状态给按钮组） |
| `web/src/modules/genui/genui.css` | 卡片/字段全部样式，仅使用 `tokens.css` 变量；`@media (max-width: 760px)` 按钮纵向铺满 |
| `web/src/modules/genui/GenUIRenderer.vue` | `JSONUIProvider` + `Renderer` + `registry` + `fallback`；渲染前再做 `catalog.validate` + `validateSpec`，失败显示降级文字；字段错误走 state `/errors/<name>` |
| `web/src/modules/genui/registry.js` | 16 个组件注册（通过 `h(component, props, children)`，`GenFieldset` 默认插槽接 children），`GenButtonGroup` 绑 `emit('submit'/'cancel')` |
| `web/src/modules/genui/components/` | 16 个原生 Vue 组件：GenFieldset / GenInput / GenTextarea / GenNumber / GenDate / GenSwitch / GenRadioGroup / GenSelect / GenCheckboxGroup / GenTagInput / GenSlider / GenFileArtifactPicker / GenButtonGroup / GenHint / GenFieldError / GenReadOnlySummary + GenField 公共壳 |
| `web/src/modules/genui/GenUICard.vue` | 聊天内卡片：pending → 异步加载 GenUIRenderer；submitted/cancelled/invalidated → 只读 GenReadOnlySummary + pill；守卫失败 → 文字降级；提交前本地 `validateValues`，`invalid_values` 保留草稿并标红字段，其余错误码转只读失效 |
| `web/src/lib/api.js` | `streamChat` 新增 `genuiAnswer` 可选字段 |
| `web/src/stores/chat.js` | `handleFrame` 新增 `case 'genui'`（走同一重放/续接路径，只落块不触发动作）；新增 `submitGenuiAnswer` / `cancelGenuiInteraction`（`driveRun` 的 4xx 视为拒绝，不留空气泡；成功置 submitted/cancelled + `sanitizeValuesForDisplay`） |
| `web/src/stores/sessions.js` | `toTurns`：跳过 `genuiAnswer` 控制项用户消息（不渲染成气泡）；`toolCall.genui` 转 `{ type:'genui' }` 块（带 status/submittedValues） |
| `web/src/modules/chat/tools.js` | `layoutBlocks` 跳过 `render_ui` 工具 JSON 预览（结构化载荷已由 GenUI 卡片展示）；genui 块按原位置透传 |
| `web/src/modules/chat/components/AssistantMessage.vue` | `defineAsyncComponent(() => import('@/modules/genui/GenUICard.vue'))`，`item.kind === 'genui'` 分支 |

## 2. 按需加载验证（`cd web && npx vite build`）

- `✓ built in 11.58s`（仅既有 mermaid 等 chunk >500 kB 警告）。
- 首屏主包 `dist/assets/index-*.js`：`grep -c "json-render"` = **0**。
- `json-render` 只出现在单独异步 chunk `dist/assets/GenUIRenderer-*.js`（≈180 kB / gzip 52 kB）；`GenUICard-*.js` 仅 3.8 kB 且不含 json-render。

## 3. 运行验证（构建产物 + Playwright Chromium 临时探针，已删除）

- 10 字段表单（string/textarea/integer/number/date/boolean/enum≤5/enum>5/string[]+enum/string[]) 渲染：3 radio、4 checkbox、2 range、1 select、2 input、1 textarea，按钮「提交 / 取消」。
- 必填清空提交 → 本地校验标红「此项必填」+ 提示，表单保持可编辑。
- 修改后提交 → `POST /v1/chat/stream` body 含 `genuiAnswer: { interactionId, values }`（values 为全部 10 字段初始值+修改值）；成功后转只读摘要 + `已提交` pill。
- 服务端 `invalid_values` (400 + details.fieldErrors) → 字段级错误回显，表单与草稿保留。
- `interaction_consumed` (409) → 卡片转 `已失效` 只读并显示后端 message；确认不发第二次请求。
- submitted / cancelled / invalidated / schemaVersion=99 / 非法 spec → 全部只读或文字降级，页面无输入控件、无 fetch、无 pageerror。
- `toTurns` + `layoutBlocks`（Node 跑构建产物）：`genuiAnswer` 用户消息被跳过；`toolCall.genui` 转为 genui 块；`render_ui` 工具预览不重复出卡。

## 4. 共享 Catalog 引用点

- Vite alias：`web/vite.config.js` — `@genui → ../shared/genui`。
- 源码仅 3 处：`web/src/modules/genui/shared.js`（`@genui/fields.js`）、`GenUIRenderer.vue`、`registry.js`（`@genui/catalog.js`）。

## 5. 状态防御加固（收尾）

- `guard.js` 新增 `checkGenuiStatus(payload)`：只有严格 `status === 'pending'` 才返回可交互；`submitted|cancelled|invalidated` 只读；缺失 / `null` / 空串 / 未知值 / 非字符串 → `{ok:false, status:'invalidated', interactive:false, reason}`。
- `chat.js` `case 'genui'`：校验失败或状态守卫失败 → `{type:'genui', invalid:true, reason, title}`（不再 `status: data.status || 'pending'`）；合法状态原样落库。
- `GenUICard.vue`：改用守卫结果决定 `interactive`；不可交互时 `degraded` 优先输出降级文字（未知/缺失 status），否则只读摘要；`onSubmit`/`onCancel` 用 `interactive` 拦截；未知状态只读兜底为 `已失效` pill。
- `GenReadOnlySummary.vue`：`status` 缺省改为 `invalidated`，未知值统一按失效显示。
- `sessions.js` `toTurns`：`call.genui` 原样透传（状态缺失/未知仍由守卫降级为只读，不回落成可提交）。

### 收尾验证

- 未知/缺失状态 `missing`/`null`/`empty`/`weird`/`number`、`schemaVersion=99`、非法 spec：`controls=0`、`fetch=0`、无 pageerror，显示文字降级原因。
- `submitted`/`cancelled`/`invalidated`：只读摘要 + 对应 pill，`controls=0`、`fetch=0`。
- 多选 `string[]`：`tags`（带 enum）勾选「邮件/企微」→ `tags: ["邮件","企微"]`；`keywords`（无 enum）输入 alpha/beta/gamma 回车成标签 → `keywords: ["alpha","beta","gamma"]`；`POST /v1/chat/stream` 的 `genuiAnswer.values` 与界面一致。
- `AssistantMessage` 同屏混排普通消息（thinking/text/tool）与 submitted/cancelled/weird/missing/pending 卡片：普通 markdown 与 tool 卡片正常；仅 pending 卡片有输入控件（8 个）；其它卡片无控件、无 fetch；`render_ui` 工具预览未重复出卡。
- `toTurns`+`layoutBlocks`+`checkGenuiStatus`（Node 跑构建产物）：pending→interactive=true；submitted/cancelled→interactive=false；missing/weird→invalidated、interactive=false；`genuiAnswer` 用户消息不产生气泡。

## 6. 遗留风险 / 契约偏差

- 后端 `src/http/server.js` 的 `Errors.badRequest(..., { code })` 在 `toAppError` 中被转成 `AppError({ code: 'BAD_REQUEST', details })`，顶层 `payload.error` 是 `BAD_REQUEST` 而不是 `invalid_values`；前端按 `error.details.code || error.code` 读取，当前可用。若后续统一顶层 code，前端无需改。
- 后端 `skill_unavailable` / `genui_disabled` 未在契约错误码列表中列出，前端统一按"非 invalid_values 一律转只读失效"处理。
- `shared/genui/fields.js` 在提交时仍在演进（本任务中 18:13→18:29 有更新）；本工作区副本 MD5 与后端提交 c5d9d49 一致。合并到 develop 时须保证两边同一个文件，否则构建会引用不同定义。
- 无仓库级前端测试基建（web 仅 dev/build/preview）；本次以构建 + 临时 Playwright 探针 + Node 对构建产物的函数验证覆盖，探针已删除。
