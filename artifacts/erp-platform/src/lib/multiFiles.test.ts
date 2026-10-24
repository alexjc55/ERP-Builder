import assert from "node:assert/strict";
import test from "node:test";
import {
  addFileEntry,
  cleanDocumentTypes,
  normalizeDocumentTypes,
  normalizeFileEntries,
  patchEntryFile,
  removeFileEntry,
  replaceEntryFile,
  setEntryTags,
  setEntryType,
} from "./multiFiles.ts";

const a = { kind: "server", path: "/objects/a", name: "a.pdf" };
const b = { kind: "server", path: "/objects/b", name: "b.pdf" };
const c = { kind: "gdrive", fileId: "g1", name: "c.pdf", pendingRename: true };

test("add entry keeps stable id, strips pendingRename", () => {
  const list = addFileEntry([], "t1", c, "e1");
  assert.equal(list[0].id, "e1");
  assert.equal(list[0].typeId, "t1");
  assert.equal("pendingRename" in list[0].file, false);
  assert.deepEqual(list[0].versions, []);
});

test("revision appends old current to versions, preserving history", () => {
  let list = addFileEntry([], "t1", a, "e1");
  list = replaceEntryFile(list, "e1", b);
  list = replaceEntryFile(list, "e1", c);
  assert.equal(list[0].id, "e1");
  assert.deepEqual(list[0].versions, [a, b]);
  assert.equal(list[0].file.name, "c.pdf");
});

test("tags and type are metadata only, file untouched", () => {
  let list = addFileEntry([], "t1", a, "e1");
  list = setEntryTags(list, "e1", [" x ", "x", "", "y"]);
  list = setEntryType(list, "e1", "t2");
  assert.deepEqual(list[0].tags, ["x", "y"]);
  assert.equal(list[0].typeId, "t2");
  assert.equal(list[0].file, a);
});

test("patch does not create revision; remove drops only target", () => {
  let list = addFileEntry(addFileEntry([], "t1", a, "e1"), "t1", b, "e2");
  list = patchEntryFile(list, "e1", { ...a, name: "renamed.pdf" });
  assert.deepEqual(list[0].versions, []);
  list = removeFileEntry(list, "e1");
  assert.deepEqual(list.map((e) => e.id), ["e2"]);
});

test("normalize tolerates garbage", () => {
  assert.deepEqual(normalizeFileEntries(null), []);
  assert.deepEqual(normalizeFileEntries({ kind: "server" }), []);
  const out = normalizeFileEntries([{ id: "e", typeId: "t", file: a, tags: ["q", 1], versions: [b, 2] }, { id: 3 }]);
  assert.equal(out.length, 1);
  assert.deepEqual(out[0].tags, ["q"]);
  assert.deepEqual(out[0].versions, [b]);
});

test("document types normalize and clean like single file config", () => {
  assert.deepEqual(normalizeDocumentTypes({}), []);
  const cleaned = cleanDocumentTypes([
    { id: "t1", name: " Contract ", allowedSources: ["server"], driveFolderId: "d", localFolderId: 4, nameTemplateJson: [{}] },
    { id: "t2", name: "  " },
    { id: "t1", name: "dup" },
    { id: "t3", name: "Scan", allowedSources: ["gdrive"], driveFolderId: "d", localFolderId: 4, nameTemplateJson: [] },
  ]);
  assert.deepEqual(cleaned, [
    { id: "t1", name: "Contract", allowedSources: ["server"], localFolderId: 4 },
    { id: "t3", name: "Scan", allowedSources: ["gdrive"], driveFolderId: "d" },
  ]);
});

import { entryTypeKnown, promoteEntryVersion } from "./multiFiles.ts";

test("promote older version keeps every file in history", () => {
  let list = addFileEntry([], "t1", a, "e1");
  list = replaceEntryFile(list, "e1", b);
  list = replaceEntryFile(list, "e1", c); // versions [a, b], current c
  list = promoteEntryVersion(list, "e1", 0);
  assert.equal(list[0].file, a);
  assert.equal(list[0].versions.length, 2);
  assert.deepEqual(list[0].versions.map((v) => v.name), ["b.pdf", "c.pdf"]);
  assert.deepEqual(promoteEntryVersion(list, "e1", 9), list);
});

test("unknown type detection", () => {
  assert.equal(entryTypeKnown([{ id: "t1" }], "t1"), true);
  assert.equal(entryTypeKnown([{ id: "t1" }], "gone"), false);
});
