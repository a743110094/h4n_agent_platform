# assistant-tool-trace Specification

## Purpose
Keep repeated code-execution activity compact in chat while preserving its chronological thinking blocks, tool results, failures, and running state for inspection.
## Requirements
### Requirement: Collapsed code-execution traces
The chat message view SHALL collapse a contiguous `codemode` activity trace into one default-collapsed row while preserving every constituent thinking block and tool call in chronological order.

#### Scenario: Collapse repeated code execution
- **WHEN** an assistant message contains two or more `codemode` calls separated only by thinking blocks
- **THEN** the chat view shows one collapsed trace row at the activity's original position
- **AND** the row reports the number of code-execution calls
- **AND** expanding the row shows the original thinking blocks and tool cards in chronological order

#### Scenario: Preserve unrelated content boundaries
- **WHEN** text, a plan, an artifact, GenUI, an ask block, or another tool interrupts the `codemode` activity
- **THEN** the trace ends before that block
- **AND** content outside the trace keeps its existing order and presentation

#### Scenario: Surface execution state
- **WHEN** a trace contains failed or running calls
- **THEN** its collapsed summary distinguishes the failed count and running state
- **AND** expanded failed calls retain the existing error styling and details

#### Scenario: Render without codemode
- **WHEN** an assistant message contains no `codemode` call
- **THEN** its blocks render with the existing layout and dimensions
