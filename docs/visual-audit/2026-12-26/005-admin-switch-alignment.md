# 005 管理员新建模型/分组的复选框错排

**严重性：** 中  
**类型：** 表单布局 / CSS 选择器优先级  
**影响页面：** `/admin/models` 新建模型、`/admin/groups` 新建分组  
**审查视口：** `1440 × 900`  
**结论：** 开关项被错误地排成宽大的居中列，复选框和文字分离，用户很难确认点击区域。
**修复状态：** 已修复（2026-12-26）

## 修复结果

- 增加 `.create label.switch` 高优先级规则，覆盖通用 `.create label` 的纵向列布局。
- 模型、分组新建表单中的复选框与标签恢复同一行紧凑对齐。
- 窄屏继续由 `.create-row.switches` 自动换行，不产生重叠。

复测：三个模型开关高度均为 `20px`，复选框与标签垂直中心一致；分组默认开关同样为横排。

## 复现步骤

1. 打开 `/admin/models`，点击“添加模型”。
2. 观察“支持读图 / 思维链模型 / 启用”三项。
3. 打开 `/admin/groups`，点击“新建分组”。
4. 观察“设为默认分组”复选框。

## 实际结果

- 模型表单中三个开关各占约 `442px` 宽。
- 复选框居中，文字位于下一行，形成三段没有边界的“开关列”。
- 分组表单中默认分组复选框居中，标签位于下方，和普通字段标签不对齐。

实测样式：

```text
.create-row.switches .switch {
  flex-direction: column;
  flex: 1 1 0%;
  align-items: center;
}
```

## 期望结果

开关项应排成同一行的轻量控件：

```text
[✓] 支持读图   [ ] 思维链模型   [✓] 启用
```

复选框紧邻标签，点击区域紧凑，和其他表单字段保持统一对齐。

## 原因分析

- `web/src/pages/AdminPage.vue:2347` 的 `.create label` 选择器优先级高于 `.switch`。
- `.create label` 设置了 `flex-direction: column` 和 `flex: 1`，覆盖了 `.switch` 想要的横向布局。
- 结果 `.switch` 的基础样式无法生效。

## 修复建议

提高开关选择器优先级并限制宽度：

```css
.create label.switch {
  flex: 0 0 auto;
  min-width: 0;
  flex-direction: row;
  align-items: center;
}
```

同时保留 `.create-row.switches { flex-wrap: wrap; }`，窄屏时按行换行而不是挤压。

## 验收标准

- 复选框和文字同排显示。
- 三项开关在桌面端不被拉伸成等宽大列。
- 390px 下开关可以自然换行且不重叠。

## 证据

![005-admin-model-switch-alignment](./screenshots/005-admin-model-switch-alignment.png)
![005-admin-group-switch-alignment](./screenshots/005-admin-group-switch-alignment.png)

### 修复后

![005-fixed-admin-model-switch](./screenshots/fixed-005-admin-model-switch-1440-dark.png)
![005-fixed-admin-group-switch](./screenshots/fixed-005-admin-group-switch-1440-dark.png)
