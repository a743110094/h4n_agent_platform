## 1. Backend data

- [x] 1.1 Add owner-scoped event-type counts for the runs in each session-observability page, without changing totals or cursor order.
- [x] 1.2 Add focused tests for event counts, empty-event runs, and cross-owner isolation.

## 2. Session run views

- [x] 2.1 Add an accessible switcher between flight-recorder, anomaly-heatmap, and full-screen-workbench views in session observability.
- [x] 2.2 Render event records with type filters, chronological details, and existing per-run pagination/retry behavior.
- [x] 2.3 Render a run-by-event matrix from the page counts; let selecting a run open that run's existing diagnostics.
- [x] 2.4 Add a native full-screen dialog workbench with session KPIs, run selection, run details, event timeline, and an accessible close path.

## 3. Verification

- [x] 3.1 Run focused telemetry/session-observability tests and the web production build.
- [x] 3.2 Validate the LightSpec change strictly.
