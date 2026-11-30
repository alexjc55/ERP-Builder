import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";

const source = readFileSync(new URL("./EntityRecords.tsx", import.meta.url), "utf8");

function section(start: string, end: string): string {
  const startIndex = source.indexOf(start);
  const endIndex = source.indexOf(end, startIndex);
  assert.notEqual(startIndex, -1, `missing section start: ${start}`);
  assert.notEqual(endIndex, -1, `missing section end: ${end}`);
  return source.slice(startIndex, endIndex);
}

test("record cells do not create a Radix controller or wrapper per cell", () => {
  const decoration = section("function CellCollabDecoration(", "// A dependent-filter dropdown");
  const withCollab = section("const withCollab =", "  return (\n    <tr");

  assert.doesNotMatch(decoration, /HoverCard|useState|useEffect/);
  assert.doesNotMatch(withCollab, /<HoverCard/);
  // Idle cells render no extra elements: decoration mounts only with state.
  assert.match(withCollab, /\{hasCollabState && tooltipId && \(\s*<CellCollabDecoration/);
  assert.match(source, /cellEditorsByKey\.get\(collaborationCellKey\(recordId, fieldKey\)\)/);
});

test("collaboration decoration preserves the editor subtree and accessible details", () => {
  const withCollab = section("const withCollab =", "  return (\n    <tr");
  const decoration = section("function CellCollabDecoration(", "// A dependent-filter dropdown");

  const childIndex = withCollab.indexOf("{td.props.children}");
  const activeIndex = withCollab.indexOf("{hasCollabState &&");
  assert.ok(childIndex >= 0 && activeIndex > childIndex, "cell content must remain the unconditional first child");
  assert.match(withCollab, /"aria-describedby": tooltipId/);
  assert.match(withCollab, /tabIndex: hasCollabState \? 0/);
  assert.match(source, /const collabIdPrefix = `collab-\$\{useId\(\)\}`/);
  assert.match(decoration, /data-testid="cell-collab-outline"/);
  assert.match(decoration, /<CellCollabTooltip/);
  const tooltip = readFileSync(new URL("./CellCollabTooltip.tsx", import.meta.url), "utf8");
  assert.match(tooltip, /data-testid="cell-collab-popover"/);
  assert.match(tooltip, /data-testid="cell-conflict"/);
  assert.match(tooltip, /role="tooltip"/);
  assert.match(tooltip, /createPortal\([\s\S]*document\.body/);
  assert.match(tooltip, /if \(!open\) return/);
  assert.match(tooltip, /addEventListener\("focusin"/);
  assert.match(tooltip, /addEventListener\("pointerenter"/);
  assert.match(tooltip, /event\.key === "Escape"/);
  assert.match(tooltip, /observer\.disconnect\(\)/);
});
