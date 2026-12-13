## ADDED Requirements

### Requirement: Role and history coexist
A bound agent session SHALL supply its configured role and the existing conversation branch together on follow-up turns.

#### Scenario: Points request follow-up
- **WHEN** the user asks for 50 points and replies “生图” to the assistant’s question about purpose in the same session
- **THEN** the model input includes the bound role, original amount, assistant question and current purpose in order without a conflicting generic coding identity

#### Scenario: Fresh session
- **WHEN** the user opens a new session with the same agent
- **THEN** its role remains configured and the earlier points request is absent
