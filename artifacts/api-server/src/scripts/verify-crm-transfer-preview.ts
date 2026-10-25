import assert from "node:assert/strict";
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
} finally {await pool.end();}
