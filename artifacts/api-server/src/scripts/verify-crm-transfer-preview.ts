import assert from "node:assert/strict";
import {chromium} from "@playwright/test";
import {execFileSync} from "node:child_process";
import {db,pool,entitiesTable,entityRecordsTable,usersTable,rolesTable} from "@workspace/db";
import {and,eq,sql} from "drizzle-orm";
import {signToken} from "../lib/jwt";
if(process.env.REPLIT_ENVIRONMENT!=="development")throw new Error("Development only");
try {
 const [entity]=await db.select().from(entitiesTable).where(eq(entitiesTable.entityKey,"Offers"));
 const [admin]=await db.select({id:usersTable.id,roleId:usersTable.roleId,sessionVersion:usersTable.sessionVersion}).from(usersTable)
 .innerJoin(rolesTable,eq(rolesTable.id,usersTable.roleId)).where(and(eq(usersTable.isActive,true),sql`${rolesTable.permissionsJson}->>'superAdmin'='true'`)).limit(1);
 const token=signToken({userId:admin.id,roleId:admin.roleId,sessionVersion:admin.sessionVersion});
 const records=await db.select({id:entityRecordsTable.id}).from(entityRecordsTable).where(eq(entityRecordsTable.entityId,entity.id));
 assert.ok(records.length);
 for(const record of records) {
   const response=await fetch(`http://localhost:8080/api/records/${record.id}/transfer-preview`,{headers:{authorization:`Bearer ${token}`}});
   const body=await response.json();
   assert.equal(response.status,200,`Record ${record.id}: ${JSON.stringify(body)}`);
   console.log(`Transfer preview ${record.id}: OK`);
 }
 // Existing development fixture: open the dialog but never submit a business mutation.
 const browser=await chromium.launch({headless:true,executablePath:execFileSync("which",["chromium"],{encoding:"utf8"}).trim(),args:["--no-sandbox"]});
 try{
   const page=await browser.newPage({viewport:{width:1440,height:1000}});
   await page.addInitScript(t=>localStorage.setItem("erp_token",t),token);
   await page.goto("http://localhost:80/crm-design");
   await page.getByTestId("button-actions-kanban-9479").click();
   await page.getByRole("menuitem").filter({hasText:"Передано в производство"}).click();
   const dialog=page.getByTestId("record-transfer-dialog");
   await dialog.waitFor();
   await page.waitForFunction(()=>{const b=document.querySelector('[data-testid="button-transfer-submit"]') as HTMLButtonElement;return b&&!b.disabled;});
   assert.equal(await page.getByTestId("transfer-file-choices").count(),0);
   assert.match(await page.getByTestId("button-transfer-submit").innerText(),/Вернуть|Restore|שחזור/);
   await page.screenshot({path:"/tmp/crm-restore-status.png",fullPage:true});
   await page.getByTestId("button-transfer-cancel").click();
   console.log("Fully transferred card: restoration button enabled, file inputs hidden; cancelled without modifying data.");
 } finally {await browser.close();}
} finally {await pool.end();}
