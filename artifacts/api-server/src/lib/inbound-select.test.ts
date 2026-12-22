import test from 'node:test';
import assert from 'node:assert/strict';
import { inboundSelectValue, normalizeInboundSelects } from './inbound-select';

const field = { fieldType: 'select', fieldKey: 'paint', nameJson: { ru: 'Спецификация цвета' }, optionsJson: [
  { value: 'Нет', labelJson: { ru: 'ללא', he: 'ללא', en: 'None' } },
  { value: 'D103', labelJson: { ru: 'Синий', he: 'כחול', en: 'Blue' } },
  { value: 'old', archived: true, labelJson: { ru: 'Старый' } },
  'Legacy',
] };

test('accepts stable keys, legacy options and all three languages, trimming whitespace', () => {
  for (const value of ['Нет', '  ללא ', 'NONE']) assert.equal(inboundSelectValue(field, value), 'Нет');
  for (const value of ['Синий', 'כחול', 'blue', 'D103']) assert.equal(inboundSelectValue(field, value), 'D103');
  assert.equal(inboundSelectValue(field, ' Legacy '), 'Legacy');
});

test('exact keys take priority and ambiguous labels fail without choosing the first option', () => {
  const other = { ...field, optionsJson: [...field.optionsJson, { value: 'second', labelJson: { ru: 'D103', en: 'Blue', he: 'old' } }] };
  assert.equal(inboundSelectValue(other, 'D103'), 'D103');
  assert.throws(() => inboundSelectValue(other, 'Blue'), /Blue.*нескольким/);
  for (const value of ['old','Старый']) assert.throws(() => inboundSelectValue(other,value), /в архиве/);
  assert.throws(() => inboundSelectValue(other, 'D404'), /Спецификация цвета.*D404.*не найдено/);
});

test('leaves non-selects, nulls, type validation and unsubmitted history alone', () => {
  const values = { note: ' ללא ', paint: 'ללא' };
  normalizeInboundSelects([field, { ...field, fieldType: 'text', fieldKey: 'note' }, { ...field, fieldKey: 'history' }], values);
  assert.deepEqual(values, { note: ' ללא ', paint: 'Нет' });
  for (const raw of [null, undefined, '', 10]) assert.equal(inboundSelectValue(field, raw), raw);
});
