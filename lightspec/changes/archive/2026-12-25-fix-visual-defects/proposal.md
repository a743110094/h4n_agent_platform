# Change: Fix visual and UI defects from the 2026-12-26 audit

## Why
The visual audit found eight remaining defects that block or materially degrade common workflows: the authenticated shell is unusable on mobile, administrator toolbars overlap, generic flex utilities create large blank regions, two creation forms render controls with broken alignment, the new-agent dialog falls back to browser-native styling, and three lower-severity screens have weak hierarchy or redundant content. The audit also identified one tool-trace issue that has already been fixed on `origin/develop` by PR #68.

## What Changes
- Make the authenticated application shell usable at mobile widths by turning the navigation sidebar into an off-canvas drawer and preserving a full-width content area.
- Rework the admin usage header so navigation, summary, search, dimension, and time-range controls do not overlap or clip at common desktop widths.
- Scope the generic hint flex rule to the form footer so admin usage and menu notes keep their natural height.
- Restyle the new-agent dialog with the existing design-token and dialog patterns, including its MCP selection fieldset and action buttons.
- Correct switch/checkbox alignment in admin model and group creation forms.
- Rebalance the artifact type selector so six types do not create a single orphan tile.
- Remove duplicated guidance on the cron empty state.
- Simplify the session observability summary so key metrics are scannable and technical fields are lower priority.
- Confirm that the existing backend contracts provide all data used by the observability and admin views. No API or database schema change is expected; if a backend data gap is found, it must be added to this change before implementation is considered complete.
- Keep the already-merged collapsed `codemode` trace behavior as a regression requirement; it is not part of the remaining implementation scope.

## Impact
- Affected specs: `web-ui-quality` (new capability); existing `assistant-tool-trace` and `session-run-visualizations` behavior must continue to hold.
- Affected frontend code: `web/src/App.vue`, `web/src/modules/sessions/components/AppSidebar.vue`, `web/src/pages/AdminPage.vue`, `web/src/components/CreateAgentDialog.vue`, `web/src/components/McpBindings.vue`, `web/src/modules/artifacts/components/ArtifactWizard.vue`, `web/src/pages/CronPage.vue`, `web/src/components/SessionObservability.vue`.
- Affected backend code: none expected. Backend participation is required for contract review and regression of admin usage, session observability, and run diagnostics APIs.
- Verification: desktop 1440×900, tablet 768×900, mobile 390×844, dark/light themes, and the existing test/build checks.
