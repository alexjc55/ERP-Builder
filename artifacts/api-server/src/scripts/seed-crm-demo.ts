/**
 * Development-only, additive demonstration of the universal CRM constructor.
 * No imported integration, automation or external storage is reactivated.
 */
import { db, pool, entitiesTable, entityFoldersTable, pagesTable, entityFieldsTable,
  entityStatusesTable, viewsTable, relationsTable, recordLinksTable, entityRecordsTable,
  cardTemplatesTable, cardLayoutSchema, activitySettingsTable, transferPoliciesTable,
  modulesTable, localFoldersTable, documentTemplatesTable, documentTemplateRevisionsTable,
  entityAutomationsTable } from "@workspace/db";
import { eq, and } from "drizzle-orm";
import { randomUUID } from "node:crypto";
import JSZip from "jszip";
import { saveLocalFile } from "../lib/localStorage";
import { parseDocxManifest } from "../lib/document-docx";
import { generateDocument } from "../lib/document-generation";
import { transferDefinition } from "../lib/record-transfers";

if (process.env.REPLIT_ENVIRONMENT !== "development" || process.env.CRM_DEMO_CONFIRM !== "development-only")
  throw new Error("Use REPLIT_ENVIRONMENT=development CRM_DEMO_CONFIRM=development-only. Never run on production.");

const ml = (ru: string) => ({ ru, en: ru, he: ru });
const key = (s: string) => `crm_demo_${s}`;
type Tx = Parameters<Parameters<typeof db.transaction>[0]>[0];
type Entity = typeof entitiesTable.$inferSelect;
const catalogue = [
  ["Перила балкона", "RAIL-01", "м", 12, 850, "A-17"],
  ["Лестничное ограждение", "STAIR-02", "м", 8, 1100, "A-18"],
  ["Металлическая дверь", "DOOR-03", "шт", 2, 2600, "A-19"],
] as const;
const stages = [
  ["new", "Новый"], ["preparing", "Создание КП"], ["sent", "КП отправлено клиенту"],
  ["interested", "Заинтересованный"], ["signed", "КП подписан"], ["lost", "Не реализовано"],
  ["contract_request", "Отправлен запрос на контракт"], ["lawyer", "Передано адвокату"],
  ["contract_approval", "Согласование с клиентом"], ["contract_signed", "Контракт подписан"],
  ["management", "Управление проектами"], ["measurement", "Замер"], ["design", "Проектирование"],
  ["customer_approval", "Согласование с заказчиком"], ["remaining", "Остаток по проекту"],
  ["production", "Передано в производство"], ["done", "Выполнено"],
] as const;

async function seed() {
  const [already] = await db.select().from(entitiesTable).where(eq(entitiesTable.entityKey, key("offers")));
  if (already) {
    if (process.argv.includes("--documents")) {
      const [orders] = await db.select().from(entitiesTable).where(eq(entitiesTable.entityKey, key("orders")));
      const [projects] = await db.select().from(entitiesTable).where(eq(entitiesTable.entityKey, key("projects")));
      const [project] = await db.select().from(entityRecordsTable).where(eq(entityRecordsTable.entityId, projects.id));
      const samples = await db.select().from(entityRecordsTable).where(eq(entityRecordsTable.entityId, already.id)).orderBy(entityRecordsTable.id);
      const [storage] = await db.select().from(localFoldersTable).where(eq(localFoldersTable.name, "CRM — демонстрация"));
      const statuses = await db.select().from(entityStatusesTable).where(eq(entityStatusesTable.entityId, already.id));
      await createDemoDocuments({ offers: already, orders, project, samples, storage, status: Object.fromEntries(statuses.map(s => [s.statusKey, s.id])) });
    }
    console.log("CRM demo already exists; no user edits overwritten. Open /crm-demo-sales.");
    return;
  }
  const demo = await db.transaction(async tx => {
    const [folder] = await tx.insert(entityFoldersTable).values({ nameJson: ml("CRM — демонстрация") }).returning();
    const [root] = await tx.insert(pagesTable).values({ nameJson: ml("CRM — демонстрация"), icon: "briefcase", sortOrder: 900 }).returning();
    const [storage] = await tx.insert(localFoldersTable).values({ name: "CRM — демонстрация", storageDir: randomUUID() }).returning();
    const E: Record<string, Entity> = {};
    const P: Record<string, number> = {};
    async function entity(s: string, title: string, visible = true) {
      const [page] = await tx.insert(pagesTable).values({ nameJson: ml(title), path: `/crm-demo-${s}`,
        parentPageId: root.id, icon: "table", sortOrder: Object.keys(E).length, isActive: visible }).returning();
      const [e] = await tx.insert(entitiesTable).values({ entityKey: key(s), nameJson: ml(title),
        folderId: folder.id, pageId: page.id, allowNoStatus: true,
        descriptionJson: ml("Демонстрационные данные. Можно менять для проверки; не используются рабочими интеграциями.") }).returning();
      E[s] = e; P[s] = page.id;
      return e;
    }
    async function field(e: Entity, fieldKey: string, title: string, fieldType = "text", extra: Record<string, unknown> = {}) {
      const [f] = await tx.insert(entityFieldsTable).values({ entityId: e.id, fieldKey, nameJson: ml(title),
        fieldType, isActive: true, showInTable: true, sortOrder: fieldKey === "title" ? 0 : 10,
        ...extra } as typeof entityFieldsTable.$inferInsert).returning();
      return f;
    }
    async function relation(source: Entity, target: Entity, forward: string, backward: string, forwardTitle: string, backwardTitle: string) {
      const [r] = await tx.insert(relationsTable).values({ sourceEntityId: source.id, targetEntityId: target.id,
        relationKey: forward, relationType: "one_to_many", nameJson: ml(forwardTitle), inverseNameJson: ml(backwardTitle) }).returning();
      await field(source, forward, forwardTitle, "relation", { relationConfigJson: { relationId: r.id, relatedFieldKey: "title", selectionMode: "multiple", allowCreate: true } });
      await field(target, backward, backwardTitle, "relation", { relationConfigJson: { relationId: r.id, relatedFieldKey: "title", selectionMode: "single", allowCreate: true } });
      return r;
    }
    async function link(r: typeof relationsTable.$inferSelect, source: number, target: number) {
      await tx.insert(recordLinksTable).values({ relationId: r.id, relationType: r.relationType, sourceRecordId: source, targetRecordId: target });
    }
    async function record(e: Entity, valuesJson: Record<string, unknown>, statusId: number | null = null) {
      const [r] = await tx.insert(entityRecordsTable).values({ entityId: e.id, valuesJson, statusId }).returning();
      return r;
    }
    const clients = await entity("clients", "Клиенты — ДЕМО");
    const projects = await entity("projects", "Проекты — ДЕМО");
    const contacts = await entity("contacts", "Контакты проектов — ДЕМО");
    const catalog = await entity("catalog", "Каталог — ДЕМО");
    const offers = await entity("offers", "Все КП — ДЕМО");
    const lines = await entity("lines", "Позиции КП — ДЕМО");
    const orders = await entity("orders", "Заказы — ДЕМО");
    const items = await entity("items", "Изделия — ДЕМО");
    for (const e of Object.values(E)) await field(e, "title", "Название", "text", { isRequired: true });
    for (const e of [clients, contacts]) {
      await field(e, "phone", "Телефон");
      await field(e, "email", "Email");
      await field(e, "comment", "Комментарий", "textarea");
    }
    await field(contacts, "position", "Должность");
    await field(projects, "address", "Адрес проекта");
    for (const e of [offers, orders]) {
      await field(e, "number", "Номер", "auto_number", { numberingConfigJson: { prefix: e.id === offers.id ? "DEMO-КП-" : "DEMO-З-", nextNumber: 1001, minDigits: 4 } });
      await field(e, "vat", "НДС, %", "number", { defaultValueSource: "erp_vat" });
      await field(e, "comment", "Примечания", "textarea");
      await field(e, "document", e.id === offers.id ? "Сформированное КП" : "Заказ на производство", "file", { fileConfigJson: { allowedSources: ["server"], localFolderId: storage.id } });
      await field(e, "activity", "Последняя активность", "activity");
      await tx.insert(activitySettingsTable).values({ entityId: e.id, enabled: true });
    }
    await field(offers, "supplementary", "Дополнительное КП", "boolean");
    await field(offers, "skip_measurement", "Замер уже выполнен", "boolean");
    for (const e of [projects, offers, orders]) await field(e, "files", e.id === projects.id ? "Общие файлы проекта" : "Собственные файлы", "files",
      { fileConfigJson: { documentTypes: ["Исходные документы", "Замер", "Чертежи", "Договор"].map((name, i) => ({
        id: `type-${i}`, name, allowedSources: ["server", "link"], localFolderId: storage.id,
      })) } });
    for (const e of [catalog, lines, items]) {
      for (const [k, label] of [["sku", "Артикул производителя"], ["architect_sku", "Артикул архитектора"], ["unit", "Ед. измерения"]]) await field(e, k, label);
      await field(e, "price", "Цена", "number", { formulaConfigJson: { decimals: 2, displayAffix: "₪", displayAffixPosition: "after" } });
      if (e.id !== catalog.id) {
        await field(e, "quantity", "Количество", "number", { isRequired: true });
        await field(e, "amount", "Сумма без НДС", "function", { formulaConfigJson: { expression: "{quantity} * {price}", decimals: 2 } });
      }
    }
    const cp = await relation(clients, projects, "projects", "client", "Проекты клиента", "Клиент");
    const pc = await relation(projects, contacts, "contacts", "project", "Контакты проекта", "Проект");
    const po = await relation(projects, offers, "offers", "project", "Коммерческие предложения", "Проект");
    const co = await relation(clients, offers, "offers", "client", "КП клиента", "Клиент");
    const ol = await relation(offers, lines, "lines", "offer", "Товары КП", "КП");
    const cl = await relation(catalog, lines, "offer_lines", "catalog", "Позиции КП", "Товар каталога");
    for (const fieldKey of ["title", "sku", "architect_sku", "unit", "price"]) {
      await tx.update(entityFieldsTable).set({ copyValueConfigJson: { relationFieldKey: "catalog", sourceFieldKey: fieldKey } })
        .where(and(eq(entityFieldsTable.entityId, lines.id), eq(entityFieldsTable.fieldKey, fieldKey)));
    }
    const pj = await relation(projects, orders, "orders", "project", "Заказы проекта", "Проект");
    const cj = await relation(clients, orders, "orders", "client", "Заказы клиента", "Клиент");
    const oi = await relation(orders, items, "items", "order", "Изделия", "Заказ");
    for (const [e, r, target, value] of [[offers, ol, lines, "amount"], [orders, oi, items, "amount"]] as const) {
      await field(e, "subtotal", "Итого без НДС", "function", { formulaConfigJson: {
        expression: "{aggregate:line_total}", decimals: 2,
        sources: [{ kind: "aggregate", key: "aggregate:line_total", targetEntityId: target.id,
          value: { scope: "entity", fieldKey: value }, join: { kind: "relation", relationId: r.id, baseSide: "source" }, aggregate: "sum" }],
      } });
      await field(e, "vat_amount", "Сумма НДС", "function", { formulaConfigJson: { expression: "{subtotal} * {vat} / 100", decimals: 2 } });
      await field(e, "total", "Итого с НДС", "function", { formulaConfigJson: { expression: "{subtotal} + {vat_amount}", decimals: 2 } });
    }
    for (const [e, r] of [[offers, po], [orders, pj]] as const) {
      await field(e, "shared_files", "Общие файлы проекта", "lookup", { relationConfigJson: { relationId: r.id, relatedFieldKey: "files" } });
    }
    const status: Record<string, number> = {};
    for (const [i, [s, title]] of stages.entries()) {
      const [v] = await tx.insert(entityStatusesTable).values({ entityId: offers.id, statusKey: s, nameJson: ml(title),
        sortOrder: i, isDefault: i === 0, isFinal: ["lost", "done"].includes(s),
        color: ["#3b82f6", "#f59e0b", "#8b5cf6", "#10b981"][i % 4] }).returning();
      status[s] = v.id;
    }
    for (const [path, title, keys] of [
      ["sales", "Отдел продаж — ДЕМО", ["new", "preparing", "sent", "interested", "signed", "lost"]],
      ["contracts", "Контрактование — ДЕМО", ["signed", "contract_request", "lawyer", "contract_approval", "contract_signed", "lost", "management"]],
      ["design", "Замеры и проектирование — ДЕМО", ["management", "measurement", "design", "customer_approval", "remaining", "production", "done"]],
    ] as const) {
      const [p] = await tx.insert(pagesTable).values({ nameJson: ml(title), path: `/crm-demo-${path}`, parentPageId: root.id,
        mirrorEntityId: offers.id, statusScopeJson: { statusIds: keys.map(k => status[k]), includeNoStatus: false, allowAllChanges: false },
        sortOrder: path === "sales" ? -3 : path === "contracts" ? -2 : -1 }).returning();
      await tx.insert(viewsTable).values({ entityId: offers.id, targetPageId: p.id, viewKey: `demo_${path}`, nameJson: ml("Канбан"),
        isDefault: true, configJson: { viewType: "kanban", kanban: { titleField: "title",
          fields: ["number", "project", "total", "activity"], showLabels: true, hideEmptyFields: true, tintColumns: true } } });
    }
    // One shared entity card is used by all three department pages.
    for (const e of [projects, offers, orders, clients]) {
      const all = await tx.select().from(entityFieldsTable).where(eq(entityFieldsTable.entityId, e.id));
      const fields = all.filter(f => !["lines", "items", "offers", "orders", "projects", "contacts"].includes(f.fieldKey));
      const tables = all.filter(f => ["lines", "items", "contacts", "offers", "orders", "projects"].includes(f.fieldKey));
      const layout = cardLayoutSchema.parse({ version: 1, presentation: "fullscreen", style: "sectioned",
        tabs: [{ id: "main", title: ml("Карточка"), sections: [
          { id: "details", title: ml("Данные"), columns: 3, blocks: fields.map(f => ({ id: f.fieldKey, kind: "field", fieldKey: f.fieldKey,
            span: ["files", "shared_files", "comment"].includes(f.fieldKey) ? 3 : 1 })) },
          ...tables.map(f => ({ id: `section-${f.fieldKey}`, title: f.nameJson, columns: 1,
            blocks: [{ id: `table-${f.fieldKey}`, kind: "relatedTable", fieldKey: f.fieldKey,
              columns: ["lines", "items"].includes(f.fieldKey) ? ["title", "catalog", "sku", "architect_sku", "unit", "quantity", "price", "amount"] : ["title", "phone", "email"] }] })),
        ] }] });
      await tx.insert(cardTemplatesTable).values({ entityId: e.id, name: "ДЕМО — универсальная карточка", state: "published", layout });
    }
    const client = await record(clients, { title: "ДЕМО — Строй Инвест", phone: "+972-00-0000000", email: "client@example.invalid", comment: "Вымышленный клиент для тестирования." });
    const project = await record(projects, { title: "ДЕМО — Жилой комплекс Север", address: "Демонстрационный адрес" });
    await link(cp, client.id, project.id);
    for (const [title, position] of [["ДЕМО — Анна", "Архитектор"], ["ДЕМО — Михаил", "Руководитель проекта"]]) {
      const contact = await record(contacts, { title, position, phone: "+972-00-0000000", email: "contact@example.invalid" });
      await link(pc, project.id, contact.id);
    }
    const products = [];
    for (const [title, sku, unit, , price, architect_sku] of catalogue)
      products.push(await record(catalog, { title, sku, unit, price, architect_sku }));
    const samples = [];
    for (const [title, s, supplementary] of [
      ["ДЕМО — Основное КП", "preparing", false],
      ["ДЕМО — Дополнительные перила", "new", true],
      ["ДЕМО — Согласование договора", "signed", false],
      ["ДЕМО — Готово к передаче", "customer_approval", false],
    ] as const) {
      const offer = await record(offers, { title, supplementary, skip_measurement: supplementary,
        comment: supplementary ? "Дополнительное КП того же проекта. Замер выполнен; после контракта можно сразу перейти к проектированию." : "Демонстрационная запись — можно менять для проверки." }, status[s]);
      await link(po, project.id, offer.id); await link(co, client.id, offer.id);
      for (const [i, [title, sku, unit, quantity, price, architect_sku]] of catalogue.entries()) {
        if (supplementary && i > 0) continue;
        const line = await record(lines, { title, sku, unit, quantity: supplementary ? 3 : quantity, price, architect_sku });
        await link(ol, offer.id, line.id); await link(cl, products[i].id, line.id);
      }
      samples.push(offer);
    }
    const config = { enabled: true, lineRelationFieldKey: "lines", labelFieldKey: "title", quantityFieldKey: "quantity",
      targetEntityId: orders.id, targetLineEntityId: items.id, targetQuantityFieldKey: "quantity", targetParentFieldKey: "order",
      transferStatusId: status.production, partialStatusId: status.remaining,
      headerMappings: { title: "title", vat: "vat", client: "client", project: "project" },
      lineMappings: { title: "title", sku: "sku", architect_sku: "architect_sku", unit: "unit", price: "price" } };
    await transferDefinition(offers.id, config, tx);
    await tx.insert(transferPoliciesTable).values({ entityId: offers.id, config });
    return { offers, orders, project, samples, storage, status };
  });
  await createDemoDocuments(demo);
  console.log(JSON.stringify({ page: "/crm-demo-sales", offers: demo.samples.map(r => r.id), project: demo.project.id }));
}

async function templateBytes(title: string): Promise<Buffer> {
  const zip = new JSZip();
  zip.file("[Content_Types].xml", '<?xml version="1.0" encoding="UTF-8"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/></Types>');
  zip.file("_rels/.rels", '<?xml version="1.0"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/></Relationships>');
  const p = (s: string) => `<w:p><w:r><w:t>${s}</w:t></w:r></w:p>`;
  const cell = (s: string) => `<w:tc>${p(s)}</w:tc>`;
  zip.file("word/document.xml", `<?xml version="1.0" encoding="UTF-8"?><w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:body>
    ${p(`ДЕМО — ${title} {{number}}`)}${p("Проект: {{title}}")}${p("Только пример для проверки системы, не договор.")}
    <w:tbl><w:tblPr><w:tblBorders><w:bottom w:val="single" w:sz="4"/><w:insideH w:val="single" w:sz="4"/></w:tblBorders></w:tblPr>
    <w:tr>${["Товар", "Ед.", "Кол-во", "Цена", "Сумма"].map(cell).join("")}</w:tr>
    <w:tr>${["{{#items}}{{items.title}}", "{{items.unit}}", "{{items.quantity}}", "{{items.price}}", "{{items.amount}}{{/items}}"].map(cell).join("")}</w:tr></w:tbl>
    ${p("Без НДС: {{subtotal}} ₪")}${p("НДС {{vat}}%: {{vat_amount}} ₪")}${p("Всего: {{total}} ₪")}
    <w:sectPr><w:pgSz w:w="11906" w:h="16838"/><w:pgMar w:top="1000" w:right="1000" w:bottom="1000" w:left="1000"/></w:sectPr>
    </w:body></w:document>`);
  return zip.generateAsync({ type: "nodebuffer" });
}

async function createDemoDocuments(demo: any) {
  // Only local rendering is enabled, not any existing rules or external modules.
  const [module] = await db.select().from(modulesTable).where(eq(modulesTable.moduleKey, "document_generation"));
  if (module && !module.isEnabled) {
    const active = await db.select({ actions: entityAutomationsTable.actionsJson, entityKey: entitiesTable.entityKey })
      .from(entityAutomationsTable).innerJoin(entitiesTable, eq(entitiesTable.id, entityAutomationsTable.entityId))
      .where(eq(entityAutomationsTable.isActive, true));
    if (active.some(r => !r.entityKey.startsWith("crm_demo_") && (r.actions as any[]).some(a => a.type === "generate_document")))
      throw new Error("Cannot enable document module: existing non-demo generation rules are active.");
  }
  await db.update(modulesTable).set({ isEnabled: true }).where(eq(modulesTable.moduleKey, "document_generation"));
  if (!Array.isArray(demo.project.valuesJson.files) || !demo.project.valuesJson.files.length) {
    const file = await saveLocalFile("crm-demo/project", "ДЕМО-требования.txt", "text/plain",
      Buffer.from("ДЕМОНСТРАЦИОННЫЙ ПРОЕКТ\nПерила, ограждения и двери. Общий файл доступен из КП и заказа через проект.\nНе является реальным заданием."));
    await db.update(entityRecordsTable).set({ valuesJson: { ...demo.project.valuesJson, files: [
      { id: randomUUID(), typeId: "type-0", tags: ["ДЕМО", "Общий"], file: { kind: "server", ...file }, versions: [] },
    ] } }).where(eq(entityRecordsTable.id, demo.project.id));
  }
  for (const [entity, label, relation, trigger] of [
    [demo.offers, "Коммерческое предложение", "lines", { type: "status_changed", toStatusId: demo.status.sent }],
    [demo.orders, "Заказ на производство", "items", { type: "record_created" }],
  ] as const) {
    const bytes = await templateBytes(label);
    const file = await saveLocalFile("crm-demo/templates", `${label}.docx`, "application/vnd.openxmlformats-officedocument.wordprocessingml.document", bytes);
    const manifest = await parseDocxManifest(bytes);
    if (manifest.errors.length) throw new Error(JSON.stringify(manifest.errors));
    const [priorTemplate] = await db.select().from(documentTemplatesTable).where(and(eq(documentTemplatesTable.entityId, entity.id), eq(documentTemplatesTable.name, `ДЕМО — ${label}`)));
    const template = priorTemplate ?? (await db.insert(documentTemplatesTable).values({ entityId: entity.id, name: `ДЕМО — ${label}` }).returning())[0];
    const mapping = { scalars: Object.fromEntries(["number", "title", "subtotal", "vat", "vat_amount", "total"].map(fieldKey => [fieldKey, { source: "field", fieldKey }])),
      collections: { items: { relationFieldKey: relation, fields: Object.fromEntries(["title", "unit", "quantity", "price", "amount"].map(fieldKey => [fieldKey, { source: "field", fieldKey }])) } } };
    const [priorRevision] = await db.select().from(documentTemplateRevisionsTable).where(eq(documentTemplateRevisionsTable.templateId, template.id));
    const revision = priorRevision ?? (await db.insert(documentTemplateRevisionsTable).values({ templateId: template.id, revision: 1,
      state: "published", templatePath: file.path, templateName: file.name, manifestJson: manifest, mappingJson: mapping, publishedAt: new Date() }).returning())[0];
    const output = { destination: "local" as const, outputFormat: "docx" as const, localFolderId: demo.storage.id,
      targetFileFieldKey: "document", filenameTemplate: "ДЕМО-{number}", overwrite: "replace" as const };
    const existingRules = await db.select().from(entityAutomationsTable).where(eq(entityAutomationsTable.entityId, entity.id));
    if (!existingRules.some(r => (r.nameJson as any)?.ru === `ДЕМО — ${label} (локальный файл)`))
      await db.insert(entityAutomationsTable).values({ entityId: entity.id, nameJson: ml(`ДЕМО — ${label} (локальный файл)`), isActive: true,
        triggerJson: trigger, actionsJson: [{ type: "generate_document", revisionId: revision.id, output }] });
    if (entity.id === demo.offers.id) {
      await generateDocument({ revisionId: revision.id, recordId: demo.samples[0].id, actorUserId: null,
        idempotencyKey: "crm-demo-verified", output });
    }
  }
}

seed().catch(e => { console.error(e.message); process.exitCode = 1; }).finally(() => pool.end());
