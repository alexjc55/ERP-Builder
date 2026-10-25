import assert from "node:assert/strict";
import {chromium} from "@playwright/test";
import {execFileSync} from "node:child_process";
import {db,pool,entitiesTable,entityFieldsTable,entityRecordsTable,recordLinksTable,usersTable,rolesTable} from "@workspace/db";
import {eq,and,sql} from "drizzle-orm";
import {signToken} from "../lib/jwt";
import {assertSelectionDependencies} from "../lib/relation-selection-integrity";
if(process.env.REPLIT_ENVIRONMENT!=="development")throw new Error("Development only");
try{
 const [offer]=await db.select().from(entitiesTable).where(eq(entitiesTable.entityKey,"Offers"));
 const [project]=await db.select().from(entityFieldsTable).where(and(eq(entityFieldsTable.entityId,offer.id),eq(entityFieldsTable.fieldKey,"project")));
 assert.deepEqual(project.dependencyConfigJson,{dependsOnFieldKey:"client",relatedFilterFieldKey:"client"});
 const [link]=await db.select().from(recordLinksTable).where(eq(recordLinksTable.relationId,project.relationConfigJson.relationId!)).limit(1);
 const rollback=new Error("rollback-test");
 try{
   await db.transaction(async tx=>{
     await assertSelectionDependencies(tx,offer.id,link.sourceRecordId,link.relationId,[link.targetRecordId]);
     const [record]=await tx.select().from(entityRecordsTable).where(eq(entityRecordsTable.id,link.sourceRecordId));
     await tx.update(entityRecordsTable).set({valuesJson:{...record.valuesJson as object,client:-1}}).where(eq(entityRecordsTable.id,record.id));
     await assert.rejects(assertSelectionDependencies(tx,offer.id,record.id,link.relationId,[link.targetRecordId]),/не соответствует/);
     await tx.update(entityRecordsTable).set({valuesJson:{...record.valuesJson as object,client:null}}).where(eq(entityRecordsTable.id,record.id));
     await assert.rejects(assertSelectionDependencies(tx,offer.id,record.id,link.relationId,[link.targetRecordId]),/Сначала/);
     throw rollback;
   });
 }catch(e){if(e!==rollback)throw e;}
 const [admin]=await db.select({id:usersTable.id,roleId:usersTable.roleId,sessionVersion:usersTable.sessionVersion}).from(usersTable)
 .innerJoin(rolesTable,eq(rolesTable.id,usersTable.roleId)).where(and(eq(usersTable.isActive,true),sql`${rolesTable.permissionsJson}->>'superAdmin'='true'`)).limit(1);
 const labels=(await pool.query("SELECT translations_json FROM translations WHERE translation_key='records.add'")).rows[0].translations_json;
 const browser=await chromium.launch({headless:true,executablePath:execFileSync("which",["chromium"],{encoding:"utf8"}).trim(),args:["--no-sandbox"]});
 try{
   const page=await browser.newPage({viewport:{width:1440,height:1000}});
   await page.addInitScript(t=>localStorage.setItem("erp_token",t),signToken({userId:admin.id,roleId:admin.roleId,sessionVersion:admin.sessionVersion}));
   await page.goto("http://localhost:80/crm-sales");
   const re=new RegExp(Object.values(labels).map(v=>String(v).replace(/[.*+?^${}()|[\]\\]/g,"\\$&")).join("|"));
   await page.getByRole("button",{name:re}).first().click();
   await page.getByRole("dialog").waitFor();
   await page.screenshot({path:"/tmp/crm-client-project.png",fullPage:true});
   const disabled=await page.getByRole("dialog").locator('button:disabled').count();
   assert.ok(disabled>0,"Dependent project control must be disabled before choosing a client");
   console.log("CRM create dialog opened; dependency guard rejects mismatched or missing clients. Test writes rolled back.");
 }finally{await browser.close();}
}finally{await pool.end();}
