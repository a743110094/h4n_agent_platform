# GenUI 技术契约（P0 实证 + P1 后端实现）

状态：P1 后端已实现；前端组件由 `genui-frontend` 交付线实现（见其 `docs/genui/frontend-p0.md`）。
基线：`develop` @ `3c724ac`。本文所有"实测"都是在本机对仓库内实际安装的包跑出来的（命令见 §1）。

## 1. 锁定版本与兼容性实测

| 项 | 实测值 |
|---|---|
| Node | `v24.11.1`（`engines.node >=22.19.0`） |
| `@json-render/core` | `0.24.0`（精确，无 `^`；`package.json` 与 lock 一致） |
| `@json-render/vue` | `0.24.0`（精确） |
| `zod` | `4.6.7`（两个包的 peer `^4.0.0`；根 `package.json` 精确锁定，供后端 `shared/genui/catalog.js` 与工具 schema 使用） |
| Vue（`web/`） | `3.5.41`（满足 `@json-render/vue` 的 peer `^3.5.0`） |
| Vite（`web/`） | `7.3.6` |
| 安装 peer 警告 | 无 `UNMET PEER`；仅两条既有 `node-domexception@1.0.0` deprecated 警告，与本次无关 |
| `node -e "import('@json-render/core')"` | 通过，导出 `defineCatalog / defineSchema / createSpecStreamCompiler / …` |
| 最小 Spec 渲染（SSR `vue/server-renderer`） | 通过：`defineCatalog` + `defineRegistry` + `createRenderer` 渲染 `Card(Text)` 输出 `<section class="card">标题<p>正文</p></section>`；`catalog.validate()` 对合法 spec `success:true`，未知组件 `success:false` |
| `web/ npm run build` | 见前端 P0 报告：`✓ built`，json-render 不进入首屏主包（按需加载） |

依赖位置：`@json-render/core`、`@json-render/vue`、`zod` 装在**根** `package.json`（后端 `shared/genui/catalog.js` 要 import）。`web/` 由前端自己再装同版本（见其 `package.json`）。

### 1.1 真实 API（读 `node_modules/@json-render/*/dist/*.d.ts` + README 核实）

- Catalog：`defineCatalog(schema, { components: { Name: { props: z.object(...), description } }, actions: { name: { params: z.object(...), description } } })`，其中 `schema` 来自 `@json-render/vue/schema`（或 `@json-render/core` 的 `defineSchema`）。
- `catalog.validate(spec)` 用 zod 校验整个 Spec（组件名、props、children）；`catalog.componentNames` / `actionNames`；`catalog.prompt()` 生成给模型的说明；`catalog.jsonSchema({strict})` 导出 JSON Schema。
- 组件注册（Vue）：`defineRegistry(catalog, { components: { Name: ({ props, children, slots }) => VNode }, actions })` → `{ registry, handlers, executeAction }`；渲染入口 `Renderer`（需包在 `JSONUIProvider` 内）或 `createRenderer(catalog, components)`。
- 数据绑定：prop 写成 `{ $state: '/path' }`（单向读）、`{ $bindState: '/path' }`（双向，路径出现在 `bindings` 里，用 `useBoundProp`）。`spec.state` 是初始状态。
- Actions：元素 `on: { press: { action: 'name', params: { x: { $state: '/a' } } } }`；运行时 handler 只收 **1 个参数** `params`（README 写的 `(params, setState)` 与实现不符）。
- **Spec 没有内建版本字段**（`schemaVersion` 不是库认识的键）。版本守卫由调用方做 —— 本契约用 `genui` 载荷上的 `schemaVersion: 1`，不是 Spec 上的。
- 库不做运行时 props 校验、未知组件渲染为 `null`、组件渲染抛错被 `ElementErrorBoundary` 吞成空白 —— 所以**后端必须在发帧前用 Catalog 校验**，前端仍需二次校验并降级为文字。

## 2. pi `ToolDefinition.details`：实证结论

实测脚本（临时，已删除）用真 `createAgentSession` + faux provider + 自定义工具返回 `details`（含 6000+ 字符 genui 载荷）：

| 结论 | 证据 |
|---|---|
| `ToolDefinition.execute` 返回 `{ content, details }`，`details` 是任意 JSON | `@earendil-works/pi-agent-core` 的 `AgentToolResult.details: T` |
| `tool_execution_end` 事件的 `result.details` 完整保留 | 实测 `JSON.stringify(event.result.details) === 原对象` |
| `details` **原样落盘**到 JSONL 的 `toolResult` 消息条目 | 实测 session 文件里 `message.role === 'toolResult'` 的 `details` 与输入逐字节相等（6176 字符，无截断） |
| 历史回放可取回 | `parseTranscript` 现在把 `message.details.genui` 挂回对应 `toolCall.genui`（§4） |
| 不进模型上下文 | `details` 不是 `content`；模型只看到 `content` 里的文本 |

**结论**：`details` 完整、可靠、可回放，所以结构化 UI 数据放 `details`，**不需要**独立表/独立字段来持久化 UI Spec。独立的持久状态只有"用户提交后的生命周期"（§5，ap_kv）。

## 3. `tool_result.preview` 截断边界：实证结论

- 截断发生在**本仓库** `src/agent/events.js` 的 `toolResultPreview()`：`TOOL_PREVIEW_MAX = 4000`（`String.length`，即 UTF-16 码元数，不是字节）。
- 实测：6000 字符文本 → `preview.length === 4000`、`previewTruncated: true`、`resultLength: 6000`。
- 同一函数被 `src/sessions/transcript.js` 复用，所以**历史与实时同一截断**。
- `details` 不经过这个函数（`toolResultPreview({ content })` 只看 content）。

**结论**：结构化 UI 数据**必须**独立于 preview —— 走 `details` → `genui` 帧 / `toolCall.genui`。`tool_result.preview` 只作为模型/工具卡片的文本预览，前端不从 preview 反解 genui（`artifact` 卡片曾因 preview 截断丢卡片，同类坑）。

## 4. 数据形状（唯一真源：`shared/genui/`）

共享文件（前后端同源，repo 根，**后端 `src/` 与前端 `web/src/` 都直接 import**）：

| 文件 | export | 用途 |
|---|---|---|
| `shared/genui/fields.js` | `GENUI_SCHEMA_VERSION`, `GENUI_KINDS`, `FIELD_TYPES`, `LIMITS`, `validateField(s)`, `validateInteraction`, `validateValues`, `initialValues`, `sanitizeValuesForDisplay`, `mergeArtifactConfigFields`, `buildArtifactConfigFields`, `canonicalJson` | 纯校验/常量，无运行时依赖（node + 浏览器都能用） |
| `shared/genui/catalog.js` | `genuiCatalog`, `deriveSpec(interaction)`, `buildInteraction(input)`, `genuiCatalogJsonSchema()`, `GENUI_COMPONENTS`, `GENUI_ACTIONS` | json-render Catalog（16 组件 + submit/cancel action）与 fields→Spec 派生 |

前端引入路径：`import { genuiCatalog, deriveSpec } from '../../shared/genui/catalog.js'`（或 Vite alias `@genui -> ../shared/genui`；文件内部只用裸包名，不依赖别名）。

### 4.1 `genui` SSE 事件 / 历史卡片（同一形状）

```jsonc
{
  "schemaVersion": 1,
  "status": "pending",
  "interactionId": "gi_ab12cd34ef56",        // 必填；缺失的帧后端丢弃（G8）
  "kind": "clarification",                    // clarification | skill-params | artifact-config
  "title": "确认周报",
  "description": "可选，≤300",
  "fields": [                                 // Field，P2 契约 + string[] 扩展
    { "name": "topic", "label": "主题", "type": "string", "required": true,
      "default": "周报", "description": "…", "minLength": 1, "maxLength": 40, "pattern": "…" }
  ],
  "submitLabel": "提交", "cancelLabel": "取消",   // 可选，≤24
  "spec": { "root": "root", "state": { "interactionId": "gi_…", "values": { … }, "errors": {} },
            "elements": { "root": { "type": "GenFieldset", "props": { "title": "…", "description": null }, "children": ["field_0", "actions"] },
                          "field_0": { "type": "GenInput", "props": { "name": "topic", "label": "主题", "required": true, "description": null, "error": null, "value": { "$bindState": "/values/topic" }, "minLength": 1, "maxLength": 40, "pattern": null }, "children": [] },
                          "actions": { "type": "GenButtonGroup", "props": { "submitLabel": "提交", "cancelLabel": "取消", "status": null }, "children": [],
                                       "on": { "submit": { "action": "submit", "params": { "interactionId": { "$state": "/interactionId" }, "values": { "$state": "/values" } } },
                                               "cancel": { "action": "cancel", "params": { "interactionId": { "$state": "/interactionId" } } } } } } }
}
```

- **`fields[]` 是单一真源；`spec` 是 `deriveSpec()` 的确定性派生物**（模型不写 Spec，碰不到 Catalog 之外的东西）。`spec` 已过 `genuiCatalog.validate()`。
- `Field.type`：`string | number | integer | boolean | enum | date | textarea | string[]`（`string[]` 为对 P2 契约的 additive 扩展：带 `enum` → 多选，不带 → 标签输入；可带 `maxItems`，校验数组元素类型/唯一性/enum 越界）。
- 敏感字段：`sensitive:true` 或字段名命中 password/token/key/secret/credential/cookie 等 → **字段定义直接被拒绝**（模型拿回 `invalid_fields`），不会下发。
- 首次 SSE 显式发送 `status: pending`。续接与历史按当前记录返回 `pending|submitted|cancelled|invalidated`；无有效记录且没有控制项时只读失效。`submittedValues` 仅供展示；取消附 `cancelled: true`。
- 已提交/已取消的卡片**只读**：前端按 `status` 决定是否绑定 action；历史重放绝不触发 submit（服务端侧 `GET /v1/sessions/:key` 也不消费任何交互）。

### 4.2 Catalog 组件与 props（`genuiCatalog`）

| 组件 | 对应 Field / 用途 | props |
|---|---|---|
| `GenFieldset` | 容器 | `title, description?` |
| `GenInput` | `string` | `name,label,required,description?,error?,value,minLength?,maxLength?,pattern?` |
| `GenTextarea` | `textarea` | `name,label,required,description?,error?,value,minLength?,maxLength?` |
| `GenNumber` | `number`/`integer` | `…,value,min?,max?,integer?` |
| `GenSlider` | `number` 且同时有 `min`+`max` | `…,value,min,max,integer?` |
| `GenDate` | `date` | `…,value`（`YYYY-MM-DD`） |
| `GenSwitch` | `boolean` | `…,value` |
| `GenRadioGroup` | `enum`，选项 ≤5 | `…,value,options:[{value,label}]` |
| `GenSelect` | `enum`，选项 >5 | 同上 |
| `GenFileArtifactPicker` | `enum` 且 `name === "entry"`（artifact-config 的 entry 候选） | 同上 |
| `GenCheckboxGroup` | `string[]` + `enum` | `…,value:[string],options` |
| `GenTagInput` | `string[]` 无 `enum` | `…,value:[string],maxItems?` |
| `GenButtonGroup` | 提交/取消按钮 | `submitLabel?,cancelLabel?,status?`；`on.submit` → action `submit`，`on.cancel` → action `cancel` |
| `GenHint` | 说明文字 | `text` |
| `GenFieldError` | 字段级错误 | `message` |
| `GenReadOnlySummary` | 已提交/已取消/历史只读摘要 | `title,status,items:[{label,value}]` |

Action 白名单：`submit`（params `{interactionId, values}`）、`cancel`（params `{interactionId}`）。`on.submit` 的 `values` 绑定 `$state:/values`，`$bindState` 写回同一处。

### 4.3 `render_ui` 工具入参（模型只能产出这个）

`{ kind, title, description?, submitLabel?, cancelLabel?, skillName?, fields?: Field[] }`。
- `clarification`：`fields` 必填。
- `skill-params`：必须传 `skillName`，**禁止传 `fields`**（字段来自技能根目录 `ui.schema.json`）。
- `artifact-config`：`fields` 只允许给 `default` 和 `entry` 的候选 `enum`；规范字段固定为 `kind`(enum web|vue|markdown|mermaid|svg|code)、`title`(≤80)、`language`(≤24)、`entry`(≤120)、`scope`(textarea ≤500)。
- 返回：`content` 是给模型看的短 JSON `{ok:true, interactionId, kind, fieldCount, note}`；`details = {ok:true, genui}`。校验失败返回 `{ok:false, code:'invalid_fields', error, errors:[{path,message}]}`（不抛异常，模型可自我修正）。

## 5. 持久化落点

| 数据 | 落点 | 说明 |
|---|---|---|
| UI Spec + fields（生成时） | pi 会话 JSONL 的 `toolResult.details.genui` | 随会话存储（`ap_cloud_session_entry`），断线续接/历史/迁移天然一致 |
| 交互生命周期（pending/submitted/cancelled/invalidated、已提交 values、consumedBy、skill 身份） | `ap_kv`（`collection='genui'`, `owner=username`, `id=interactionId`） | `src/genui/store.js`；`storage.mapFor('genui', username)`，按 username 隔离；`map.update` 是 Postgres 事务 + `SELECT … FOR UPDATE`，原子迁移保证并发最多一次 |
| 提交/取消控制项 | transcript 的 user 消息，内容为整段 JSON `{"genuiAnswer":{"interactionId":"gi_…","values":{…}}}` 或 `{"genuiAnswer":{"interactionId":"gi_…","cancelled":true}}` | append-only，随会话落库；模型下一轮读到的就是它；`parseTranscript` 识别为 `user.genuiAnswer`，不渲染成普通文本 |
| 技能身份 hash | 交互记录的 `skill: { name, scope, identityHash }` | `identityHash` = `sha256(canonicalJson(schema 原文) + 技能根下全部文件的相对路径 + 内容摘要)`，不含绝对路径 |

未新增 Prisma 表/迁移：生命周期用既有 `ap_kv`（与项目/作品/分享同一个原语），不需要 schema 变更。

## 6. HTTP 契约

### 6.1 提交 / 取消：`POST /v1/chat/stream`

请求体在原有 `prompt/attachments/sessionKey/model/projectId/agentId/source` 之外新增可选：

```jsonc
{ "sessionKey": "s1",
  "genuiAnswer": { "interactionId": "gi_…", "values": { "topic": "月报", "tone": "formal" } } }
// 或取消：
{ "sessionKey": "s1", "genuiAnswer": { "interactionId": "gi_…", "cancelled": true } }
```

- **校验与消费在开 SSE 之前完成**：失败返回正经的 JSON 4xx（`{error, message, details:{code, fieldErrors?}}`），不是一条 error 帧。
- 成功：200 SSE 流（与普通一轮同一套帧）。本轮用户消息是编码后的控制项；`genuiAnswer` 与 `prompt` 同时给出时以 `genuiAnswer` 为准（`prompt` 被忽略）。
- 错误码与 HTTP 状态：

| code | HTTP | 语义 | 前端处理 |
|---|---|---|---|
| `invalid_values` | 400 | 缺必填 / 类型不符 / enum 越界 / 未声明字段 / 取消时带 values | 可修复：保留草稿，`details.fieldErrors` 逐字段标红 |
| `interaction_consumed` | 409 | 已确定消费（含工具已执行、提交或取消已保存后的重放） | 转只读失效 |
| `run_busy` | 409 | 同一交互仍被临时预留（含原子抢占时的并发冲突），结果未确认 | 保留草稿，不置失效；确认恢复为 pending 后再重试 |
| `interaction_not_found` | 404 | 不存在或属于其他用户 | 转只读失效（不区分"不存在/不是你的"） |
| `forbidden` | 403 | 同一用户但不是这条会话 | 转只读失效 |
| `schema_changed` | 409 | skill-params：技能声明/内容 hash 变了；交互已置 `invalidated` | 转只读失效，提示重新填写 |
| `skill_unavailable` | 409 | 技能已停用/删除/不再在 agent 白名单 | 转只读失效 |
| `genui_disabled` | 400 | 开关关闭或该用户不在灰度内 | 不显示卡片 |
| `run_busy` | 429 | 准入失败：并发槽满 / 每用户并发满 / 配额不可用。**交互不消费、保持 pending**，可稍后重试 | 可重试，保留草稿 |

- 一次性消费：`acceptGenuiAnswer` 在 `runService.execute` 之前调用；并发 N 个提交只有 1 个拿到 200，其余 409。
- 提交和取消均在消费前检查准入。若消费后、首帧前抢槽失败，退回本次消费并返回 429 `run_busy`，可保留草稿重试。工具执行前持久化执行标记；已进入工具或正文已保存的消费不回滚。其余失败按消费标识退回；数据库故障时，未执行且未保存的预留在运行超时后由下次读取回收。
- 表单错误帧 `genuiOutcome`：`rolled_back` 可重试，`executed` 已进入工具、不可重复执行，`saved` 正文已保存，`unconfirmed` 状态未知。断流或结果未知时查询会话，不自动重发；历史卡 `unconfirmed` 表示临时预留，`executed` 表示已进入工具但未确认正文保存。
- 取消 = 仅追加一条 `{interactionId, cancelled:true}` 控制项；不自动重发同一表单（系统提示明确要求模型不要重发；历史 status=cancelled 只读）。

### 6.2 历史：`GET /v1/sessions/:key`

返回体新增顶层 `genui: { enabled, schemaVersion }`；每条 `toolCall` 上可能带 `genui`（形状见 §4.1，含 `status/submittedValues/cancelled`）；提交/取消的用户消息上带 `genuiAnswer`（`text` 是可读摘要，不含 JSON 原文）。

### 6.3 能力宣告

- `GET /healthz` → `features.genui: boolean`（部署级）。
- `GET /v1/auth/me` → `genui: { enabled, schemaVersion }`（按用户灰度）。

## 7. 开关、灰度与回滚

- 管理员在系统设置「功能模块」配置 `genui.enabled`（默认关闭）。关闭时：`render_ui` 不注册（能力闸门）、不注入 GenUI 系统提示、`genui` 帧不会产生（工具不存在）、`genuiAnswer` 返回 `genui_disabled`；历史里的旧卡片仍能读回（store 与 overlay 始终存在），但前端 `genui.enabled=false` 可只做文字降级。
- 灰度通过 `genui.allow_users` 配置 username 白名单；空 = 所有登录用户；按 username 精确匹配、区分大小写。保存后运行期配置即时生效，无需重启（保存实例同步生效；多副本经配置轮询同步，其他实例最长约 5 秒生效，失败时继续用上一份快照，因此白名单撤销存在秒级窗口）。三个使用点（工具注册 / 提交 / 历史 overlay）共用 `src/genui/flag.js` 的 `genuiEnabledFor(config, username)`。
- 升级：旧 `GENUI_ENABLED` / `GENUI_ALLOW_USERS` 不再读取；升级后 GenUI 默认关闭，启动时若检测到这两个变量会打印废弃告警，需在系统设置重新开启。
- 回滚（同版本）：在系统设置关闭 `genui.enabled`（或从白名单移除用户），立即生效；无 schema 迁移、无数据格式变化。`ap_kv` 里 collection=genui 的记录留存不参与渲染，需要清理时按 owner 删除即可。已验证的回滚动作就是开关关闭路径（`test/genui.test.js`「开关默认关闭」用例）。
- 回滚（降级到读环境变量的旧版本）：旧版本不读系统设置，`GENUI_ENABLED` / `GENUI_ALLOW_USERS` 恢复为唯一开关。降级前若线上是开启状态，必须先在部署环境补齐这两个变量（值取当前系统设置），否则 GenUI 会静默关闭；数据库里的设置项保留，升级回来继续生效，无需数据清理。

## 8. 降级规则（全链路）

| 情况 | 服务端 | 前端 |
|---|---|---|
| `schemaVersion !== 1` | `validateInteraction` 拒绝 → 不发 `genui` 帧、历史不挂 `call.genui` | 收到未知版本 → 文字降级，不执行 action |
| 非法 payload（字段/属性/类型/敏感名） | `render_ui` 返回 `invalid_fields` + `errors[]`，模型自我修正；不创建交互 | — |
| `genui` 帧缺 `interactionId` | 丢弃（G8） | — |
| `spec` 未过 Catalog 校验 | `buildInteraction` 拒绝，不落库不发帧 | 二次 `genuiCatalog.validate` 失败 → 文字降级 |
| 旧客户端（不认 `genui` 事件/字段） | 事件是新名字，旧客户端忽略未知事件；`genuiAnswer` 是可选字段，旧请求不受影响 | 渲染为普通文本（`render_ui` 的 `content` 仍是可读 JSON） |
| 渲染失败（组件抛错/未知组件） | — | `fallback` + 错误边界 → 文字降级，不执行 action |
| 历史已提交/已取消卡片 | `status !== pending` 的提交一律 `interaction_consumed` | 只读，不绑定 action |
| 技能无 `ui.schema.json` | legacy：不生成表单；`render_ui(skill-params)` 返回 `skill_has_no_ui_schema` | 无表单，旧行为 |
| 技能 schema 非法 | `invalid`：记录诊断，回退旧行为（不交给模型/浏览器） | — |
| 历史里出现未知/缺省 `status` | 一律输出 `invalidated`（绝不回落成 `pending`；`validateInteraction` 也只接受四个状态） | 只有明确 `pending` 才可交互 |

## 9. 场景约束落点（对照 `/tmp/genui/p2-contract.md`）

- **clarification**：`render_ui` 直接校验 fields（name 正则/唯一、title 必填、enum 非空唯一、min≤max、pattern 可编译、default 合规）。
- **skill-params**：`src/genui/skills.js` 只读技能根（与 `SKILL.md` 同目录）的 `ui.schema.json`；不存在=legacy；非法=诊断回退；root 必须 object/properties/required/additionalProperties:false、仅 scalar、含 password/token/key 拒绝。按**最终合并（个人覆盖平台）→ 停用 → agent 白名单**后的技能解析，不按 skillName 缓存；记录 `scope`（platform/personal）与 `identityHash`；提交时重查，hash 不一致 → `schema_changed` 且交互置 `invalidated`；技能停用/删除 → `skill_unavailable`。
- **artifact-config**：字段固定 kind/title/language/entry/scope；`artifact.create` 有确认闸门（本会话有 pending 的 artifact-config 时拒绝，`genui_confirmation_pending`）；取消不落库；产物仍走既有 Artifact 隔离/版本化。
- **原 run 不等待用户**：`render_ui` 只是工具调用，返回后这一轮正常结束、释放并发槽与沙盒租约；用户提交是**新的一轮** `execute`。

### 9.1 P2 真实场景落地

见 [`scenarios.md`](./scenarios.md)：内置技能 `builtin-skills/skill-author/ui.schema.json` 的字段推导依据（SKILL.md 行号）、`cloud-browser` 保持 legacy 无声明、三个场景的端到端用例（`test/genui-scenarios.test.js`）、准入失败不吞提交、取消不落库/无新卡、未知状态守卫、历史重放不消费。

## 10. 实测命令与结果（P0/P1）

```
node -e "import('@json-render/core')…"         # 可 import
node probe-render.mjs（临时，已删）             # SSR 渲染最小 spec 通过；catalog.validate 正常
node probe-p0.mjs（临时，已删）                 # details 完整落盘（6176 字符，逐字节相等）；preview 截断 4000
node probe-custom.mjs（临时，已删）             # custom_message 进模型上下文；details 在
node --test test/genui.test.js                 # 11/11 通过（生成→提交→校验→下一轮消费、并发、跨用户、取消、schema_changed、legacy、开关、重连重放）
node --test test/genui-scenarios.test.js       # 9/9 通过（三个真实场景 + 准入失败不吞提交 + 取消不落库 + 未知状态守卫 + 历史重放）
node --test test/dockerfile-context.test.js    # 通过（含 shared/ 构建/运行 COPY 检查）
node --test test/tools.test.js test/chat-api.test.js test/env-example.test.js   # 47/47 通过
npm test                                       # 全量通过（P2 收尾时复跑）
npx eslint .                                   # 0 问题
npm run check:isolation                        # 通过（8 条规则）
```

## 11. 镜像与运行（P2 集成修复）

- 根 `Dockerfile` 构建阶段 `COPY shared/ ./shared/`，运行阶段 `COPY --from=build /build/shared/ ./shared/`；构建期自检 `node --input-type=module -e "import('./shared/genui/fields.js')"` 验证共享契约可加载。
- `test/dockerfile-context.test.js` 新增断言：两条 COPY 都在。
- 本机实际跑了 `docker build -t ap-genui-check:full .`（全量两阶段）→ 成功；运行阶段 `docker run --rm ap-genui-check:full node --input-type=module -e "import('/app/src/http/server.js')"` 可加载（含 `/app/shared/genui/*`）。
- 含 GenUI 的会话导出调试信息时只带诊断元数据，不含消息正文、工具参数与结果、表单值或失败请求详情。展示截断不是脱敏。
