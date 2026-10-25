---
name: Record transfer boundaries
description: Generic quantity transfers preserve source scope; schema guards and explicit cancellation matter.
---

Keep original quote quantities intact. Transfers allocate quantities to separately numbered target orders; remaining quantities derive from allocations, not manual edits.

**Why:** A single quote can be executed across several orders and concurrent operators must not allocate the same remainder twice.

**How to apply:** Serialize allocations on source records, preserve field/record/workflow permissions, and treat order/item/allocation creation as one transaction. Never use a plain status mutation as a substitute. Document generation follows commit, not before; existing best-effort events are not a durable job queue. Cancellation must explicitly reverse allocations rather than deleting their evidence.

The user approved quantity-derived transfer progress, then clarified that the visible product state should also cover its CRM lifecycle before production. Do not display a separate "Осталось" column; keep remaining quantities internally for allocation safety.

**Why:** Transfer progress is a quantity-derived fact, not a manually selected workflow status. The feature must be reusable outside quote products and must not interfere with existing ERP production statuses.

**How to apply:** Base progress on committed, non-cancelled transfers into ERP, not CRM drafts or an opened transfer dialog. Aggregate multiple transfers without double-counting retries; preserve original quantities and reject reductions below the transferred amount. Recompute on transfer/cancellation, without periodic polling jobs. Use generic configurable transfer metrics rather than CRM-hardcoded conditions. The user wants "Передано в производство" / "Частично передано в производство" after transfer; before transfer, copying parent CRM statuses and using "Доп заказ" were raised as possibilities, not finalized rules. Whether these share the primary status or a computed display remains under discussion. This is design context, not evidence of implementation.

Automatic numbering and VAT defaults need database guards as well as UI settings.

**Why:** Automations and imports are independent write surfaces; new tax defaults must never rewrite historical VAT.

**How to apply:** Deploy the SQL trigger migrations alongside schema changes. The generic operations are opt-in: do not enable them on imported production entities without configuring compatible relations, fields, permissions and transitions.
