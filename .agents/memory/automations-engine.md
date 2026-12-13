---
name: Automations engine — contract source of truth & combined mapping
description: Where automation trigger/condition/action/mapping types live, and how the combined value mode resolves.
---

## Outgoing webhook display boundary

Передавать только итог вычисления, не сами формулы.

**Why:** пользователь явно уточнил: "он должен передавать только итог, сами формулы нет".

**How to apply:** expressions and formula configuration must stay inside ERP in both real and test webhook payloads; any discussion of formula type refers to the result, not exporting the expression.

Expose a simple keyed surface-data section for Make, separately from IDs and detailed projections. Preserve numeric amounts as numbers; names, option labels and file URLs must be directly selectable without iterators.

**Why:** The user confirmed: "поверхностные было легко забрать даже в мейк ... имена, названия, ссылки, имена пользователей, значения списков, значение числовое или сумма". Extra Make modules solely for extracting everyday values are not acceptable.

**How to apply:** Keep detailed/legacy data intact, use the same surface conversion in test and real sends, isolate mirror-page contexts, and do not invent sums for multiple linked values.

Keep a homogeneous file-link section alongside polymorphic field projections for schema-inference consumers such as Make; test and real sends must use the same projection-to-file conversion.

**Why:** The user's Make screenshot showed a linked file's nested `resolvedValue` inferred as a scalar because other elements in `fields[]` contained scalar values. Re-detecting the same heterogeneous schema is not a reliable remedy.

**How to apply:** Preserve legacy fields, expose stable per-field file arrays, isolate page-local names to avoid collisions, and retain download-authentication requirements. Never make protected files public just to simplify mapping.

Webhook test buttons send synthetic schema examples, not an existing production record, and do not save the automation or create an ERP record/run.

**Why:** The user requested test data matching the entity structure directly beside the URL. Testing destination wiring must not disclose real client records or run unrelated automation actions.

**How to apply:** Use the current unsaved URL/settings, mark the payload `test: true`, preserve the outgoing payload's types/namespaces, warn that the receiver may execute its scenario, and never automatically retry ambiguous delivery failures.

Keep legacy raw values separate from versioned typed/display projections.
**Why:** downstream receivers need names, labels and nonnumeric formula results without breaking integrations that rely on stored IDs. Automation exports are system-authoritative, not a snapshot of one viewer's filtered table.
**How to apply:** use shared typed formula materializers, preserve page namespaces, reload at the webhook action after prior mutations, and never make private files public. Capture the current browser origin when saving webhook settings; do not ask administrators to enter it manually. The user chose automatic capture to avoid confusing duplicate configuration; scheduled delivery must use the saved origin rather than guessing a deployment URL.

Outgoing webhooks export all mirror-page data without a page selector, including entity formula results in each page context.
**Why:** the user wants receivers to choose useful data, not administrators to accidentally omit it through export settings.
**How to apply:** ignore persisted legacy webhook page selections; preserve source-field identity separately from calculation context when exporting contextual results.

## Contract dual source of truth (gotcha)

The combined creation/status-change trigger is an additional option, not a replacement for either existing trigger. Specific status selection belongs in its common conditions, not separate from/to selectors.

**Why:** the user explicitly chose one rule for either event while preserving existing rules and named it «Создание записи или смена статуса».

**How to apply:** retain this distinction when extending the trigger editor; ordinary record edits must not count as either event.

Automation trigger/condition/action/**mapping** types are defined as **zod schemas
in `lib/db/src/schema/automations.ts`** and consumed server-side via
`@workspace/db` (e.g. `type AutomationMapping`). `lib/api-spec/openapi.yaml` holds a
**parallel copy** of the same shapes used only for client codegen (orval → api-zod /
api-client-react).

**Why:** the server validates/typechecks against the db zod types, NOT the
OpenAPI-generated ones. Editing only `openapi.yaml` runs codegen fine but leaves the
server type unchanged → a misleading "no overlap" TS2367 at the new branch.

**How to apply:** any change to an automation mapping/condition/action/trigger shape
must edit BOTH `automations.ts` (zod enum/fields) and `openapi.yaml`, then
`pnpm run typecheck:libs` to rebuild lib declarations before the server typecheck.

## System write path parity

Every read inside a caller-owned transaction must use that transaction, including
record/field/status preflight and module/reference/dependency helpers. Pass the
executor explicitly; an internal helper's default global `db` is not safe here.

**Why:** Bulk status events fan out automation runs. If all pool connections are
held by transactions that request a second pooled connection, the entire API
waits forever although PostgreSQL sees no lock-cycle deadlock. Ordinary value
writes can cause the same starvation through module metadata reads under locks.

**How to apply:** Thread `tx` through nested system-write helpers; keep audit on
the transaction and defer events until commit. Test with an isolated one-connection
pool and bounded acquisition timeout. Increasing the global pool is not a fix.

Changing statuses through a relation operates on a snapshot of directly linked records only, not all records sharing a parent. The batch is atomic; audit rows belong to its transaction and events publish only after commit. Self-relations require an explicit direction.

**Why:** Delivery status changes must affect exactly its selected items, without partially advancing their statuses or recursively including the rest of the order.

**How to apply:** Reuse system-write validation inside one transaction, revalidate relation/status ownership at execution, and record zero matches and failures explicitly.

`systemUpdateRecord` (the AS-SYSTEM write used by set_field / update_records_where)
must mirror the HTTP records-update pipeline except RBAC/transition checks. That
includes the `lockAfterCreate` immutable-field guard on FINAL values — automations
must NOT be able to rewrite immutable fields. Any new record-write guard added to
the HTTP path must be replicated here.

## Date-trigger idempotency (scheduler)

The `date_reached` sweep claims a run row (partial-unique `dedupeKey`
`(automationId, recordId, dedupeKey)`), then executes and **upserts the final
outcome ONTO the claim row** (writeRun does `onConflictDoUpdate` when dedupeKey is
non-null) — exactly one durable row per (automation, record, due instant), and a
lost-claim conflict on a later sweep means "already fired, skip". Never let the
outcome land on a second dedupe-less row: it splits the history and a crash between
claim and run would leave a bare `{claimed:true}` marker with no outcome.

Gotcha when testing by hand: `safeConditions` silently returns `[]` on ANY schema
mismatch (e.g. operator "equals" instead of "eq") → automation runs unconditionally.

## Mapping value modes (create_record / update_records_where)

`AutomationMapping.sourceType` ∈ `literal | field | combined`:
- `field` → copy the triggering record's `sourceFieldKey` raw value.
- `combined` → `value` is a text template with `{fieldKey}` + `{__status__}`
  placeholders, interpolated against the **triggering record's display values**
  (status → status name, user → name/email, arrays → join ", "). Select values are
  plain strings, so they render as-is.

**Invariant:** combined (like `field`) always resolves against the TRIGGER record
(`ctx.entityId/values/statusId`), never the target rows in `update_records_where`.
`buildMappedValues` is async because combined lazily loads status/user names.

The combined editor reuses `FormulaEditor` with `hideFunctions` (it is plain string
interpolation, not arithmetic) and a synthetic `{__status__}` field chip.

## Page-local fields in automations (mirror pages)

Page-local fields live only on MIRROR pages (`pages.mirrorEntityId === automation.entityId`).
The automations engine supports them in 4 spots + a new internal event
(`page_value_changed` → trigger `page_field_changed`): trigger, TOP-LEVEL conditions
(never `update_records_where.match`), `set_field` target, and mapping source
(`sourceType:"field"` only). Client passes page values as RAW strings (no coerce) —
the server coerces at compare time and `validatePageValues` coerces on write.

**Runtime hard boundary (fail closed):** an AS-SYSTEM write to a page field
(`systemSetPageValue`) must RE-VERIFY at run time that the target page is still a
mirror page of the automation's entity (`page.mirrorEntityId === entityId`), not
trust the stored `targetPageId`. Metadata drifts (page retyped, mirror re-pointed,
deleted) after the automation was saved; save-time validation in `validateSpec` is
not enough. Same principle applies to any future system write that resolves a
metadata ref captured earlier.

## Writer-side freshness after event automations

Event automations are dispatched asynchronously after the initiating HTTP write
has already responded. A client refetch performed only in the mutation's immediate
success handler can therefore race the automation and render the old value until
another action or a full reload.

**Why:** This was visible on a mirror page where changing one page-local select
triggered a same-record automation that populated another page-local number: the
first refetch completed before the automation write, so the following edit appeared
to reveal the previous row's result.

**How to apply:** A writer UI that must show automation side effects should keep its
immediate refresh, then perform bounded delayed refreshes (or use a completion/realtime
signal). In the records table, invalidate BOTH entity-record data and current-page
record-values because an automation may write either storage channel. Never let a
rapid second edit cancel the first edit's remaining refresh opportunity.

## Create-event ordering with relation links

**Implemented resolution:** record-create requests now accept staged `relationSelections`; the server writes them parent-first in the creation transaction and emits the existing single `record.created` only after commit. Entity create/quick-create clients must use this contract, not the old separate post-create link calls. Ordinary later relation edits continue to emit `record.updated`. The historical failure below explains why the ordering is a hard invariant.

Entity relation selections from the record-create UI are persisted after the base
record exists, through the related-link endpoint. Therefore `record_created` fires
before those links exist; a create automation that reads a relation/lookup as a
dynamic condition or match value sees it as empty and may report a successful
no-op.

**Why:** A Delivery→Orders rule matched Orders.order_number against the new
Delivery record's relation projection. The automation ran about 140 ms before the
record link was inserted, so it matched zero target rows while logging `ok:true`.

**How to apply:** Keep create-only business rules on `record_created`; do not
substitute `record_updated`, because unrelated later edits would retrigger them.
The creation flow must give relation-dependent rules the creation-time relationship
state while preserving exactly one create-event execution. Ordinary link or field
updates must not substitute for creation. Action diagnostics should include the
matched-row count so a zero-match no-op is visible.

## Page-TARGET mappings (update_records_where → sibling page-field propagation)

A mapping can also WRITE to a page-local field (`targetFieldSource:"page"` +
`targetPageId`), honored ONLY by `update_records_where` (create_record has no
existing records to attach page values to → rejected). Use case: a
`page_field_changed` trigger propagates the changed page value to sibling records of
the same group (matched by e.g. an `order_number` relation) by writing the SAME page
field on each matched record.

**Target boundary differs from source boundary.** A page SOURCE
(`sourceFieldSource:"page"`) mirrors the *automation's own* entity. A page TARGET
must mirror the ACTION's `targetEntityId`, which may differ from the automation
entity. So `validateSpec` resolves target mirror pages with a SEPARATE per-target-
entity cache (`targetMirrorPageIds`/`checkTargetPageRef`) — never reuse the
automation-entity `mirrorPageIds` set for target validation.

**How the engine applies it:** mappings are bucketed — entity-field values →
`systemUpdateRecord` (skipped when empty), page-target writes → `systemSetPageValue`
per matched row, passing `action.targetEntityId` (which re-verifies the mirror
boundary at run time). Convergence relies on `systemSetPageValue` only emitting its
change event on an ACTUAL diff (a sibling already holding the value writes nothing →
no re-trigger), plus the existing ALS depth/chain guards.

**Mapping-loop gotcha:** when `targetFieldSource==="page"`, SKIP the entity-field
`targetKeys.has(targetFieldKey)` check — the target key is a page-field key, not an
entity field, so the entity check would wrongly reject it.

**Frontend boundary:** page-target options must be derived from the ACTION's target
entity, not from the automation entity. Cross-entity page targets are valid and
must remain visibly editable; while page metadata loads, never reinterpret an
existing page-target mapping as an entity-field mapping.

**Orphan-key fail-close (metadata drift):** `systemSetPageValue` merges the new
value onto the stored page-values map and re-validates the WHOLE map with
`validatePageValues`, which REJECTS any unknown key. A page field deleted/renamed
after values were stored leaves orphan keys behind, so a sibling still carrying a
stale key would fail the cascade write (`ok:false`) even though the automation isn't
touching that key — symptom: automation fires but nothing propagates, run status
`error`, log `systemSetPageValue: validation failed / Unknown page field: <key>`.
Fix: strip the stored map to currently-active page-field keys before merge+validate;
orphans then self-heal (dropped on the next system write). The manual HTTP PUT path
hides this because it validates only the incoming payload, which never carries the
orphan.

**Required fields on system writes:** systemUpdateRecord enforces required-ness ONLY for the keys the automation itself sets (validateValues optional `requiredOnlyKeys`). Pre-existing empty required fields (legacy imports) must not block unrelated automation updates; user-facing PUT/POST and systemCreateRecord stay strict. Explicitly clearing a required key is still blocked.

## Formula sources & "this record" match

- Mapping `sourceType:"field"` now computes FUNCTION (formula) source fields on the fly via `buildFormulaScope` (`formulaDefsOf` in automations-engine.ts) — entity fields and page-local fields alike (page scope = entity values + page values + formula defs from both sides). Relation/lookup stay fail-closed. Validation/UI allow function only as a READ source (`readableOnly` in PageFieldSelect), never as a write target. Combined templates still do NOT compute formulas (display map reads stored values only).
- Special `update_records_where` match key `__record_id__` (`CONDITION_RECORD_ID_KEY`): candidate row id vs the TRIGGERING record id, eq/neq only, no value stored; validated to own-entity targets. This is how an automation updates "the same record" (incl. its page fields) without needing a unique key field.
- Execution order: automations run per event ordered by (sortOrder, id) — id tiebreak is MANDATORY. Ties at sortOrder=0 previously got arbitrary pg order, so a later-created field_changed rule could run before a record_updated rule that overwrites the same target field, silently "breaking" old automations.
- update_records_where and the date_reached sweep INCLUDE archived rows (user decision, Aug 2026): automations must keep data consistent even for records already swept to archive. Previously archived rows were skipped, causing "automation didn't fire" reports.
- Trigger `manual_button`: runs only from a record-card button; listing needs entity view, running needs record UPDATE access (activityAccess.canWrite), then actions run as SYSTEM with the presser as actor. Never fired by the event bus or scheduler.
- create_record with `linkBackFieldKey`/`copyLines` takes a separate all-or-nothing transaction path (new record + reference copies + back-link + copied positions + "done" status of source positions). Relation→relation mappings copy link ids; lookup sources copy the RAW linked value (labels would break user/select fields). Source positions are row-locked so concurrent presses cannot copy the same position twice. **Why:** approved data must be copied, not linked — later КП edits must not alter the order.

- `manual_button` trigger `runOn: "card_save"` hides the button; the client runs it right after a successful card PUT (edit dialog). `copyLines.requireLines` with nothing eligible is a quiet "skipped" run (`nothingToCopy`), not an error — so every save can safely re-run it. `copyLines.sourceLinkFieldKey` links each source position to the created record inside the same transaction. **Why:** user wanted the доп. КП created on save, with no separate button and no duplicate КП.

**Copy-on-select applies to automation-created records too.** "Подстановка с сохранением" (copyValueConfigJson) used to be client-only, so records created by create_record/copyLines got the relation link but none of the copied catalogue values. The server now fills such empty fields from the single linked record after the mapping is applied. Explicitly mapped values win. **Why:** a доп. КП built from замер positions arrived without артикул/цены/ед. изм. (Dec 2026).

**page_ref fields in automations.** A page_ref field stores nothing on its own page, so automations used to read it as empty and still report "success" with nothing written. Page contexts now resolve page_ref aliases (same record, source page) as system before conditions and mappings run. **Why:** «Оплачено = Стоимость Джеки» silently wrote nothing (Dec 2026).
