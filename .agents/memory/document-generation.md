---
name: Document generation
description: Non-obvious lifecycle, authority, and conversion boundaries for the DOCX/PDF module.
---

Published template revisions are immutable and contain only the DOCX design plus variable/collection mappings. Output format, destination, managed folder, target file field, filename, and overwrite policy belong to each automation action.

**Why:** One published design must be reusable by different automations without duplicating revisions or coupling document content to a storage destination.

**How to apply:** Template publication validates every detected tag and mapping. Any new output option must extend the automation action and manual-generation input, not revision persistence.

Automation rendering is intentionally AS SYSTEM, while interactive test/generate requests must re-apply the caller's complete source and linked-record boundaries. Both paths must use the same authoritative formula, page-local, relation, lookup, status, and system-value materialization.

**Why:** Automations are privileged technical operations, but the admin capability alone must not let an interactive caller extract fields or linked rows they cannot otherwise read.

**How to apply:** Keep authority explicit at the render-data boundary. Never fall back to reading raw record JSON for convenience.

Interactive collection previews accept the editor's current mapping but must pass every mapped, filtered, and sorted linked field through the same direct-generation boundary before calling the shared render-data builder. Preview output is rendered text only, never raw objects.

**Why:** A hidden field can leak influence through filtering or ordering even when it is not displayed, and raw file/relation objects can expose internal paths or identifiers.

**How to apply:** Validate raw mapping payloads against the revision manifest; authorize relation fields, linked rows/statuses, page-local sources, filter keys, and sort keys. Serialize preview cells with the DOCX scalar-text rule.

PDF conversion is allowed only through a network-isolated, filesystem-restricted LibreOffice sandbox and must fail closed when the host cannot provide that isolation.

**Why:** DOCX is attacker-controlled input processed by a large native parser; tag validation and archive limits do not replace process isolation.

**How to apply:** Never add a direct LibreOffice fallback. Production hosts must support the configured Bubblewrap isolation; verify conversion there after infrastructure changes.

External DOCX package relationships remain fail-closed except for standard Transitional/Strict OOXML hyperlink relationships targeting valid `http`, `https`, `mailto`, `tel`, or `whatsapp` URIs.

**Why:** Business templates commonly contain clickable website, email, phone, and WhatsApp links; hyperlink relationships are not fetched during sandboxed rendering. Broad relationship-type exceptions would reopen SSRF/local-file risks.

**How to apply:** Parse relationship XML and attributes strictly; allow these schemes only for exact standard hyperlinks. Reject DTDs, malformed/spoofed attributes, file/FTP/custom schemes, and all external images/templates/resources.

Every immutable template revision keeps its source DOCX downloadable through an authenticated `documentGeneration`-admin API, including archived/published revisions and when the module is read-only.

**Why:** Administrators may need to recover, edit, and upload a template source long after its original local copy is lost; disabling writes must not make recovery impossible.

**How to apply:** Serve root-confined stored bytes as a private attachment by revision ID. Never expose or redirect to the internal storage path; uploading the edited file creates a new immutable draft and reuses the current mapping form.

Generated-document filenames use the same section model as upload naming, but automation execution is server-authoritative; legacy string templates remain valid indefinitely.

**Why:** Test generation and automations must resolve field fallbacks, actor, date, hash, sanitization, and extension consistently without breaking saved automations.

**How to apply:** Persist structured document names as `{sections:[...]}` and accept legacy strings. Validate raw API payloads before generated parsers can strip unknown keys; use one server resolver for test and live runs.

Test generation is an authenticated direct download and must never persist an output to Local or Drive storage or write the record file field.

**Why:** Stored file serving is intentionally authorized through a readable record-field reference; an unattached test upload is both inaccessible and orphaned.

**How to apply:** Return test bytes in the response, download them from the generated Blob client, and clean conversion temporaries before completing the request.

Collection blocks repeat one complete Word table row: the opening marker is in the first cell and the closing marker is in the last cell. Empty collections preserve one blank formatted row.

**Why:** This constraint makes pagination and formatting deterministic without implementing a browser Word editor or accepting ambiguous nested templates.

**How to apply:** Reject unsupported, nested, unmatched, duplicated, or cross-row collection markers before publication.

Resolving an orphaned Drive output is a cross-system protocol: persist a leased action claim before provider I/O, treat a delete claim as a writer-visible tombstone, and allow stale takeover only by the same action. Terminal resolution and its audit entry commit atomically.

**Why:** A crash can occur after Drive accepts a Trash request but before the ERP records completion. Letting another action replace that stale delete claim can remove the tombstone and later attach a trashed file; a separate audit commit can also leave an unaudited terminal action.

**How to apply:** Every path that can introduce a Drive file reference must lock newly introduced canonical file IDs in one global lexical union for the transaction and reject active delete claims or terminal deletions. Never hold a database transaction across OAuth or Drive calls.

The advisory-lock regression test must force an opposite-order interleaving with independent blockers on file IDs A and B; merely letting one writer acquire its whole union before starting the waiter cannot expose a deadlock.

**Why:** A superficially concurrent test still passes if the first transaction already owns both locks. Releasing A before B makes an unsorted pair of writers hold opposite locks and fail, while canonical ordering serializes both on A.

**How to apply:** Start reversed-order writers while A and B are blocked, release A, observe one writer holding A while waiting, then release B and require both transactions to finish within a bounded timeout.
Document display formatting must be explicit and scoped to output markers; raw field inputs for formulas, filtering, filenames and sorting must stay unchanged.

**Why:** Existing templates may rely on raw codes and IDs, while customer-facing offers require labels, Hebrew units and a local calendar date. Reference offers can have different payment terms and VAT than the source design.

**How to apply:** Use the template as the terms source, the example for row layout, and the stored offer VAT for calculations. Resolve linked display text through the same permission-aware projection as formula inputs.

Automations follow the latest published revision of the selected template, including previously configured actions. Never fall back to an older version when the newest fails.

**Why:** The user explicitly rejected manual version changes in automations because missed updates would produce incorrect documents.

**How to apply:** Resolve at action start, then use that immutable revision throughout generation, deduplication and history. Never redirect an authorized interactive test to a different revision.

Sales quotes on production must use Google Drive; in Replit generate locally on entering «Создание КП».

**Why:** The user wants the test server isolated from live storage.

**How to apply:** Upon production rollout map the quote document type and managed Drive folder explicitly; do not copy development folder IDs.
