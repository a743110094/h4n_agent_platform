# 视觉修正前后对比合集

本合集覆盖审计台账中的 11 个确认问题。所有图片都使用同一页面、同一角色、同一数据夹具、同一 UI 状态和同一主题采集：左侧为修正前，右侧为修正后。

原始 11 项视觉专项 Chrome 回归：**12 / 12 通过**；PR 复核项：**3 个自动浏览器回归覆盖通过**，没有为其伪造独立历史视觉图证。

> 2026-12-26 follow-up 更正：VH-005 在本文件中只代表初版修复。七页搜索容器、hover 和 muted 背景由 [follow-up 对比合集](../../update-visual-control-coverage/comparison.md) 补齐后才最终关闭。390px 自动验收口径也已由该 follow-up 改为真实 CDP viewport。

可直接左右并排浏览的版本见 [comparison.html](evidence/comparison.html)。

## VH-001 · 登录后作品库与市场在 390px 保持完整操作

**范围：** `/artifacts`、登录后的 `/market` · **级别：** P1 · **视口：** 390×844 · **主题：** 浅色

**验收结果：** 头部形成稳定的两行结构；标题、数量保持单行；follow-up 已用真实 CDP viewport 断言 `innerWidth = 390`、`documentWidth <= 390`；无控件裁切。

| 修正前 | 修正后 |
|---|---|
| ![作品库修正前](evidence/before/VH-001-artifacts.png) | ![作品库修正后](evidence/after/VH-001-artifacts.png) |
| ![市场修正前](evidence/before/VH-001-market.png) | ![市场修正后](evidence/after/VH-001-market.png) |

## VH-002 · 管理台窄屏表格不再逐字符竖排

**范围：** `/admin/users`、`models`、`groups`、`audit` · **级别：** P1 · **视口：** 390×844

**验收结果：** 页面宽度保持 390px；表格位于明确的横向滚动区域；名称、标识符、说明和操作文字不再逐字符堆叠。

| 修正前 | 修正后 |
|---|---|
| ![模型表修正前](evidence/before/VH-002-models.png) | ![模型表修正后](evidence/after/VH-002-models.png) |
| ![分组表修正前](evidence/before/VH-002-groups.png) | ![分组表修正后](evidence/after/VH-002-groups.png) |
| ![账号表修正前](evidence/before/VH-002-users.png) | ![账号表修正后](evidence/after/VH-002-users.png) |
| ![审计表修正前](evidence/before/VH-002-audit.png) | ![审计表修正后](evidence/after/VH-002-audit.png) |

## VH-003 · 管理台菜单页脚操作完整可见

**范围：** `/admin/menu` · **级别：** P2 · **视口：** 390×844

**验收结果：** `.menu-foot` 不再横向溢出；“恢复默认”完整落在视口内，说明文本自然换行。

| 修正前 | 修正后 |
|---|---|
| ![菜单页脚修正前](evidence/before/VH-003-menu.png) | ![菜单页脚修正后](evidence/after/VH-003-menu.png) |

## VH-004 · 空态只保留一个主操作

**范围：** `/artifacts` 空态、`/cron` 空态 · **级别：** P2 · **视口：** 1440×900

**验收结果：** 每个空态的主操作数量由 2 降为 1；功能入口没有减少。

| 修正前 | 修正后 |
|---|---|
| ![作品库空态修正前](evidence/before/VH-004-artifacts-empty.png) | ![作品库空态修正后](evidence/after/VH-004-artifacts-empty.png) |
| ![定时任务空态修正前](evidence/before/VH-004-cron-empty.png) | ![定时任务空态修正后](evidence/after/VH-004-cron-empty.png) |

## VH-005 · 交互控件边界达到 3:1

**范围：** 表单输入框、选择框、文本域 · **级别：** P1 · **视口：** 1440×900

**验收结果：**

- 浅色：`1.27:1 → 3.03:1`
- 深色：`1.32:1 → 4.16:1`
- 普通分隔线继续使用原 `--border`，没有整体加重。

| 修正前 | 修正后 |
|---|---|
| ![浅色弹窗修正前](evidence/before/VH-005-dialog-light.png) | ![浅色弹窗修正后](evidence/after/VH-005-dialog-light.png) |
| ![深色弹窗修正前](evidence/before/VH-005-dialog-dark.png) | ![深色弹窗修正后](evidence/after/VH-005-dialog-dark.png) |

## VH-006 · 连接器白名单 URL 输入使用整行宽度

**范围：** `/admin/connectors` · **级别：** P2 · **视口：** 1440×900

**验收结果：** 输入区占据可用行宽，按钮保持固定列；390px 时转为单列，不再挤窄 URL。

| 修正前 | 修正后 |
|---|---|
| ![连接器白名单修正前](evidence/before/VH-006-connectors.png) | ![连接器白名单修正后](evidence/after/VH-006-connectors.png) |

## VH-007 · MCP 创建表单使用统一右对齐动作区

**范围：** 管理台 MCP 服务器创建表单 · **级别：** P2 · **视口：** 1440×900

**验收结果：** “取消—保存”移动到表单右下，与账号、模型、分组和定时任务表单一致；“启用服务器”保留独立语义区。

| 修正前 | 修正后 |
|---|---|
| ![MCP 表单修正前](evidence/before/VH-007-server-form.png) | ![MCP 表单修正后](evidence/after/VH-007-server-form.png) |

## VH-008 · 分组规则不再形成两块全宽阅读墙

**范围：** `/admin/groups` · **级别：** P2 · **视口：** 1440×900

**验收结果：** 两块同级全宽提示合并为一个受宽度约束的规则区，表格在首屏更早出现；follow-up 恢复了“每人各有 100 万”和“与用量页表格一致”两条关键信息。

| 修正前 | 修正后 |
|---|---|
| ![分组说明修正前](evidence/before/VH-008-groups-guide.png) | ![分组说明修正后](evidence/after/VH-008-groups-guide.png) |

## VH-009 · 智能体资源展开与卡片操作基线一致

**范围：** `/agents`“我的智能体” · **级别：** P2 · **视口：** 1440×900

**验收结果：** `details/summary` 使用站内 AppIcon；同排卡片底部操作基线一致，长内容卡片不再把主操作推到不同高度。

| 修正前 | 修正后 |
|---|---|
| ![智能体卡片修正前](evidence/before/VH-009-agents-mine.png) | ![智能体卡片修正后](evidence/after/VH-009-agents-mine.png) |

## VH-010 · 市场不可用状态使用站内重试控件

**范围：** `/agents` · **级别：** P2 · **视口：** 1440×900

**验收结果：** 重试从浏览器原生按钮改为站内 ghost 控件，错误说明与恢复动作保持同组。

| 修正前 | 修正后 |
|---|---|
| ![智能体错误态修正前](evidence/before/VH-010-agents-error.png) | ![智能体错误态修正后](evidence/after/VH-010-agents-error.png) |

## VH-011 · 作品库空态不再显示 Markdown 标记

**范围：** `/artifacts` 空态 · **级别：** P2 · **视口：** 1440×900

**验收结果：** 可见文本中的 `**成品**` 已变为真实强调元素，不再暴露排版输入残留。

| 修正前 | 修正后 |
|---|---|
| ![作品库文案修正前](evidence/before/VH-011-artifact-copy.png) | ![作品库文案修正后](evidence/after/VH-011-artifact-copy.png) |
