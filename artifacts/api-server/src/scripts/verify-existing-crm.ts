import assert from "node:assert/strict";
import { db,pool,entitiesTable,entityRecordsTable,usersTable,rolesTable,recordTransfersTable,entityStatusesTable } from "@workspace/db";
import {eq,and,sql} from "drizzle-orm";
import {transferContext,performTransfer} from "../lib/record-transfers";
if(process.env.REPLIT_ENVIRONMENT!=="development" || process.env.CRM_FIXTURES_CONFIRM!=="development-only")throw new Error("Development only");
async function run(){
 const es=await db.select().from(entitiesTable);const E=Object.fromEntries(es.map(e=>[e.entityKey,e.id]));
 const [admin]=await db.select({id:usersTable.id,roleId:usersTable.roleId}).from(usersTable).innerJoin(rolesTable,eq(rolesTable.id,usersTable.roleId)).where(and(eq(usersTable.isActive,true),sql`${rolesTable.permissionsJson}->>'superAdmin'='true'`)).limit(1);
 const req={user:{userId:admin.id,roleId:admin.roleId,roleIds:[admin.roleId]}} as any;
 const offers=await db.select().from(entityRecordsTable).where(and(eq(entityRecordsTable.entityId,E.Offers),sql`${entityRecordsTable.valuesJson}->>'comment' LIKE 'ТЕСТ CRM%'`)).orderBy(entityRecordsTable.id);
 assert.equal(offers.length,4);
 const source=offers[2];
 const before=await transferContext(req,source.id);
 const body={requestKey:"existing-crm-demo-partial",expectedVersion:before.record.version,policyRevision:before.policy.revision,lines:[{id:before.lines[0].id,quantity:4}]};
 const first=await performTransfer(req,source.id,body);
 assert.equal(first.partial,true);
 assert.equal((await performTransfer(req,source.id,body)).replay,true);
 const after=await transferContext(req,source.id);
 assert.equal(after.lines[0].remaining,6);
 await assert.rejects(performTransfer(req,source.id,{...body,requestKey:"existing-crm-overallocation",expectedVersion:after.record.version,lines:[{id:after.lines[0].id,quantity:1000}]}));
 const [line]=await db.select().from(entityRecordsTable).where(eq(entityRecordsTable.id,after.lines[0].id));
 const [status]=await db.select().from(entityStatusesTable).where(eq(entityStatusesTable.id,line.statusId!));
 assert.equal(status.statusKey,"partial");
 const [receipt]=await db.select().from(recordTransfersTable).where(eq(recordTransfersTable.id,first.transferId));
 const [order]=await db.select().from(entityRecordsTable).where(eq(entityRecordsTable.id,first.targetRecordId));
 const [crmOrder]=await db.select().from(entityRecordsTable).where(eq(entityRecordsTable.id,receipt.intermediateRecordId!));
 assert.equal((order.valuesJson as any).order_number,(crmOrder.valuesJson as any).order_number);
 assert.equal((order.valuesJson as any).order_number,"50000");
 // Use another quote for a full-transfer sample; preserve the partially
 // transferred quote so the user can exercise its remaining quantities.
 const fullBefore=await transferContext(req,offers[3].id);
 const full=await performTransfer(req,offers[3].id,{requestKey:"existing-crm-demo-full",expectedVersion:fullBefore.record.version,policyRevision:fullBefore.policy.revision,lines:fullBefore.lines.map(l=>({id:l.id,quantity:l.quantity}))});
 assert.equal(full.partial,false);
 const fullAfter=await transferContext(req,offers[3].id);
 assert.ok(fullAfter.lines.every(l=>l.remaining===0));
 const [fullLine]=await db.select().from(entityRecordsTable).where(eq(entityRecordsTable.id,fullAfter.lines[0].id));
 const [fullStatus]=await db.select().from(entityStatusesTable).where(eq(entityStatusesTable.id,fullLine.statusId!));
 assert.equal(fullStatus.statusKey,"production");
 console.log(JSON.stringify({partialOrder:order.id,number:(order.valuesJson as any).order_number,fullOrder:full.targetRecordId,partialRemaining:6,retry:"no duplicates",overAllocation:"rejected"}));
}
run().catch(e=>{console.error(e);process.exitCode=1;}).finally(()=>pool.end());
