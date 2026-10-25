/** Explicit development fixtures only. Never included in the production SQL bundle. */
import { db, pool, entitiesTable, entityFieldsTable, entityRecordsTable, entityStatusesTable, relationsTable, recordLinksTable, usersTable, rolesTable, cardTemplatesTable, cardLayoutSchema } from "@workspace/db";
import { and, eq, sql } from "drizzle-orm";
import { transferDefinition, transferContext, performTransfer } from "../lib/record-transfers";
import { transferPoliciesTable } from "@workspace/db";
import assert from "node:assert/strict";

if (process.env.REPLIT_ENVIRONMENT !== "development" || process.env.CRM_FIXTURES_CONFIRM !== "development-only") throw new Error("Development fixtures require explicit confirmation");
const ml = (ru: string) => ({ ru, en: ru, he: ru });
async function run() {
  const es = await db.select().from(entitiesTable);
  const E = Object.fromEntries(es.map(e => [e.entityKey, e.id]));
  for (const k of ["Offers","offer_products","offer_orders","contacts","projects","catalog","orders","items"]) assert.ok(E[k], k);
  const [policy] = await db.select().from(transferPoliciesTable).where(eq(transferPoliciesTable.entityId,E.Offers));
  await transferDefinition(E.Offers,policy.config as any);
  const statuses = await db.select().from(entityStatusesTable).where(eq(entityStatusesTable.entityId,E.Offers));
  const S = Object.fromEntries(statuses.map(s=>[s.statusKey,s.id]));
  const label = "ТЕСТ CRM — улица Примерная, 10";
  if ((await db.select().from(entityRecordsTable).where(and(eq(entityRecordsTable.entityId,E.projects),sql`${entityRecordsTable.valuesJson}->>'name'=${label}`))).length) {
    console.log("Fixtures already exist; no edits overwritten");
    return;
  }
  const people = await db.select().from(usersTable);
  const roles = await db.select().from(rolesTable);
  const guest = roles.find(r=>(r.nameJson as any).en==="Guest")!;
  const manager = people.find(u=>u.isActive && u.roleId===2);
  const manufacturer = people.find(u=>u.isActive && u.roleId===4);
  assert.ok(manager && manufacturer,"Existing active project manager and manufacturer required");
  const [catalogProduct] = await db.select().from(entityRecordsTable).where(and(eq(entityRecordsTable.entityId,E.catalog),sql`(${entityRecordsTable.valuesJson}->>'product_price')::numeric > 0`)).limit(1);
  assert.ok(catalogProduct,"Existing catalogue product required");
  const fixtures = await db.transaction(async tx=>{
    const [client] = await tx.insert(usersTable).values({email:"crm-example@demo.invalid",firstName:"ТЕСТ CRM",lastName:"Клиент",roleId:guest.id,passwordHash:null,isActive:true}).returning();
    async function record(entityId:number,valuesJson:Record<string,unknown>,statusId:number|null=null) {
      return (await tx.insert(entityRecordsTable).values({entityId,valuesJson,statusId}).returning())[0];
    }
    async function link(entityId:number,fieldKey:string,source:number,target:number) {
      const [f]=await tx.select().from(entityFieldsTable).where(and(eq(entityFieldsTable.entityId,entityId),eq(entityFieldsTable.fieldKey,fieldKey)));
      const [r]=await tx.select().from(relationsTable).where(eq(relationsTable.id,f.relationConfigJson!.relationId!));
      await tx.insert(recordLinksTable).values({relationId:r.id,relationType:r.relationType,sourceRecordId:source,targetRecordId:target});
    }
    const project=await record(E.projects,{name:label,client:client.id});
    const contact=await record(E.contacts,{name:"ТЕСТ — Контакт проекта",position:"Архитектор",email:"architect@demo.invalid",comment:"Вымышленный контакт для проверки"});
    await link(E.contacts,"project",contact.id,project.id);
    const records=[];
    const file={kind:"link",url:`https://${process.env.REPLIT_DEV_DOMAIN}/crm-test-document.txt`,name:"ТЕСТ — документ, не для производства.txt"};
    for(const [state,supplementary] of [["preparing",false],["signed",false],["customer_approval",false],["new",true]] as const) {
      const offer=await record(E.Offers,{client:client.id,project_manager:manager.id,manufacturer:manufacturer.id,
        production_date:"2026-10-25",painter:"ללא צבע",comment:"ТЕСТ CRM — не реальный заказ. Проверка интерфейса и передачи.",
        supplementary,skip_measurement:supplementary,files:["order","drawing","production_order","painting_order"].map(typeId=>({
          id:`sample_${typeId}`,typeId,tags:[],file,versions:[],
        }))},S[state]);
      await link(E.Offers,"project",offer.id,project.id);
      for(const location of supplementary?["Дополнение — восточная сторона"]:["Первый этаж","Северная сторона"]) {
        const c=catalogProduct.valuesJson as any;
        const [initial]=await tx.select().from(entityStatusesTable).where(and(eq(entityStatusesTable.entityId,E.offer_products),eq(entityStatusesTable.statusKey,"new")));
        const p=await record(E.offer_products,{location,quantity:10,price:c.product_price,manufacturer_price:c.product_manufacturer_price??0,
          paint_price:c.product_paint_price??0,designer_price:c.product_designer_price??0,sku:c.product_sku??"",architect_sku:c.product_manufacturer_sku??"",unit:c.product_units_of_measurement??""},initial.id);
        await link(E.offer_products,"offer",p.id,offer.id);
        await link(E.offer_products,"product",p.id,catalogProduct.id);
      }
      records.push(offer);
    }
    return {records,project};
  });
  console.log(JSON.stringify({offers:fixtures.records.map(r=>r.id),project:fixtures.project.id}));
  // Leave a clearly marked partial-transfer sample for visual testing.
  const admin=people.find(u=>u.isActive && roles.some(r=>r.id===u.roleId && (r.permissionsJson as any).superAdmin));
  assert.ok(admin);
  const req={user:{userId:admin.id,roleId:admin.roleId,roleIds:[admin.roleId]}} as any;
  const source=fixtures.records[2];
  const before=await transferContext(req,source.id);
  const partial=await performTransfer(req,source.id,{requestKey:"existing-crm-demo-partial",expectedVersion:before.record.version,policyRevision:before.policy.revision,
    lines:[{id:before.lines[0].id,quantity:4}]});
  assert.equal(partial.partial,true);
  const after=await transferContext(req,source.id);
  assert.equal(after.lines[0].remaining,6);
  const replay=await performTransfer(req,source.id,{requestKey:"existing-crm-demo-partial",expectedVersion:before.record.version,policyRevision:before.policy.revision,
    lines:[{id:before.lines[0].id,quantity:4}]});
  assert.equal(replay.replay,true);
  console.log(JSON.stringify({partialOrder:partial.targetRecordId,remaining:after.lines[0].remaining,replay:replay.replay}));
}
run().catch(e=>{console.error(e);process.exitCode=1;}).finally(()=>pool.end());
