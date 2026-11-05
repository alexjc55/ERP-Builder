---
name: Outbound webhook selection
description: User requirements for outgoing payload composition and dependency pruning.
---

The user confirmed report fields are not used by the outgoing webhook receiver. Payload composition must be explicitly configurable per webhook, not implicitly tied to whichever page created the record.

**Why:** The old export included all mirror-page report formulas and failed when the unarchived item population exceeded its 500-record grouped-formula guard. Normal business volume includes thousands of active items; raising that guard alone does not remove unnecessary work.

**How to apply:** Preserve existing all-fields integrations until edited. In explicit selection mode resolve necessary dependencies before fetching record graphs; do not merely filter the final JSON. Internal formula operands must not become additional output fields. Retain guarded, correct grouped calculations when users explicitly select fields that need them. Never test against the user's live receiver without authorization. External-server fixes must remain separate from unfinished CRM deployment.

Webhook run history must use allowlisted diagnostic codes and numeric field/page identifiers, never raw exceptions, receiver bodies, URLs or payloads. Sanitize legacy history at the API boundary too.

**Why:** Old stored exceptions may contain sensitive input; hiding them only in the UI still exposes them through the history response. Unknown old failures must be shown as unavailable, not guessed.
