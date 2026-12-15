## ADDED Requirements

### Requirement: Versioned starter fields
The system SHALL store ordered starterPrompts and knowledgeBaseIds string arrays inside the existing JSONB snapshot and a welcomeWords string, defaulting to [], [], and empty text respectively. Omitted patch fields SHALL remain unchanged.

#### Scenario: Boundary validation
- **WHEN** a client submits 6 prompts or 201 Unicode code points of welcome text
- **THEN** reject the write without creating a version; accept otherwise valid inputs at 5 prompts and 200 code points.

#### Scenario: Legacy snapshot
- **WHEN** a snapshot lacks these fields
- **THEN** return empty defaults without rewriting history.

### Requirement: Configure and display starter fields
The agent editor SHALL allow editing all three fields, including ordered prompts and knowledge base IDs. New empty conversations SHALL display the configured greeting and starter choices without creating messages.

#### Scenario: Select a starter prompt
- **WHEN** a user selects a configured prompt in a new empty conversation
- **THEN** populate the composer without sending.

#### Scenario: Save settings
- **WHEN** the user saves valid settings and reopens the editor
- **THEN** show the saved values, including the prompt order. Knowledge base IDs alone do not grant access.
