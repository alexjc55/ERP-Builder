import { createHash } from "node:crypto";
import { and, eq } from "drizzle-orm";
import { db, entityFieldsTable, entityRecordsTable, recordLinksTable, relationsTable } from "@workspace/db";
import type { Request } from "express";
import type { ApiTypes } from "@workspace/api-zod";
import { activityAccess, ActivityError } from "./activity-access";
import { effectiveRecordPerm, getUserRoleIds, resolveFieldAccess } from "../middlewares/permissions";
type Reader = Pick<typeof db,"select">;
type FileGroup={targetFieldKey:string;label:string;required:boolean;choices:{key:string;name:string;file:unknown}[]};
const fail=(status:number,message:string):never=>{throw new ActivityError(status,message);};
export function fileSelectionKey(recordId:number, fieldKey:string, entry:unknown) {
  return createHash("sha256").update(JSON.stringify([recordId,fieldKey,entry])).digest("hex");
}
export async function transferFiles(req:Request,recordId:number,config:ApiTypes.TransferConfig,reader:Reader=db,lock=false,pageId?:number):Promise<FileGroup[]> {
  const [source]=await reader.select().from(entityRecordsTable).where(eq(entityRecordsTable.id,recordId));
  const roles=await getUserRoleIds(req);
  async function allowed(entityId:number,id:number,key:string) {
    const page=id===recordId?pageId:undefined;
    const access=await activityAccess(req,entityId,id,page,reader);
    if(!access)fail(403,"Документы недоступны");
    const [field]=await reader.select().from(entityFieldsTable).where(and(eq(entityFieldsTable.entityId,entityId),eq(entityFieldsTable.fieldKey,key),eq(entityFieldsTable.isActive,true)));
    const rp=await effectiveRecordPerm(req,access!.perms,entityId,page);
    if(!field || resolveFieldAccess(field,access!.perms,roles,entityId,rp,page)==="hidden")fail(403,"Поле документов недоступно");
    return {record:access!.record,field};
  }
  const result=[];
  for(const [targetFieldKey,mapping] of Object.entries(config.fileMappings??{})) {
    if(mapping.additionalFieldKeys?.length) {
      const all:FileGroup[]=[];
      for(const fieldKey of new Set([mapping.fieldKey,...mapping.additionalFieldKeys])) {
        const [group]=await transferFiles(req,recordId,{...config,fileMappings:{[targetFieldKey]:{fieldKey,typeId:mapping.typeId,optional:mapping.optional}}},reader,lock,pageId);
        all.push(group);
      }
      result.push({...all[0],choices:[...new Map(all.flatMap(g=>g.choices).map(c=>[c.key,c])).values()]});
      continue;
    }
    let resolved=await allowed(source.entityId,source.id,mapping.fieldKey);
    if(resolved.field.fieldType==="lookup") {
      const c=resolved.field.relationConfigJson;
      if(!c?.relationId || !c.relatedFieldKey || c.relatedPageId)fail(422,"Нужна прямая подстановка поля файлов");
      const [r]=await reader.select().from(relationsTable).where(eq(relationsTable.id,c!.relationId!));
      if(!r || ![r.sourceEntityId,r.targetEntityId].includes(source.entityId))fail(422,"Связь документов недоступна");
      const forward=r.sourceEntityId===source.entityId;
      const links=await reader.select().from(recordLinksTable).where(and(eq(recordLinksTable.relationId,r.id),eq(forward?recordLinksTable.sourceRecordId:recordLinksTable.targetRecordId,source.id)));
      if(links.length!==1)fail(422,"Выберите один проект для общих документов");
      const id=forward?links[0].targetRecordId:links[0].sourceRecordId;
      if(lock)await reader.select().from(entityRecordsTable).where(eq(entityRecordsTable.id,id)).for("update");
      resolved=await allowed(forward?r.targetEntityId:r.sourceEntityId,id,c!.relatedFieldKey!);
    }
    if(resolved.field.fieldType!=="files")fail(422,"Источник документов должен быть множественным полем файлов");
    const [target]=await reader.select().from(entityFieldsTable).where(and(eq(entityFieldsTable.entityId,config.targetEntityId),eq(entityFieldsTable.fieldKey,targetFieldKey),eq(entityFieldsTable.isActive,true)));
    if(!target || target.fieldType!=="file")fail(422,"Назначение документа должно быть полем файла");
    const entries=(resolved.record.valuesJson as Record<string,unknown>)[resolved.field.fieldKey];
    const choices=(Array.isArray(entries)?entries:[]).filter(e=>e && e.typeId===mapping.typeId && e.file && typeof e.file==="object").map(e=>({
      key:fileSelectionKey(resolved.record.id,resolved.field.fieldKey,e),name:String(e.file.name??mapping.typeId),file:e.file,
    }));
    result.push({targetFieldKey,label:(target.nameJson as Record<string,string>).ru??targetFieldKey,required:target.isRequired && mapping.optional!==true,choices});
  }
  return result;
}
export function selectTransferFiles(groups:Awaited<ReturnType<typeof transferFiles>>,selections:Record<string,string>={}) {
  const values:Record<string,unknown>={};
  for(const key of Object.keys(selections))if(!groups.some(g=>g.targetFieldKey===key))fail(422,"Неизвестное назначение файла");
  for(const group of groups) {
    const key=selections[group.targetFieldKey];
    const chosen=key?group.choices.find(c=>c.key===key):group.required && group.choices.length===1?group.choices[0]:undefined;
    if(key && !chosen)fail(409,`Документ изменён или недоступен: ${group.label}. Обновите выбор.`);
    if(!chosen && group.required)fail(422,`Выберите документ: ${group.label}`);
    if(chosen)values[group.targetFieldKey]=chosen.file;
  }
  return values;
}
