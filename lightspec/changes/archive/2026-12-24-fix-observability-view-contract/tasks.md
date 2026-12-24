## 1. Round labels

- [x] 1.1 Restore `第 N 轮` labels in the flight-recorder toggle, heatmap row header and workbench run list.

## 2. Missing run payload

- [x] 2.1 Default `rows` to an empty array when the session observability payload carries no `runs`.

## 3. Verification

- [x] 3.1 Run the browser UI tests (`test/session-observability-ui.test.js`, `test/agent-starter-ui.test.js`) with `CHROME_BIN` set.
- [x] 3.2 Run the full server test suite, the web production build, lint and the isolation check.
- [x] 3.3 Validate the LightSpec change strictly.
