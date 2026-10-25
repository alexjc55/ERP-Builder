---
name: Record transfer boundaries
description: Generic quantity transfers preserve source scope; schema guards and explicit cancellation matter.
---

Keep original quote quantities intact. Transfers allocate quantities to separately numbered target orders; remaining quantities derive from allocations, not manual edits.

**Why:** A single quote can be executed across several orders and concurrent operators must not allocate the same remainder twice.

**How to apply:** Serialize allocations on source records, preserve field/record/workflow permissions, and treat order/item/allocation creation as one transaction. Never use a plain status mutation as a substitute. Document generation follows commit, not before; existing best-effort events are not a durable job queue. Cancellation must explicitly reverse allocations rather than deleting their evidence.

The user approved a computed transfer state, separate from the position's primary system status: not transferred, partially transferred, fully transferred, accompanied by transferred and remaining quantities.

**Why:** Transfer progress is a quantity-derived fact, not a manually selected workflow status. The feature must be reusable outside quote products and must not interfere with existing ERP production statuses.

**How to apply:** Base progress on committed, non-cancelled transfers into ERP, not CRM drafts or an opened transfer dialog. Aggregate multiple transfers without double-counting retries; preserve original quantities and reject reductions below the transferred amount. Recompute on transfer/cancellation, without periodic polling jobs. Expose through generic configurable transfer metrics for tables, cards, filters and automation conditions. Mapping progress to primary system statuses is optional future scope, not part of this approval. This is an agreed design, not evidence of implementation.

Automatic numbering and VAT defaults need database guards as well as UI settings.

**Why:** Automations and imports are independent write surfaces; new tax defaults must never rewrite historical VAT.

**How to apply:** Deploy the SQL trigger migrations alongside schema changes. The generic operations are opt-in: do not enable them on imported production entities without configuring compatible relations, fields, permissions and transitions.
