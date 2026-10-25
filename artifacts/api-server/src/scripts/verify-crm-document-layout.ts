import assert from "node:assert/strict";
import { chromium } from "@playwright/test";
import { execFileSync } from "node:child_process";
import { db, pool, usersTable, rolesTable } from "@workspace/db";
import { and, eq, sql } from "drizzle-orm";
import { signToken } from "../lib/jwt";

if (process.env.REPLIT_ENVIRONMENT !== "development") throw new Error("Development only");
try {
  const [admin] = await db.select({id:usersTable.id,roleId:usersTable.roleId,sessionVersion:usersTable.sessionVersion})
    .from(usersTable).innerJoin(rolesTable,eq(rolesTable.id,usersTable.roleId))
    .where(and(eq(usersTable.isActive,true),sql`${rolesTable.permissionsJson}->>'superAdmin'='true'`)).limit(1);
  const browser = await chromium.launch({headless:true,executablePath:execFileSync("which",["chromium"],{encoding:"utf8"}).trim(),args:["--no-sandbox"]});
  try {
    const page = await browser.newPage({viewport:{width:1440,height:1000}});
    const errors:string[]=[];
    page.on("pageerror",error=>errors.push(error.message));
    await page.addInitScript(token=>localStorage.setItem("erp_token",token),signToken({userId:admin.id,roleId:admin.roleId,sessionVersion:admin.sessionVersion}));
    await page.goto("http://localhost:80/crm-sales");
    await page.getByTestId("button-view-kanban-9473").click();
    const field=page.getByRole("dialog").getByTestId("files-field-input");
    await field.waitFor();
    const rows=field.locator('[data-testid^="files-entry-"]');
    const count=await rows.count();
    assert.ok(count>0);
    assert.equal(await field.getByTestId("text-files-title").count(),1);
    assert.ok(await field.locator('[data-testid^="files-group-"]').count()>1,"Files should be grouped by configured document types");
    assert.equal(await field.locator('[data-testid^="select-files-type-"]').count(),0);
    assert.equal(await field.locator('[data-testid^="button-files-remove-"],[data-testid^="button-files-revision-"],[data-testid="button-files-add"]').count(),0);
    assert.ok(await field.locator("a").count()>=count,"File links remain available in read-only mode");
    await field.scrollIntoViewIfNeeded();
    await field.screenshot({path:"/tmp/crm-documents-desktop.png"});
    await page.setViewportSize({width:420,height:900});
    await field.scrollIntoViewIfNeeded();
    for(const row of await rows.all()){
      const size=await row.evaluate(el => ({scroll:(el as any).scrollWidth as number,width:(el as any).clientWidth as number}));
      assert.ok(size.scroll<=size.width+2,`File row overflows at mobile width: ${JSON.stringify(size)}`);
    }
    await field.screenshot({path:"/tmp/crm-documents-mobile.png"});
    await page.setViewportSize({width:1440,height:1000});
    await page.keyboard.press("Escape");
    await page.getByTestId("button-edit-kanban-9473").click();
    await field.waitFor();
    assert.equal(await field.locator('[data-testid^="button-files-menu-"]').count(),count);
    assert.equal(await field.locator('[data-testid^="button-files-remove-"]').count(),count);
    assert.equal(await field.locator('[data-testid^="button-files-revision-"]').count(),count);
    assert.equal(await field.getByTestId("button-files-add").count(),1);
    await field.scrollIntoViewIfNeeded();
    await field.screenshot({path:"/tmp/crm-documents-edit.png"});
    const firstRow=rows.first();
    await firstRow.locator('[data-testid^="button-files-menu-"]').click();
    const choices=page.locator('[data-testid^="menu-files-type-"]');
    assert.ok(await choices.count()>1,"Configured document types should be available");
    await choices.nth(1).click();
    assert.equal(await rows.count(),count,"Changing type must retain every file");
    assert.equal(await field.locator("a").count(),count,"Changing type preserves real file links");
    await field.locator('[data-testid^="button-files-remove-"]').first().click();
    await page.getByRole("alertdialog").waitFor();
    await page.keyboard.press("Escape");
    await page.keyboard.press("Escape");
    // Browser-only fixture: exercise a known size without modifying saved files.
    await page.route("**/api/**", async route => {
      const response=await route.fetch();
      if (!(response.headers()["content-type"] ?? "").includes("application/json")) {
        await route.fulfill({response}); return;
      }
      const body=await response.json();
      const injectSize=(value:unknown):void=>{
        if (!value || typeof value!=="object") return;
        const obj=value as Record<string,unknown>;
        if(obj.kind==="link" && typeof obj.name==="string" && obj.name.includes("ТЕСТ")) obj.size=12288;
        for(const child of Object.values(obj)) injectSize(child);
      };
      injectSize(body);
      await route.fulfill({response,json:body});
    });
    await page.reload();
    await page.getByTestId("button-view-kanban-9473").click();
    await field.waitFor();
    const sizes=field.locator('[data-testid^="text-files-size-"]');
    assert.ok(await sizes.count()>0,"Known file sizes must be displayed");
    assert.match(await sizes.first().innerText(),/^\(12\s/);
    await field.screenshot({path:"/tmp/crm-documents-size-fixture.png"});
    assert.deepEqual(errors,[]);
    console.log("Document field: read-only and editing controls, real links and narrow-width overflow verified. No record changes saved.");
  } finally { await browser.close(); }
} finally { await pool.end(); }
