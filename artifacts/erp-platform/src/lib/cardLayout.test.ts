import test from "node:test";
import assert from "node:assert/strict";
import {
  relatedTableTarget, parseCardLayout, presetLayout, copyLayout, boundFieldKeys, layoutIssues, normalizeUnknownBindings, moveBlock,
  makeBlock, insertBlock, cardStyleVars, type CardLayout,
} from "./cardLayout.ts";

const fields = [
  { fieldKey: "name", fieldType: "text", isActive: true, sortOrder: 1, isRequired: true },
  { fieldKey: "client", fieldType: "relation", isActive: true, sortOrder: 2 },
  { fieldKey: "old", fieldType: "text", isActive: false, sortOrder: 3 },
];

test("standard preset keeps every active field in order, single column", () => {
  const l = presetLayout(fields, "standard");
  assert.equal(l.tabs.length, 1);
  assert.equal(l.tabs[0].sections[0].columns, 1);
  assert.deepEqual(l.tabs[0].sections[0].blocks.map(b => b.fieldKey), ["name", "client"]);
  assert.deepEqual(cardStyleVars(l), {});
});

test("sectioned preset splits relations into a separate section", () => {
  const l = presetLayout(fields, "sectioned");
  assert.equal(l.tabs[0].sections.length, 2);
  assert.deepEqual(l.tabs[0].sections[1].blocks.map(b => b.fieldKey), ["client"]);
});

test("copy to another entity keeps shape and clears bindings", () => {
  const src = presetLayout(fields, "sectioned");
  src.tabs[0].sections[0].blocks.push({ ...makeBlock("text"), text: { ru: "Примечание" } });
  const copy = copyLayout(src, false);
  assert.equal(copy.tabs[0].sections.length, src.tabs[0].sections.length);
  assert.equal(copy.tabs[0].sections[0].blocks.length, src.tabs[0].sections[0].blocks.length);
  assert.equal(boundFieldKeys(copy).size, 0);
  assert.equal(copy.tabs[0].sections[0].blocks.at(-1)?.text?.ru, "Примечание");
  assert.notEqual(copy.tabs[0].id, src.tabs[0].id);
  assert.equal(boundFieldKeys(src).size, 2, "source untouched");
});

test("copy within entity keeps bindings with fresh ids", () => {
  const src = presetLayout(fields);
  const copy = copyLayout(src, true);
  assert.deepEqual([...boundFieldKeys(copy)], ["name", "client"]);
  assert.notEqual(copy.tabs[0].sections[0].blocks[0].id, src.tabs[0].sections[0].blocks[0].id);
});

test("blank/unknown slots and required coverage are not issues; duplicates are", () => {
  let l: CardLayout = presetLayout(fields);
  const sec = l.tabs[0].sections[0].id;
  l = insertBlock(l, sec, 0, makeBlock("field", null));
  l = insertBlock(l, sec, 0, makeBlock("field", "client"));
  l.tabs[0].sections[0].blocks = l.tabs[0].sections[0].blocks.map(b => b.fieldKey === "name" ? { ...b, modes: ["view", "edit"] } : b);
  l = insertBlock(l, sec, 0, makeBlock("relatedTable", "ghost"));
  const kinds = layoutIssues(l, fields).map(i => i.kind).sort();
  assert.deepEqual(kinds, ["duplicate"]);
  const copied = copyLayout(l, false);
  assert.deepEqual(layoutIssues(copied, fields), []);
  const norm = normalizeUnknownBindings(l, fields);
  assert.equal(norm.tabs[0].sections[0].blocks.find(b => b.kind === "relatedTable")!.fieldKey, null);
  assert.equal(normalizeUnknownBindings(copied, fields), copied);
});

test("moveBlock within a section respects drop-before semantics", () => {
  const l = presetLayout([...fields, { fieldKey: "c", fieldType: "text", isActive: true, sortOrder: 4 }]);
  const sec = l.tabs[0].sections[0];
  const moved = moveBlock(l, sec.blocks[0].id, sec.id, 2);
  assert.deepEqual(moved.tabs[0].sections[0].blocks.map(b => b.fieldKey), ["client", "name", "c"]);
});

test("parse rejects malformed layouts and normalizes defaults", () => {
  assert.equal(parseCardLayout(null), null);
  assert.equal(parseCardLayout({ version: 2, tabs: [] }), null);
  const parsed = parseCardLayout({ version: 1, tabs: [{ id: "t", title: {}, sections: [{ id: "s", title: {}, columns: 9, blocks: [{ id: "b", kind: "field", fieldKey: "x" }] }] }] });
  assert.equal(parsed?.style, "standard");
  assert.equal(parsed?.tabs[0].sections[0].columns, 3);
  assert.deepEqual(parsed?.tabs[0].sections[0].blocks[0].modes, ["view", "create", "edit"]);
});

// ---- rows -------------------------------------------------------------------
import {
  packRows, convertSectionToRows, addRow, removeRow, moveRow, setRowColumns, moveBlockToRow,
  moveBlockAcrossRows, removeBlock as rmBlock, layoutIssues as issuesOf, layoutIsWide, copyLayout as copyL, parseCardLayout as parseL,
} from "./cardLayout.ts";

const blk = (id: string, span = 1) => ({ id, kind: "field", fieldKey: id, span, modes: ["view", "create", "edit"], columns: [] });
const rowsLayout = () => parseL({
  version: 1, style: "standard", customStyle: {},
  tabs: [{ id: "t", title: {}, sections: [{ id: "s", title: {}, columns: 1,
    blocks: ["a", "b", "c", "d", "e", "f", "g", "h", "i"].map(x => blk(x)),
    rows: [
      { id: "r1", columns: 2, blockIds: ["a", "b"] }, { id: "r2", columns: 1, blockIds: ["c"] },
      { id: "r3", columns: 3, blockIds: ["d", "e", "f"] }, { id: "r4", columns: 2, blockIds: ["g", "h"] },
      { id: "r5", columns: 1, blockIds: ["i"] },
    ] }] }],
})!;
const sec = (l: CardLayout) => l.tabs[0].sections[0];

test("rows 2,1,3,2,1 parse intact and drive the wide flag", () => {
  const l = rowsLayout();
  assert.deepEqual(sec(l).rows!.map(r => r.columns), [2, 1, 3, 2, 1]);
  assert.equal(layoutIsWide(l), true);
  assert.deepEqual(issuesOf(l, []).filter(i => i.kind === "rowInvalid"), []);
});

test("malformed explicit rows reject the whole layout; absent rows stay legacy", () => {
  const mk = (rows: unknown, extra: Record<string, unknown> = {}) => parseL({ version: 1, style: "standard", customStyle: {}, tabs: [{ id: "t", title: {}, sections: [
    { id: "s1", title: {}, columns: 1, blocks: [blk("a"), blk("b")], rows, ...extra },
  ] }] });
  assert.ok(mk([{ id: "r", columns: 2, blockIds: ["a", "b"] }]));
  assert.equal(mk(undefined)!.tabs[0].sections[0].rows, undefined);
  assert.ok(mk([{ id: "r", columns: 2, blockIds: ["a", "b"] }, { id: "r2", columns: 1, blockIds: [] }]), "empty rows allowed");
  const bad: [string, unknown][] = [
    ["not array", {}],
    ["missing block", [{ id: "r", columns: 2, blockIds: ["a"] }]],
    ["duplicate ref", [{ id: "r", columns: 2, blockIds: ["a", "a", "b"] }]],
    ["unknown ref", [{ id: "r", columns: 2, blockIds: ["a", "b", "zz"] }]],
    ["cols 0", [{ id: "r", columns: 0, blockIds: ["a", "b"] }]],
    ["cols 4", [{ id: "r", columns: 4, blockIds: ["a", "b"] }]],
    ["cols float", [{ id: "r", columns: 1.5, blockIds: ["a", "b"] }]],
    ["cols string", [{ id: "r", columns: "2", blockIds: ["a", "b"] }]],
    ["empty id", [{ id: "", columns: 2, blockIds: ["a", "b"] }]],
    ["long id", [{ id: "x".repeat(101), columns: 2, blockIds: ["a", "b"] }]],
    ["dup row id", [{ id: "r", columns: 2, blockIds: ["a"] }, { id: "r", columns: 2, blockIds: ["b"] }]],
    ["row id = block id", [{ id: "a", columns: 2, blockIds: ["a", "b"] }]],
    ["row id = section id", [{ id: "s1", columns: 2, blockIds: ["a", "b"] }]],
    ["row id = tab id", [{ id: "t", columns: 2, blockIds: ["a", "b"] }]],
    ["no blockIds", [{ id: "r", columns: 2 }]],
    ["too many", [{ id: "r", columns: 2, blockIds: ["a", "b"] }, ...Array.from({ length: 100 }, (_, i) => ({ id: `e${i}`, columns: 1, blockIds: [] }))]],
  ];
  for (const [name, rows] of bad) assert.equal(mk(rows), null, name);
  const cross = parseL({ version: 1, style: "standard", customStyle: {}, tabs: [{ id: "t", title: {}, sections: [
    { id: "s1", title: {}, columns: 1, blocks: [blk("a")], rows: [{ id: "x", columns: 1, blockIds: ["a"] }] },
    { id: "s2", title: {}, columns: 1, blocks: [blk("c")], rows: [{ id: "x", columns: 1, blockIds: ["c"] }] },
  ] }] });
  assert.equal(cross, null, "row ids unique across sections");
  const blockLater = parseL({ version: 1, style: "standard", customStyle: {}, tabs: [{ id: "t", title: {}, sections: [
    { id: "s1", title: {}, columns: 1, blocks: [blk("a")], rows: [{ id: "c", columns: 1, blockIds: ["a"] }] },
    { id: "s2", title: {}, columns: 1, blocks: [blk("c")] },
  ] }] });
  assert.equal(blockLater, null, "row id vs later block id");
});

test("legacy conversion packs like non-dense CSS grid", () => {
  const s = { id: "s", title: {}, columns: 2, blocks: [blk("a"), blk("b", 2), blk("c"), blk("d"), blk("e", 3)] as any };
  const rows = packRows(s);
  assert.deepEqual(rows.map(r => r.blockIds), [["a"], ["b"], ["c", "d"], ["e"]]);
  assert.ok(rows.every(r => r.columns === 2));
  const legacy = parseL({ version: 1, style: "standard", customStyle: {}, tabs: [{ id: "t", title: {}, sections: [s] }] })!;
  assert.equal(sec(legacy).rows, undefined);
  assert.ok(sec(convertSectionToRows(legacy, "s")).rows);
});

test("row move/columns/delete preserve every field; blocks follow row order", () => {
  let l = rowsLayout();
  l = moveRow(l, "s", "r3", -1);
  assert.deepEqual(sec(l).blocks.map(b => b.id).join(""), "abdefcghi");
  l = setRowColumns(l, "s", "r2", 3);
  assert.equal(sec(l).rows!.find(r => r.id === "r2")!.columns, 3);
  l = removeRow(l, "s", "r1"); // first row: fields go to the row below
  assert.equal(sec(l).blocks.length, 9);
  assert.deepEqual(sec(l).rows![0].blockIds, ["a", "b", "d", "e", "f"]);
  l = removeRow(l, "s", "r5"); // fields go to the row above
  assert.deepEqual(sec(l).rows!.at(-1)!.blockIds, ["g", "h", "i"]);
  l = addRow(l, "s", 1);
  assert.deepEqual(sec(l).rows!.at(-1)!.blockIds, []);
});

test("only populated row cannot be removed", () => {
  let l = rowsLayout();
  for (const id of ["r2", "r3", "r4", "r5"]) l = removeRow(l, "s", id);
  assert.equal(sec(l).rows!.length, 1);
  assert.deepEqual(removeRow(l, "s", sec(l).rows![0].id), l);
});

test("move block between rows by DnD index and accessible controls", () => {
  let l = moveBlockToRow(rowsLayout(), "i", "s", "r1", 1);
  assert.deepEqual(sec(l).rows![0].blockIds, ["a", "i", "b"]);
  assert.deepEqual(sec(l).rows![4].blockIds, []);
  l = moveBlockToRow(l, "a", "s", "r1", 3);
  assert.deepEqual(sec(l).rows![0].blockIds, ["i", "b", "a"]);
  l = moveBlockAcrossRows(l, "c", -1);
  assert.deepEqual(sec(l).rows![0].blockIds, ["i", "b", "a", "c"]);
  l = moveBlockAcrossRows(l, "a", -1); // edge: new top row
  assert.deepEqual(sec(l).rows![0].blockIds, ["a"]);
  l = rmBlock(l, "a");
  assert.ok(!sec(l).rows!.some(r => r.blockIds.includes("a")));
  assert.deepEqual(issuesOf(l, []).filter(i => i.kind === "rowInvalid"), []);
});

test("copy keeps rows and slots with remapped ids", () => {
  const src = rowsLayout();
  for (const same of [true, false]) {
    const c = copyL(src, same);
    const s2 = sec(c);
    assert.deepEqual(s2.rows!.map(r => r.columns), [2, 1, 3, 2, 1]);
    assert.ok(s2.rows!.every(r => !r.id.startsWith("r") || r.id.startsWith("row_")));
    assert.deepEqual(s2.rows!.flatMap(r => r.blockIds), s2.blocks.map(b => b.id));
    assert.ok(!s2.blocks.some(b => b.id.length === 1));
    if (!same) assert.ok(s2.blocks.every(b => b.fieldKey === null));
  }
});

test("new presets put all fields of each section into ONE explicit row", () => {
  const many = [1, 2, 3, 4, 5].map(i => ({ fieldKey: `f${i}`, fieldType: i === 5 ? "relation" : "text", isActive: true, sortOrder: i }));
  const std = sec(presetLayout(many, "standard"));
  assert.deepEqual(std.rows!.map(r => [r.columns, r.blockIds.length]), [[1, 5]]);
  const cmp = sec(presetLayout(many, "compact"));
  assert.deepEqual(cmp.rows!.map(r => [r.columns, r.blockIds.length]), [[2, 5]]);
  const sl = presetLayout(many, "sectioned");
  assert.deepEqual(sl.tabs[0].sections.map(s => s.rows!.map(r => r.blockIds.length)), [[4], [1]]);
  for (const l of [presetLayout(many, "standard"), presetLayout(many, "compact"), sl]) {
    for (const s of l.tabs[0].sections) assert.deepEqual(s.rows!.flatMap(r => r.blockIds), s.blocks.map(b => b.id));
    assert.ok(parseCardLayout(JSON.parse(JSON.stringify(l))), "round-trips through strict parse");
    assert.deepEqual(layoutIssues(l, many).filter(i => i.kind === "rowInvalid"), []);
  }
  assert.ok(sec(presetLayout([], "standard")).rows!.length === 1);
});

test("legacy sections without rows are not converted by parse", () => {
  const raw = { version: 1, style: "standard", customStyle: {}, tabs: [{ id: "t", title: {}, sections: [{ id: "s", title: {}, columns: 2, blocks: [makeBlock("text"), makeBlock("text")] }] }] };
  assert.equal(parseCardLayout(raw)!.tabs[0].sections[0].rows, undefined);
});

test("presentation: legacy absent = modal, valid values kept, invalid dropped, copy retains", async () => {
  const { parseCardLayout, layoutPresentation, copyLayout, togglePresentation } = await import("./cardLayout.ts");
  const base = { version: 1, style: "standard", customStyle: {}, tabs: [{ id: "t1", title: {}, sections: [] }] };
  const legacy = parseCardLayout(base)!;
  assert.equal(legacy.presentation, undefined);
  assert.equal(layoutPresentation(legacy), "modal");
  assert.equal(layoutPresentation(null), "modal");
  for (const p of ["modal", "side", "fullscreen"] as const) {
    const l = parseCardLayout({ ...base, presentation: p })!;
    assert.equal(l.presentation, p);
    assert.equal(copyLayout(l, true).presentation, p);
    assert.equal(copyLayout(l, false).presentation, p);
    assert.equal(JSON.parse(JSON.stringify(l)).presentation, p);
  }
  assert.equal(parseCardLayout({ ...base, presentation: "drawer" })!.presentation, undefined);
  assert.equal("presentation" in copyLayout(legacy, true), false);
  assert.equal(togglePresentation("modal", "modal"), "fullscreen");
  assert.equal(togglePresentation("fullscreen", "modal"), "modal");
  assert.equal(togglePresentation("side", "side"), "fullscreen");
  assert.equal(togglePresentation("fullscreen", "side"), "side");
  assert.equal(togglePresentation("fullscreen", "fullscreen"), "modal");
  assert.equal(togglePresentation("modal", "fullscreen"), "fullscreen");
});

test("duplicate ids are repaired while content and style are preserved", async () => {
  const { normalizeDuplicateIds } = await import("./cardLayout.ts");
  const raw = {
    version: 1, style: "custom", customStyle: { accent: "#123456", radius: 6 }, presentation: "side",
    tabs: [
      { id: "main", title: { en: "Main" }, sections: [
        { id: "main", title: { en: "S" }, columns: 2, blocks: [
          { id: "b1", kind: "text", text: { en: "Hello" }, textStyle: { bold: true }, span: 2, modes: ["view"], columns: [] },
          { id: "b1", kind: "field", fieldKey: "name", span: 1, modes: ["view", "edit"], columns: [] },
        ], rows: [{ id: "r1", columns: 2, blockIds: ["b1", "b1"] }] },
      ] },
    ],
  };
  const before = JSON.stringify(raw);
  const fixed = normalizeDuplicateIds(raw) as typeof raw;
  assert.equal(JSON.stringify(raw), before, "input not mutated");
  const l = parseCardLayout(raw);
  assert.ok(l, "layout with colliding ids parses");
  const ids = [l!.tabs[0].id, l!.tabs[0].sections[0].id, ...l!.tabs[0].sections[0].blocks.map(b => b.id), ...l!.tabs[0].sections[0].rows!.map(r => r.id)];
  assert.equal(new Set(ids).size, ids.length);
  assert.equal(l!.style, "custom");
  assert.deepEqual(l!.customStyle, { accent: "#123456", radius: 6 });
  assert.equal(l!.presentation, "side");
  const [t, f] = l!.tabs[0].sections[0].blocks;
  assert.equal(t.text?.en, "Hello");
  assert.equal(t.span, 2);
  assert.deepEqual(t.modes, ["view"]);
  assert.equal(f.fieldKey, "name");
  assert.deepEqual(l!.tabs[0].sections[0].rows![0].blockIds, [t.id, f.id]);
  assert.equal(fixed.tabs[0].sections[0].title.en, "S");
  const clean = parseCardLayout(fixed);
  assert.ok(clean);
  const ok = presetLayout(fields, "standard");
  assert.equal(normalizeDuplicateIds(ok), ok, "no-op when ids are unique");
});

test("section grid: parse keeps tab columns, placement and stretch; bands split on wide sections", async () => {
  const { sectionBands, sectionPlacement } = await import("./cardLayout.ts");
  const sec = (id: string, extra: Record<string, unknown> = {}) => ({ id, title: {}, columns: 1, blocks: [{ id: `b-${id}`, kind: "field", fieldKey: "x", span: 1, modes: ["view"], columns: [], ...(id === "a" ? { stretch: true } : {}) }], ...extra });
  const parsed = parseCardLayout({ version: 1, style: "standard", customStyle: {}, tabs: [{ id: "t", title: {}, columns: 2, sections: [
    sec("a"), sec("b", { gridColumn: 2 }), sec("c", { gridColumn: 2 }), sec("w", { gridSpan: 2 }), sec("d", { gridColumn: 3 }),
  ] }] });
  assert.ok(parsed);
  const tab = parsed!.tabs[0];
  assert.equal(tab.columns, 2);
  assert.equal(tab.sections[0].blocks[0].stretch, true);
  // Column beyond the tab's columns clamps to the last column.
  assert.deepEqual(sectionPlacement(tab, tab.sections[4]), { column: 2, span: 1 });
  const bands = sectionBands(tab, tab.sections.map(section => ({ section, item: section.id })));
  const show = (bs: typeof bands) => bs.map(b => b.lanes.map(l => `${l.column}/${l.span}:${l.entries.map(e => e.item).join("+")}`).join(" "));
  // w overlaps lanes 1 and 2 -> new band; d (clamped to column 2) overlaps w -> new band.
  assert.deepEqual(show(bands), ["1/1:a 2/1:b+c", "1/2:w", "2/1:d"]);
  // Wide section first, narrow one in the free column -> side by side in one band.
  const t3 = { ...tab, columns: 3 };
  const wideFirst = [{ ...tab.sections[3], gridColumn: 1, gridSpan: 2 }, { ...tab.sections[1], gridColumn: 3 }, { ...tab.sections[2], gridColumn: 3 }, { ...tab.sections[0], gridColumn: 2 }];
  assert.deepEqual(show(sectionBands(t3, wideFirst.map(section => ({ section, item: section.id })))), ["1/2:w 3/1:b+c", "2/1:a"]);
  // Legacy tab without columns stays a single stack.
  const legacy = parseCardLayout({ version: 1, style: "standard", customStyle: {}, tabs: [{ id: "t", title: {}, sections: [sec("a")] }] });
  assert.equal(legacy!.tabs[0].columns, undefined);
});

test('count navigation targets the table tab only in the matching card mode', () => {
  const layout = presetLayout(fields, 'standard');
  const section = layout.tabs[0].sections[0];
  section.blocks.push(makeBlock('field', 'products'));
  const table = makeBlock('relatedTable', 'products');
  table.modes = ['view', 'edit'];
  layout.tabs.push({ ...layout.tabs[0], id: 'lines', sections: [{ ...section, id: 'positions', blocks: [table] }] });
  for (const mode of ['edit', 'view'] as const) {
    assert.deepEqual(relatedTableTarget(layout, mode, 'products'), { tabId: 'lines', blockId: table.id });
    assert.equal(relatedTableTarget(layout, mode, 'client'), null);
    assert.equal(relatedTableTarget(layout, mode), null);
    assert.equal(relatedTableTarget(null, mode, 'products'), null);
  }
  assert.equal(relatedTableTarget(layout, 'create', 'products'), null);
});
