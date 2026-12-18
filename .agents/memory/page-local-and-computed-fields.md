---
name: Page-local fields, conditional formatting, function fields
description: Durable rules for mirror-page page-local fields, per-field conditional formatting, and the function/formula field type in the ERP builder.
---

# Page-local fields (mirror pages)

A mirror page can carry its own extra columns that do NOT live on the source
entity. These are page-scoped field definitions plus a separate per-(page,record)
JSONB value map, kept fully distinct from the mirrored entity's own field values.

- Add-column on a mirror page must write a page-local field, never a field on the
  source entity. The records table merges entity values + page values at render
  time (`allValues = { ...entityValues, ...pageValues }`), and that merged map is
  what formulas and conditional formatting read.
- Page values are stored as a whole JSONB map per (page, record); inline edits
  must merge the existing map with the single edited key before writing (deleting
  the key when the new value is empty), not overwrite the map.
- Page-local columns must look identical to entity columns (no distinct color or
  badge icon); they get the same setup-mode reorder arrows as entity columns, but
  driven by the page-fields reorder endpoint (swap sortOrder of the two neighbors).
- Creating a row on a mirror page is inherently a TWO-step write: create the
  entity record, then write its page values keyed by the new record id. There is
  no single combined endpoint — page values always live in a separate table — so
  this is non-atomic by design (same as inline page-cell edits). If step two
  fails, the record exists with empty page fields and the user fills them inline;
  surface the second-step error and keep the save control disabled while either
  mutation is pending.

**Why:** the user explicitly required page-local fields with *separate* value
storage so a mirror page can extend a shared entity view without mutating the
underlying entity or other pages that mirror it.

## Requiredness on page fields is a CLIENT-SIDE hint only (never a server hard-block)

`validatePageValues` (the page record-values PUT) must NOT reject on `isRequired`.
It type-validates whatever keys are provided and skips empties.

**Why:** page values are filled *incrementally* — inline, one cell at a time —
and a mirror-page row is created as a two-step, non-atomic write (entity record
first, page values after). There is no single moment where the whole page-value
map is submitted. If the server enforced `isRequired` across all active page
fields, the first single-cell save of a required field would fail because the
OTHER still-empty required fields look "missing" → the row becomes unfillable.
This bit real usage: adding required page fields to a page with pre-existing rows
made those rows impossible to edit inline ("Не удалось сохранить значение").
This DIVERGES from the entity records path (`records.ts`), which DOES hard-enforce
required — but entity records have an atomic create (the add-row modal submits all
required fields at once), so inline edits merge into an already-complete map. Page
values have no such atomic gate, so the same rule cannot apply. Keep required as a
cosmetic hint in the add-row UI if desired; do not reintroduce the server block.

Requiredness is instead enforced in the CLIENT: an inline page-cell edit that
would leave any required page field empty opens a "fill all required" dialog
(seeded with the record's current page values + the edit) that blocks Save until
every required field is non-empty, then writes the whole map in one request.
After all required are filled, single-cell inline edits save directly again. This
gives real required enforcement at the UI without the server-side deadlock, and
leaves the write path open for the upcoming page-field automations (system writes
that may legitimately set page fields partially).

## RBAC is a hard server boundary on page-value endpoints (do not regress)

The page-local record-values API is NOT admin-only metadata — it carries real
record data, so it must mirror the entity records' RBAC exactly:

- Resolve the page's `mirrorEntityId` first; reject non-mirror pages (400) and
  missing pages (404). Page-local values only exist on mirror pages.
- GET record-values: require record `view` on the mirrored entity, and constrain
  results by joining to `entity_records` on `entityId === mirrorEntityId` plus the
  own-scope SQL predicate when scope is `own`. Never return rows the caller can't
  see.
- PUT record-values: verify the target record's `entityId === mirrorEntityId`
  (reject cross-entity writes — IDOR), require record `update`, and reject
  non-owned records under `own` scope (404 mask).
- GET fields-metadata mirrors the same view boundary (gate by mirrored-entity
  `view`) so column definitions aren't leaked to users who can't see the entity.
- Read-only guests are already blocked from the PUT at `requireAuth` (only GET +
  `/records/query` POST are allowed); rely on that, but still enforce per-entity
  RBAC for normal users.

**Why:** first implementation used `requireAuth` only — architect flagged a full
RBAC bypass + IDOR + bulk data overexposure. Any new page-data endpoint must
re-derive the mirrored entity and apply the entity's record/own-scope rules.

# Color pickers must be in-DOM, not native `<input type="color">`

Conditional-formatting (and any) color pickers use react-colorful's
`HexColorPicker` inside a popover, plus a hex text input — never a native
`<input type="color">`.

**Why:** the native color input delegates to the OS color dialog, which is
unreliable/blocked inside the Replit preview iframe (and cross-origin embeds):
the eyedropper is disabled and custom-color selection silently fails, leaving
users stuck on preset swatches.

**How to apply:** for any new color-picking UI in a web artifact, reach for
react-colorful (tiny, dependency-free, auto-injects its own CSS) rendered in the
DOM; keep a hex text field alongside for paste/type. Do not reintroduce
`<input type="color">`.

# Conditional formatting per field

Each field (entity field and page field) can carry `formatRulesJson`: ordered
rules with an operator + comparison value producing a cell background and/or a row
background. Formatting is computed client-side over the merged `allValues`, so a
function field's computed result and a page field's value can both drive colors.

# Function / formula field type

`function` is a computed, read-time-only field type with a `formulaConfigJson`
expression. It is NEVER stored: server validation skips `function` fields on both
the entity records path and the page-values path, and the UI renders it
non-editable (no inline edit, read-only placeholder in the add-row draft).

**Deviation / known limitation:** formulas currently resolve same-record refs
only (entity + page merged values of the same row). Cross-entity / cross-record
references are deferred (tracked as a follow-up), not implemented.

## Non-value-backed page field types: function, relation, lookup

`validatePageValues` (page_record_values writes) SKIPS `function`, `relation`, and
`lookup` page fields — none of them is ever stored in the page value map. `lookup`
is the newest: a read-only projection of a linked record's field (see
`page-relation-fields.md` for the full relation/lookup + page-source `relatedPageId`
contract). When adding any future derived/read-only page field type, add it to the
`validatePageValues` skip set AND keep it out of the page-local totals/formula merge,
mirroring how `function`/`relation` are handled.

## Formula-helper chips must mirror the eval context exactly

The formula editor's clickable field chips (insert `{key}` at caret) must offer
EXACTLY the keys the evaluator can resolve, no more:

- Entity-field dialog: the entity's own fields, excluding the field being edited
  and any `function`-type fields.
- Page-field dialog on a mirror page: the merged set the evaluator sees —
  page-local non-function fields PLUS the mirrored source-entity fields — and it
  must be de-duplicated by key with **page-local precedence**, matching the
  values merge `{...source, ...page}` (a page-local key shadows a same-key source
  field). Deduping also prevents duplicate React keys on the chip list.
- Always exclude `function`-type fields from suggestions: their computed values
  are never written into the values map, so a formula referencing one resolves to
  empty.

**Why:** suggesting a key the evaluator can't resolve (e.g. a function field, or
a source key shadowed by a page-local one) produces silently-wrong formulas.

## Column totals evaluate over RAW values (including hidden fields) — by product decision

A `function`/formula field can opt into a column total (`showColumnTotal`), summed
server-side over the FULL filtered set in `records/query`. The formula total
evaluates per row over the **raw** `valuesJson`, INCLUDING fields hidden for the
viewer. Do NOT strip hidden fields before summing.

**Why:** a column total must be the *true* total. Silently dropping a hidden
field's contribution produces an under-count the viewer cannot detect — explicitly
rejected by the product owner as dangerous for financial data (a wrong sum has
serious consequences). The accepted trade-off: the aggregate may reflect data the
viewer cannot see per-row. Correctness of the total beats aggregate confidentiality
here. (This reverses an earlier strip-hidden decision — do not reintroduce the strip.)

**How to apply:** the pure evaluator lives in `@workspace/formula` (shared by
erp-platform client and api-server). Per-row results the client shows are still
computed over hidden-stripped maps (the hard per-row boundary stays), so per-row
values may not sum to the displayed total — that inconsistency is intended.

## Page-local (mirror-page) field totals ARE computed

`records/query` also computes totals for page-local fields when `body.data.pageId`
is set: `number` page fields sum `page_record_values`; `function`/formula page
fields evaluate over the MERGED `{...entityValues, ...pageValues}` per row (same
merge the client uses). Row-scope/own-scope/hidden-row-status are inherited via the
shared `where` (so mirror pages are covered — `where` targets the page's effective
entity). A page total is only produced when the page field is visible to the viewer
(`mostPermissiveFieldPerm(view) !== "hidden"`).

**Key collision rule:** page totals are keyed `pf:<pageFieldId>` in `numericTotals`
(NOT by `fieldKey`) so they never clobber an entity total when a page field shares a
key with an entity field. The client reads page-column totals by that same
`pf:<id>` key. `numericTotals` is a free map (`additionalProperties: number`), so
prefixed keys need no OpenAPI change — but server and client must stay in lockstep.

## Formula column total must round per-row to `decimals` BEFORE summing

A `function`/formula field with a `decimals` setting renders each per-row value
via `formatFormulaResult -> toFixed(decimals)`. The column total must therefore
round EACH per-row result to `decimals` before summing (then clean the final sum
to `decimals`), not sum raw full-precision then round once — `round(Σ raw)` drifts
from `Σ round(row)` and shows a total that doesn't match the visible column.

**Why:** finance users expect the total to equal the sum of what they see per
row; an off-by-rounding total looks like a bug.

**How to apply:** in `records.ts`, BOTH the entity formula-total block and the
page-local formula-total block compute `d = normalizeDecimals(cfg.decimals)` up
front and add `d != null ? Number(out.toFixed(d)) : out` per row. Keep the two
blocks in lockstep. Number-field totals are exact SQL sums and need no rounding
(number fields have no `decimals` option).

## Number input is canonical dot-decimal, locale-independent (no commas)

Number entry in `EntityRecords.tsx` does NOT use native `<input type=number>`
(its decimal separator is locale-dependent — a comma typed in a dot-locale
browser is silently dropped). Both surfaces (modal `NumberInput` + the inline
`InlineCellEditor` number branch) use a controlled text input + `inputMode=
"decimal"` and `sanitizeNumberInput`. Comma handling is REJECT, not strip: a
typed comma is `preventDefault`-ed on keydown, and a comma-bearing paste returns
without updating (the controlled input reverts) — never rewrite "1,5" to "15".

## Page-field defaults (create-time)

- `applyPageFieldDefaults` (api-server lib/page-field-defaults.ts) persists page-field defaults into page_record_values at RECORD CREATION for ALL mirror pages of the entity — called from the create route and automations create_record; best-effort, never blocks creation. Explicit stored values win. Import intentionally NOT covered (admin-authoritative data as-is).
- Default is stored as the RAW value string (select option value, "true"/"false"); PageFieldConfigDialog edits it with a type-aware control. Defaults are NOT display fallbacks — old records stay empty unless backfilled.

## File-type page fields (Aug 2026)

- Page fields support fieldType "file" (same polymorphic server/gdrive/link value union as entity fields), stored in page_record_values; per-field config in page_fields.file_config_json.
- One validator: records.ts exports `validateFileValue` (takes minimal FieldLike) — validatePageValues has the file case and needs (gdriveModuleEnabled, prevValues); every page-value write path (PUT route, automations systemSetPageValue) must pass them.
- Object serving + Drive proxy boundary now ALSO scans page_record_values: shared `canReadFileViaPageValues` in storage.ts (record view via effectiveRecordPerm w/ pageId, page-field hidden check, own-scope, AND hiddenRowStatusIds — status-hidden rows must not disclose file bytes).
- Trash: `trashRemovedPageServerFiles` (records.ts, structural actor so automations can call it without a Request) must run on PUT values replace/clear, automation page writes, and record delete (snapshot page_record_values BEFORE the delete — FK cascade wipes it).
- File stays OUT of: PAGE_FILTERABLE_TYPES, import (NON_IMPORTABLE), pivot dims, dashboard metrics. Page gdrive uploads have no rename-on-save (pendingRename dropped by validator; acceptable v1).

## Per-role access on page fields (Aug 2026)

- page_fields.permissions_json is enforced for ALL field types: list route strips hidden; PUT /pages/:id/records/:id/values rejects changes to view/hidden fields and PRESERVES stored values the caller can't edit (the PUT replaces the whole map — without preservation a viewer's resave wipes hidden values).
- Client caveat: EntityRecords casts page fields to synthetic Field with `permissionsJson: {}` — entity-field UI perm checks do NOT apply; page cells use the dedicated `pageFieldReadOnly(pf)` mirror. Any new page-cell edit surface must call it.
- Config dialog shows the roles block for every type (was relation/lookup only).

## Record-table page values use a requested row universe

**Rule:** Display-only page values may use the requested row subset, but totals
and group winners must retain their full permission-filtered universe. Active
and archived rows must not share an archive-broadened formula dependency scope.
Existing-row page writes require an authoritative value scope and CAS token;
absence must be distinguishable from every persisted row version.

**Why:** A global archive flag made active formula results change merely because
an unrelated archived row was included in the same response. Bounding display
reads without preserving aggregate scope would instead produce plausible wrong
totals. Reusing the first persisted version for absence lets a stale empty read
overwrite the first real write without producing a conflict.

**Date settings parity:** Keep date and date-time default controls identical for entity and page-local fields.
**Why:** The owner specifically objected to two different ways of selecting today's date depending on where the field lives.
**How to apply:** Keep one shared editor for both surfaces; never require users to enter a token by hand.
