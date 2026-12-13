## ADDED Requirements
### Requirement: Compact session metrics
The view SHALL separate message and token statistics and attach each expanded run to its own header.

#### Scenario: Metrics available
- **WHEN** a user views the session
- **THEN** distinct message counts, inclusive token total, cost, context utilization and weighted cache-hit percentage appear with explicit accounting semantics.

#### Scenario: Unknown metric
- **WHEN** a source or model price is unavailable
- **THEN** show the metric as unavailable rather than zero.
