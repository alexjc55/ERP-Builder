import assert from "node:assert/strict";
import {chromium} from "@playwright/test";
import {execFileSync} from "node:child_process";
import {db,pool,entitiesTable,entityRecordsTable,usersTable,rolesTable} from "@workspace/db";
import {and,eq,sql} from "drizzle-orm";
import {signToken} from "../lib/jwt";
if(process.env.REPLIT_ENVIRONMENT!=="development")throw new Error("Development only");
async function run(){
 const [entity]=await db.select().from(entitiesTable).where(eq(entitiesTable.entityKey,"Offers"));
 const [admin]=await db.select({id:usersTable.id,roleId:usersTable.roleId,sessionVersion:usersTable.sessionVersion}).from(usersTable)
 .innerJoin(rolesTable,eq(rolesTable.id,usersTable.roleId)).where(and(eq(usersTable.isActive,true),sql`${rolesTable.permissionsJson}->>'superAdmin'='true'`)).limit(1);
 const token=signToken({userId:admin.id,roleId:admin.roleId,sessionVersion:admin.sessionVersion});
 const records=await db.select({id:entityRecordsTable.id}).from(entityRecordsTable).where(eq(entityRecordsTable.entityId,entity.id));
 assert.ok(records.length);
 let expectedSource="", expectedTarget="";
 for(const record of records) {
   const response=await fetch(`http://localhost:80/api/records/${record.id}/transfer-preview`,{headers:{authorization:`Bearer ${token}`}});
   const body=await response.json() as {sourceNumber:string;transfers:{targetNumber:string}[]};
   assert.equal(response.status,200,`Record ${record.id}: ${JSON.stringify(body)}`);
   if(record.id===9476){
     assert.ok(body.sourceNumber);
     assert.ok(body.transfers[0]?.targetNumber);
     expectedSource=body.sourceNumber;
     expectedTarget=body.transfers[0].targetNumber;
   }
   console.log(`Transfer preview ${record.id}: OK`);
 }
 const response=await fetch('http://localhost:80/api/records/15695/transfer-preview?pageId=373',{headers:{authorization:`Bearer ${token}`}});
 assert.equal(response.status,200);
 const production=await response.json() as {sourceNumber:string;lines:unknown[];fileChoices:{required:boolean;choices:unknown[]}[]};
 assert.equal(production.sourceNumber,expectedTarget);
 assert.equal(production.lines.length,2);
 assert.equal(production.fileChoices.filter(group=>group.required && group.choices.length).length,3);
 console.log('Production board: order number, positions and mandatory document choices verified');
 if(process.argv.includes('--api-only')) return;
 // Existing development fixture: open the dialog but never submit a business mutation.
 const browser=await chromium.launch({headless:true,executablePath:execFileSync("which",["chromium"],{encoding:"utf8"}).trim(),args:["--no-sandbox"]});
 try{
   const page=await browser.newPage({viewport:{width:1440,height:1000}});
   await page.addInitScript(t=>localStorage.setItem("erp_token",t),token);
   await page.goto("http://localhost:80/crm-design");
   const dialog=page.getByTestId("record-transfer-dialog");
   await page.setViewportSize({width:1000,height:650});
   await page.getByTestId("button-actions-kanban-15695").click();
   await page.getByRole("menuitem").filter({hasText:"Передано в производство"}).click();
   await dialog.waitFor();
   await page.getByTestId("transfer-file-choices").waitFor();
   await page.waitForTimeout(350);
   const bounds=await dialog.boundingBox();
   const submitBounds=await page.getByTestId("button-transfer-submit").boundingBox();
   assert.ok(bounds && bounds.y>=0 && bounds.y+bounds.height<=650);
   assert.ok(submitBounds && submitBounds.y>=0 && submitBounds.y+submitBounds.height<=650);
   const scroller=page.getByTestId("transfer-scroll-content");
   assert.ok(await scroller.evaluate(el=>el.scrollHeight>el.clientHeight),"Content must scroll on short viewport");
   await scroller.evaluate(el=>{el.scrollTop=el.scrollHeight;});
   assert.ok(await scroller.evaluate(el=>el.scrollTop>0));
   assert.ok((await page.getByTestId("transfer-source-number").innerText()).includes(expectedTarget));
   await page.getByTestId("text-whole-transfer").waitFor();
   await page.screenshot({path:"/tmp/crm-transfer-scroll.png"});
   await page.getByTestId("button-transfer-cancel").click();
   console.log("Whole transfer: short-screen scrolling and visible footer verified without mutations.");
 } finally {await browser.close();}
}
try {await run()} finally {await pool.end();}
