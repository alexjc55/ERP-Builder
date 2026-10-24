---
name: Universal builder architecture
description: User requires reusable field types and automation configuration instead of domain-specific entity settings.
---

The user explicitly rejects project-specific entity settings as the primary configuration surface for files, numbering, VAT, and partial transfers.

**Why:** This product is a universal ERP constructor, not a sales-specific application. One record may need multiple independently configured collections of files.

**How to apply:** Prefer a multiple-files field with field-level configuration; a number-generator field with field-level settings; a global ERP VAT default copied into stored record values; and configurable interactive automation steps for selecting related positions/quantities before transfer. Preserve existing transactional allocation, permission, idempotency, numbering and historical VAT safeguards underneath those generic surfaces. This clarification does not itself authorize a destructive migration or immediate refactor: discuss the design first and preserve existing data if implementation is approved.
