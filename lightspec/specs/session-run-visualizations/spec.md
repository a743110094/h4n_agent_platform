# session-run-visualizations Specification

## Purpose
会话观测的运行记录要能被"看"：用飞行记录仪查某一轮的事件流水、用热力矩阵扫出哪一轮异常、用全屏工作台深挖单轮诊断，并保证这些视图只覆盖当前用户当前会话的数据。
## Requirements
### Requirement: Selectable visualizations for session runs

The session observability view SHALL provide switchable flight-recorder, anomaly-heatmap, and full-screen diagnostic-workbench presentations of the current session's recorded runs, while preserving owner-scoped session data and on-demand run diagnostics.

#### Scenario: Switch visualization style
- **WHEN** a user opens session observability and selects one of the three visualization styles
- **THEN** the selected style is visibly and accessibly indicated and presents runs from the current session without changing the session identity or ownership scope
- **AND** selecting another style does not duplicate or discard already loaded run records

#### Scenario: Inspect events in flight-recorder view
- **WHEN** a user expands a run in the flight-recorder view
- **THEN** its events are shown chronologically with event time, type, source, and available structured details
- **AND** event times are rendered in the viewer's local timezone rather than as raw ISO strings
- **AND** event type filters affect only displayed events, while load-more and retry preserve the existing event pagination behavior

#### Scenario: Scan event anomalies
- **WHEN** the heatmap view is selected
- **THEN** each loaded run of the current session is represented against event types with counts from that run's recorded events
- **AND** cell shading is normalized against the largest count among the loaded runs, so a deeper cell always means more events than a lighter one within the same screen
- **AND** runs with no events show zero counts, failed runs are distinguishable from their status alone, and error-type cells are visually distinct
- **AND** selecting a run opens its diagnostics
- **AND** counts are limited to the loaded runs and do not imply full-session event coverage

#### Scenario: Use the diagnostic workbench
- **WHEN** the workbench view is selected
- **THEN** a responsive full-screen modal workbench opens with session metrics, run selection, and the selected run's diagnostics and event timeline
- **AND** the workbench fills the viewport instead of leaving a browser-default gap around it
- **AND** the workbench is exposed as a modal dialog to assistive technology, takes focus on open, locks background scrolling, and returns focus to the element that opened it when it closes
- **AND** the user can close the workbench and return to the same session view
- **AND** selecting a run does not request diagnostics for unrelated runs

#### Scenario: Render without recorded runs
- **WHEN** the session observability payload carries no run records
- **THEN** every view renders its empty state instead of failing to render
- **AND** the surrounding page keeps working

#### Scenario: Preserve session isolation
- **WHEN** different users have the same session key or a user switches to another session
- **THEN** run lists, event counts, and diagnostics remain scoped to the authenticated user's current session and selected run

