import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import test from "node:test";
import { eq, inArray } from "drizzle-orm";
import { db, pool, tagsTable, entitiesTable, entityRecordsTable, entityStatusesTable, entityAutomationsTable, auditLogTable, systemEventsTable } from "@workspace/db";
import { runOne, systemUpdateRecord } from "./automations-engine";

test("global record tags retain identity, merge concurrently, survive transitions and protect references", {
  skip: process.env.RUN_RECORD_LABELS_DB_TESTS !== "1",
}, async () => {
  let entityId: number | undefined;
  const tagIds:number[]=[];
  const log={error(){}};
  try {
    const tags=await db.insert(tagsTable).values(["Additional","A","B"].map(name=>({nameJson:{en:name},applicableTo:["records"]}))).returning();
    tagIds.push(...tags.map(t=>t.id));
    const [label,a,b]=tagIds.map(String);
    const [entity]=await db.insert(entitiesTable).values({entityKey:`tags-${randomUUID()}`}).returning();
    entityId=entity!.id;
    const [initial,next]=await db.insert(entityStatusesTable).values([{entityId,statusKey:"initial"},{entityId,statusKey:"next"}]).returning();
    const [record]=await db.insert(entityRecordsTable).values({entityId,statusId:initial!.id}).returning();
    const [automation]=await db.insert(entityAutomationsTable).values({
      entityId,triggerJson:{type:"record_created_or_status_changed"},
      conditionsJson:[{fieldKey:"__status__",operator:"eq",value:initial!.id}],
      actionsJson:[{type:"add_label",label}],
    }).returning();
    const read=async()=>(await db.select().from(entityRecordsTable).where(eq(entityRecordsTable.id,record!.id)))[0]!;
    const fire=()=>runOne(automation!,{type:"record_created_or_status_changed"},entityId!,record!.id,null,"record.created",null);
    await fire();
    assert.deepEqual((await read()).labels,[label]);
    const version=(await read()).version;
    await fire();
    assert.equal((await read()).version,version);
    await Promise.all([a!,b!].map(label=>systemUpdateRecord(record!.id,undefined,undefined,null,log,{labelChange:{type:"add_label",label}})));
    assert.deepEqual(new Set((await read()).labels),new Set([label,a,b]));
    await systemUpdateRecord(record!.id,undefined,next!.id,null,log);
    await db.update(tagsTable).set({nameJson:{en:"Renamed"}}).where(eq(tagsTable.id,tagIds[0]!));
    assert.ok((await read()).labels.includes(label!));
    await assert.rejects(db.delete(tagsTable).where(eq(tagsTable.id,tagIds[0]!)));
    await assert.rejects(db.update(tagsTable).set({applicableTo:["statuses"]}).where(eq(tagsTable.id,tagIds[0]!)));
    assert.equal(await systemUpdateRecord(record!.id,undefined,undefined,null,log,{labelChange:{type:"add_label",label:"free text"}}),false);
    await systemUpdateRecord(record!.id,undefined,undefined,null,log,{labelChange:{type:"remove_label",label:a!}});
    assert.ok(!(await read()).labels.includes(a!));
    await assert.rejects(db.insert(entityAutomationsTable).values({entityId,triggerJson:{type:"record_created"},actionsJson:[{type:"add_label",label:"free text"}]}));
  } finally {
    if(entityId){
      await db.delete(auditLogTable).where(eq(auditLogTable.entityId,entityId));
      await db.delete(systemEventsTable).where(eq(systemEventsTable.entityId,entityId));
      await db.delete(entitiesTable).where(eq(entitiesTable.id,entityId));
    }
    if(tagIds.length)await db.delete(tagsTable).where(inArray(tagsTable.id,tagIds));
    await pool.end();
  }
});
