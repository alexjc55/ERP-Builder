import test from "node:test";
import assert from "node:assert/strict";
import { userSearchRules, omitSkippedUserReferences, type InboundStep, inboundFileEntries, readInboundPath, resolveInboundValue, validateInboundMapping } from "./inbound-mapping";
import { isPrivilegedRole } from "../middlewares/permissions";
import { NO_ACCESS_PERMS } from "@workspace/db";

test("source paths support objects and arrays without prototype traversal", () => {
  const payload = { order: { lines: [{ sku: " A-1 " }] } };
  assert.equal(readInboundPath(payload, "$.order.lines[0].sku"), " A-1 ");
  assert.equal(readInboundPath(payload, "__proto__.polluted"), undefined);
});

test("restricted transforms and prior step results resolve deterministically", () => {
  const results = new Map([["client", { id: 42 }]]);
  assert.equal(resolveInboundValue(
    { operand: { kind: "source", path: "email" }, transforms: ["trim", "normalize_email"] },
    { email: " TEST@Example.COM " },
    results,
  ), "test@example.com");
  assert.equal(resolveInboundValue({ operand: { kind: "result", step: "client" } }, {}, results), 42);
});

test("mapping rejects unknown transforms, duplicate keys and forward references", () => {
  const result = validateInboundMapping({
    steps: [
      {
        key: "one", operation: "upsert", target: { kind: "entity", entityId: 1 },
        values: { name: { operand: { kind: "result", step: "later" }, transforms: ["eval"] } },
      },
      { key: "one", operation: "create", target: { kind: "entity", entityId: 2 } },
    ],
  });
  assert.equal(result.ok, false);
  if (!result.ok) assert.ok(result.errors.length >= 3);
});

test("file mappings are restricted to valid entity file DSL entries", () => {
  const page = validateInboundMapping({ steps: [{
    key: "page", operation: "update", target: { kind: "page", entityId: 1, pageId: 2 },
    files: [{ fieldKey: "attachment", source: "files", tag: "contract" }],
  }] });
  assert.equal(page.ok, false);
  const entity = validateInboundMapping({ steps: [{
    key: "order", operation: "upsert", target: { kind: "entity", entityId: 1 },
    files: [{ fieldKey: "attachment", source: "files", tag: "contract" }], updateOnMatch: false,
  }] });
  assert.equal(entity.ok, true);
  const malformed = validateInboundMapping({ steps: [{
    key: "order", operation: "upsert", target: { kind: "entity", entityId: 1 },
    files: [{ fieldKey: "Bad-Key", source: "", tag: "" }],
  }] });
  assert.equal(malformed.ok, false);
});

test("explicit ERP id fallback must be configured and user roles are server-side", () => {
  const mapping = validateInboundMapping({
    steps: [{
      key: "client",
      operation: "upsert",
      target: { kind: "entity", entityId: 4 },
      matches: [{
        kind: "system_id",
        value: { operand: { kind: "source", path: "erpId" } },
        onMissingExplicitId: "continue",
      }],
    }, {
      key: "owner",
      operation: "upsert",
      target: { kind: "user", fieldId: 9, roleId: 3 },
      values: { email: { operand: { kind: "source", path: "email" } } },
    }],
  });
  assert.equal(mapping.ok, true);
});

test("system-id match maximum is accepted only as a positive exclusive bound", () => {
  const valid = validateInboundMapping({
    steps: [{
      key: "client",
      operation: "upsert",
      target: { kind: "entity", entityId: 4 },
      matches: [{
        kind: "system_id",
        value: { operand: { kind: "source", path: "legacyId" } },
        maxValueExclusive: 1_000,
        onMissingExplicitId: "continue",
      }],
    }],
  });
  assert.equal(valid.ok, true);

  const invalid = validateInboundMapping({
    steps: [{
      key: "client",
      operation: "upsert",
      target: { kind: "entity", entityId: 4 },
      matches: [{ kind: "fields", conditions: [{ fieldKey: "email", value: { operand: { kind: "source", path: "email" } } }], maxValueExclusive: 0 }],
    }],
  });
  assert.equal(invalid.ok, false);
  if (!invalid.ok) assert.ok(invalid.errors.some((error) => error.includes("maxValueExclusive")));
});

test("user mappings accept the supported profile keys without widening entity field keys", () => {
  const userMapping = validateInboundMapping({
    steps: [{
      key: "manufacturer",
      operation: "find",
      target: { kind: "user", fieldId: 12, roleId: 4 },
      matches: [{ kind: "fields", conditions: [{ fieldKey: "firstName", value: { operand: { kind: "source", path: "manufacturer" } } }] }],
      values: {
        email: { operand: { kind: "source", path: "email" } },
        firstName: { operand: { kind: "source", path: "manufacturer" } },
      },
    }],
  });
  assert.equal(userMapping.ok, true);

  const entityMapping = validateInboundMapping({
    steps: [{
      key: "record",
      operation: "create",
      target: { kind: "entity", entityId: 4 },
      values: { firstName: { operand: { kind: "source", path: "name" } } },
    }],
  });
  assert.equal(entityMapping.ok, false);
});

test("step labels are optional display metadata with a bounded non-empty value", () => {
  const valid = validateInboundMapping({
    steps: [{
      key: "project",
      label: "Создать или найти проект",
      operation: "find",
      target: { kind: "entity", entityId: 73 },
      matches: [{ kind: "system_id", value: { operand: { kind: "source", path: "project_id" } } }],
    }],
  });
  assert.equal(valid.ok, true);

  const invalid = validateInboundMapping({
    steps: [{
      key: "project",
      label: "   ",
      operation: "find",
      target: { kind: "entity", entityId: 73 },
    }],
  });
  assert.equal(invalid.ok, false);
});

test("hierarchy links may only point at prior fixed step results", () => {
  const ok = validateInboundMapping({
    steps: [
      { key: "client", operation: "upsert", target: { kind: "entity", entityId: 1 } },
      { key: "project", operation: "upsert", target: { kind: "entity", entityId: 2 }, links: [{ relationId: 3, toStep: "client" }] },
    ],
  });
  assert.equal(ok.ok, true);
  const bad = validateInboundMapping({
    steps: [{ key: "project", operation: "upsert", target: { kind: "entity", entityId: 2 }, links: [{ relationId: 3, toStep: "client" }] }],
  });
  assert.equal(bad.ok, false);
});

test("inline user creation privilege guard recognizes every admin capability", () => {
  assert.equal(isPrivilegedRole(NO_ACCESS_PERMS), false);
  assert.equal(isPrivilegedRole({
    ...NO_ACCESS_PERMS,
    admin: { ...NO_ACCESS_PERMS.admin, inboundIntegrations: true },
  }), true);
});
test('file sources: direct URL, nested object and custom arrays', () => {
  const url='https://example.org/order%201.pdf';
  const fieldKey='attachment';
  const source={link:url, title:'Order', document:{secure:{href:url}}, docs:[
    {type:'a', href:url, title:'First'}, {type:'b',href:url}, {type:'a',href:url,title:'Last'}]};
  assert.deepEqual(inboundFileEntries(source,{fieldKey,mode:'direct',source:'link',namePath:'title'}),[{url,name:'Order'}]);
  assert.deepEqual(inboundFileEntries(source,{fieldKey,mode:'object',source:'document',urlPath:'secure.href'}),[{url,name:'order 1.pdf'}]);
  const rule={fieldKey,source:'docs',mode:'array',filterPath:'type',tag:'a',urlPath:'href',namePath:'title'} as const;
  assert.deepEqual(inboundFileEntries(source,rule),[{url,name:'First'}]);
  assert.deepEqual(inboundFileEntries(source,{...rule,pick:'last'}),[{url,name:'Last'}]);
  assert.deepEqual(inboundFileEntries(source,{...rule,pick:'all'}),[{url,name:'First'},{url,name:'Last'}]);
  assert.deepEqual(inboundFileEntries(source,{...rule,tag:'other'}),[]);
  assert.deepEqual(inboundFileEntries({urls:[url]}, {fieldKey,mode:'array',source:'urls',urlPath:'$'}),[{url,name:'order 1.pdf'}]);
  const legacy={file_tag:'drawing',full_url:url,file_name:'Image'};
  assert.deepEqual(inboundFileEntries({docs:[legacy,legacy]}, {fieldKey,source:'docs',tag:'drawing'}),[{url,name:'Image'}]);
});

test('file options are validated before execution',()=>{
  const ok=(files:unknown)=>validateInboundMapping({steps:[{key:'order',target:{kind:'entity',entityId:1},operation:'create',files}]}).ok;
  const base={fieldKey:'attachment',source:'files',mode:'array',urlPath:'url',pick:'all'};
  assert.equal(ok([base]),false);
  assert.equal(ok([{...base,typeId:'docs',optional:true,skipDownloadError:true}]),true);
  assert.equal(ok([{...base,typeId:'docs',filterPath:'type'}]),false);
  assert.equal(ok([{...base,typeId:'docs',optional:'false'}]),false);
  assert.equal(ok({}),false);
});

test('multiple file rules share a destination only for distinct document types', () => {
  const doc = {fieldKey:'documents', source:'files', mode:'array', urlPath:'href', pick:'all',typeId:'order'};
  const accepts = (other: unknown) => validateInboundMapping({steps:[{
    key:'order',target:{kind:'entity',entityId:1},operation:'create',files:[doc, other],
  }]}).ok;
  assert.equal(accepts({...doc,typeId:'measurement'}),true);
  assert.equal(accepts({...doc,source:'other'}),false);
  assert.equal(accepts({fieldKey:'documents',source:'url',mode:'direct'}),false);
});

test('optional parenthesis uses the current item, never replacing an absent name', () => {
  const format = (row: unknown) => resolveInboundValue({operand:{kind:'source',path:'product_name'},parenthesisPath:'location'},row,new Map());
  assert.equal(format({product_name:'מחיצות ',location:' запад '}),'מחיצות (запад)');
  assert.equal(format({product_name:'A',location:'восток'}),'A (восток)');
  for (const location of [undefined, null, '  ']) assert.equal(format({product_name:'A',location}),'A');
  assert.equal(format({location:'запад'}),undefined);
});

test('duplicate skip requires a mapped value and a specific linked parent on create', () => {
  const accepts=(operation:string,relationId:number,fieldKey:string)=>validateInboundMapping({steps:[
    {key:'parent',operation:'find',target:{kind:'entity',entityId:1}},
    {key:'child',operation,target:{kind:'entity',entityId:2},links:[{relationId:7,toStep:'parent'}],
      values:{name:{operand:{kind:'source',path:'name'}}},skipDuplicate:{relationId,fieldKey}}
  ]}).ok;
  assert.ok(accepts('create',7,'name'));
  assert.ok(!accepts('update',7,'name'));
  assert.ok(!accepts('create',8,'name'));
  assert.ok(!accepts('create',7,'unknown'));
});

test('date selection filters first, preserves microseconds, accounts for offsets and explains the choice', () => {
  const rule = { fieldKey:'drawing', source:'docs', mode:'array',filterPath:'tag',tag:'a',urlPath:'url',pick:'newest',datePath:'meta.date' } as const;
  const file = (date: unknown,name:string) => ({tag:'a',url:`https://example.org/${name}.pdf`,meta:{date}});
  const docs = [file('2026-11-01 13:31:13.959627','older'), file('2026-11-01T15:31:13.959628+02:00','newer'),{tag:'b'}];
  const lines:string[]=[];
  assert.equal(inboundFileEntries({docs},rule,m=>lines.push(m))[0]?.name,'newer.pdf');
  assert.match(lines[0], /найдено 2.*newer.pdf.*959628/);
  assert.equal(inboundFileEntries({docs:[...docs].reverse()},rule)[0]?.name,'newer.pdf');
  assert.equal(inboundFileEntries({docs},{...rule,pick:'oldest'})[0]?.name,'older.pdf');
  assert.equal(inboundFileEntries({docs:[file(1700000000,'a'),file(1700000000001,'b')]},rule)[0]?.name,'b.pdf');
  assert.equal(inboundFileEntries({docs:[file('2026-01-01','a'),file('2026-01-01','b')]},rule)[0]?.name,'a.pdf');
  for (const date of [undefined, '2026-02-30','bad']) {
    const input={docs:[file(date,'bad'),...docs]};
    assert.throws(()=>inboundFileEntries(input,rule),/meta.date/);
    assert.equal(inboundFileEntries(input,{...rule,invalidDate:'skip'})[0]?.name,'newer.pdf');
  }
  const valid=(options:object)=>validateInboundMapping({steps:[{key:'order',target:{kind:'entity',entityId:1},operation:'create',files:[{...rule,...options}]}]}).ok;
  assert.ok(valid({}));
  for (const options of [{datePath:''},{mode:'object'},{dateFormat:'unknown'},{invalidDate:'first'}]) assert.equal(valid(options),false);
});

test('conditional lines select the correct document and preserve numbering and tag order', () => {
  const variant = (equals:string,path:string,files:string) => ({equals,lines:[{path},...['unsigned','signed'].map(tag=>({path:files,filter:{path:'tag',equals:tag,valuePath:'data.url'}}))]});
  const operand = {kind:'lines' as const,switchPath:'type',variants:[variant('a','num','files'),variant('b','order.num','order.files')]};
  const resolve=(input:unknown)=>resolveInboundValue({operand},input,new Map());
  const files=[{tag:'signed',data:{url:'https://example.org/s'}},{tag:'unsigned',data:{url:'https://example.org/u'}}];
  const input={num:'001',files,order:{num:'002',files:[...files].reverse()}};
  assert.equal(resolve({...input,type:'a'}),'001\nhttps://example.org/u\nhttps://example.org/s');
  assert.equal(resolve({...input,type:'b'}),'002\nhttps://example.org/u\nhttps://example.org/s');
  assert.equal(resolve({...input,type:'a',files:files.slice(0,1)}),'001\n\nhttps://example.org/s');
  assert.equal(resolve({type:'a',order:input.order}),undefined);
  assert.equal(resolve({...input,type:'unknown'}),undefined);
  const valid=(op:unknown)=>validateInboundMapping({steps:[{key:'order',operation:'create',target:{kind:'entity',entityId:1},values:{comment:{operand:op}}}]}).ok;
  assert(valid(operand));
  assert(!valid({...operand,variants:[operand.variants[0],operand.variants[0]]}));
  assert(!valid({...operand,variants:[variant('a','num','')]}));
});

test('optional user find skips only when every lookup input is empty', () => {
  const rule = (path: string) => ({kind:'fields' as const, conditions:[{fieldKey:'email',value:{operand:{kind:'source' as const,path}}}]});
  const step: InboundStep = {key:'staff',operation:'find',target:{kind:'user',fieldId:1,roleId:1},
    skipUserIfEmpty:true,matches:[rule('email'),rule('name')]};
  const results = new Map();
  for (const email of [null,undefined,'','  ']) {
    assert.equal(userSearchRules(step,{email},results,false),null);
    assert.throws(()=>userSearchRules(step,{email},results,true),/required user/);
  }
  assert.deepEqual(userSearchRules(step,{name:'unknown'},results,false),[rule('name')]);
  assert.throws(()=>userSearchRules(step,{email:[]},results,false),/invalid user/);
  assert.deepEqual(userSearchRules({...step,skipUserIfEmpty:false},{},results,false),step.matches);
  assert.equal(validateInboundMapping({steps:[step]}).ok,true);
  for(const patch of [{operation:'upsert'},{skipUserIfEmpty:'true'},{matches:[]},{target:{kind:'entity',entityId:1}}])
    assert.equal(validateInboundMapping({steps:[{...step,...patch}]}).ok,false);
  const partial: InboundStep = {...step,matches:[{kind:'fields',conditions:[...rule('name').conditions,...rule('email').conditions]}]};
  assert.throws(()=>userSearchRules(partial,{name:'present'},results,false),/incomplete/);
});

test('skipped users do not erase an assigned user on update',()=>{
  const step: InboundStep={key:'order',operation:'update',target:{kind:'entity',entityId:2},values:{
    designer:{operand:{kind:'result',step:'designer'}},manufacturer:{operand:{kind:'result',step:'manufacturer'}}}};
  const filtered=omitSkippedUserReferences(step,new Set(['designer']));
  assert.deepEqual(Object.keys(filtered.values!),['manufacturer']);
  assert.equal(({designer:14,...filtered.values}).designer,14);
  assert.ok(step.values?.designer);
});
