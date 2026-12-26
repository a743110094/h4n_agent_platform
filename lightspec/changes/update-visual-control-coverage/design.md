# Design

## Baseline

评审快照与当前 `origin/develop` 的确定证据如下：

| 场景 | 当前值 | 结论 |
|---|---:|---|
| 浅色 `--control-border` 对 `--background` | `3.03:1` | 通过 |
| 浅色 `--control-border` 对 `--muted` | `2.91:1` | 失败 |
| 浅色 `--border` 对 `--background` | `1.27:1` | 搜索容器默认态失败 |
| 深色 `--control-border` 对 `--background` | `4.16:1` | 通过 |
| 深色 `--border` 对 `--background` | `1.32:1` | 搜索容器与通用 hover 失败 |

七个页面搜索框都把可见边框画在容器上，内部 `input` 为 `border: 0`。因此仅修改原生控件选择器不能关闭 VH-005。

## Decisions

### 1. 用“最差背景”约束默认边界

浅色 `--control-border` 调整为首批候选 `#8b8b8f`，其计算结果为：

- 对 `--background`：`3.39:1`
- 对 `--muted`：`3.25:1`
- 对 `--secondary`：`3.09:1`

深色继续使用 `#737375`，其最差目标背景 `--secondary` 仍为 `3.55:1`。实现时以浏览器实际计算颜色复核；若主题或有意义容器背景变化，门槛仍按最差组合计算。

### 2. hover 使用显式强边界

新增 `--control-border-hover`，浅色候选 `#77777b`、深色候选 `#929296`。hover 只改变边界，不覆盖 focus、`aria-invalid`、disabled 或组件已定义的错误/加载语义。默认态和 hover 均按最差背景计算，不从全局规则中排除 hover 后再回落到 `--border`。

### 3. 组合控件采用共享边界标记

为“外层容器负责可见边框、内部输入无边框”的控件增加统一标记和共享规则。首批标记：

- `ArtifactsPage.vue`、`MarketPage.vue`、`AdminPage.vue`、`ConnectorsPage.vue`、`MemoryPage.vue`、`CronPage.vue`、`SkillsPage.vue` 的 `.search`
- `genui.css` 的 `.gen-tags`

共享默认态使用 `--control-border`，hover 使用 `--control-border-hover`，`:focus-within` 使用品牌强调边界。容器内存在错误或禁用语义时保留对应状态，不允许默认规则覆盖。

若实施时发现其他页面也通过容器边框识别同一类输入，应先补入共享标记和回归，不写页面专属颜色值。

### 4. 真实 CSS viewport

`test/web-ui-regression.test.js` 的 Chrome harness 改用 DevTools Protocol：

1. Chrome 以远程调试端口启动。
2. 导航前调用 `Emulation.setDeviceMetricsOverride`。
3. 页面夹具断言 `innerWidth === requestedWidth`。
4. 390px 页面级场景断言 `document.documentElement.scrollWidth <= innerWidth`。

现有 CDP 实现已在 `web/test/card-grid-layout.test.js` 使用；优先抽取最小共享辅助，避免两套测试对 viewport、清理和超时处理产生分歧。测试失败必须保留 URL、页面错误、Chrome stderr 和关键测量值。

### 5. 证据与归档准确性

- “已审计、决定不改”的任务与“已实施”的任务分列，不使用相同动词。
- VH-005 在本次样式中重新打开；只有七页搜索容器、GenUI 组合控件、原生控件、hover 与最差背景的浅深色检查全部通过后才关闭。
- 三项复核修复优先补同条件前后图；若历史修正前状态无法可靠复现，则把标题改为“3 个自动回归用例覆盖”，并记录截图缺口。
- VH-008 默认恢复等价规则说明，再按新截图判断是否可以保留原“信息范围不变”声明。

## Verification Matrix

| 控件/场景 | 浅色 | 深色 | 默认 | Hover | Focus | Error | Disabled |
|---|---|---|---|---|---|---|---|
| 原生 input/select/textarea | 必须 | 必须 | 3:1 | 3:1 | 不弱于默认 | 保留错误边界 | 保留禁用语义 |
| 七页搜索容器 | 必须 | 必须 | 3:1 | 3:1 | `focus-within` 明确 | 如有则保留 | 如有则保留 |
| GenUI 标签容器/输入 | 必须 | 必须 | 3:1 | 3:1 | 明确 | 保留红色错误边界 | 保留禁用语义 |

所有对比度按浏览器实际渲染后的边界色与最差背景色计算，不以源码中的 token 名称代替。

## Risks

- 全局 `!important` 规则容易覆盖组件状态；实现必须显式排除 focus、错误和禁用，并用真实页面回归验证。
- CDP harness 改动会影响全部现有视觉测试；先证明一个 390px 夹具得到真实 `innerWidth=390`，再批量迁移。
- 新证据不得用当前页面图冒充历史修正前状态；无法复现时必须降低声明强度。
