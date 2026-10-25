import { chromium } from "@playwright/test";
import { db,pool,usersTable,rolesTable,entitiesTable,cardTemplatesTable,cardLayoutSchema } from "@workspace/db";
import {eq,and,sql} from "drizzle-orm";
import {signToken} from "../lib/jwt";
import assert from "node:assert/strict";
import {execFileSync} from "node:child_process";
if(process.env.REPLIT_ENVIRONMENT!=="development")throw new Error("Development only");
async function run(){
 const [admin]=await db.select({id:usersTable.id,roleId:usersTable.roleId,sessionVersion:usersTable.sessionVersion}).from(usersTable)
 .innerJoin(rolesTable,eq(rolesTable.id,usersTable.roleId)).where(and(eq(usersTable.isActive,true),sql`${rolesTable.permissionsJson}->>'superAdmin'='true'`)).limit(1);
 const token=signToken({userId:admin.id,roleId:admin.roleId,sessionVersion:admin.sessionVersion});
 const [offer]=await db.select().from(entitiesTable).where(eq(entitiesTable.entityKey,"Offers"));
 for(const c of await db.select().from(cardTemplatesTable).where(eq(cardTemplatesTable.entityId,offer.id)))cardLayoutSchema.parse(c.layout);
 const browser=await chromium.launch({headless:true,executablePath:execFileSync("which",["chromium"],{encoding:"utf8"}).trim(),args:["--no-sandbox"]});
 try{
   const page=await browser.newPage({viewport:{width:1440,height:1000}});
   const errors:string[]=[];
   page.on("pageerror",e=>errors.push(e.message));
   await page.addInitScript(t=>localStorage.setItem("erp_token",t),token);
   await page.goto("http://localhost:80/admin/tags");
   await page.getByTestId("tag-type-filter").selectOption("records");
   await page.getByRole("row").filter({hasText:"Доп. заказ"}).waitFor({timeout:15000});
   await page.screenshot({path:"/tmp/crm-global-tags.png",fullPage:true});
   await page.getByTestId("tag-type-filter").selectOption("statuses");
   assert.equal(await page.getByRole("row").filter({hasText:"Доп. заказ"}).count(),0);
   await page.goto("http://localhost:80/crm-design");
   await page.locator("[data-kanban-card]").filter({has:page.getByTestId("record-labels")}).first().waitFor({timeout:45000});
   await page.locator("[data-kanban-card]").filter({has:page.getByTestId("record-labels")}).first().locator('[data-testid^="button-open-kanban-"]').click();
   await page.locator('[role="dialog"]').getByTestId("record-labels").filter({hasText:"Доп. заказ"}).waitFor({timeout:15000});
   await page.goto("http://localhost:80/crm-offers");
   await page.getByTestId("record-labels").filter({hasText:"Доп. заказ"}).first().waitFor({timeout:45000});
   await page.goto("http://localhost:80/crm-sales");
   await page.waitForSelector("text=ТЕСТ CRM — улица Примерная, 10",{timeout:45000});
   await page.getByText("ТЕСТ CRM — улица Примерная, 10",{exact:true}).first().click();
   await page.waitForSelector('[role="dialog"]',{timeout:15000});
   const numberField=page.locator('[role="dialog"]').getByTestId("form-field-number");
   await numberField.locator("input").waitFor();
   assert.equal(await numberField.locator("input").count(),1,"Generated number must have a single display");
   assert.ok(await numberField.locator("input").isDisabled(),"Generated number remains read-only");
   assert.ok(await numberField.locator("input").inputValue(),"Saved number must be visible");
   assert.equal(await numberField.getByTestId("value-auto-number-number").count(),0,"No duplicate read-only number box");
   await page.waitForSelector('[data-testid^="related-table"]',{timeout:15000}).catch(()=>{});
   const body=await page.locator('[role="dialog"]').innerText();
   assert.ok(!body.includes("Замер уже выполнен"),"Obsolete measurement toggle must be absent");
   assert.ok(!body.includes("Дополнительный заказ"),"Obsolete supplementary toggle must be absent");
   await page.screenshot({path:"/tmp/crm-actual-card.png",fullPage:true});
   if(!body.includes("Место расположения")) console.log(body.slice(-3500));
   assert.ok(body.includes("Место расположения"),body.slice(0,300));
   assert.ok(body.includes("Первый этаж"),"Related product row must render");
   assert.ok(body.includes("В составе КП"),"Real built-in line status must render");
   await page.locator('[data-testid="card-related-products"]').scrollIntoViewIfNeeded();
   assert.equal(await page.locator('[data-testid="label-related-products"]').count(),0,"Do not repeat the section title above its table");
   await page.screenshot({path:"/tmp/crm-actual-card.png",fullPage:true});
   assert.deepEqual(errors,[]);
   console.log("Authenticated CRM card: catalogue rows, location and real system statuses rendered; no page errors.");
 }finally{await browser.close();}
}
run().catch(e=>{console.error(e.message);process.exitCode=1;}).finally(()=>pool.end());
