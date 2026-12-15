## ADDED Requirements
### Requirement: Session-wide observation
The platform SHALL expose owner-scoped session totals and a paginated chronological list of recorded runs with on-demand diagnostics, without requiring message-level run IDs.

#### Scenario: Revisit a session
- **WHEN** a user opens observability after three recorded runs and refreshes
- **THEN** the session entry shows three runs and each expands independently.

#### Scenario: Incomplete usage
- **WHEN** only two runs have ledger rows
- **THEN** totals use only the ledger and coverage shows two of three regardless of pagination.

#### Scenario: Session isolation
- **WHEN** the user switches sessions or another user uses the same session key
- **THEN** unrelated runs are never included.
