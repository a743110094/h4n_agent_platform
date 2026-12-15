# Change: Add a visible manual compaction button

## Why
Manual session compaction is already implemented, but users currently need to discover the `/压缩` slash command. A visible button makes this existing action easy to find.

## What Changes
- Add a “压缩上下文” button to the chat page for an existing session.
- Reuse the existing `compactCurrentSession` action, including its busy state, refreshed history, and success or error banner.
- Disable the button while a run or compaction is active.

## Impact
- Affected specs: chat interface (new requirement)
- Affected code: `web/src/pages/ChatPage.vue`; existing behavior in `web/src/stores/sessions.js` is reused.
