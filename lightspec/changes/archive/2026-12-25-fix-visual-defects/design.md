# Design: Fix visual and UI defects

## Scope and responsibility split

The eight remaining findings are frontend presentation defects. No endpoint, persistence, or schema change is expected.

### Frontend workstream

1. **Application shell**
   - Add a mobile breakpoint for the authenticated shell.
   - Hide the sidebar off-canvas by default below the breakpoint and expose it through a visible menu control.
   - Keep the main region at full viewport width and lock background scrolling while the drawer is open.

2. **Admin layout**
   - Split the admin header into two rows at widths where the current one-row layout no longer fits.
   - Keep the navigation independently scrollable only as a fallback; filters and actions must remain visible and readable.
   - Remove the generic `.hint { flex: 1 }` side effect and scope growth to button-row hints only.

3. **Forms and dialogs**
   - Reuse the existing modal shell and form tokens for the new-agent dialog.
   - Increase selector specificity for switches so `.create label` cannot override their inline layout.
   - Keep all changed controls usable with keyboard and touch.

4. **Secondary screens**
   - Use a balanced grid for the six artifact types.
   - Remove duplicate cron guidance.
   - Reorganize session observability into primary KPI cards plus lower-priority technical details and a clear empty state.

### Backend workstream

- Verify `/v1/admin/usage`, `/v1/sessions/:key/observability`, and run-diagnostics responses already include every field displayed after the information-hierarchy changes.
- Run focused API regression tests around the affected response shapes.
- Do not add compatibility aliases or duplicated endpoints unless a real contract gap is reproduced.

## Verification strategy

- Add or extend focused frontend tests for responsive shell state, dialog markup, switch layout assumptions, mobile focus behavior, narrow chat chrome, admin breakpoints, and trace grouping regressions.
- Browser fixtures must wait on observable DOM/state conditions rather than fixed delays, disable HMR, use isolated cache directories, and bind a unique strict port so parallel Chrome regressions cannot race.
- Body scroll ownership must be explicit: a component may restore overflow only when it acquired the lock.
- Run `npm run lint`, the relevant Node test suite, and a production web build.
- Set `CHROME_BIN` in CI so browser-backed regressions do not silently skip.
- Capture a viewport/theme matrix:
  - 390×844: chat, agents, artifacts, connectors, memory, cron, skills.
  - 768×900: authenticated drawer shell, chat actions/model selection, and admin usage.
  - 1009px: fixed sidebar with compact container-query chat header.
  - 1440×900: admin usage, menu, model/group creation, new-agent dialog, session observability.
- Confirm the pre-existing collapsed `codemode` trace behavior remains intact after any chat-adjacent changes.

## Risks and mitigations

- A global sidebar change can affect every authenticated page. Verify each route has a visible way to open the drawer and that navigation closes it.
- Changing the generic `.hint` rule can affect creation forms. Scope the fix conservatively and visually check all admin create/edit forms.
- Header wrapping can make the admin page taller. Preserve a compact two-row hierarchy and test at 1280, 1366, and 1440 widths.
- Observability simplification must not hide failure information. Keep failed runs and error states visible in the primary summary.
