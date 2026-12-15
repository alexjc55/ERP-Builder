---
name: Universal builder architecture
description: User requires reusable field types and automation configuration instead of domain-specific entity settings.
---

## Interactive transfer execution boundary

Interactive transfers are configured in Automations but execute synchronously as the requesting user, before changing status. Background automations must never simulate a user's confirmation. Transfer policies are an execution projection, not a second independently editable configuration.

**Why:** A status-changed event happens too late to request quantities or cancel safely; the transactional allocation mechanism already protects existing ERP orders and must remain authoritative.

**How to apply:** Recheck conditions on the pre-transition record at preview and commit, keep rule revision checks, and preserve the existing allocation ledger. Only one interactive transfer rule per source entity is supported until allocation identity supports multiple independent rules. Follow-up actions belong to committed creation/status events, not an unconfirmed prompt.

The user explicitly rejects project-specific entity settings as the primary configuration surface for files, numbering, VAT, and partial transfers.

CRM must integrate with the imported real ERP structure, not replace it with a parallel demonstration schema. CRM may have its own upstream quotes/orders and numbering.

**Why:** The user rejected the isolated demonstration because its order/item schema did not prove compatibility with their working production process.

**How to apply:** Preserve existing project-management fields, links, lookups, permissions and required values. Add only genuinely missing CRM concepts. Do not recreate demo entities or sample records without a new explicit request.

The user approved adding missing CRM entities and clearly marked test records within the real structure. Their specified entity names are: КП = `Offers`, позиции КП = `offer_products`, контакты проекта = `contacts`, заказы CRM = `offer_orders`.

**Why:** Test records must demonstrate compatibility with the actual ERP, not a second demo-only system. These are the user's chosen names, including the capital O in Offers.

**How to apply:** Reuse existing catalog, projects, client users and ERP orders/items. Add only missing CRM entities under those names; do not rename existing ERP entities. Keep test records out of the production migration and do not modify real business records for testing.

Offers card titles are usually the project address, which subsequently serves as the project name. The user explicitly clarified that offer_orders titles are the order number, NOT the project address.

**Why:** The user described how their team identifies projects in practice; generic titles such as "Основное КП" are not the primary identifier.

**How to apply:** Use the project address/name as the Offers heading and the order number as the offer_orders heading. Show the project separately on orders. Do not impose address uniqueness or automatically rename existing projects.

offer_products has no independently entered "Название" field: the product name is the catalogue item's name. "Место расположения" is an optional free-text field on the position (side, floor, room), never a separate entity. Units must remain editable inline after catalogue copying.

**Why:** The user explicitly clarified that placement may be omitted and that catalogue defaults must not prevent quote-specific edits. The embedded products table should use its own Add row action, without a redundant parent relation picker above it.

**Why:** The user explicitly distinguishes the product's identity from its placement and corrected the proposed standalone product-title field.

**How to apply:** Display the catalogue product as the position's name; do not ask the operator to enter another name. Keep placement as its own editable per-position value. This clarification does not settle live-vs-snapshot naming for historical documents.

The user chose 50000 as the starting number generated in CRM, NOT authorization to convert the existing ERP order-number field to a generator.

**Why:** The user explicitly corrected this interpretation: ERP already works with thousands of items and hundreds of orders and must not be redesigned to accommodate CRM.

**How to apply:** Generate the order number upstream in CRM and copy it into the existing ERP text field when transferring to production. Preserve existing ERP types, relations and behavior. Prevent duplicate transfers; do not equate an arbitrary number match with authorization to overwrite an existing order. Any reversal of the mistaken development conversion must preserve records and also remove that conversion from the cumulative production migration.

The agreed modernization has three sequential stages: multiple-file fields; numbering fields plus global VAT defaults; interactive automation for partial transfers. Do not present these already agreed stages as new additional proposals or broaden the work to adjacent features.

CRM changes are to be tested and refined in Replit before any external-server rollout. Maintain one cumulative, standalone SQL migration file covering the entire CRM development period, separate from optional demo data.

**Why:** The user explicitly wants to transfer code later and apply all database changes together without losing individual migrations.

**How to apply:** Update the cumulative migration whenever CRM schema/trigger changes are introduced; preserve ordering, repeatability and existing business data. Never deploy these changes to the external server without a new request. Keep demo data identifiable and out of the production migration.

**Why:** The user explicitly said additional task proposals made it unclear what was finished and what remained. Communicate progress against these three stages.

**Why:** This product is a universal ERP constructor, not a sales-specific application. One record may need multiple independently configured collections of files.

**How to apply:** Prefer a multiple-files field with field-level configuration; a number-generator field with field-level settings; a global ERP VAT default copied into stored record values; and configurable interactive automation steps for selecting related positions/quantities before transfer. Preserve existing transactional allocation, permission, idempotency, numbering and historical VAT safeguards underneath those generic surfaces. This clarification does not itself authorize a destructive migration or immediate refactor: discuss the design first and preserve existing data if implementation is approved.

For multiple files the user wants the existing single-file settings reused per document type, including storage destination and saved filename format, with tags retained.

The user confirmed this design: types select storage/naming rules, tags classify only; each field has independent configuration. Changes apply to future uploads without automatically moving or renaming existing files. External links remain links rather than silently copying their contents.

**Why:** Different document types within the same field need different storage and naming rules; field-wide rules alone are insufficient.

**How to apply:** Configure routing and naming by document type, not by arbitrary tag combinations. Clarify actual file conversion separately from filename formatting rather than promising conversion from a naming template.

The user approved "Подстановка с сохранением": keep ordinary field types (number, text, etc.) and configure a linked-record source for copying an initial value, rather than introducing a separate scalar field type. Copied values remain editable and belong to the destination record.

**Why:** Quote prices, names, units and SKUs must be editable per quote and remain historically stable when catalogue values change; ordinary types preserve formulas, filters, totals and document compatibility.

**How to apply:** Copy on source selection, never on reopening or subsequent catalogue edits. On replacement of the selected source, confirm before overwriting manual changes. Preserve existing live lookup behavior. This is an approved design, not a claim that the feature has been implemented.

Stored-value copies are initial-value assistance, not an enforced formula or immutable catalogue price.

**Why:** Users explicitly need to negotiate and edit values per quote, so regular imports/API writes may supply independent scalar values. A server re-copy on every save would destroy those edits.

**How to apply:** Trigger copies only on an explicit source selection; persist link replacement and chosen scalar values in one transaction. Never infer a copy merely because a record was read, saved, or its catalogue item changed.

## External rollout boundary

«Обновим слой 1»: release general constructor code and schema separately from CRM configuration. «Скорее всего на удаленном сервере надо будет собирать срм на месте исходя из подходящих названий и существующих настроек».

**Why:** The external ERP's existing names, pages and workflow rules are authoritative; importing development CRM metadata could override them.

**How to apply:** The owner confirmed the GitHub-based core-only rollout works on the external ERP. Treat this as an already migrated core, not the pre-CRM baseline. Verify schema and apply only deltas; do not replay the initial core or cumulative CRM migration. Do not create pages, entities or activate specific workflow rules during a core release. Prepare local business configuration only when requested.
