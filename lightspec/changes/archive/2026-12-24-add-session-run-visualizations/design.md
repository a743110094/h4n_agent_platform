## Context

`SessionObservability.vue` already loads owner-scoped, chronologically paginated run rows and aggregate session metrics. `RunDiagnostics.vue` loads one run's details in event pages of at most 100. `diagnostics.session()` currently returns no per-run event aggregates, so building the heatmap by loading every run's diagnostics would produce N+1 requests and unnecessary event reads.

## Goals / Non-Goals

- Goals: provide three selectable visual styles over the session's recorded runs; preserve existing API ownership checks, pagination, and on-demand detail loading; keep new backend work bounded to the currently requested run page.
- Non-goals: event/span schema changes, live streaming, cross-session queries, or new dependencies.

## Decisions

- Keep the recorder and heatmap inside `SessionObservability.vue`. Open the workbench as a native full-screen `<dialog>` from that session, with an explicit close control; no route or new top-level page is required. Native dialog behavior supplies modal semantics and focus handling.
- Add one grouped event-count query scoped by `username` and the run IDs returned in the current page. Return a per-run map keyed by `runId`, with known event type counts and zeros for runs without events. Do not alter summary totals or cursor ordering.
- Reuse `RunDiagnostics.vue` for selected-run details. Extend its view mode only if needed to let the recorder and workbench present their event detail without duplicate API requests.
- Use native buttons, `aria-pressed`/tab semantics, CSS, and existing project theme variables. Avoid third-party charting packages; these views are compact event visualizations, not general analytics charts.
- The flight recorder filters the events already loaded for an expanded run and keeps explicit load-more/retry controls. The heatmap uses page-level aggregate counts, not inferred event timing. The workbench shows session metrics, the run list, and selected-run details.

## Risks / Trade-offs

- Event counts describe only runs on the currently loaded run page; label the matrix accordingly and keep session-level coverage separate.
- Existing run pagination is chronological and each run event stream is separately paginated. Large histories remain demand-loaded rather than eagerly fetching every event.
- Event types are sanitized and bounded by the existing telemetry allowlist; the UI must tolerate unknown/future types without breaking.

## Migration Plan

No data migration. Additive API field only; existing consumers continue using the current fields. Deploy frontend and backend together.

## Open Questions

None. The three styles are the explicitly requested scope; the existing chat-session surface is the platform target.
