---
name: Project document scope
description: Document ownership, immutable file selections and deferred templates.
---

The user explicitly wants the document functionality now and will supply/configure templates later. Do not block document work on template uploads or activate imported test templates.

**Why:** The document hub must be usable independently of generation.

Shared documents belong to projects, never clients. Private documents belong to an offer/order and require access to both the project and owner. Moving the owner to another project must not silently share its old files.

**How to apply:** Keep membership checks on metadata and file downloads. Transfer explicit current revision IDs and reject stale selections; copied order file references remain historical snapshots. New documents and versions must not silently start external automations.

Never silently widen a requested document scope. A project-root card offers shared creation only; the API rejects a private request instead of converting it to shared.

**Why:** Treating the project itself as an implicit shared owner exposed documents despite the caller selecting private.

CRM must have one document area for both uploaded and generated files, categorized by document type/tags. Do not duplicate ERP single-file inputs in CRM's production-preparation section.

**Why:** The user reiterated that quotes, orders, production/painting orders, measurements, drawings, DWG and client project documentation all belong in the document area. Copying ERP input fields into CRM defeats the purpose of the agreed multi-file field.

**How to apply:** Keep existing ERP file fields unchanged. Configure transfer-time selection from the permitted project/offer/order documents by type into those ERP fields, with explicit missing/ambiguous-file handling. Hiding duplicate CRM inputs alone is not a functional fix.

An explicitly authorized document transfer copies its stored file reference; it does not upload again or relocate bytes to the ERP field's preferred storage.

**Why:** The document type's storage settings already determined where the file lives. Reapplying the destination upload-source picker to an existing reference would reject CRM server uploads merely because the older ERP picker offered Drive and links.

**How to apply:** Only references resolved server-side from readable, typed documents may use this copy behavior. Preserve ordinary upload restrictions, target field-write checks and Drive retention guards; never accept arbitrary file paths from transfer requests.

Shared project documents are editable from a quote/offer card through a write-through lookup onto the project's multi-file field: every change saves immediately into the project record (version CAS, server field/entity checks), not into the quote.

**Why:** The user does not want to leave the quote to add or replace project files later; the project may hold several shared files.

**How to apply:** Generic behavior for any write-through lookup whose source is a file/multi-file field, in both create and edit modes; never copy the files into the quote's own fields.

Catalogue files shown in a quote's product lines (e.g. «Шаблон») are a write-through lookup column in the card's related table: uploads save into the catalogue product (shared by every quote), never into the line.

**Why:** The user asked the line to "pull" the template from the catalogue and allow uploading when it is empty.
