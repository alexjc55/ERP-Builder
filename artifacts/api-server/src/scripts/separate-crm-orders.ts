import { archiveParentIfAll } from '../lib/archive-related';
import {entityRecordsTable,recordLinksTable,automationActionSchema} from '@workspace/db';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {db,pool} from '@workspace/db';
import {sql} from 'drizzle-orm';
import {transferFiles} from '../lib/transfer-files';
import type { Request } from 'express';
import {transferContext,performTransfer,transferDefinition} from '../lib/record-transfers';
import {UpdateTransferPolicyBody} from '@workspace/api-zod';
if(process.env.REPLIT_ENVIRONMENT!=='development'||process.env.NODE_ENV!=='development')throw Error('Development only');
const rollback = Error('rehearsal');
try {
 await db.transaction(async tx=>{
  await tx.execute(sql`select set_config('erp.development_split','yes',true)`);
  await tx.execute(sql.raw(readFileSync('../../scripts/development/separate-crm-orders.sql','utf8')));
  for(const entity of [289,292]){
   const result=await tx.execute(sql`select config,revision from transfer_policies where entity_id=${entity}`);
   const {config}=UpdateTransferPolicyBody.parse(result.rows[0]);
   await transferDefinition(entity,config!,tx);
  }
  console.log('Validated both transfer definitions');
  const testRollback = Error('End test');
  await tx.transaction(async test=>{
    const {rows:[actor]}=await test.execute(sql`select u.id as "userId",u.role_id as "roleId" from users u join roles r on u.role_id=r.id where u.is_active and r.permissions_json->>'superAdmin'='true' limit 1`);
    const req={user:actor} as unknown as Request;
    async function send(id:number,partial=false){
      const ctx=await transferContext(req,id,undefined,test);
      const lines=ctx.lines.filter(l=>l.remaining>0).map(l=>({id:l.id,quantity:l.remaining}));
      assert(lines.length>0);
      if(partial)lines.splice(1);
      if(partial && ctx.lines.filter(l=>l.remaining>0).length===1)lines[0].quantity/=2;
      const files=await transferFiles(req,id,ctx.config,test);
      const fileSelections=Object.fromEntries(files.filter(g=>g.choices.length).map(g=>[g.targetFieldKey,g.choices[0].key]));
      const input={requestKey:crypto.randomUUID(),expectedVersion:ctx.record.version,policyRevision:ctx.policy.revision,lines,fileSelections};
      const result=await performTransfer(req,id,input,test);
      assert.equal(result.partial,partial);
      assert((await performTransfer(req,id,input,test)).replay);
      return result;
    }
    const counts=async()=> (await test.execute(sql`select count(*) filter(where entity_id=74)::int as orders,count(*) filter(where entity_id=72)::int as items from entity_records`)).rows[0];
    const old=await counts();
    const first=await send(9476,true);
    assert.equal(first.targetEntityId,292);
    assert.deepEqual(await counts(),old);
    assert.equal((await test.execute(sql`select count(*)::int as n from record_links where relation_id=64 and source_record_id=${first.targetRecordId} and target_record_id=9476`)).rows[0].n,1);
    console.log('Partial quote to measurement: linked CRM order only');
    const second=await send(15695);
    assert.equal(second.targetEntityId,74);
    assert.deepEqual(await counts(),{orders:Number(old.orders)+1,items:Number(old.items)+2});
    assert.equal((await test.execute(sql`select count(*)::int n from entity_records o join entity_records c on o.values_json->>'order_number'=c.values_json->>'order_number' where o.id=${second.targetRecordId} and c.id=15695 and o.values_json ?& array['order_file','drawing','production_order']`)).rows[0].n,1);
    console.log('Production: order number, files, two items and replay OK');
    const action=automationActionSchema.parse((await test.execute(sql`select actions_json->0 as rule from entity_automations where entity_id=289 and trigger_json->>'toStatusId'='673'`)).rows[0].rule);
    assert(action.type==='archive_related_if_all');
    const [project,quote,other]=await test.insert(entityRecordsTable).values([{entityId:73,valuesJson:{}},{entityId:289,statusId:673,valuesJson:{}},{entityId:289,valuesJson:{}}]).returning();
    await test.insert(recordLinksTable).values([quote,other].map(row=>({relationId:62,relationType:'many_to_one',sourceRecordId:row.id,targetRecordId:project.id})));
    const archive=()=>archiveParentIfAll(test,289,quote.id,action,Number(actor.userId));
    assert.equal(await archive(),undefined);
    await test.execute(sql`update entity_records set status_id=673 where id=${other.id}`);
    for(const [entityId,relationId] of [[74,23],[292,63]]) {
      const [order]=await test.insert(entityRecordsTable).values({entityId,valuesJson:{}}).returning();
      const [link]=await test.insert(recordLinksTable).values({relationId,relationType:'many_to_one',sourceRecordId:order.id,targetRecordId:project.id}).returning();
      assert.equal(await archive(),undefined);
      await test.execute(sql`delete from record_links where id=${link.id}`);
    }
    assert.equal((await archive())?.id,project.id);
    console.log('Archive: active quote, ERP and CRM orders protect project; all lost with no orders archives project');
    throw testRollback;
  }).catch(e=>{if(e!==testRollback)throw e});
  if(process.argv[2]!=='apply')throw rollback;
 });
} catch(e:any){if(e!==rollback){console.error(e.cause?.message??e.message.slice(0,220),e.cause?.where??'');process.exitCode=1}else console.log('Rehearsal rolled back')}
finally {await pool.end()}
