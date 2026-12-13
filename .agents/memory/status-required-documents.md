---
name: Status required documents
description: Rule for statuses that need typed documents before a record may enter them, and how skip/transfer interact.
---
A status can require document types (entity_statuses.required_documents_json). It is a business rule for every role, incl. superAdmin, enforced server-side on every manual status write (single PUT, bulk field update, transfer target). Only the single PUT accepts explicit skips, and only for requirements marked allowSkip; skips are written to history.

**Why:** CRM user (Dec 2026): measurement files don't exist when a quote is sent to measurement, so transfer files must not be mandatory there; designers must not receive a quote without ≥1 measurement file unless the user explicitly chooses "без замера"; production files stay mandatory at «Передано в производство».

**How to apply:** transfer file mappings have a per-mapping `optional` override of the target field's isRequired — use it instead of relaxing target fields. Any new status-changing UI surface must go through the documents gate (and the transfer gate) like table cell, kanban drag and card select do. Uploads in the gate go to the record's own multi-file field; project shared files only count toward presence.

## Required fields of a status
A status may also list fields that must be filled before entering it (CRM, Dec 2026: an order enters «Проектирование» only with «Проектировщик» assigned, in addition to the measurement document). Same enforcement points as documents (single PUT, bulk update, transfer target), checked first; no skip. The status gate dialog offers editors for the empty fields and commits them together with the status. Relation/lookup/computed types cannot be required (values not stored on the record).
