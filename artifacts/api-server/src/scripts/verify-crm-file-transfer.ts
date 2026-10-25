import assert from "node:assert/strict";
import { db,pool,entitiesTable,entityRecordsTable,usersTable,rolesTable,cardTemplatesTable,cardLayoutSchema } from "@workspace/db";
import {eq,and,sql} from "drizzle-orm";
import {transferContext,performTransfer} from "../lib/record-transfers";
import {transferFiles,selectTransferFiles,fileSelectionKey} from "../lib/transfer-files";
import {signToken} from "../lib/jwt";
if(process.env.REPLIT_ENVIRONMENT!=="development" || process.env.CRM_FIXTURES_CONFIRM!=="development-only")throw new Error("Development only");
async function run(){
 const [entity]=await db.select().from(entitiesTable).where(eq(entitiesTable.entityKey,"Offers"));
 const [admin]=await db.select({id:usersTable.id,roleId:usersTable.roleId,sessionVersion:usersTable.sessionVersion}).from(usersTable)
 .innerJoin(rolesTable,eq(rolesTable.id,usersTable.roleId)).where(and(eq(usersTable.isActive,true),sql`${rolesTable.permissionsJson}->>'superAdmin'='true'`)).limit(1);
 const req={user:{userId:admin.id,roleId:admin.roleId,roleIds:[admin.roleId]}} as any;
 const [record]=await db.select().from(entityRecordsTable).where(and(eq(entityRecordsTable.entityId,entity.id),sql`${entityRecordsTable.valuesJson}->>'comment' LIKE 'ТЕСТ CRM%'`)).orderBy(entityRecordsTable.id).limit(1);
 assert.ok(record);
 const context=await transferContext(req,record.id);
 const groups=await transferFiles(req,record.id,context.config);
 assert.equal(groups.length,6);
 assert.equal(groups.filter(g=>g.required).length,3);
 assert.ok(!Object.hasOwn(record.valuesJson as object,"order_file"));
 const picks=Object.fromEntries(groups.filter(g=>g.choices.length).map(g=>[g.targetFieldKey,g.choices[0].key]));
 const selected=selectTransferFiles(groups,picks);
 assert.ok(selected.order_file);
 assert.throws(()=>selectTransferFiles(groups,{...picks,order_file:"stale"}),/изменён/);
 assert.throws(()=>selectTransferFiles([{...groups[0],required:true,choices:[]}]),/Выберите/);
 assert.throws(()=>selectTransferFiles([{...groups[0],required:true,choices:[groups[0].choices[0],{...groups[0].choices[0],key:"second"}]}]),/Выберите/);
 assert.deepEqual(selectTransferFiles([{...groups[0],required:false}],{}),{});
 assert.notEqual(fileSelectionKey(1,"files",{file:{name:"old"}}),fileSelectionKey(1,"files",{file:{name:"new"}}));
 const body={requestKey:"crm-file-hub-transfer-test",expectedVersion:context.record.version,policyRevision:context.policy.revision,
   lines:[{id:context.lines[0].id,quantity:1}],fileSelections:picks};
 const [{count:before}]=await db.select({count:sql<number>`count(*)::int`}).from(entityRecordsTable);
 await assert.rejects(performTransfer(req,record.id,{...body,requestKey:"crm-file-hub-stale-test",fileSelections:{...picks,order_file:"stale"}}),/изменён/);
 const [{count:after}]=await db.select({count:sql<number>`count(*)::int`}).from(entityRecordsTable);
 assert.equal(before,after,"A stale document must not create any target records");
 const receipt=await performTransfer(req,record.id,body);
 const [target]=await db.select().from(entityRecordsTable).where(eq(entityRecordsTable.id,receipt.targetRecordId));
 for(const [key,file] of Object.entries(selected))assert.deepEqual((target.valuesJson as any)[key],file);
 assert.equal((await performTransfer(req,record.id,body)).replay,true);
 const token=signToken({userId:admin.id,roleId:admin.roleId,sessionVersion:admin.sessionVersion});
 const headers={"Authorization":`Bearer ${token}`,"Content-Type":"application/json"};
 const [card]=await db.select().from(cardTemplatesTable).where(and(eq(cardTemplatesTable.entityId,entity.id),eq(cardTemplatesTable.state,"published")));
 const layout=cardLayoutSchema.parse(card.layout);
 assert.ok(layout.tabs.flatMap(t=>t.sections).every(s=>s.blocks.every(b=>!["order_file","drawing","production_order","painting_order","eskiz","dwg_drawings"].includes(b.fieldKey??""))));
 const response=await fetch(`http://localhost:80/api/card-templates/${card.id}`,{method:"PUT",headers,body:JSON.stringify({
   entityId:card.entityId,pageId:card.pageId,name:card.name,layout,expectedRevision:card.revision,
 })});
 const saved=await response.json() as any;
 assert.equal(response.status,200,JSON.stringify(saved));
 assert.equal(saved.state,"published");
 assert.deepEqual(saved.layout.customStyle,layout.customStyle);
 console.log(JSON.stringify({filesCopied:Object.keys(selected),targetOrder:target.id,publishedCardSaved:true,staleSelectionRollback:true,retryNoDuplicate:true}));
}
run().catch(e=>{console.error(e);process.exitCode=1;}).finally(()=>pool.end());
