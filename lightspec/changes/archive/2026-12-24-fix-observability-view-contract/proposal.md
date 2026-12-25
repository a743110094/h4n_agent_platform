# 修复运行记录视图的契约回归

## Why

PR #51 的 CI 挂了两个用例，根因都在新增的三视图实现：

- `test/session-observability-ui.test.js`：轮次标签从 `第 N 轮` 改成了 `#N`，老 UI 用例按 `第 3 轮` 找按钮，找不到就抛错。
- `test/agent-starter-ui.test.js`：会话观测接口在没有 `runs` 字段时（`{items:[]}` 形状），`rows` 被赋成 `undefined`，全屏工作台在 `summary` 判断之外读 `rows.length`，渲染抛错把整个应用打挂，Agents 页的断言随之失败。

## What Changes

- 轮次标签统一回到 `第 N 轮`（飞行记录仪按钮、热力矩阵行、工作台运行列表）。
- `load()` 对 `page.runs` 兜底为空数组，运行记录缺失时各视图正常渲染空态而不是抛错。

## Non-Goals

- 不改后端接口返回形状，也不改运行记录的归属隔离逻辑。
- 不动其它视图文案与布局。
