## MODIFIED Requirements

### Requirement: Evidence-based visual harmony audit
The web frontend SHALL audit every in-scope route, page tab, shared overlay, viewport class, theme, and applicable state before changing visual presentation, and SHALL record each finding with reproducible evidence.

#### Scenario: Complete a visual audit
- **WHEN** the visual harmony work starts
- **THEN** authenticated, public, embedded, dialog, and shared-shell surfaces are covered
- **AND** each finding identifies its page, state, viewport, theme, exact location, objective symptom, impact, recommendation, and priority
- **AND** the finding is classified as a defect, consistency drift, hierarchy or density issue, or subjective preference
- **AND** duplicate findings caused by one shared rule are grouped under a shared root cause

#### Scenario: Decide without runtime evidence
- **WHEN** a route, state, role, or theme cannot be opened in a browser
- **THEN** the gap is recorded explicitly as unverified
- **AND** it is not presented as a confirmed visual defect

#### Scenario: Close a visual finding
- **WHEN** a finding is marked fixed
- **THEN** its closure can be traced to an implementation change and matching before-and-after or automated browser evidence
- **AND** tasks that were audited without a code change are recorded separately from implemented changes
- **AND** an automated claim identifies the actual viewport and state that were exercised

### Requirement: Consistent form controls and dialogs
创建和管理表单 SHALL 使用统一的设计令牌、弹窗外壳和控件对齐方式；复选框、单选控件及标签必须作为一个整体可点击和识别。

#### Scenario: Create an agent
- **WHEN** 用户打开“新建智能体应用”弹窗
- **THEN** 弹窗、字段、连接器选择区和底部操作使用与站内其他弹窗一致的样式
- **AND** 用户在深色和浅色主题下都能辨认控件状态
- **AND** 创建失败时弹窗内显示可修正的可见错误
- **AND** 提交期间弹窗不能被关闭或重复提交

#### Scenario: Create a model or group as admin
- **WHEN** 管理员打开模型或分组新建表单
- **THEN** 复选框与其标签在同一行并保持紧凑对齐
- **AND** 控件不会被通用表单列样式拉伸成无边界的大块区域

#### Scenario: Identify a control by its visible boundary
- **WHEN** 交互控件依赖边框与背景区分，或者可见边框位于组合控件的外层容器
- **THEN** 默认态和 hover 边界在浅色与深色主题下、对所支持的最差背景均达到至少 `3:1`
- **AND** focus、错误、禁用和加载状态保持比默认边界更明确的语义
- **AND** 普通分隔线不因该规则被整体加重

### Requirement: Before-and-after visual verification
Each accepted visual batch SHALL be verified against fixed viewport, theme, role, data, and UI-state conditions and SHALL retain concise evidence before it is considered complete.

#### Scenario: Verify a completed batch
- **WHEN** a visual batch is proposed for completion
- **THEN** its affected pages are compared before and after under matching viewport, theme, role, data, and state conditions
- **AND** the result records the fixed findings and any findings deferred or rejected for a product decision
- **AND** relevant build, lint, automated tests, and available browser regressions pass
- **AND** missing browser verification is reported instead of being inferred from source or static DOM checks

#### Scenario: Verify a responsive viewport
- **WHEN** a browser regression claims a specific mobile viewport such as `390px`
- **THEN** the browser CSS viewport reports the claimed width
- **AND** page-level mobile scenarios assert that the document scroll width does not exceed the viewport
- **AND** setting only an application root element's width is not accepted as viewport emulation
