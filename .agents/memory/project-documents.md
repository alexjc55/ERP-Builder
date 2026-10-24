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
