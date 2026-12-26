# 视觉控件覆盖 follow-up 审计

## 审核快照

- 初始基线与失败证据来自 PR #74 合并提交 `d90bce56b42ae0e217896c8c115168f2a2132256`。
- 修复分支：`feature/2026-12-26-visual-controls-followup-liruixin`。
- 初始证据使用项目 Chromium `156.0.8078.79`，真实 CDP viewport `1440×900` 与 `390×844`。
- 修正前截图从 `d90bce5` 的独立 detached worktree 生成；修正后截图从本分支生成，使用同一脚本、同一页面组件、同一角色、主题和状态。

## 确认问题

| ID | 级别 | 范围 | 客观证据 | 修复目标 |
|---|---|---|---|---|
| FU-001 | High | 作品库、市场、管理台、连接器、记忆、定时任务、技能页搜索框 | 可见边框在 `.search` 容器上，内部 input 为 `border: 0`；浅色边框 `#e4e4e7 / #ffffff = 1.27:1`，深色 `#27272b / #0b0b0d = 1.32:1` | 组合控件默认边界不少于 `3:1`，七个真实页面逐页验证 |
| FU-002 | High | 原生控件 hover、`--muted` 背景、GenUI 标签输入 | 全局规则排除 hover；浅色 `#949494 / #fafafa = 2.91:1`；hover 可回落到 `#e4e4e7` 或深色 `#27272b` | 默认和 hover 对 background、muted、secondary 的最差组合均不少于 `3:1`，保留 focus、错误、禁用状态 |
| FU-003 | Medium | 390px 自动回归 | `--window-size=390,844` 的 Chromium 实测 `innerWidth=500`；原用例只把 `#app` 设为 390px | 使用 CDP CSS viewport；390px 场景断言 `innerWidth === 390` 和页面级 `scrollWidth <= innerWidth` |
| FU-004 | Medium | 归档任务与关闭表 | 已审计无改动被写成“已调整”；VH-005 在搜索容器和 hover 未覆盖时关闭 | 区分审计与实施，VH-005 由本 follow-up 关闭 |
| FU-005 | Low | 三项 PR 复核修复证据 | 只有自动测试名称，没有对应前后小节 | 明确写为自动回归覆盖，不把测试名称当视觉图证 |
| FU-006 | Low | VH-008 分组规则 | 压缩文案删除了“每人各有额度”和“与用量页表格一致” | 恢复等价信息，继续进行受宽度约束的规则区布局 |

## 基线数值

| 状态 | 修正前 | 修正后 |
|---|---:|---:|
| 浅色默认 / background | `3.03:1` 原生控件，搜索容器 `1.27:1` | `3.39:1` |
| 浅色默认 / muted | `2.91:1` | `3.25:1` |
| 浅色默认 / secondary | `2.76:1` | `3.09:1` |
| 浅色 hover | `1.27:1` | `4.46:1` |
| 深色默认 / background | `4.16:1` 原生控件，搜索容器 `1.32:1` | `4.16:1` |
| 深色默认 / muted | `3.89:1` | `3.89:1` |
| 深色默认 / secondary | `3.55:1` | `3.55:1` |
| 深色 hover | `1.32:1` | `6.34:1` |

## 实际浏览器覆盖

- 七个真实 Vue 页面逐页挂载，读取 `.search[data-control-boundary]` 的实际计算边界色和背景色。
- 原生 input/select/textarea 在 `--muted` 背景上覆盖浅深主题默认态。
- GenUI 标签输入覆盖默认、`focus-within`、错误和 hover 状态。
- CDP `CSS.forcePseudoState` 强制真实 `:hover` 分支，覆盖搜索容器和三个原生控件。
- 390px 用例通过 `Emulation.setDeviceMetricsOverride` 设置 CSS viewport；不再用根节点宽度冒充视口。

## 关闭结果

| ID | 状态 | 验证 |
|---|---|---|
| FU-001 | 已修复 | 七页搜索框浅深主题实际对比度均不少于 `3:1`；真实页面 hover 使用 `--control-border-hover` |
| FU-002 | 已修复 | 原生 input/select/textarea、GenUI 标签默认与 hover 通过；错误和禁用边界未被通用规则覆盖 |
| FU-003 | 已修复 | 390px 页面用例断言真实 `innerWidth` 和 document 宽度 |
| FU-004 | 已修复 | 上一轮归档任务、关闭表和说明已更正并链接本 follow-up |
| FU-005 | 已处理 | 三项复核项改为“自动浏览器回归覆盖”，不再暗示已有独立视觉图证 |
| FU-006 | 已修复 | 分组规则恢复“每人各有 100 万”和“与用量页表格一致” |

## 证据

- 前后对比合集：[comparison.md](comparison.md)
- 可浏览版本：[evidence/comparison.html](evidence/comparison.html)
- 截图由 [capture-visual-control-evidence.mjs](../../../scripts/capture-visual-control-evidence.mjs) 通过真实 Vue 组件和 Chromium CDP 生成。

## 最终验证

- `npm run check`：2049 项，2041 通过、8 项条件跳过、0 失败。
- `npm run web:build`：通过。
- `CHROME_BIN=/Applications/Chromium.app/Contents/MacOS/Chromium node --test test/web-ui-regression.test.js`：24/24 通过。
- `CHROME_BIN=/Applications/Chromium.app/Contents/MacOS/Chromium node --test web/test/card-grid-layout.test.js`：4/4 通过，覆盖 390/768/1440px。
- `lightspec validate --all --strict --no-interactive`：37/37 通过。
- `git diff --check`：通过。
