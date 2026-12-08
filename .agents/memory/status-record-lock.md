---
name: Status record lock
description: entity_statuses.locks_record makes records in that status read-only for people on every write path; automations unaffected.
---
A status flag `locksRecord` forbids human edits of records in that status: values, status, page values, links (either endpoint), single and bulk delete. Enforced server-side (423, code RECORD_LOCKED) and mirrored in the card related-table UI (lock icon, no editors, no delete).

**Why:** after доп. позиции go into a КП they must stay as approved, showing which КП they went into; the user asked for "неактивно для редактирования".

**How to apply:**
- Applies to EVERYONE, super admins included. To fix a locked record, turn the flag off on the status first. A superAdmin bypass was dropped because the only users with access to these entities are super admins, so a bypass made the lock invisible.
- System writes (automations, workflow consequences) are never blocked — the transfer automation itself moves positions into the locked status and links them.
- Any new human write path for records or links must call the shared lock check.
