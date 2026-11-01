---
name: Order/project reparenting
description: Business rule for moving orders between projects and preserving item ownership.
---

Moving an ERP order to another project must move all its items to that project without detaching them from the order. The user explicitly confirmed this rule.

**Why:** asking users to clear the order/project relations creates an impossible workflow and risks losing the existing ERP hierarchy.

**How to apply:** use the configured single-choice dependent relations, not hardcoded ERP entity IDs. Validate the final dependency graph atomically, including client compatibility and access to changed records/fields. Multiple-selection lists are not ownership: never move their other members or clear them implicitly to force a transfer. Merging projects must validate the graph after all links have been repointed, not reject every configured dependency in advance.
