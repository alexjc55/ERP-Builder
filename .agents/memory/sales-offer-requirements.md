---
name: Sales offers and inline product entry
description: User requirements for sales Kanban, client contacts, and catalog-based quote lines; architecture not yet approved.
---

The user is discussing a sales Offer entity shown as Kanban. Sales must select an existing client or create one, specify a project, and maintain any number of client contacts with name, position, phone, email, and comment, including additional contacts for an offer.

Quote preparation must let staff select catalog products and edit case-specific quantity, price, units, and architect/manufacturer article numbers without opening a modal for every line. The user prefers reusing existing ERP capabilities over bespoke parallel implementations. Saved quote data should feed the existing document-generation automation.

**Why:** Sales needs fast preparation of a multi-line commercial proposal in the same record workflow.

**How to apply:** Treat these as requirements for discussion, not authorization to implement. Distinguish catalog data from per-offer values, client-wide contacts from project/offer participants, and data saving from document-generation timing when proposing architecture.

## Business process clarified by the user

Sales receives a lead from Marketing, collects missing client details and project documents, and attaches the documents to the client card. A client has many projects; a project has many contacts and offers; an offer has many product lines and may be split into multiple orders. Orders have measurement information and measurement drawings, later designer drawings with precise quantities, and production/painting and other generated documents. Design produces a final quote with final prices.

During measurement a client may request additional work not included in the original offer. This requires a separate supplementary offer under the same project, client approval, and a separate order following the usual funnel but skipping measurement when already performed. Downstream project management uses orders and items; each offer product becomes an item.

The supplied process diagram places contracting after a successful offer: request client contract, company legal review, agreement with client, signed contract, then project management. Supplementary orders return through sales and approval to project management. Red annotations denote generated files, not independent workflow stages.

**Why:** A single linear lead-to-order record cannot represent parallel offers, partial orders, revised quantities, and independently approved supplementary work.

**How to apply:** Preserve this hierarchy in further discussion. Do not assume that a revised final quote and a supplementary offer are interchangeable, that all project work shares one status, or that every supplementary order needs repeat measurements. Exact rules for splitting line quantities across orders and reapproving final prices remain to be clarified.
