---
name: Outbound webhook selection
description: User requirements for outgoing payload composition and dependency pruning.
---

The user confirmed report fields are not used by the outgoing webhook receiver. Payload composition must be explicitly configurable per webhook, not implicitly tied to whichever page created the record.

Related-field selection must be universal: derive available related entities and their fields from the triggering entity's configured relations, not a hardcoded Orders section. Projects and other configured relations must be selectable without creating lookup fields just for the webhook.

The user distinguishes an item's own comment from the linked order's comment. Never treat equally labelled “Комментарий” fields as interchangeable or infer current server configuration from an older payload.

**Why:** A historical payload can contain lookup and page-local comments simultaneously; the user explicitly corrected conflation with the item's own comment.

**How to apply:** Identify each field by entity/page ownership and relationship source before recommending webhook selections or receiver mappings.

**Why:** The user already received related values in the legacy webhook and rejected adding ERP fields merely to recover those values in selected-field mode.

**How to apply:** Model the selected relationship path as well as the target field, so different relationships to the same entity remain distinguishable; continue pruning unselected dependencies before record loading.

Related selections must not overwrite legacy root/page aliases when field names coincide. Keep related convenience values separate and retain every linked record's ID rather than silently choosing one.

**Why:** Multiple configured relationships can reach the same entity and use identical field keys; silently replacing a root comment or merging two order relationships would corrupt receiver semantics.

**Why:** The old export included all mirror-page report formulas and failed when the unarchived item population exceeded its 500-record grouped-formula guard. Normal business volume includes thousands of active items; raising that guard alone does not remove unnecessary work.

**How to apply:** Preserve existing all-fields integrations until edited. In explicit selection mode resolve necessary dependencies before fetching record graphs; do not merely filter the final JSON. Internal formula operands must not become additional output fields. Retain guarded, correct grouped calculations when users explicitly select fields that need them. Never test against the user's live receiver without authorization. External-server fixes must remain separate from unfinished CRM deployment.

Webhook run history must use allowlisted diagnostic codes and numeric field/page identifiers, never raw exceptions, receiver bodies, URLs or payloads. Sanitize legacy history at the API boundary too.

**Why:** Old stored exceptions may contain sensitive input; hiding them only in the UI still exposes them through the history response. Unknown old failures must be shown as unavailable, not guessed.
