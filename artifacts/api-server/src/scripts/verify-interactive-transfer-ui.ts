import assert from "node:assert/strict";
import {chromium} from "@playwright/test";
import {execFileSync} from "node:child_process";
import {db,pool,entitiesTable,entityAutomationsTable,usersTable,rolesTable} from "@workspace/db";
import {and,eq,sql} from "drizzle-orm";
import {signToken} from "../lib/jwt";
if(process.env.REPLIT_ENVIRONMENT!=="development") throw new Error("Development only");
try {
 const [entity]=await db.select().from(entitiesTable).where(eq(entitiesTable.entityKey,"Offers"));
 const [rule]=await db.select().from(entityAutomationsTable).where(and(eq(entityAutomationsTable.entityId,entity.id),sql`${entityAutomationsTable.triggerJson}->>'type'='status_transition_requested'`));
 assert.ok(rule);
 const [admin]=await db.select({id:usersTable.id,roleId:usersTable.roleId,sessionVersion:usersTable.sessionVersion}).from(usersTable)
 .innerJoin(rolesTable,eq(rolesTable.id,usersTable.roleId)).where(and(eq(usersTable.isActive,true),sql`${rolesTable.permissionsJson}->>'superAdmin'='true'`)).limit(1);
 const token=signToken({userId:admin.id,roleId:admin.roleId,sessionVersion:admin.sessionVersion});
 const browser=await chromium.launch({headless:true,executablePath:execFileSync("which",["chromium"],{encoding:"utf8"}).trim(),args:["--no-sandbox"]});
 try {
  const page=await browser.newPage({viewport:{width:1440,height:1050}});
  const errors:string[]=[];page.on("pageerror",e=>errors.push(e.message));
  await page.addInitScript(t=>localStorage.setItem("erp_token",t),token);
  await page.goto(`http://localhost:80/admin/entities/${entity.id}/automations`);
  const names=Object.values(rule.nameJson as Record<string,string>);
  const row=page.locator("tr").filter({hasText:new RegExp(names.join("|"))});
  await row.getByTestId("automation-edit").click();
  const dialog=page.getByRole("dialog");
  await dialog.getByTestId("section-intermediate").waitFor();
  assert.ok(await dialog.locator('[data-testid^="select-fileMappings-target-"]').count()>0);
  assert.match(await dialog.getByTestId("select-automation-trigger").innerText(),/interactive|אינטראקטיבית|интерактив/i);
  await page.screenshot({path:"/tmp/interactive-transfer-editor.png",fullPage:true});
  const saveResponse=page.waitForResponse(r=>r.url().endsWith(`/automations/${rule.id}`)&&r.request().method()==="PUT");
  await dialog.getByTestId("button-save-automation").click();
  const saved=await saveResponse;
  assert.equal(saved.status(),200,await saved.text());
  const savedRule=await saved.json();
  assert.equal(savedRule.actionsJson[0].type,"transfer_records");
  for(const key of ["headerMappings","lineMappings","fileMappings","intermediateMappings","transferStatusId"]) {
    assert.deepEqual(savedRule.actionsJson[0].transferConfig[key],(rule.actionsJson as any)[0].transferConfig[key],key);
  }
  const headers={authorization:`Bearer ${token}`,"content-type":"application/json"};
  const legacy=await fetch(`http://localhost:8080/api/entities/${entity.id}/transfer-policy`,{method:"PUT",headers,body:JSON.stringify({revision:0,config:null})});
  assert.equal(legacy.status,409);
  assert.deepEqual(errors,[]);
  console.log("Migrated automation editor, file mappings, intermediate order, save validation and legacy-write rejection verified.");
 } finally { await browser.close(); }
} finally { await pool.end(); }
