## 1. Frontend fixes

- [x] 1.1 Normalize heatmap cell shading against the largest count on the current page; keep zero cells neutral.
- [x] 1.2 Tint only the status cell of a failed run; mark error-type cells with the destructive color.
- [x] 1.3 Add session KPIs (runs, ledger coverage, token totals, cost) to the workbench header area.
- [x] 1.4 Render event and run timestamps in local time, keeping the raw value as a tooltip.
- [x] 1.5 Make the workbench dialog fill the viewport instead of the UA-capped size.

## 2. Verification

- [x] 2.1 Add a database-free test for per-run event counts on the session page, covering empty runs and other-owner runs.
- [x] 2.2 Run the focused backend tests, the web production build, lint and the isolation check.
- [x] 2.3 Drive the three views in a browser (recorder, heatmap, workbench) and check the rendered result.
- [x] 2.4 Validate the LightSpec change strictly.
