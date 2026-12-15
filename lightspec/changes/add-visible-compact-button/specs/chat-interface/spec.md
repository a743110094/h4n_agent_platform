## ADDED Requirements
### Requirement: Visible manual session compaction
The chat interface SHALL provide a visible control to manually compact the current persisted conversation, reusing the existing compaction action and its progress and result feedback.

#### Scenario: Compact an existing idle conversation
- **WHEN** the user opens an existing conversation and no run or compaction is active
- **THEN** the chat interface shows an enabled compaction button
- **AND** activating it starts manual compaction and shows the existing progress and result feedback

#### Scenario: New conversation
- **WHEN** the current conversation has yet to be saved
- **THEN** the chat interface hides the compaction button

#### Scenario: Existing conversation is busy
- **WHEN** the current conversation is loading, a run is active, or compaction is active
- **THEN** the compaction button is disabled
