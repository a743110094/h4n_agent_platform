# 视觉控件 follow-up 修正前后对比

本合集重新打开 PR #74 的 VH-005，并处理评审中的 hover、muted 背景、真实视口、归档声明和文案范围问题。所有截图使用同一 Vue 组件、角色、状态和 Chromium CDP viewport；修正前来自 `d90bce5`，修正后来自本分支。

## FU-001 · 七个真实页面搜索框边界达到 3:1

浅色和深色均比较同一搜索控件。左侧为 `d90bce5`，右侧为本分支。

| 页面 | 浅色修正前 | 浅色修正后 | 深色修正前 | 深色修正后 |
|---|---|---|---|---|
| 作品库 | ![作品库浅色修正前](evidence/before/artifacts-light.png) | ![作品库浅色修正后](evidence/after/artifacts-light.png) | ![作品库深色修正前](evidence/before/artifacts-dark.png) | ![作品库深色修正后](evidence/after/artifacts-dark.png) |
| 市场 | ![市场浅色修正前](evidence/before/market-light.png) | ![市场浅色修正后](evidence/after/market-light.png) | ![市场深色修正前](evidence/before/market-dark.png) | ![市场深色修正后](evidence/after/market-dark.png) |
| 管理台 | ![管理台浅色修正前](evidence/before/admin-light.png) | ![管理台浅色修正后](evidence/after/admin-light.png) | ![管理台深色修正前](evidence/before/admin-dark.png) | ![管理台深色修正后](evidence/after/admin-dark.png) |
| 连接器 | ![连接器浅色修正前](evidence/before/connectors-light.png) | ![连接器浅色修正后](evidence/after/connectors-light.png) | ![连接器深色修正前](evidence/before/connectors-dark.png) | ![连接器深色修正后](evidence/after/connectors-dark.png) |
| 记忆 | ![记忆浅色修正前](evidence/before/memory-light.png) | ![记忆浅色修正后](evidence/after/memory-light.png) | ![记忆深色修正前](evidence/before/memory-dark.png) | ![记忆深色修正后](evidence/after/memory-dark.png) |
| 定时任务 | ![定时任务浅色修正前](evidence/before/cron-light.png) | ![定时任务浅色修正后](evidence/after/cron-light.png) | ![定时任务深色修正前](evidence/before/cron-dark.png) | ![定时任务深色修正后](evidence/after/cron-dark.png) |
| 技能 | ![技能浅色修正前](evidence/before/skills-light.png) | ![技能浅色修正后](evidence/after/skills-light.png) | ![技能深色修正前](evidence/before/skills-dark.png) | ![技能深色修正后](evidence/after/skills-dark.png) |

验收结果：七个页面在浅色和深色主题下的实际计算边界对比度均不少于 `3:1`。普通 `--border` 分隔线没有整体加重。

## FU-002 · hover、muted 背景与 GenUI 组合控件

浅色搜索框 hover 从 `#e4e4e7` 的约 `1.27:1` 提升为 `#77777b` 的 `4.46:1`；深色从 `#27272b` 的约 `1.32:1` 提升为 `#929296` 的 `6.34:1`。

| 场景 | 浅色修正前 | 浅色修正后 | 深色修正前 | 深色修正后 |
|---|---|---|---|---|
| 市场搜索 hover | ![市场浅色 hover 修正前](evidence/before/market-light-hover.png) | ![市场浅色 hover 修正后](evidence/after/market-light-hover.png) | ![市场深色 hover 修正前](evidence/before/market-dark-hover.png) | ![市场深色 hover 修正后](evidence/after/market-dark-hover.png) |
| GenUI 标签组合边界 | ![标签浅色修正前](evidence/before/tags-light.png) | ![标签浅色修正后](evidence/after/tags-light.png) | ![标签深色修正前](evidence/before/tags-dark.png) | ![标签深色修正后](evidence/after/tags-dark.png) |

| 背景 | 浅色默认 | 浅色 hover | 深色默认 | 深色 hover |
|---|---:|---:|---:|---:|
| `--background` | `3.39:1` | `4.46:1` | `4.16:1` | `6.34:1` |
| `--muted` | `3.25:1` | `4.27:1` | `3.89:1` | `5.93:1` |
| `--secondary` | `3.09:1` | `4.06:1` | `3.55:1` | `5.42:1` |

原生 input/select/textarea 的 default、hover、muted 背景、focus、`aria-invalid` 和 disabled 组合均通过真实 Chromium 回归。GenUI 错误边界仍优先于默认和 hover。

## FU-003 · 390px 使用真实 CSS viewport

| 项目 | 修正前 | 修正后 |
|---|---|---|
| 视口设置 | Chrome `--window-size=390,844` 实际得到 `innerWidth=500`，部分用例只设置 `#app` 宽度 | CDP `Emulation.setDeviceMetricsOverride` |
| 宽度断言 | 未统一断言真实 viewport | 断言 `innerWidth === width` |
| 页面溢出 | 未覆盖 document 级宽度 | 390px 页面断言 `documentElement.scrollWidth <= innerWidth` |
| 应用外壳 | 部分场景只挂单页组件 | 390px 对话和 768px 应用外壳使用真实 CDP 视口 |

## FU-004 与 FU-005 · 归档和证据准确性

上一轮归档已将“已审计、无改动”和“已实施”分开记录。三项 PR 复核修复现在明确表述为 **3 个自动浏览器回归覆盖**；没有为它们伪造历史“修正前”截图。

## FU-006 · VH-008 信息范围恢复

修正前压缩文案缺少两条决策信息。修正后恢复为：

- 填 100 万表示组里每人各有 100 万，不是全组共用。
- 额度口径是输入 + 输出（不含缓存读入），与「用量」页那张表一致。

可浏览版本见 [evidence/comparison.html](evidence/comparison.html)。
