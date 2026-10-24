import { test } from "node:test";
import assert from "node:assert/strict";
import { validateMultipleFiles, multipleFileReferences, multipleFilesConfigError } from "./multiple-files";
import { validateFileValue, removedFileEntries } from "../routes/records";

const field = { fieldKey: "docs", fileConfigJson: { documentTypes: [
  { id: "drawing", name: "Drawing", allowedSources: ["server"] },
  { id: "contract", name: "Contract", allowedSources: ["link", "gdrive"] },
] } };
const file = { kind: "server", path: "/local/files/a.pdf", name: "a.pdf" };
const entry = { id: "a", typeId: "drawing", tags: ["ready"], file, versions: [] };
const validate = (raw: unknown, previous?: unknown, enabled = true, f = field) => validateMultipleFiles(f, raw, enabled, previous, validateFileValue);

test("multiple files enforce source rules per type, unique document identity and tag bounds", () => {
  assert.deepEqual(validate([entry]), [entry]);
  assert.equal(typeof validate([{ ...entry, typeId: "contract" }]), "string");
  assert.equal(typeof validate([entry, entry]), "string");
  assert.equal(typeof validate([{ ...entry, tags: ["x".repeat(61)] }]), "string");
  assert.equal(typeof validate([{ ...entry, file: { kind: "link", url: "javascript:alert(1)" } }]), "string");
  assert.equal(typeof validate([{ ...entry, typeId: "missing" }]), "string");
  assert.equal(typeof validateMultipleFiles({ ...field, isRequired: true }, [], true, [], validateFileValue), "string");
});

test("revision replacement retains history, remains readable and survives configuration changes", () => {
  const next = { ...entry, file: { ...file, path: "/local/files/b.pdf" }, versions: [file] };
  assert.deepEqual(validate([next], [entry]), [next]);
  assert.equal(typeof validate([{ ...next, versions: [] }], [entry]), "string");
  assert.deepEqual(multipleFileReferences([next]), [next.file, file]);
  assert.deepEqual(multipleFileReferences([{ tags: [file], arbitrary: file }]).filter(Boolean), []);
  const changed = { ...field, fileConfigJson: { documentTypes: [] } };
  assert.deepEqual(validate([next], [next], true, changed), [next]);
  assert.equal(typeof validate([next], [], true, changed), "string");
  assert.deepEqual(validate([], [next]), []);
});

test("Drive disabled permits unchanged saved versions but rejects new Drive references", () => {
  const drive = { ...entry, typeId: "contract", file: { kind: "gdrive", fileId: "saved-id", name: "x.pdf" } };
  assert.deepEqual(validate([drive], [drive], false), [drive]);
  assert.equal(typeof validate([drive], [], false), "string");
});

test("multiple-files configuration requires nonempty uniquely identified types", () => {
  assert.equal(multipleFilesConfigError("file", {}), null);
  assert.equal(multipleFilesConfigError("files", field.fileConfigJson), null);
  assert.ok(multipleFilesConfigError("files", {}));
  assert.ok(multipleFilesConfigError("files", { documentTypes: [field.fileConfigJson.documentTypes[0], field.fileConfigJson.documentTypes[0]] }));
});

test("replacing a current file does not trash retained versions; deleting a document accounts for all versions", () => {
  const nextFile = { ...file, path: "/local/files/b.pdf" };
  const next = { ...entry, file: nextFile, versions: [file] };
  assert.deepEqual(removedFileEntries({ docs: [entry] }, { docs: [next] }), []);
  assert.deepEqual(removedFileEntries({ docs: [next] }, null).map(e => e.file.path).sort(), [file.path, nextFile.path].sort());
  assert.deepEqual(removedFileEntries({ docs: [entry] }, { anotherField: file }), []);
  assert.deepEqual(removedFileEntries({ docs: [{ ...entry, file: { kind: "link", url: "https://example.test" } }] }, null), []);
});
