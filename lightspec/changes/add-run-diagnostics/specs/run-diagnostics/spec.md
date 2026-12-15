## ADDED Requirements

### Requirement: Run diagnostics
The platform SHALL persist sanitized run events and expose ordered paginated diagnostics to the run owner and administrators without changing live SSE behavior.

#### Scenario: Owner investigates a run
- **WHEN** the owner opens run details in chat
- **THEN** the view shows the summary and available events, distinguishing absent records from zero usage.

#### Scenario: Administrator investigates a run
- **WHEN** an administrator queries a run ID in the admin page
- **THEN** diagnostics include available trace ID and sanitized platform events.

#### Scenario: Unauthorized lookup
- **WHEN** another non-admin user requests diagnostics
- **THEN** no run data is disclosed.

#### Scenario: Collection failure
- **WHEN** event storage fails
- **THEN** chat execution continues.
