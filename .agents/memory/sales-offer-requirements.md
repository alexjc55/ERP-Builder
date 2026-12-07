## Client and project selection

CRM creation follows Client → Project: choose or create a client first, then choose only that client's projects or create a project for that client.

**Why:** The user explicitly disallows an offer combining a client with somebody else's project.

**How to apply:** Use the shared dependent-relation mechanism and its contextual quick-create and server validation, not CRM-specific picker code. Preserve this dependency in future CRM seeds and migrations.
---
name: Sales offers and inline product entry
description: User requirements for sales Kanban, client contacts, and catalog-based quote lines; architecture not yet approved.
---

The user is discussing a sales Offer entity shown as Kanban. Sales must select an existing client or create one, specify a project, and maintain any number of client contacts with name, position, phone, email, and comment, including additional contacts for an offer.

Quote preparation must let staff select catalog products and edit case-specific quantity, price, units, and architect/manufacturer article numbers without opening a modal for every line. The user prefers reusing existing ERP capabilities over bespoke parallel implementations. Saved quote data should feed the existing document-generation automation.

**Why:** Sales needs fast preparation of a multi-line commercial proposal in the same record workflow.

**How to apply:** Treat these as requirements for discussion, not authorization to implement. Distinguish catalog data from per-offer values, client-wide contacts from project/offer participants, and data saving from document-generation timing when proposing architecture.

## Business process clarified by the user

Sales receives a lead from Marketing and collects missing client details and project documents. The user clarified that NO documents belong on the client card: all documents must be visible in the project; each offer/order shows its own documents and shared project documents. A client has many projects; a project has many contacts and offers; an offer has many product lines and may be split into multiple orders. Orders have measurement information and measurement drawings, later designer drawings with precise quantities, and production/painting and other generated documents. Design produces a final quote with final prices.

During measurement a client may request additional work not included in the original offer. This requires a separate supplementary offer under the same project, client approval, and a separate order following the usual funnel but skipping measurement when already performed. Downstream project management uses orders and items; each offer product becomes an item.

Supplementary work is a separate offer with its own one or more orders, not extra rows in the original offer. Usually its measurements already exist and it does not need separate contracting or a new contract. The project must provide a consolidated view of all these offers and orders. User prefers an initial “Доп. заказ” status next to “Новый” in Sales rather than the “Дополнительный заказ” and “Замер уже выполнен” switches.

**Why:** The project unifies the business relationship while supplementary offers have independent approval and execution; “usually” must not become a mandatory skip of measurement or contracting.

**How to apply:** Keep supplementary offer/order ownership separate, reuse shared project documents, and allow exceptional routing to measurement/contracting. The user proposes a persistent record label “Доп. заказ”, automatically assigned on entering that status and visible on the card and in the table after later status changes. Prefer this visible classification to duplicate switches; the previously suggested link to an original offer is not an approved requirement.

**Confirmed approach:** Assign the persistent “Доп. заказ” label through the existing automation builder on creation in, or transition into, the supplementary status. Do not hardcode CRM-specific assignment or route skipping in application code. Managers use the visible label to choose the route; measurement and contracting exceptions remain available.

**Why:** The user explicitly chose configurable automations and a visible lasting classification rather than two manual boolean switches.

The supplied process diagram places contracting after a successful offer: request client contract, company legal review, agreement with client, signed contract, then project management. Supplementary orders return through sales and approval to project management. Red annotations denote generated files, not independent workflow stages.

**Why:** A single linear lead-to-order record cannot represent parallel offers, partial orders, revised quantities, and independently approved supplementary work.

**How to apply:** Preserve this hierarchy in further discussion. Do not assume that a revised final quote and a supplementary offer are interchangeable, that all project work shares one status, or that every supplementary order needs repeat measurements. Exact rules for splitting line quantities across orders and reapproving final prices remain to be clarified.

## Explicit workflow and numbering clarification

The same Offer record moves through Sales, Contracting, and Measurements/Design. These are pages over ONE entity with different status subsets, not separate per-department records. Sales cards represent offers; supplementary work creates a NEW offer automatically linked to shared project data and files.

- Sales: Новый, Создание КП, КП отправлено клиенту, Заинтересованный, КП подписан, Не реализовано.
- Contracting: КП подписан, Отправлен запрос на контракт, Передано адвокату, Согласование с клиентом, Контракт подписан, Не реализовано, Управление проектами.
- Measurements/Design (one page for now): Управление проектами, Замер, Проектирование, Согласование с заказчиком, Передано в производство, Выполнено.

On transition to Передано в производство, create linked orders and items in the existing ERP project-management section, populating necessary fields. Boundary statuses intentionally overlap between department pages.

Every offer and order needs automatic numbering with a configurable starting number for each type; user suggests field settings as a possible configuration surface. User proposes a multi-file field with extensible document tags and mapping files into existing ERP file fields by tag; this is under evaluation, not an approved implementation specification.

**Why:** Departments work on one continuous offer history; separate supplementary offers must reuse project context, and existing downstream ERP remains the production system.

**How to apply:** Do not implement separate Sales/Contracting/Design entities or attach files to clients. Preserve the earlier one-offer-to-many-orders requirement; clarify how staged transfers coexist with the single Offer status.

## VAT and partial production transfers

The user requires a stored VAT rate per document/record: currently 18% in their process; a future default such as 19% must not retrospectively change existing records. VAT will feed quote/order documents and potentially accounting reports and client guest views. The rule for a new order created from an older quote across a tax-rate change is not yet agreed.

Dragging an offer to production should prompt for all remaining positions or selected positions, allowing partial quantities. Each confirmed transfer creates a separately numbered ERP order and its items, then generates the relevant production/painting/other documents. Untransferred scope remains available under a remaining-work status (exact label undecided). The user asks for a reusable mechanism, not a sales-only special case; implementation is not yet authorized.

**Why:** Partial execution must not lose the original agreed scope or create duplicate orders, and changing tax defaults must preserve historical amounts.

**How to apply:** Propose configurable interactive transition operations, explicit quantity allocation and remaining balance, and document-local tax snapshots. Distinguish atomic data creation from retryable document generation; account for concurrent transfers and explicit cancellation/reversal rules.

**Open discussion (Dec 2026, paused by user — "запомни, ещё вернёмся"):** desired flow — measurer at measurement finds extra work outside the order, and while uploading measurement files enters additional positions; these must become a доп. заказ (separate КП in «Доп. заказ») of the same project, go to Sales for client approval, and only then to design and production. Not built yet. Proposed: a generic "create related record" action in the КП card at «Замер» that creates a new КП in «Доп. заказ» with project/client/responsibles copied and lets the measurer add lines + measurement files (to project shared files so the new КП's required-measurement check passes). Unanswered: link to original КП or project only? Does the original order wait for the доп. approval or proceed independently?
