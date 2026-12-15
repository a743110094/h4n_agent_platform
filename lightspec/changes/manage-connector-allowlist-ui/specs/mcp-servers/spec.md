## ADDED Requirements

### Requirement: Existing MCP servers in Connectors
The Connectors page SHALL use the existing MCP catalog rather than demo records and replace the separate MCP management entry without granting additional privileges.

#### Scenario: Existing agent binding
- **WHEN** the application upgrades
- **THEN** the same server UUID remains bound and visibility, ownership, enabled state, credential masking and endpoint grant checks are preserved.

### Requirement: Allowlist on Connectors page
The Connectors page SHALL let administrators list, add and revoke individual connector_allowed_urls records without SQL. All corresponding endpoints SHALL enforce the administrator role server-side.

#### Scenario: Grant an endpoint
- **WHEN** an administrator submits a valid complete HTTPS endpoint
- **THEN** it appears in the grant list exactly once, and an invalid endpoint is rejected without changing grants.

#### Scenario: Revoke a grant
- **WHEN** the administrator confirms removal
- **THEN** the grant disappears and the next run excludes that endpoint without deleting the server configuration.

#### Scenario: Unauthorized management
- **WHEN** an ordinary user directly requests a management endpoint
- **THEN** access is denied and no grants are changed.
