---
name: Record transfer boundaries
description: Generic quantity transfers preserve source scope; schema guards and explicit cancellation matter.
---

Keep original quote quantities intact. Transfers allocate quantities to separately numbered target orders; remaining quantities derive from allocations, not manual edits.

**Why:** A single quote can be executed across several orders and concurrent operators must not allocate the same remainder twice.

**How to apply:** Serialize allocations on source records, preserve field/record/workflow permissions, and treat order/item/allocation creation as one transaction. Never use a plain status mutation as a substitute. Document generation follows commit, not before; existing best-effort events are not a durable job queue. Cancellation must explicitly reverse allocations rather than deleting their evidence.

Use the built-in entity statuses for offer_products and existing automations to change them throughout CRM. The user explicitly rejected a separate computed-status mechanism. A separate "Осталось" quantity column is allowed; do not create a status named "Осталось" or embed quantities in status labels.

**Why:** Products are already records of a configurable entity, so parallel status machinery duplicates the constructor. The earlier interpretation that the user wanted to remove the remaining-quantity column was incorrect.

**How to apply:** Let the configurable transfer automation select the position's built-in status according to cumulative transferred quantity: "Передано в производство" or "Частично передано в производство". Keep status targets configurable, not hardcoded CRM labels. Update allocations, target records and affected source statuses atomically; failures/retries must not falsely advance status or double-count quantities. Use quantities, not status alone, for allocation safety. Preserve original quantities, enforce remaining limits and handle cancellation explicitly. Parent CRM status propagation is configurable, not an unconditional copy of every stage. Existing ERP production statuses remain independent. This is agreed design, not evidence of implementation.

Automatic numbering and VAT defaults need database guards as well as UI settings.

**Rule:** Returning a fully allocated offer to the production status restores its status, not its transfer. Zero remaining quantities plus existing transfer evidence are required. Do not create orders, allocations or documents again.

**Why:** Moving a card backwards does not cancel the production order. The user approved a separate status-restoration path rather than duplicate transfer.

**How to apply:** Recheck quantities and permissions under the same transfer locks; preserve history and realtime updates, but do not rerun status-change business automations for this corrective restoration. Actual cancellation needs an explicit reversal process.

**Rule:** Status-only transitions tolerate and preserve historical JSON values whose field definitions were removed. Unknown keys newly introduced by workflow actions must still fail validation.

**Why:** Removing a CRM field definition does not necessarily erase its stored values; treating those values as new input blocks otherwise valid transfers and status restoration.

**How to apply:** Project stored values onto current field definitions before applying and validating workflow actions; retain historical values when persisting the transition. Do not weaken input validation globally.

**Rule:** The transfer dialog and history show business quote/order numbers, not record IDs, receipt IDs, record versions or policy revisions.

**Why:** The user explicitly rejected explanatory labels for internal IDs: operators need to identify which quote produced which order, not troubleshoot internal identifiers.

**How to apply:** Resolve numbers from configured fields under field/record permissions. Keep concurrency tokens internal; never substitute an internal ID when a business number is unavailable.

**Why:** Automations and imports are independent write surfaces; new tax defaults must never rewrite historical VAT.

**How to apply:** Deploy the SQL trigger migrations alongside schema changes. The generic operations are opt-in: do not enable them on imported production entities without configuring compatible relations, fields, permissions and transitions.

**Rule:** The record card shows transferred/remaining per position (read-only columns next to quantity plus a summary with order numbers), derived from allocations through a read-only progress endpoint; it appears only after something was transferred.

**Why:** The user could not tell from an opened card that a quote was only partly sent to production (requested 2026-12-06).

**How to apply:** Progress needs only read access, re-checks each position and field boundary, and must also show in view-only cards. Never store these numbers as editable field values.

The КП split into orders happens when the card moves to «Замер», not when it moves to production. Partial transfers land in «Частично передано на замер», and «Передано в производство» is an ordinary status. The user chose this. Position statuses are neutral («Передано» / «Частично передано»).

**Why:** CRM orders must exist from the measurement stage onwards, but not ERP orders.

**Rule:** «заказ до того как он передан на производство не должен быть виден вообще никак в erp».

**Why:** Measurement, design and approval are CRM work, not production orders.

**How to apply:** Use separate CRM orders for these stages. Create ERP orders only at production handoff; a status filter on shared ERP orders is insufficient. This is a requirement, not a statement about existing configuration.

**Rule:** «клиентов и проекты надо использовать общие сущности». Only orders and their positions separate CRM from production, not the client/project directory.

**Why:** Returning customers can start new projects; supplementary orders reuse the same project even when its first order is in production. The owner wants a future unified client/project history.

**How to apply:** Reuse the same client and project identifiers across quotes, CRM orders and ERP orders. Archive unrealized projects via automation, not by duplicating the directory. A lost supplemental quote alone does not imply that the whole project was unrealized.

**Rule (Dec 2026):** measurement/design work happens on ORDERS, not on the КП. The «Замеры и проектирование» board shows orders by their own stages (Замер → Проектирование → Согласование → Передано в производство → Выполнено); each partial transfer = a new order card in «Замер». КП stays on a separate «Управление проектами» board (управление проектами / частично передано / передано на замер). Created orders get their stage via the transfer's configurable target status, not the target entity default.

**Why:** with a КП-based board, a partial transfer left the «Замер» column empty — the measurer had nothing to work with (user chose the order board).

**How to apply:** required documents for design/production live on the order stages, not on КП statuses. Order stages have no default so production-created orders stay status-less.

**Shared scope:** «клиентов и проекты надо использовать общие сущности». Only orders and positions are separate. Keep the same client, project, and order number for the handoff.

**Why:** repeat clients and additional orders must share history, even while earlier orders are already in production. One unsuccessful quote must not hide an active project.

**How to apply:** archive only the project when all its quotes are lost and no orders or production items exist. Never archive the client by this rule.

**Order card on the measurement board (Dec 2026):** the user wants the order card there to show the transferred items WITHOUT any prices, no «Стоимость и НДС» block, plus Документы, Подготовка к производству and Работа с клиентом (kept "just in case", mainly for task history). Done as a page-level card for the board, not by changing the general ERP order card.

**Rule (Dec 2026, user decision):** ERP orders and items are created ONLY when an order is sent to production, never at the Замер transfer. Each transfer step COPIES data: КП lines → «Позиции заказа» (own entity, linked to the order, prices kept but hidden in the card); CRM order + positions → separate ERP order + items via a second interactive transfer. Never use the ERP order entity or a filtered view of it for pre-production work. User's words: «изменения в кп не должны влиять на заказ иначе утвержденные данные будут искажены».

**Why:** approved order contents must not change when the КП is edited later, and ERP items must stay self-contained (production VPS has no CRM).

**How to apply:** order positions are a CRM-side copy, not a link to КП lines; catalog-template lookups on positions must be read-only (no writeThrough). Orders go to production ONLY as a whole (user, Dec 2026): whole-only transfer mode — no partial status, no quantity choice, no transferred/remaining columns in the order card. Measurers can still edit position quantities (only the already-transferred amount is a floor); a separate measured-quantity field was not built — ask before adding one.
