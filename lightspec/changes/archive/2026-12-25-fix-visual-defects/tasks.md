## 1. Coordination and contract baseline
- [x] 1.1 Confirm the affected admin usage, session observability, and run-diagnostics API response shapes with the backend owner; document any actual contract gap before changing backend code.
- [x] 1.2 Confirm `assistant-tool-trace` remains covered by the existing collapsed `codemode` tests and is excluded from remaining implementation except for regression verification.

## 2. Frontend implementation
- [x] 2.1 Add the responsive authenticated shell and off-canvas sidebar behavior, including a visible drawer trigger and close-on-navigation behavior.
- [x] 2.2 Reflow the admin usage header into a non-overlapping two-row layout and verify the navigation fallback.
- [x] 2.3 Scope the `.hint` flex behavior so admin usage and menu notes no longer stretch into blank regions.
- [x] 2.4 Restyle the new-agent dialog and MCP binding block with the shared design tokens and dialog shell.
- [x] 2.5 Fix switch/checkbox alignment in admin model and group creation forms.
- [x] 2.6 Balance the artifact-type selector to eliminate the 5+1 orphan layout.
- [x] 2.7 Remove duplicate guidance from the cron empty state.
- [x] 2.8 Reorganize session observability into scannable primary metrics, secondary technical fields, and a clear empty state.

## 3. Backend coordination
- [x] 3.1 Add or update focused API regression tests only if the contract review finds a real data-shape gap.
- [x] 3.2 Run the backend tests covering admin usage, session observability, and run diagnostics against the coordinated frontend.

## 4. Verification and release readiness
- [x] 4.1 Run `npm run lint`, the relevant Node tests, and `npm run web:build`.
- [x] 4.2 Verify 390×844 shell routes, 768×900 shell/admin pages, and 1440×900 admin usage/menu/form/dialog/observability states in both themes.
- [x] 4.3 Recheck the original audit evidence and update the audit README with fixed/resolved status before PR.

## 5. PR review follow-up
- [x] 5.1 Add modal semantics, focus trap, focus restoration, background scroll lock, and hidden-drawer focus isolation for the mobile sidebar.
- [x] 5.2 Reflow the 390px chat header so every session action remains reachable without clipping.
- [x] 5.3 Keep agent-creation failures inside the dialog and prevent closing or editing while a submission is running.
- [x] 5.4 Raise the admin wrapping breakpoint and verify 1601px/1721px layouts.
- [x] 5.5 Return an exact session `latestRun`, clarify event-filter scope, and complete keyboard semantics in observability.
- [x] 5.6 Make the sidebar usable in short viewports and respect mobile safe-area insets.
- [x] 5.7 Add repeatable Chrome regressions and configure CI to set `CHROME_BIN`.
- [x] 5.8 Add local MCP catalog retry handling.

## 6. Second PR review follow-up
- [x] 6.1 Move the authenticated drawer breakpoint to 1008px and use a container query for the chat header so 761–1008px never clips actions.
- [x] 6.2 Keep the model selector reachable at 390px and 768px, with tests that actually change the selected model.
- [x] 6.3 Route the sidebar X through the app shell so closing always restores focus and body scrolling.
- [x] 6.4 Replace over-broad test/documentation claims with App-level drawer, dialog success/cancel/duplicate-submit, heatmap keyboard, filter-copy, and MCP retry recovery assertions.
- [x] 6.5 Add complete grid/row/rowheader/gridcell semantics to the heatmap matrix.
- [ ] 6.6 Evaluate a `[username, sessionKey, startedAt]` index with real PostgreSQL data before changing production schema.

## 7. Third PR review follow-up
- [x] 7.1 Track observability body-overflow ownership so route-switch restoration is never overwritten during component unmount.
- [x] 7.2 Add roving tabindex, arrow-key, Home/End, focus movement, and selected-state synchronization to the heatmap grid.
- [x] 7.3 Replace fixed browser-test waits with condition polling; disable HMR, isolate Vite cache directories, and allocate a unique strict port across all Chrome fixtures.
- [x] 7.4 Surface Chrome URL, stderr, stdout, and body markers when a browser fixture fails.
- [x] 7.5 Correct test-block counts, source-regex evidence scope, screenshot claims, and PR backend-change metadata.
