## ADDED Requirements

### Requirement: Evidence-based visual harmony audit
The web frontend SHALL audit every in-scope route, page tab, shared overlay, viewport class, theme, and applicable state before changing visual presentation, and SHALL record each finding with reproducible evidence.

#### Scenario: Complete a visual audit
- **WHEN** the visual harmony work starts
- **THEN** authenticated, public, embedded, dialog, and shared-shell surfaces are covered
- **AND** each finding identifies its page, state, viewport, theme, exact location, objective symptom, impact, recommendation, and priority
- **AND** the finding is classified as a defect, consistency drift, hierarchy or density issue, or subjective preference
- **AND** duplicate findings caused by one shared rule are grouped under a shared root cause

#### Scenario: Decide without runtime evidence
- **WHEN** a route, state, role, or theme cannot be opened in a browser
- **THEN** the gap is recorded explicitly as unverified
- **AND** it is not presented as a confirmed visual defect

### Requirement: Shared visual vocabulary before page exceptions
The web frontend SHALL resolve confirmed repeated visual drifts through shared design tokens or shared control rules before applying page-specific exceptions.

#### Scenario: Repeat the same visual drift across pages
- **WHEN** two or more pages use the same semantic element with conflicting spacing, sizing, color, state, radius, or hierarchy
- **THEN** the approved shared rule is corrected once and every affected use is reviewed
- **AND** the fix preserves intentional product-specific exceptions
- **AND** a page-local override is added only when the difference has a documented semantic reason

#### Scenario: Preserve the visual baseline
- **WHEN** visual harmony work changes a page
- **THEN** it keeps the existing neutral surfaces, single brand accent, typography hierarchy, and density unless a confirmed finding requires a bounded adjustment
- **AND** it does not become a rebrand, theme replacement, or wholesale information-architecture change

### Requirement: Ordered frontend delivery batches
Visual harmony changes SHALL be delivered in reviewable frontend batches ordered by shared impact, with explicit page ownership and dependencies.

#### Scenario: Deliver the full page inventory
- **WHEN** all approved visual batches are complete
- **THEN** the authenticated shell and chat, core task pages, personal and operations pages, all admin tabs, shared dialogs and forms, login, public share, visitor market, and embedded chat are covered
- **AND** each changed page can be traced to an approved finding and one delivery batch
- **AND** repeated findings are fixed before page-local exceptions

#### Scenario: Coordinate shared files
- **WHEN** multiple visual batches touch global styles, the application shell, or the admin page
- **THEN** shared files have one active writer at a time
- **AND** the two admin batches are applied serially
- **AND** a later need to change shared presentation returns to the shared batch and includes regression of prior consumers

### Requirement: Bounded and behavior-preserving visual changes
Visual harmony changes MUST preserve existing navigation, permissions, persistence, media, keyboard operation, focus, scrolling, and data semantics.

#### Scenario: Reflow a dense or responsive surface
- **WHEN** a toolbar, card, table, form, dialog, or panel is visually reflowed
- **THEN** every existing operation remains reachable at supported viewports
- **AND** labels, errors, warnings, selected state, disabled state, and dangerous actions remain distinguishable
- **AND** no content is hidden, removed, or duplicated merely to make the layout simpler
- **AND** no endpoint, schema, permission rule, or business workflow changes

#### Scenario: Apply shared styling to interactive controls
- **WHEN** a shared button, input, tag, card, dialog, or state treatment is changed
- **THEN** hover, focus, selected, disabled, loading, and error states remain perceivable in both themes
- **AND** touch targets, keyboard order, focus restoration, and scroll-lock ownership are not regressed

### Requirement: Before-and-after visual verification
Each accepted visual batch SHALL be verified against fixed viewport, theme, role, data, and UI-state conditions and SHALL retain concise evidence before it is considered complete.

#### Scenario: Verify a completed batch
- **WHEN** a visual batch is proposed for completion
- **THEN** its affected pages are compared before and after under matching viewport, theme, role, data, and state conditions
- **AND** the result records the fixed findings and any findings deferred or rejected for a product decision
- **AND** relevant build, lint, automated tests, and available browser regressions pass
- **AND** missing browser verification is reported instead of being inferred from source or static DOM checks
