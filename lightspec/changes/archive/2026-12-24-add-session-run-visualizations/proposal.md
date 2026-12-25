# Change: Add selectable visualizations for session runs

## Why

The session observability panel currently lists runs and exposes each run's diagnostics as raw event rows. Operators need to scan event sequences and identify anomalous runs without leaving the conversation.

## What Changes

- Add three switchable run-record views: a flight-recorder event stream, a run-by-event anomaly heatmap, and a full-screen diagnostic workbench.
- Keep the views in the existing session observability experience and reuse the current run/session APIs where possible.
- Return event-type counts for the currently paginated, owner-scoped run rows so the heatmap does not issue one request per run.
- Preserve per-run on-demand event loading and existing ownership boundaries.

## Non-Goals

- No new telemetry event types, database tables, or trace/span instrumentation.
- No separate admin workflow or cross-session analytics.

## Impact

- Affected specs: `session-run-visualizations`.
- Affected code: `web/src/components/SessionObservability.vue`, `web/src/components/RunDiagnostics.vue`, `src/telemetry/run-diagnostics.js`, and focused tests.
- API impact: session observability responses gain per-run event-type counts; existing fields and pagination remain unchanged.
