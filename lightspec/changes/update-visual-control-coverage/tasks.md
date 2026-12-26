# Tasks

> 本提案和任务清单确认前不写实现代码。批准后按顺序实施；共享样式与回归设施先于页面采用，归档记录最后更正。

## 1. 基线与失败证据
- [x] 1.1 确认分支基于最新 `origin/develop`，并记录 PR #74 合并提交 `d90bce5` 后的 VH-005、真实 viewport、归档声明和证据缺口。
- [x] 1.2 在尚未修改实现代码时采集 H-1、H-2、M-1、L-1、L-2 对应的当前状态证据；能复现历史修正前状态的项目保存同条件基线。
- [x] 1.3 冻结验收矩阵：七个搜索框、GenUI 标签输入、原生 input/select/textarea；浅深主题；默认、hover、focus、错误、禁用；390/768/1440px。

## 2. 共享控件边界
- [x] 2.1 调整浅色 `--control-border`，新增浅深色 `--control-border-hover`；记录对 `--background`、`--muted`、`--secondary` 的计算结果。
- [x] 2.2 更新共享基础规则，使原生控件默认态与 hover 均达到 `3:1`，并继续让 focus、`aria-invalid` 和 disabled 拥有更高语义优先级。
- [x] 2.3 为七个页面的搜索容器和 GenUI 标签输入容器采用统一组合边界规则，覆盖默认、hover 和 `focus-within`。
- [x] 2.4 增加真实页面回归，逐页验证作品库、市场、管理台、连接器、记忆、定时任务和技能页的搜索框边界；不得只用通用 HTML 样例代替。
- [x] 2.5 增加 GenUI 标签容器以及原生 input/select/textarea 的默认、hover、muted 背景、focus、错误和禁用组合回归。

## 3. 真实视口与响应式回归
- [x] 3.1 将 `test/web-ui-regression.test.js` 的 viewport 设置迁移到 CDP，抽取或复用现有 Chrome/CDP 辅助，并保持资源清理与失败诊断完整。
- [x] 3.2 所有 390px 场景断言真实 `innerWidth`；页面级场景同时断言 `documentElement.scrollWidth <= innerWidth`。
- [x] 3.3 移除以 `#app.style.width` 冒充浏览器视口的做法；真实应用外壳场景不得只挂载单页组件。
- [x] 3.4 复跑 VH-001、VH-002、VH-003、审计详情换行及连接器窄屏表单，确认 390px 媒体查询、页面级溢出和横向滚动区域均真实生效。
- [x] 3.5 在 768px 与 1440px 复核控件边界改动没有造成工具栏、卡片、表格或弹窗回归。

## 4. 内容、证据与归档更正
- [x] 4.1 恢复 VH-008 被压缩时删除的两条关键分组规则说明，保持文案简洁但信息范围不缩减。
- [x] 4.2 为 GenUI 无效字段、`cron=false` 禁用主操作、390px 审计详情换行补前后对比；无法复现历史状态的项目更新为准确的自动回归表述。
- [x] 4.3 在本 follow-up 的 `comparison.md` 和 `evidence/comparison.html` 中加入 H-1、H-2、M-1、L-1、L-2 的修正前后或证据缺口说明。
- [x] 4.4 更正上一轮 `tasks.md`，把已审计无改动与已实施分别标记，并删除或改写没有对应实现的“已调整”声明。
- [x] 4.5 更正上一轮 `audit.md` 和对比说明：VH-005 由本 follow-up 关闭，390px 自动验收以真实 CSS viewport 为准，VH-008 以恢复后的信息范围验收。

## 5. 验证与交付
- [x] 5.1 运行 `npm run check` 与 `npm run web:build`，记录通过、失败和条件跳过数量。
- [x] 5.2 使用项目 Chromium 运行完整 `test/web-ui-regression.test.js` 和 `web/test/card-grid-layout.test.js`，确认所有声明视口与 `innerWidth` 一致。
- [x] 5.3 重新采集修正前后合集，核对页面、角色、数据夹具、主题、状态、viewport 与测量条件一致。
- [x] 5.4 运行 `lightspec validate update-visual-control-coverage --strict --no-interactive`、全量 LightSpec 校验和 `git diff --check`。
- [x] 5.5 审核差异只包含本提案范围，提交修复 PR 到 `develop`，附上前后合集、归档更正和完整验证结果。[PR #77](https://github.com/a743110094/h4n_agent_platform/pull/77)
