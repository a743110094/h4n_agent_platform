# Change: 补齐视觉控件边界与真实视口验收

## Why

PR #74 合入后，独立评审确认上一轮视觉修复仍有两项 High 级缺口，以及测试与交付证据的准确性问题：

- VH-005 只覆盖了原生 `input/select/textarea` 的边界；作品库、市场、管理台、连接器、记忆、定时任务和技能页的搜索框，可见边界位于包裹容器上，仍使用 `--border`，浅色约 `1.27:1`、深色约 `1.32:1`。
- 控件 hover 被全局规则排除，且浅色 `--control-border` 对 `--muted` 背景只有 `2.91:1`，未达到 VH-005 声明的“交互控件在浅深主题下至少 3:1”。
- 多组宣称 390px 的视觉回归只把 `#app` 设为 390px，实际浏览器 CSS viewport 是 500px；因此媒体查询、页面级横向溢出和固定定位风险没有被真实验证。
- 归档任务把“已审计、无需改动”写成“已调整”，VH-005 也在搜索容器和 hover 尚未覆盖时被关闭；三项复核修复只有测试名称，缺少对应的前后对比证据。
- VH-008 在压缩分组说明时删除了两条用户决策信息，却仍使用“信息范围不变”的验收表述。

本变更重新打开 VH-005，补齐控件边界与真实视口验收，并更正交付证据，不改接口、权限、数据模型或业务流程。

## What Changes

- 调整共享控件边界令牌，使默认态在浅色、深色主题下对 `--background`、`--muted`、`--secondary` 的最差背景均达到至少 `3:1`，并新增不低于该门槛的 hover 边界。
- 建立可复用的“组合控件可见边界”规则，覆盖边框位于容器、内部输入框无边框的控件；首批明确覆盖七个真实页面的搜索框和 GenUI 标签输入容器。
- 保留 focus、错误、禁用等语义态优先于默认与 hover 边界，避免上一轮已修复的 GenUI 错误态回退。
- 将视觉浏览器回归改为 CDP CSS viewport 模拟；所有声明 390px 的场景必须断言 `innerWidth === 390`，移动端页面场景同时断言 `documentElement.scrollWidth <= innerWidth`。
- 为 VH-001、VH-002、VH-003、审计展开详情等窄屏场景补充真实视口验证，不再用 390px 根节点替代浏览器视口。
- 恢复 VH-008 被删除的两条关键规则说明，或在证据中明确降级文案范围；默认采用恢复等价信息的修复目标。
- 为 GenUI 无效字段、`cron=false` 禁用主操作、390px 审计详情换行补前后证据；无法取得可靠“修正前”图片时，改为准确的自动回归表述，不再暗示已有视觉证据。
- 更正归档任务和关闭表，区分“已审计、无改动”与“已实施”，并为 VH-005 新增 follow-up 关闭记录。
- 输出本 follow-up 的同视口、同主题、同状态的修正前后合集，并完成 LightSpec、构建和真实浏览器验收。

## Impact

- Affected specs: `web-ui-quality`
- Affected frontend styles: `web/src/assets/base.css`、`web/src/assets/tokens.css`
- Affected pages and shared controls:
  - `web/src/pages/ArtifactsPage.vue`
  - `web/src/pages/MarketPage.vue`
  - `web/src/pages/AdminPage.vue`
  - `web/src/pages/ConnectorsPage.vue`
  - `web/src/pages/MemoryPage.vue`
  - `web/src/pages/CronPage.vue`
  - `web/src/pages/SkillsPage.vue`
  - `web/src/modules/genui/genui.css`
- Affected tests: `test/web-ui-regression.test.js`，以及按需抽取并由 `web/test/card-grid-layout.test.js` 复用的 Chrome/CDP 测试辅助。
- Documentation and evidence: `lightspec/changes/update-visual-control-coverage/` 与上一轮归档的 `audit.md`、`tasks.md`、`comparison.md`、`evidence/comparison.html`。
- Backend code: 无预期变更。
- Verification: `390×844`、`768×900`、`1440×900`，浅色与深色，默认、hover、focus、错误、禁用状态；`npm run check`、`npm run web:build`、真实 Chromium 回归、LightSpec strict validation 和 `git diff --check`。

## Out of Scope

- 不重新设计页面、品牌色、字体、圆角或信息架构。
- 不加重普通 `--border` 分隔线，也不让所有卡片变成高对比边框。
- 不为通过 3:1 门槛修改 390px 布局、业务文案、接口、权限或数据行为；VH-008 只恢复被误删的关键规则。
- 不使用管理员权限绕过分支保护，不把未执行的真实浏览器检查写成通过。
