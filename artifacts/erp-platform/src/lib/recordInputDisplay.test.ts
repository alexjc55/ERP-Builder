import test from 'node:test';
import assert from 'node:assert/strict';
import { dateEditorValue, fileEditorSource } from './recordInputDisplay.ts';
import type { FileSource } from './storage';

const allowed: FileSource[] = ['link', 'gdrive', 'server'];
test('a late-loaded file takes precedence over the empty-field order', () => {
  assert.equal(fileEditorSource(null, allowed, null, null), 'link');
  assert.equal(fileEditorSource('gdrive', allowed, 'drive:1', null), 'gdrive');
  assert.equal(fileEditorSource('server', allowed, 'server:2', null), 'server');
  assert.equal(fileEditorSource('link', ['server', 'link'], 'url', null), 'link');
  assert.equal(fileEditorSource('gdrive', ['link'], 'drive:3', null), 'gdrive');
});
test('manual replacement source applies to the selected file only', () => {
  const choice = {key:'drive:1',source:'link' as const};
  assert.equal(fileEditorSource('gdrive', allowed, 'drive:1', choice), 'link');
  assert.equal(fileEditorSource('gdrive', allowed, 'drive:2', choice), 'gdrive');
  assert.equal(fileEditorSource('gdrive', ['gdrive'], 'drive:1', choice), 'gdrive');
});
test('native date inputs accept plain dates and imported timestamps without seeding today', () => {
  assert.equal(dateEditorValue('date', '2026-12-20'), '2026-12-20');
  assert.equal(dateEditorValue('date', '2026-12-20 20:46:56.964021'), '2026-12-20');
  assert.equal(dateEditorValue('date', null), '');
  assert.equal(dateEditorValue('date', ''), '');
  assert.equal(dateEditorValue('datetime', '2026-12-20T12:13'), '2026-12-20T12:13');
});
test('ISO instant near midnight displays the same local day as the table', () => {
  const iso = '2026-12-20T23:15:00.000Z';
  const date = new Date(iso);
  const day = `2026-12-${date.getDate()}`;
  assert.equal(dateEditorValue('date', iso), day);
  assert.equal(dateEditorValue('datetime', iso), `${day}T${String(date.getHours()).padStart(2,'0')}:15`);
});
