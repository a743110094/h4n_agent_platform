## ADDED Requirements

### Requirement: Database endpoint grants
The platform SHALL use connector_allowed_urls, keyed by full HTTPS URL, as its sole endpoint allowlist for catalog writes, discovery and new runs.

#### Scenario: SQL revocation
- **WHEN** an operator removes a grant
- **THEN** the next run excludes that endpoint without restart, even if its server record remains.

#### Scenario: No grants available
- **WHEN** the grant table is empty or unreadable
- **THEN** no endpoint is authorized by an environment setting or catalog entry.
