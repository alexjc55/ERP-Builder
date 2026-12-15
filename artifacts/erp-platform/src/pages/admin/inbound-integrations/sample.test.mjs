import { test } from 'node:test';
import assert from 'node:assert/strict';
import { sampleChoices, sampleStatus } from './sample.ts';
const body = {event:'order', client:{id:7, products:[{event:'ignore'}]}};
test('same sample for direct, wrapped and encoded requests', () => {
  for (const input of [body, [{headers:{authorization:'omit'},body}], {request:{items:[{Body:JSON.stringify(body)}]}}, {body:[body]}, {body:{body}}]) {
    assert.deepEqual(sampleChoices(JSON.stringify(input)).map(c=>c.body), [body]);
  }
});
test('multiple requests need a choice', () => {
  assert.deepEqual(sampleChoices(JSON.stringify([{body},{body}])).map(c=>c.path), ['$[0].body','$[1].body']);
});
test('remove headers and enforce exact event', () => {
  const [sample] = sampleChoices(JSON.stringify({...body,headers:{authorization:'omit'},Authorization:'omit'}));
  assert.deepEqual(sample.body,body);
  assert.equal(sampleStatus(sample.body,['order']),'allowed');
  assert.equal(sampleStatus(sample.body,['Order']),'blocked');
  assert.equal(sampleStatus(sampleChoices('{"body":{"id":1}}')[0].body,[]),'missing');
  assert.throws(()=>sampleChoices('{'));
});
