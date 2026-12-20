import test from 'node:test';
import assert from 'node:assert/strict';
import {deliveryAttempts} from './attempts.ts';
const failed = {id:1, createdAt:'2026-12-18', status:'failed',stepKey:'order'};
const created = {id:2, createdAt:'2026-12-19',status:'completed',action:'created',stepKey:'product'};
test('legacy failure is separate from successful retry, including repeated products',()=>{
  const result = deliveryAttempts({steps:[failed,created,{...created,id:3}],attemptCount:2,status:'completed'});
  assert.deepEqual(result.map(g=>[g.number,g.status,g.steps.length]),[[2,'completed',2],[1,'failed',1]]);
});
test('explicit attempts preserve warnings and group independent of timestamps',()=>{
  const steps=[{...created,attemptNumber:1,status:'completed_with_warnings'}, {...created,id:3,attemptNumber:2}];
  const result=deliveryAttempts({steps,attemptCount:2,status:'completed'});
  assert.deepEqual(result.map(g=>g.status),['completed','completed_with_warnings']);
});
test('in progress retry does not relabel old errors',()=>{
  const result=deliveryAttempts({steps:[failed],attemptCount:2,status:'processing'});
  assert.deepEqual(result.map(g=>g.status),['processing','failed']);
});
