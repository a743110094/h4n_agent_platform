## 1. Workbench accessibility

- [x] 1.1 Declare `role="dialog"` and `aria-modal="true"` on the workbench dialog.
- [x] 1.2 Move initial focus to the workbench title on open.
- [x] 1.3 Return focus to the element that opened the workbench when it closes.
- [x] 1.4 Lock page scrolling while the workbench is open and restore it on close or unmount.

## 2. Heatmap and event filtering

- [x] 2.1 Align the heatmap wording with the actual normalization scope (largest count among loaded runs).
- [x] 2.2 Cache filtered events per event array so the template stops filtering twice.

## 3. Verification

- [x] 3.1 Run the focused backend tests, the web production build, lint and the isolation check.
- [x] 3.2 Drive the workbench in a browser: initial focus, scroll lock, ESC close, focus return.
- [x] 3.3 Validate the LightSpec change strictly.
