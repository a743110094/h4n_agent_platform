# AgentPod GenUI P0 前端验证

范围：只做技术验证与组件清单。未写正式组件、未定义正式共享 Catalog、未改聊天生产路径（`web/src` 下无任何改动）。
基线：`develop`，工作区 `genui-frontend`；行号相对当前基线。

## 0. 结论摘要

- `@json-render/core@0.24.0`、`@json-render/vue@0.24.0` 已精确安装；peer 依赖 `zod@^4.0.0` 以精确版本 `4.6.7` 安装。`vue@3.5.41` + `vite@7.3.6` 下 `npm run build` 通过，无 peer 警告。
- 渲染器入口是 `Renderer`（props：`spec` / `registry` / `loading` / `fallback`），必须位于 `JSONUIProvider`（或分立的 State/Visibility/Action/Validation Provider）内；裸用 `Renderer` 会抛 `useVisibility must be used within a VisibilityProvider`（SSR 实测）。
- **库不做运行时 props 校验**。非法 props 只有在组件渲染函数自己抛错时被 `ElementErrorBoundary` 吞掉，结果是**该元素渲染为空白**（不是文字）；`catalog.validate()` 才会给出 zod 错误。未知组件名走 `fallback` prop（不传则渲染为 `null` 并 `console.warn`）；未知 `schemaVersion` 库完全不认识，必须由调用方守卫降级成文字。
- 原型实测（临时目录，已删除）：2~3 组件 spec + `$bindState` 双向绑定 + `$state` action 参数全部跑通；未知组件、非法 props、未知版本三类降级结论见 §3。
- 契约缺口（§7）：`genui` 事件需要 `schemaVersion` 显式校验、已提交/已取消卡片只读标记、提交失败的可修复错误形状、历史重放中 `genui` 与取消控制项的字段定义。

## 1. 依赖安装与构建实测

命令（在 `web/`）：

```
npm install --save-exact @json-render/core@0.24.0 @json-render/vue@0.24.0
npm install --save-exact zod@4
npm run build
```

结果：

| 项 | 实测值 |
|---|---|
| `@json-render/core` | `0.24.0`（package.json 无 `^`） |
| `@json-render/vue` | `0.24.0`（package.json 无 `^`） |
| `zod` | `4.6.7`（两个包的 peer `^4.0.0`，`npm ls zod` 全部 dedupe 到这一个） |
| `vue` | `3.5.41`（满足 peer `^3.5.0`） |
| `vite` / `@vitejs/plugin-vue` | `7.3.6` / `6.0.8` |
| peer 警告 | 无。`npm ls --depth=0` 退出码 0，无 `UNMET PEER` |
| `npm run build` | `✓ built in 17.07s`（有既有的 chunk >500 kB 警告，来自 mermaid/cytoscape 等，与本次依赖无关） |
| 首屏产物是否被带入 | 否。`grep -c json-render dist/assets/index-*.js` = 0；主包仍 293.6 kB（gzip 100.4 kB），与安装前一致 |
| 库压缩体积（独立 ES bundle，external vue） | `@json-render/vue` 入口 220.7 kB / gzip 54.3 kB；`@json-render/core` 入口 144.1 kB / gzip 34.1 kB；`zod` 单独 511 kB / gzip 100.4 kB（vue 入口已内联 zod，所以 220 kB 已含 zod） |

说明：本机 npm registry 是 `https://registry.npmmirror.com`，`web/package-lock.json` 里新增的 3 个包（`@json-render/core`、`@json-render/vue`、`zod`）的 `resolved` 指向 npmmirror；其余既有条目不变。若 CI 走官方源，需要统一 registry 后重新生成 lock 的这三条（不影响 integrity）。

## 2. `@json-render/vue@0.24.0` 真实 API（读 node_modules 源码/d.ts/README 核实）

### 2.1 入口组件与 props

- `Renderer`：`{ spec: Spec | null, registry: ComponentRegistry, loading?: boolean, fallback?: Component }`。`spec` 为 `null` 或无 `root`/`root` 不在 `elements` 里时渲染为空（实测 `null` → `<!---->`）。实现见 `node_modules/@json-render/vue/dist/index.mjs:1661-1709`。
- `JSONUIProvider`：`{ registry, store?, initialState?, handlers?, navigate?, validationFunctions?, functions?, directives?, onStateChange? }`，内部依次套 State → Visibility → Validation → Action → Functions → Directives Provider。见 `index.mjs:1711-1794`。
- 也可以分别用 `StateProvider` / `ActionProvider` / `VisibilityProvider` / `ValidationProvider`，但 `Renderer` 必须被至少 Visibility+State+Action 包住。
- `createRenderer(catalog, components)` 返回一个自带全部 Provider 的组件，props：`spec/state/store/onAction/onStateChange/loading/fallback`；适合只有单一 spec 的页面，不需要自己写 registry。

### 2.2 Catalog 与 registry 注册

```js
// catalog.js —— 注意：正式 Catalog 由后端同源定义，这里只是 API 形状示例
import { defineCatalog } from '@json-render/core'
import { schema } from '@json-render/vue/schema'
import { z } from 'zod'

export const catalog = defineCatalog(schema, {
  components: {
    Card: { props: z.object({ title: z.string() }), slots: ['default'], description: '…' },
    TextField: { props: z.object({ label: z.string(), value: z.string().nullable() }), description: '…' },
  },
  actions: {}, // 声明了 action 时 defineRegistry 必须给 actions 实现
})
```

```js
// registry.js
import { h } from 'vue'
import { defineRegistry } from '@json-render/vue'
import { catalog } from './catalog.js'

export const { registry, handlers } = defineRegistry(catalog, {
  components: {
    Card: ({ props, slots }) => h('section', null, [h('h3', null, props.title), slots.default?.()]),
    TextField: ({ props }) => h('input', { value: props.value ?? '' }),
  },
})
```

- `defineRegistry` 把每个渲染函数包成一个 Vue 组件，传入的上下文是 `{ props, children, slots, emit, on, bindings, loading }`；`props` 是**已解析**的 props（`$state`/`$cond`/`$bindState` 已展开）。
- `catalog.validate(spec)` 用 zod 校验整个 spec（组件名、props、children 数组必填），返回 `{ success, data?, error? }`；`validateSpec(spec)`（core）只做结构校验（root/缺失子元素/orphan）。两者互补，见 §3。
- `catalog.data.components` 的 `slots` 元数据用于警告未知 slot；`slots.default` 是保留名，默认内容必须放 `element.children`（`index.mjs:1513-1519`）。

### 2.3 数据绑定

- 单向读：prop 值写成 `{ "$state": "/path" }`（任意 prop 均可，`$cond` 亦可）。
- 双向：prop 写成 `{ "$bindState": "/path" }`；渲染器解析成当前值并把路径放进 `bindings[propName]`。组件拿 `bindings` 后用 `useBoundProp(value, bindings?.value)` 得到 `[value, setValue]` 写回。
- **实测坑**：`useBoundProp` 返回的第一个值是 `setup` 时的快照（实现只是 `return [propValue, setter]`，`index.mjs:1057-1065`），且它内部调用 `useStateStore()`，必须在真正的 Vue 组件 `setup` 里调用；直接把 registry 渲染函数当组件体调 composable 会抛 `useStateStore must be used within a StateProvider`（因为 `defineRegistry` 的渲染函数是在子组件 `render` 里调用的，不是 `setup`）。正确写法是把输入控件做成一个真正的 Vue 组件，在 `setup()` 里调 `useBoundProp`，渲染时读 `props.modelValue`（渲染器每次重渲染会传新值）。原型里验证过：输入框改值后 `onStateChange` 收到 `[{ path: '/form/title', value: '改过的标题' }]`，输入框显示同步更新。
- 外部受控状态：`StateProvider :store="createStateStore(initial)"`，之后任何地方 `store.set('/path', v)` 会触发重渲染；`store` 模式下 `initialState`/`onStateChange` 被忽略。这是把表单值放进我们现有 store 的入口。

### 2.4 Actions 回调签名

- `ActionProvider :handlers="{ name: (params) => … }"`；`ActionHandler = (params) => Promise<unknown> | unknown`（core `store-utils-*.d.ts:255`）。**运行时只传 1 个参数 `params`**（`index.mjs:508-511` 取 handler；`@json-render/core/dist/index.mjs:1187` 调 `handler(action2.params)`；README 的 `(params, setState)` 与实际不符）。
- `defineRegistry` 的 `actions: { name: async (params, setState, state) => {} }` 是另一层，通过 `handlers(getSetState, getState)` 拿到 setState；`defineRegistry` 返回的 `handlers` 需要这样构造：`const h = handlers(() => store.set, () => store.getSnapshot())`。
- 事件绑定写在元素顶层 `on`：`on: { press: { action: 'submit', params: { title: { $state: '/form/title' } } } }`；组件 `emit('press')` 或 `on('press').emit()` 触发。`params` 里的 `$state` 在执行时解析为当前 state（原型实测：填“用户改后的标题”后点击，handler 收到 `{ title: '用户改后的标题' }`）。
- 未注册的 action：`console.warn('No handler registered for action: …')`，**不抛错**（`index.mjs:508-511`）。内置 action：`setState` / `pushState` / `removeState` / `validateForm`，由 ActionProvider 自己处理，不需要注册。
- 组件 `on(event)` 返回 `{ emit, shouldPreventDefault, bound }`。

### 2.5 未知组件 / 未知 props / 未知版本默认行为

| 情况 | 库的默认行为（源码位置 + 实测） | 是否抛错 |
|---|---|---|
| 未知组件名 | `registry[type] ?? fallback`；无 `fallback` → `console.warn('[json-render] No renderer for component type: X')` 并渲染 `null`（`index.mjs:1500-1505`） | 不抛 |
| 组件渲染抛错（如 props 形状不符） | `ElementErrorBoundary` 捕获、`console.error('[json-render] Rendering error in <X>')`，**该元素返回 `null`（空白）**（`index.mjs:1328-1351`） | 不冒泡，但 UI 空白 |
| 非法 props | **渲染器不做任何校验**，原样传给组件；多出的 prop 也被传进去（实测 `evil: '<script>'` 被忽略只因组件没渲染它；`catalog.validate` 对 `.strict()` schema 才报 `unrecognized_keys`，对普通 `z.object` 是 strip） | 取决于组件 |
| 缺失子元素引用 | `console.warn('Missing element "ghost"…')`，跳过该子节点（`index.mjs:1528`） | 不抛 |
| 未知 slot | `console.warn('Unknown slot …')`，slot 内容仍被传（组件不渲染就不显示） | 不抛 |
| 未知 action | `console.warn` | 不抛 |
| 未知 `schemaVersion` | **库不认识 spec 上没有的字段**，无任何行为 | — |
| 裸用 `Renderer` 无 Provider | `useVisibility must be used within a VisibilityProvider`（SSR 实测抛出） | 抛 |

结论：库的“不崩”是**静默吞错**，不等于“文字降级”。文字降级必须由前端守卫层负责：进入 `Renderer` 前先 `catalog.validate()` + 版本检查 + 结构检查，失败就不交给 `Renderer` 而渲染一行可读文字；未知组件通过 `fallback` prop 渲染文字。

## 3. 临时原型验证（已删除）

位置：`web/.genui-p0-probe/`（Vite 独立 config，构建到临时目录，用 Playwright + Chromium 149 打开），验证完整个目录已 `rm -rf`，`git status` 无残留。

### 3.1 正向闭环

3 组件 spec：`Card`（容器 + default slot）→ `TextField`（`$bindState` 双向绑定 `/form/title`）+ `SummaryCard`（只读摘要）+ `SubmitButton`（`on.press.action='submit'`，`params.title = { $state: '/form/title' }`）。

实测结果：
- `catalog.validate(spec)` → `ok`；页面文本 `生成一份周报` / `确认项`。
- 输入框初始值 `初始值`；填入 `用户改后的标题` 后 `onStateChange` 触发 `/form/title`，输入框保持 `用户改后的标题`。
- 点击按钮，`submit` handler 收到 `{ title: '用户改后的标题' }`（参数个数 1）。

### 3.2 降级实测

| 用例 | 守卫 + 渲染结果 | 控制台 |
|---|---|---|
| 未知组件 `FancyWidget` | `catalog.validate` 报 `elements/mystery/type: Invalid option…`；渲染器 `fallback` 输出 `[未支持的组件: FancyWidget]` | 无 |
| 非法 props（`rows: "oops"`，组件内部 `throw`） | `validate` 报 `elements/summary/props/rows: expected array`；若仍交给渲染器，`ElementErrorBoundary` 吞错 → **该元素空白**（`text=""`），不崩 | `error: [json-render] Rendering error in <SummaryCard>…` |
| 多余 props（`evil`） | 普通 `z.object` 下 `validate` = `ok`（zod strip）；只有 `.strict()` 才报 `unrecognized_keys` | 无 |
| 缺失子元素 `ghost` | `validateSpec` 报 `missing_child`；渲染跳过 | `warning: Missing element "ghost"…` |
| `root` 不存在 | `validateSpec` 报 `root_not_found`；渲染空白 | 无 |
| 未知 `schemaVersion: 99` | 调用方守卫直接输出 `[降级为文字] unsupported schemaVersion 99`，不创建 `Renderer` | 无 |
| 未知 action `nope` | 只 `warn: No handler registered for action`（源码行为，Node 侧核对） | warn |

**原型结论**：`Renderer` 本身只保证“不抛到页面”，不提供文字降级。生产实现必须有一个 `GenUIGuard`：`schemaVersion !== 1` → 文字；`catalog.validate` 失败 → 文字（带原因）+ 记录；`validateSpec` 失败 → 文字；通过后才挂 `Renderer`，并且**必须**传 `fallback`（未知组件文字）。降级态不绑定任何 `on`/action（降级就是纯文字，不渲染交互元素）。

## 4. 现有资产盘点（`web/`）

### 4.1 令牌与主题

- `web/src/assets/tokens.css`：`--background/--foreground/--secondary/--muted/--muted-foreground/--border/--accent/--destructive/--success/--warning`、`--brand-accent`、`--app-font/--font-mono`、`--radius-sm(8)/--radius-md(10)/--radius-lg(16)`、`--content-w: 820px`、`--panel-w`、`--head-h: 54px`。暗色只在 `:root[data-theme="dark"]` 覆盖同名变量，主题切换在 `index.html` 首帧前写 `data-theme`，`stores/app.js:41 toggleTheme` 写 `localStorage['ap.theme']`。**新组件只用变量，不写死颜色**。
- `web/src/assets/base.css`：全局控件 `.icon-btn` / `.ghost-btn`（含 `.danger`）/ `.primary-btn` / `.pill` / `.panel-note(.warn)` / `.spinner` / `.file-chip` / `.chip-x` / `.chip-open` / `.file-image`；`*:focus-visible` 统一 `outline: 2px solid color-mix(var(--brand-accent) 55%)`；`::selection`。markdown 排版 `.md` 是全局的（`v-html` 注入）。
- 输入控件在仓库里是**各面板 scoped 重复实现**（`.field { display:flex; flex-direction:column; gap:5px }` + `.field > span` 12px muted + input/textarea/select `padding:7px 10px; border:1px solid var(--border); border-radius:var(--radius-sm); font-size:13px`），见 `modules/panels/components/CronPanel.vue:231-253`、`components/AppDialog.vue:130-152`；`ArtifactWizard.vue:215-237` 用 `--radius-md` + 13.5px。**没有可复用的全局输入组件**，但样式模式固定，新 GenUI 基础组件可收敛成一套并保持这些取值。

### 4.2 移动布局约定

- 断点：`760px`（`ChatPage.vue:446` 顶栏、`ArtifactsPage`、`MarketPage`）、`900px`（`SidePanel.vue:244` 抽屉变全宽浮层）、`620px`（`ArtifactViewer.vue:815`、`SharePage`）、`600px`（`ArtifactWizard.vue:296` 全屏对话框）。GenUI 表单在聊天正文内：宽度跟随 `.messages-inner { width: min(var(--content-w), calc(100% - 32px)) }` 与 `ChatComposer` 同宽；`@media (max-width: 760px)` 下按钮组/字段行改纵向、点击目标 ≥ 当前 `.primary-btn` 高度（约 31px）+ 现有 `padding: 7px 14px`；窄屏不做横向滚动（`overflow-x: hidden` 已在 `.messages` 上）。
- 高度用 `100dvh`（`App.vue:171`），无 safe-area 相关变量。

### 4.3 聊天渲染入口（生产路径，本段不动）

- SSE 解析：`web/src/lib/api.js:459 streamChat`（POST `/v1/chat/stream`）、`:556 resumeRun`（GET `/v1/runs/:id/events?from=`）、共用 `:502 readSseStream`，逐帧 `onFrame(type, JSON.parse(data), seq)`，`id:` 行是 `seq`，解析异常被 `try/catch` 吞掉（单帧坏不中断流）。
- 帧处理：`web/src/stores/chat.js:205 handleFrame(type, data, seq)` —— 新发起与断线重连**共用同一函数**（`driveRun` `:133`；`resumeAfterDrop` `:333`；`resumeActiveRun` `:432`）。未知 `type` 落 `default: break`（`:313-315`），所以新增 `genui` 分支只需加一个 `case 'genui'`，自动继承重放/续接路径。`settle()`（`:184`）把 live 推进 `state.turns`；`final` 帧（`:295`）立即收尾。
- 历史归一：`web/src/stores/sessions.js:48 toTurns(messages)` 把服务端消息转成 turn/block（`thinking`/`text`/`tool`/`compaction`），`openSession` `:225` 调用它；`resumeActiveRun(key)` 在 `:266` 被调用。
- 渲染：`web/src/pages/ChatPage.vue:208` 遍历 `turns`，`:229 <AssistantMessage :turn>`；`AssistantMessage.vue:51-70` 按 `item.kind` 渲染（`thinking`/`text`/`plan`/`artifact`/`tool`），`modules/chat/tools.js:128 layoutBlocks` 负责排序与去重；`ChatComposer.vue` 是输入区。
- 插入点（P2 实现时）：`tools.js layoutBlocks` 增加 `kind:'genui'`（或 `AssistantMessage` 加一个 `item.kind === 'genui'` 分支），`chat.js handleFrame` 增加 `case 'genui'`，`sessions.js toTurns` 识别历史里的 `genui` 消息/控制项；三条路径都只构造数据，不触发任何 action。

## 5. 首批 16 个原生 Vue 基础组件清单

原则：全部映射到 P2 契约的 7 种 Field type（`string|number|integer|boolean|enum|date|textarea`）+ 容器/说明/校验/只读摘要，**不引入契约外类型**。颜色/圆角/字号一律走 §4.1 的变量；表单行沿用 `.field` 的 5px 间距 / 12px muted label / 13px 控件字号。P2 的 GenUI spec 由后端 `fields[]` 驱动时，前端不直接用 json-render 的 Catalog 组件名对外暴露，而是内部把 Field 映射到这些基础组件（见 §7 映射表）。

| # | 组件 | 对应 Field type | 形态 / 交互习惯 | 令牌 | 仓库已有可复用 |
|---|---|---|---|---|---|
| 1 | `GenInput` 单行输入 | `string` | `<input type="text">`，受控，`maxlength`、`pattern` 校验在 blur/submit | `--border` `--radius-sm` `--background` `--foreground` 13px | 样式模式：`CronPanel.vue:240-250`、`AppDialog.vue:140-150`（scoped，不可直接复用，可抄样式） |
| 2 | `GenTextarea` 多行 | `textarea` | 自适应高度（参考 `ChatComposer` 的 `resize()`，上限约 200px），`rows=3` 起步 | 同上 + `--radius-sm`，行高 1.6 | `ArtifactWizard.vue:224-233`（textarea 样式）；`ChatComposer.vue` 的 `resize()` 逻辑 |
| 3 | `GenNumber` 数字 | `number` / `integer` | `<input type="number">`，`min/max/step`（integer 时 `step=1`），空值视为未填 | 同 `GenInput` | `AdminPage.vue:912-928`（`type=number min=…`，无封装） |
| 4 | `GenDate` 日期 | `date` | `<input type="date">`，输出 `YYYY-MM-DD` 字符串 | 同 `GenInput`；`color-scheme` 由 tokens 的 `color-scheme: light/dark` 驱动原生控件 | 无 |
| 5 | `GenSwitch` 开关 | `boolean` | checkbox + 文案行（`accent-color: var(--brand-accent)`），或按钮式 on/off；用 `<label class="sb-check">` 的 flex 布局 | `--brand-accent` 12.5px | `ShareBox.vue:112-118,243-253`（`.sb-check`，checkbox 样式可直接复用） |
| 6 | `GenRadioGroup` 单选 | `enum`（≤5 项时） | 原生 radio 组，竖排，label 可点；`accent-color` 同上 | `--brand-accent` `--muted-foreground` | 无（只有 checkbox） |
| 7 | `GenSelect` 下拉 | `enum`（>5 项时） | 原生 `<select>` + `AppIcon chevron-down` 覆盖箭头（参考 `ChatPage.vue` 的 `.select-wrap`） | `--border` `--radius-sm` `--background` | `ChatPage.vue:267-283`（`.select-wrap`）、`CronPanel.vue:110-128` |
| 8 | `GenCheckboxGroup` 多选 | `enum` + 多值（P2 契约当前 Field 是单值；见 §7 缺口 G4，先按契约不做） | 竖排 checkbox 列表 | `--brand-accent` | `ShareBox.vue:112` |
| 9 | `GenTagInput` 标签输入 | 无独立 type（`string` + 逗号/回车切分，或 P2 缺口 G4 的 `enum` 多值） | 输入 + chip（复用 `.file-chip` / `.chip-x` 视觉），回车/逗号成标签，Backspace 删末项 | `--secondary` `--radius-sm` `.pill` | `base.css:200-264` 的 chip 样式；`ElementChip.vue` 视觉可参考 |
| 10 | `GenSlider` 滑块 | `number`（带 `min/max` 时可选展示） | `<input type="range">` + 右侧数值，`accent-color` | `--brand-accent` `--font-mono`（数值） | 无（数字输入可兜底，滑块作为可选增强） |
| 11 | `GenFileArtifactPicker` 文件/Artifact 选择 | 无独立 type（`artifact-config` 的 `entry` 由文件列表约束；不在 7 种 Field 里） | 只读展示已选文件/Artifact 名 + 可点开现有 `ArtifactCard`/`FileChips`；不引入上传 | `--border` `--secondary` `--radius-sm` | `FileChips.vue`、`ArtifactCard.vue`、`ArtifactWizard.vue`（kind 选择按钮组可参考） |
| 12 | `GenButtonGroup` 按钮组 | 提交/取消/重试 | 主按钮 `.primary-btn`（提交）、`.ghost-btn`（取消）、禁用态 `opacity: .4/.45`；`Ctrl/⌘+Enter` 提交（`ArtifactWizard.vue:37-41` 约定） | `.primary-btn` `.ghost-btn` | `base.css:97-156`；`ArtifactWizard.vue` 的 `onKeydown` |
| 13 | `GenFieldset` 分组容器 | 容器 | `<fieldset>` 语义，标题 + 竖排字段，间距 10px；卡片式：`border: 1px solid var(--border); border-radius: var(--radius-md); padding: 12px 13px` | `--border` `--radius-md` `--background` | `CronPanel.vue` 的 `.new-form`（`:215-230`）、`PlanCard.vue` `.plan-card`（`:37-43`） |
| 14 | `GenHint` 说明文字 | 字段 `description` / 表单 `title` 下说明 | 12px muted、行高 1.6；敏感字段（`sensitive:true`）额外一行 warning 色提示 | `--muted-foreground` `--warning`、`.panel-note` | `.panel-note` / `.panel-note.warn`（`base.css:164-173`） |
| 15 | `GenFieldError` 校验提示 | 字段校验失败/提交被拒 | 紧贴字段下方，`--destructive` 12px；表单级拒绝用 `.notice.error`（`color-mix(destructive 12%)` 底） | `--destructive` | `AppDialog.vue:152` `.error`、`AssistantMessage.vue:250-253` `.notice.error` |
| 16 | `GenReadOnlySummary` 只读摘要卡片 | 已提交/已取消/重放态 | 标题 + 键值对列表（`dl`），右上角状态 pill（`已提交` / `已取消` / `已失效`）；不可编辑、无按钮、无 `on` 绑定 | `--secondary 42%` 底、`--border`、`--radius-md`、`.pill` | `PlanCard.vue` 卡片视觉、`ArtifactCard.vue` 的 meta 行；无现成只读摘要组件 |

补充说明：`string` 的 `sensitive:true` 按契约应被后端拒绝（P2 契约场景 2 明确拒绝收集），前端若仍收到则渲染 `GenHint` 的 warning 文案并禁用输入，不显示默认值。`enum` 字段的选项来自 `field.enum`，不来自 Catalog 硬编码。

## 6. GenUI 按需加载方案

目标：普通聊天首屏不加载 `@json-render/*` 与 zod。

做法：
1. `web/src/modules/genui/` 独立目录（P2 才建），入口 `index.js` 只做 `export async function loadGenUIRenderer()`；内部 `await import('./renderer.js')`，`renderer.js` 里才 `import { Renderer, JSONUIProvider } from '@json-render/vue'`、`defineCatalog`、`zod`、registry 与 16 个基础组件。Vite 会把 `renderer.js` 及其依赖拆成独立 chunk（库本身是 ESM，`sideEffects` 未声明，静态分析可 tree-shake；`zod` 走 core 的依赖进入该 chunk）。
2. 聊天路径只静态 import 轻量的守卫/映射（无 `@json-render` 依赖）：`chat.js handleFrame` 收到 `genui` 帧只把 `{ type:'genui', ...data }` 推入 `live.blocks`；`AssistantMessage` 的 `genui` 分支用 `defineAsyncComponent(() => import('@/modules/genui/GenUICard.vue'))`。异步组件只在首个 `genui` 块出现时拉 chunk；普通会话不产生任何 `@json-render` 请求。
3. 预加载：当 `state.features.genui === true` 且会话历史里存在 `genui` 块时才触发 `loadGenUIRenderer()`；也可在 `requestIdleCallback` 里预热，但首版不做。
4. 失败兜底：动态 import 失败（网络/旧缓存）→ `GenUICard` 的 `errorComponent` 渲染 `GenReadOnlySummary` 或一行文字，不阻塞消息流。
5. 缓存：模块级 `let promise`，重复调用复用同一个 import Promise。

预估影响（实测数据，见 §1）：
- 普通聊天：主包不变（`index-*.js` 293.6 kB / gzip 100.4 kB，`json-render` 出现次数 0）。
- 首次出现 GenUI：新增 chunk 约 220 kB / gzip 54 kB（vue 入口 + core + zod，external vue 时；若 zod 被拆出则另加约 100 kB gzip，取决于 rollup 对 zod 的公共 chunk 划分——本机实测合进 vue 入口后总 gzip 54.3 kB，因为 core 的 `defineCatalog`/zod 校验只在同 chunk 里，未再单独膨胀）。
- 构建配置无需改：Vite 默认按动态 import 自动分包；`vite.config.js` 的 `assetsDir: 'assets'` 已覆盖新 chunk（服务端放行 `/assets/*`）。

## 7. 契约对齐（P2 字段级契约）

输入：`/tmp/genui/p2-contract.md`（需求分析师，基于基线实证）。锁定形状：单一 SSE 事件 `genui`，`data = { schemaVersion: 1, interactionId, kind: "clarification"|"skill-params"|"artifact-config", title, fields[], submitLabel?, cancelLabel? }`；`Field = { name, label, type: "string"|"number"|"integer"|"boolean"|"enum"|"date"|"textarea", required, default?, description?, enum?, min?, max?, minLength?, maxLength?, pattern?, sensitive? }`。提交 = 新的用户消息携带 `{ interactionId, values }`；取消 = transcript 追加且仅追加一条 `{ interactionId, cancelled: true }` 控制项。

### 7.1 16 组件 → Field type 映射

| # | 组件 | Field type / 来源 | 说明 |
|---|---|---|---|
| 1 | `GenInput` | `string` | `minLength/maxLength/pattern` 前端校验 + 服务端校验 |
| 2 | `GenTextarea` | `textarea` | 同上，`rows` 自适应 |
| 3 | `GenNumber` | `number` / `integer` | `min/max`；`integer` 强制整数 |
| 4 | `GenDate` | `date` | 值 `YYYY-MM-DD` |
| 5 | `GenSwitch` | `boolean` | 单开关，值 `true/false` |
| 6 | `GenRadioGroup` | `enum`（≤5 项） | 选项来自 `field.enum` |
| 7 | `GenSelect` | `enum`（>5 项） | 同上 |
| 8 | `GenCheckboxGroup` | **契约无多值 enum** | 仅当后端扩展 `enum` 为多值时启用；当前不渲染，降级为 `GenSelect` 单选或见缺口 G4 |
| 9 | `GenTagInput` | **契约无数组类型** | 当前不启用；需要后端明确是否允许 `string` 逗号分隔或新增多值类型（缺口 G4） |
| 10 | `GenSlider` | `number`（带 min/max） | 契约不强制；可作为 `GenNumber` 的展示变体，值仍是 number |
| 11 | `GenFileArtifactPicker` | **不在 7 种 Field type 内** | `artifact-config` 的 `entry`/文件选择由后端字段 `string` + 只读展示约束，不做上传；不引入新 type |
| 12 | `GenButtonGroup` | 表单动作（`submitLabel`/`cancelLabel`） | 提交/取消按钮，非 Field |
| 13 | `GenFieldset` | 容器（`title` + `fields[]`） | 非 Field |
| 14 | `GenHint` | `Field.description` / `sensitive:true` | 非 Field |
| 15 | `GenFieldError` | 校验失败 / 提交被拒 | 非 Field |
| 16 | `GenReadOnlySummary` | 已提交/已取消/历史重放态 | 非 Field；渲染提交值或“已取消”标记 |

`kind` 三个场景的字段都落在上述 7 种 type 内：`clarification` 自由组合；`skill-params` 来自 `ui.schema.json`（scalar only）；`artifact-config` 为 `kind(enum)`、`title(string, maxLength 80)`、`language(string, maxLength 24)`、`entry(string)`、`scope(textarea)`。

### 7.2 取消态与只读渲染（补充 A/B）

- 取消控制项 `{ interactionId, cancelled: true }` 出现在 transcript 回放中：`toTurns` 必须识别它，**不得**把它拼进 `UserMessage` 的自然语言气泡；改为在对应 `genui` 卡片上置状态 `cancelled`，卡片渲染 `GenReadOnlySummary` 并在右上角显示 `已取消` pill（`--muted-foreground` 底/字，不用 `--destructive`，取消不是错误）。同一 `interactionId` 的卡片只读、无输入控件、无 `on` 绑定、无提交按钮。
- 提交态：用户确认后新用户消息 `{ interactionId, values }` 写入 transcript；对应卡片转 `submitted`，显示只读摘要（label → 值的 `dl`）与 `已提交` pill；**重连/历史重放只渲染该只读态，绝不触发 submit**。
- 提交被拒（schema/技能身份 hash 变化、字段越界、interaction 已消费）：保留内存草稿（不清空输入），在卡片底部显示 `GenFieldError`（`--destructive`）+ 可修复说明（例如“技能已更新，请重新填写”）；`GenButtonGroup` 的提交按钮恢复可点，由用户修改后重新提交；不自动重试、不把错误写进 transcript 之外的状态。
- 技能身份变化（补充 B）：`filePath + 内容 hash` 变化导致旧 interaction 提交被拒时，前端只展示后端返回的可读错误并保留草稿，不自行推断新 schema 覆盖旧表单。

### 7.3 后端契约缺口（前端需要但契约未定义的字段/行为）

| # | 缺口 | 前端需要什么 | 影响 |
|---|---|---|---|
| G1 | 已提交/已取消卡片的历史标记 | 历史接口 `/v1/sessions/:key` 返回的 `genui` 消息（或独立记录）需带 `status: "pending" | "submitted" | "cancelled"`，以及 `submittedValues`（只读展示用）或 `cancelledAt`；或由前端从 transcript 的 user 控制项按 `interactionId` 自行归并（需明确 transcript 里控制项的形状/字段名） | 不明确则刷新后无法知道卡片是待填还是已提交/已取消，可能重新出现可编辑表单 |
| G2 | `genui` 帧与历史消息的存储形状 | 历史接口里 `genui` 数据是独立消息（role `genui`?）还是挂在 assistant 消息的某个字段（如 `genui` 数组）；`schemaVersion` 是否随历史保留 | `toTurns` 需要确切字段名 |
| G3 | 提交端点的请求/响应形状 | 确认是“新的用户消息”编码进 `/v1/chat/stream` 的哪个字段（例如 `genuiAnswer: { interactionId, values }` 或 prompt 内嵌 JSON）；响应仍是普通 SSE 流还是先返回 202/校验错误（400/409/410 的 JSON 形状、错误码如 `interaction_consumed` / `schema_changed` / `invalid_values` 及字段级 `fieldErrors`） | 前端要区分“校验失败仍可编辑”与“已消费/失效只读”，并保留草稿 |
| G4 | 多值/数组字段 | 当前 7 种 type 都是 scalar；`GenCheckboxGroup`/`GenTagInput` 无对应 type。若需要，明确是“不提供”还是后续加 `type:"string[]"`/`multiEnum` | 首版按契约不渲染多选/标签输入，或降级为单选+文本；需确认是否接受 |
| G5 | 文件/Artifact 选择 | `artifact-config` 的 `entry` 是否只由 Agent 在 `fields` 里给出候选 `enum`，还是需要前端读取已有 Artifact 列表作为选项来源（接口/字段） | 决定 `GenFileArtifactPicker` 是否需要独立数据请求 |
| G6 | `sensitive:true` 的展示约定 | 契约说后端拒绝收集敏感 schema；若仍下发 `sensitive:true`，前端按 §5 禁用输入并提示。需确认服务端绝不会把敏感默认值放进 `default`/`description` | 避免凭据经 SSE/历史进入前端 |
| G7 | 提交后的只读值是否含敏感/超长内容 | 已提交摘要只读展示需要后端给出截断上限（例如单值 ≤ 200 字符） | 防止历史重放时一张卡片撑爆布局 |
| G8 | `interactionId` 在历史中缺失/损坏 | 契约要求重放纯展示且 `interactionId` 必须存在；缺失时前端只能渲染文字降级，需确认后端是否会下发无 id 的 `genui` 帧 | 决定降级文案与日志 |

前端已按契约预留：`schemaVersion !== 1` → 文字降级；`catalog.validate`/`validateSpec` 失败 → 文字降级（不执行 action）；未知组件 → `fallback` 文字；`on`/action 只在 `status === 'pending'` 的卡片上绑定，已提交/已取消/历史重放一律不绑定。
", "path": "/Users/lrx/orca/workspaces/h4n_agent_platform-a743110094/genui-frontend/docs/genui/frontend-p0.md"}