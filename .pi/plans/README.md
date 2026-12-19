# Design and implementation plans

Store substantial design and implementation plans here as
`.pi/plans/<date-or-issue>-<topic>.md` (historical plans keep their original
filenames). A plan records intended future behavior and the reasoning needed to
implement it; it does not prove that the behavior exists.

## Artifact boundaries

- **GitHub Issues and PRs:** actionable work, live status, dependencies,
  decisions, approvals, blockers, and closeout evidence.
- **`docs/FUTURE_FEATURES.md`:** researched ideas and deferred research items
  that are not committed work.
- **`.pi/plans/`:** reviewable designs and execution guidance tied to a GitHub
  Issue or PR.
- **`README.md` and user docs:** current shipped capabilities and limitations.
- **`docs/ARCHITECTURE.md` and `SPEC.md`:** current implemented architecture and
  subsystem contracts.

GitHub Issues and PRs are authoritative for whether work is ready, approved,
blocked, or closed. A plan may snapshot sequencing for readability, but it must
link the Issue or PR that owns live state. Plans cannot override `AGENTS.md`
invariants. Resolve conflicts through a recorded decision and update the
governing documentation before implementation.

## Plan header

Make the plan's state and authority unambiguous near the top:

- owning GitHub Issue or PR;
- status: **Draft**, **Approved**, **Implemented**, or **Superseded**;
- approval or decision record and date when approved;
- creation or latest material-amendment date;
- branch when relevant; and
- replacement link when superseded.

An approval record may establish approved status, but a draft must say that it
blocks implementation. Do not describe a plan as approved without durable human
approval in the Issue/PR or committed plan header.

## Lifecycle

1. **Draft:** Explore requirements, alternatives, risks, and open questions.
   Drafts may change during review and authorize no implementation.
2. **Approved:** Record the approval decision, date, accepted scope, and any
   unresolved dependencies. Implementation proceeds only through accepted work.
3. **Amended:** Correct minor wording directly. For a material change to user
   behavior, architecture, scientific representation, security/trust boundary,
   data provenance, acceptance criteria, or scope, record the amendment and
   renewed approval in the Issue/PR. Preserve or summarize the superseded
   rationale; do not silently rewrite the decision.
4. **Implemented:** Compare the result with the approved plan, record material
   deviations, update current/public documentation and citations, attach
   verification evidence to the PR, and mark the plan implemented when useful
   for future readers.
5. **Superseded:** Mark the old plan clearly and link its replacement and decision.
   Keep it when it preserves useful rationale. Delete it only when it adds no
   unique evidence and Git history retains the decision history.

## Recommended contents

Scale the document to the work, but substantial plans should cover:

- goal, users, scope, and non-goals;
- decisions, alternatives, and unresolved questions;
- affected files, interfaces, data flow, and invariants;
- dependencies and migration or rollout order;
- acceptance criteria and verification;
- accessibility, security, performance, and scientific-fidelity impact where
  relevant; and
- documentation, provenance, citation, license, and notice impact.

A future-feature idea moves into a GitHub Issue when someone chooses it for
execution. Create a plan only when the work needs durable design or multi-step
guidance. Before closing the owning Issue/PR, update affected current
documentation or record a specific no-impact rationale; do not leave the plan
as the only description of shipped behavior.
