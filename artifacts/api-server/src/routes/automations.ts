import { archiveRuleTarget } from "../lib/archive-related";
import { safeRunDetail } from "../lib/webhook-diagnostics";
import { UpdateTransferPolicyBody } from "@workspace/api-zod";
import { transferDefinition } from "../lib/record-transfers";
import { Router, type IRouter } from "express";
import {
  db,
  tagsTable,
  automationFoldersTable,
  entityAutomationsTable,
  entityAutomationRunsTable,
  entitiesTable,
  entityFieldsTable,
  entityStatusesTable,
  relationsTable,
  pagesTable,
  pageFieldsTable,
  automationTriggerSchema,
  automationConditionSchema,
  automationActionSchema,
  CONDITION_STATUS_KEY,
  CONDITION_RECORD_ID_KEY,
  type AutomationTrigger,
  type AutomationCondition,
  type AutomationAction,
  documentTemplateRevisionsTable,
  documentTemplatesTable,
} from "@workspace/db";
import { eq, and, or, asc, desc, inArray } from "drizzle-orm";
import { requireAuth } from "../middlewares/auth";
import { requireAdmin } from "../middlewares/permissions";
import { validateDocumentOutput } from "../lib/document-generation";
import { relatedStatusTarget } from "../lib/automation-related-status";
import { buildWebhookTestPayload } from "../lib/webhook-test-payload";
import { planWebhookFields } from "../lib/webhook-field-selection";
import { deliverWebhook, validWebhookUrl } from "../lib/webhook-delivery";
import {
  ListEntityAutomationsParams,
  ListWebhookRelationsParams,
  CreateEntityAutomationParams,
  CreateEntityAutomationBody,
  ListEntityAutomationRunsParams,
  GetAutomationParams,
  UpdateAutomationParams,
  UpdateAutomationBody,
  DeleteAutomationParams,
  ReorderAutomationsBody,
  ReorderAutomationFoldersBody,
  ListEntityAutomationFoldersParams,
  CreateEntityAutomationFolderParams,
  CreateEntityAutomationFolderBody,
  GetAutomationFolderParams,
  UpdateAutomationFolderParams,
  UpdateAutomationFolderBody,
  DeleteAutomationFolderParams,
  TestEntityWebhookParams,
  TestEntityWebhookBody,
} from "@workspace/api-zod";

const router: IRouter = Router();
router.get("/entities/:entityId/webhook-relations", requireAuth, requireAdmin("automations"), async (req, res): Promise<void> => {
  const params = ListWebhookRelationsParams.safeParse(req.params);
  if (!params.success) { res.status(400).json({ error: "Invalid entity" }); return; }
  const id = params.data.entityId;
  res.json(await db.select().from(relationsTable)
    .where(or(eq(relationsTable.sourceEntityId, id), eq(relationsTable.targetEntityId, id)))
    .orderBy(asc(relationsTable.id)));
});

router.post("/entities/:entityId/webhook-test", requireAuth, requireAdmin("automations"), async (req, res): Promise<void> => {
  const params = TestEntityWebhookParams.safeParse(req.params);
  const input = TestEntityWebhookBody.safeParse(req.body);
  if (!params.success || !input.success || !validWebhookUrl(input.data.url)) {
    res.status(400).json({ error: "Invalid webhook URL. Use an HTTP(S) address without credentials." });
    return;
  }
  if (!await entityExists(params.data.entityId)) { res.status(404).json({ error: "Entity not found" }); return; }
  try {
    const payload = await buildWebhookTestPayload(params.data.entityId, input.data);
    res.json(await deliverWebhook(input.data.url, payload));
  } catch {
    res.json({ ok: false, error: "payload_error" });
  }
});

async function entityExists(entityId: number): Promise<boolean> {
  const [entity] = await db.select({ id: entitiesTable.id }).from(entitiesTable).where(eq(entitiesTable.id, entityId)).limit(1);
  return Boolean(entity);
}

async function folderBelongsToEntity(folderId: number, entityId: number): Promise<boolean> {
  const [folder] = await db
    .select({ id: automationFoldersTable.id })
    .from(automationFoldersTable)
    .where(and(eq(automationFoldersTable.id, folderId), eq(automationFoldersTable.entityId, entityId)))
    .limit(1);
  return Boolean(folder);
}

async function activeFieldKeys(entityId: number): Promise<Map<string, string>> {
  const rows = await db
    .select({ fieldKey: entityFieldsTable.fieldKey, fieldType: entityFieldsTable.fieldType })
    .from(entityFieldsTable)
    .where(and(eq(entityFieldsTable.entityId, entityId), eq(entityFieldsTable.isActive, true)));
  return new Map(rows.map((r) => [r.fieldKey, r.fieldType]));
}

async function statusIdsOf(entityId: number): Promise<Set<number>> {
  const rows = await db.select({ id: entityStatusesTable.id }).from(entityStatusesTable).where(eq(entityStatusesTable.entityId, entityId));
  return new Set(rows.map((r) => r.id));
}

/**
 * Deep-validate a trigger/conditions/actions payload against the entity's real
 * fields, statuses, and target entities. The OpenAPI/Orval body schema only
 * checks shape; this enforces referential integrity. Returns an error or null.
 */
async function validateSpec(
  entityId: number,
  trigger: AutomationTrigger,
  conditions: AutomationCondition[],
  actions: AutomationAction[],
): Promise<string | null> {
  for (const action of actions) {
    if (action.type === "webhook" && action.includeRecord && action.selectedFields !== undefined) {
      try { await planWebhookFields(entityId, action.selectedFields); }
      catch (error) { return error instanceof Error ? error.message : "Invalid webhook field selection"; }
    }
  }
  const transfers = actions.filter(a => a.type === "transfer_records");
  if (trigger.type === "status_transition_requested") {
    if (actions.length !== 1 || transfers.length !== 1) return "Interactive transfer requires exactly one transfer action";
    const parsed = UpdateTransferPolicyBody.safeParse({ revision: 0, config: transfers[0].transferConfig });
    if (!parsed.success || !parsed.data.config?.transferStatusId) return "Configure the transfer and its destination status";
    try {
      await transferDefinition(entityId, { ...parsed.data.config, enabled: true });
    } catch (error) { return error instanceof Error ? error.message : "Invalid transfer configuration"; }
  } else if (transfers.length) return "Transfer requires the interactive status transition trigger";
  const keys = await activeFieldKeys(entityId);
  const statusIds = await statusIdsOf(entityId);

  // Page-local field references (trigger/condition/mapping/set_field targets)
  // only exist on MIRROR pages of THIS entity. A page ref must (a) point at a
  // mirror page of this entity and (b) name an active page-field on it. The
  // active page-fields (with type, for storability checks) are cached per page.
  const mirrorPageIds = new Set(
    (
      await db
        .select({ id: pagesTable.id })
        .from(pagesTable)
        .where(eq(pagesTable.mirrorEntityId, entityId))
    ).map((r) => r.id),
  );
  const pageFieldCache = new Map<number, Map<string, string>>();
  const pageFieldsOf = async (pageId: number): Promise<Map<string, string>> => {
    const cached = pageFieldCache.get(pageId);
    if (cached) return cached;
    const rows = await db
      .select({ fieldKey: pageFieldsTable.fieldKey, fieldType: pageFieldsTable.fieldType })
      .from(pageFieldsTable)
      .where(and(eq(pageFieldsTable.pageId, pageId), eq(pageFieldsTable.isActive, true)));
    const m = new Map(rows.map((r) => [r.fieldKey, r.fieldType]));
    pageFieldCache.set(pageId, m);
    return m;
  };
  /** Page-local field types whose value is computed/reference-only (never a stored scalar we can read or write here). */
  const NON_STORABLE_PAGE_TYPES = new Set(["relation", "lookup", "function", "created_at"]);
  /**
   * Validate a (pageId, fieldKey) reference: page mirrors this entity, field is
   * active, and (when `storableOnly`) the field type is a stored scalar.
   */
  const checkPageRef = async (
    pageId: number,
    fieldKey: string,
    label: string,
    storableOnly = false,
  ): Promise<string | null> => {
    if (!mirrorPageIds.has(pageId)) return `${label} page is not a mirror page of this entity`;
    const pf = await pageFieldsOf(pageId);
    const type = pf.get(fieldKey);
    if (type == null) return `Unknown ${label} page field: ${fieldKey}`;
    if (storableOnly && NON_STORABLE_PAGE_TYPES.has(type))
      return `${label} page field is not a writable value: ${fieldKey}`;
    return null;
  };

  // A page-target mapping in `update_records_where` writes a page-local field on
  // a mirror page of the ACTION's target entity (which may differ from this
  // automation's entity), so its mirror-page set must be resolved per target
  // entity — not the automation's own `mirrorPageIds`.
  const targetMirrorCache = new Map<number, Set<number>>();
  const targetMirrorPageIds = async (eid: number): Promise<Set<number>> => {
    const cached = targetMirrorCache.get(eid);
    if (cached) return cached;
    const rows = await db
      .select({ id: pagesTable.id })
      .from(pagesTable)
      .where(eq(pagesTable.mirrorEntityId, eid));
    const s = new Set(rows.map((r) => r.id));
    targetMirrorCache.set(eid, s);
    return s;
  };
  const checkTargetPageRef = async (
    targetEntityId: number,
    pageId: number,
    fieldKey: string,
  ): Promise<string | null> => {
    if (!(await targetMirrorPageIds(targetEntityId)).has(pageId))
      return "mapping target page is not a mirror page of the target entity";
    const pf = await pageFieldsOf(pageId);
    const type = pf.get(fieldKey);
    if (type == null) return `Unknown mapping target page field: ${fieldKey}`;
    if (NON_STORABLE_PAGE_TYPES.has(type)) return `mapping target page field is not a writable value: ${fieldKey}`;
    return null;
  };

  // Trigger field/status references.
  if (trigger.type === "field_changed" && !keys.has(trigger.fieldKey)) return `Unknown trigger field: ${trigger.fieldKey}`;
  if (trigger.type === "date_reached" && !keys.has(trigger.fieldKey)) return `Unknown trigger field: ${trigger.fieldKey}`;
  if (trigger.type === "status_changed") {
    if (trigger.fromStatusId != null && !statusIds.has(trigger.fromStatusId)) return "Unknown trigger fromStatus";
    if (trigger.toStatusId != null && !statusIds.has(trigger.toStatusId)) return "Unknown trigger toStatus";
  }
  if (trigger.type === "page_field_changed") {
    const err = await checkPageRef(trigger.pageId, trigger.fieldKey, "trigger");
    if (err) return err;
  }

  const checkCondition = (c: AutomationCondition, validKeys: ReadonlyMap<string, string>): string | null => {
    if (c.fieldKey === "__labels__") {
      if (c.valueSource === "field" || !["eq","neq","contains","empty","notEmpty"].includes(c.operator)) return "Record labels require a literal membership condition";
      return null;
    }
    // A dynamic value reads a field of the TRIGGERING record, so its source field
    // must exist on this automation's own entity (`keys`), regardless of which
    // entity the condition's `fieldKey` belongs to.
    if (c.valueSource === "field") {
      if (!c.valueFieldKey) return "Missing valueFieldKey for field-sourced condition";
      if (!keys.has(c.valueFieldKey)) return `Unknown condition value field: ${c.valueFieldKey}`;
    }
    if (c.fieldKey === CONDITION_STATUS_KEY) return null;
    if (!validKeys.has(c.fieldKey)) return `Unknown condition field: ${c.fieldKey}`;
    return null;
  };
  // Top-level conditions may source from a page field; `update_records_where`
  // matches may NOT (they run against candidate target rows with no page ctx).
  for (const c of conditions) {
    if (c.fieldSource === "page") {
      if (c.pageId == null) return "Missing pageId for page-sourced condition";
      const err = await checkPageRef(c.pageId, c.fieldKey, "condition");
      if (err) return err;
      // valueSource "field" is still validated against this entity's own fields.
      if (c.valueSource === "field") {
        if (!c.valueFieldKey) return "Missing valueFieldKey for field-sourced condition";
        if (!keys.has(c.valueFieldKey)) return `Unknown condition value field: ${c.valueFieldKey}`;
      }
      continue;
    }
    const err = checkCondition(c, keys);
    if (err) return err;
  }

  // Cache target-entity field sets so cross-entity actions are validated too.
  const targetKeysCache = new Map<number, Map<string, string>>();
  const targetKeysFor = async (id: number): Promise<Map<string, string> | null> => {
    if (targetKeysCache.has(id)) return targetKeysCache.get(id)!;
    if (!(await entityExists(id))) return null;
    const k = await activeFieldKeys(id);
    targetKeysCache.set(id, k);
    return k;
  };
  const targetStatusCache = new Map<number, Set<number>>();
  const targetStatusFor = async (id: number): Promise<Set<number>> => {
    if (targetStatusCache.has(id)) return targetStatusCache.get(id)!;
    const s = await statusIdsOf(id);
    targetStatusCache.set(id, s);
    return s;
  };

  for (const a of actions) {
    if (a.type === "add_label" || a.type === "remove_label") {
      const id=Number(a.label);
      if (!Number.isSafeInteger(id) || id<=0) return "Выберите тег записи из справочника";
      const [tag]=await db.select().from(tagsTable).where(eq(tagsTable.id,id)).limit(1);
      if(!tag?.applicableTo.includes("records"))return "Выбранный тег не применяется к записям";
    }
    if (a.type === "notify" || a.type === "create_task") {
      if (!a.userIds.length && !a.userFieldKeys.length && !a.taskAssignee) return "Выберите получателя уведомления или ответственного задачи";
      if (a.taskAssignee && trigger.type !== "task_due" && trigger.type !== "task_completed") return "Ответственный задачи доступен только для событий задач";
      for (const key of a.userFieldKeys) if (keys.get(key) !== "user") return `Получатель должен быть полем пользователя: ${key}`;
    }
    if (a.type === "set_field") {
      // A set_field can target a page-local field (targetFieldSource "page") on
      // a mirror page of this entity; the value must be a writable scalar.
      if (a.targetFieldSource === "page") {
        if (a.targetPageId == null) return "Missing targetPageId for page-targeted set_field";
        const err = await checkPageRef(a.targetPageId, a.fieldKey, "set_field", true);
        if (err) return err;
      } else if (!keys.has(a.fieldKey)) {
        return `Unknown field in set_field action: ${a.fieldKey}`;
      } else if (keys.get(a.fieldKey) === "created_at") {
        return `Поле «Системная дата» доступно только для чтения: ${a.fieldKey}`;
      }
    } else if (a.type === "change_status") {
      if (!statusIds.has(a.statusId)) return "Unknown status in change_status action";
    } else if (a.type === "archive_related_if_all") {
      try { await db.transaction(tx => archiveRuleTarget(tx, entityId, a)); }
      catch (error) { return error instanceof Error ? error.message : "Invalid archive action"; }
    } else if (a.type === "set_related_status") {
      const [relation] = await db.select().from(relationsTable).where(eq(relationsTable.id, a.relationId));
      if (!relation) return "Unknown relation in set_related_status action";
      try {
        const target = relatedStatusTarget(relation, entityId, a.relationDirection);
        const [status] = await db.select().from(entityStatusesTable).where(and(
          eq(entityStatusesTable.id, a.statusId), eq(entityStatusesTable.entityId, target.entityId),
        ));
        if (!status) return "Status does not belong to related entity";
      } catch (error) {
        return error instanceof Error ? error.message : "Invalid related status action";
      }
    } else if (a.type === "create_record" || a.type === "update_records_where") {
      const tk = await targetKeysFor(a.targetEntityId);
      if (!tk) return `Unknown target entity: ${a.targetEntityId}`;
      for (const m of a.mapping ?? []) {
        // A page-TARGET mapping writes a page-local field on a mirror page of the
        // target entity, per matched record. Only meaningful for
        // update_records_where (create_record has no existing records to attach
        // page values to). When targeting a page, the target key is a page-field
        // key (not an entity field), so skip the entity-field check.
        if (m.targetFieldSource === "page") {
          if (a.type !== "update_records_where") return "Page target is only valid for update_records_where";
          if (m.targetPageId == null) return "Missing targetPageId for page-targeted mapping";
          const err = await checkTargetPageRef(a.targetEntityId, m.targetPageId, m.targetFieldKey);
          if (err) return err;
        } else if (!tk.has(m.targetFieldKey)) {
          return `Unknown target field in mapping: ${m.targetFieldKey}`;
        } else if (tk.get(m.targetFieldKey) === "created_at") {
          return `Поле «Системная дата» доступно только для чтения: ${m.targetFieldKey}`;
        }
        // A page-sourced mapping (only valid for sourceType "field") reads a
        // page-local field of the triggering record on a mirror page of this
        // entity; the value must be a readable scalar.
        if (m.sourceFieldSource === "page") {
          if (m.sourceType !== "field") return "Page source is only valid for a field mapping";
          if (m.sourcePageId == null) return "Missing sourcePageId for page-sourced mapping";
          if (!m.sourceFieldKey) return "Missing sourceFieldKey for page-sourced mapping";
          // A mapping SOURCE is read-only: function (formula) page fields are
          // allowed (computed on the fly at run time); relation/lookup have no
          // scalar value and stay rejected.
          const spf = await pageFieldsOf(m.sourcePageId);
          const sType = spf.get(m.sourceFieldKey);
          if (!mirrorPageIds.has(m.sourcePageId)) return "mapping source page is not a mirror page of this entity";
          if (sType == null) return `Unknown mapping source page field: ${m.sourceFieldKey}`;
          if (sType === "relation" || sType === "lookup") return `mapping source page field has no stored value: ${m.sourceFieldKey}`;
        } else if (m.sourceType === "field" && (!m.sourceFieldKey || !keys.has(m.sourceFieldKey))) {
          return `Unknown source field in mapping: ${m.sourceFieldKey ?? "(none)"}`;
        }
      }
      if (a.type === "create_record" && a.linkBackFieldKey && tk.get(a.linkBackFieldKey) !== "relation")
        return "The back-link field must be a relation field of the target entity";
      if (a.type === "create_record" && a.copyLines) {
        if (keys.get(a.copyLines.sourceFieldKey) !== "relation") return "Positions source must be a relation field of this entity";
        if (tk.get(a.copyLines.targetFieldKey) !== "relation") return "Positions target must be a relation field of the target entity";
      }
      if (a.type === "create_record" && a.statusId != null) {
        const ts = await targetStatusFor(a.targetEntityId);
        if (!ts.has(a.statusId)) return "Unknown status in create_record action";
      }
      if (a.type === "update_records_where") {
        for (const c of a.match ?? []) {
          // Match conditions run against candidate target rows and cannot read a
          // page field (no page context there) — reject page sourcing outright.
          if (c.fieldSource === "page") return "A match condition cannot read a page field";
          // "This record": row id vs the triggering record id — only meaningful
          // when the action targets the automation's own entity; eq/neq only.
          if (c.fieldKey === CONDITION_RECORD_ID_KEY) {
            if (a.targetEntityId !== entityId) return "__record_id__ match requires the automation's own entity as target";
            if (c.operator !== "eq" && c.operator !== "neq") return "__record_id__ match supports only eq/neq";
            continue;
          }
          const err = checkCondition(c, tk);
          if (err) return err.replace("condition field", "match field");
        }
      }
    }
    if (a.type === "generate_document") {
      const [revision] = await db
        .select({ state: documentTemplateRevisionsTable.state, archived: documentTemplatesTable.isArchived, entityId: documentTemplatesTable.entityId })
        .from(documentTemplateRevisionsTable)
        .innerJoin(documentTemplatesTable, eq(documentTemplatesTable.id, documentTemplateRevisionsTable.templateId))
        .where(eq(documentTemplateRevisionsTable.id, a.revisionId));
      if (!revision || revision.archived || revision.state !== "published") return "generate_document requires a published revision";
      if (revision.entityId !== entityId) return "generate_document revision must belong to the automation entity";
      const outputError = await validateDocumentOutput(entityId, a.output);
      if (outputError) return outputError;
    }
  }
  return null;
}

router.get("/entities/:entityId/automation-folders", requireAuth, requireAdmin("automations"), async (req, res): Promise<void> => {
  const params = ListEntityAutomationFoldersParams.safeParse(req.params);
  if (!params.success) {
    res.status(400).json({ error: params.error.message });
    return;
  }
  if (!(await entityExists(params.data.entityId))) {
    res.status(404).json({ error: "Entity not found" });
    return;
  }
  const folders = await db
    .select()
    .from(automationFoldersTable)
    .where(eq(automationFoldersTable.entityId, params.data.entityId))
    .orderBy(asc(automationFoldersTable.sortOrder), asc(automationFoldersTable.id));
  res.json(folders);
});

router.post("/entities/:entityId/automation-folders", requireAuth, requireAdmin("automations"), async (req, res): Promise<void> => {
  const params = CreateEntityAutomationFolderParams.safeParse(req.params);
  const body = CreateEntityAutomationFolderBody.safeParse(req.body);
  if (!params.success) {
    res.status(400).json({ error: params.error.message });
    return;
  }
  if (!body.success) {
    res.status(400).json({ error: body.error.message });
    return;
  }
  if (!(await entityExists(params.data.entityId))) {
    res.status(404).json({ error: "Entity not found" });
    return;
  }
  const [folder] = await db.insert(automationFoldersTable).values({
    entityId: params.data.entityId,
    nameJson: body.data.nameJson,
    sortOrder: body.data.sortOrder ?? 0,
  }).returning();
  res.status(201).json(folder);
});

router.get("/automation-folders/:id", requireAuth, requireAdmin("automations"), async (req, res): Promise<void> => {
  const params = GetAutomationFolderParams.safeParse(req.params);
  if (!params.success) {
    res.status(400).json({ error: params.error.message });
    return;
  }
  const [folder] = await db.select().from(automationFoldersTable).where(eq(automationFoldersTable.id, params.data.id));
  if (!folder) {
    res.status(404).json({ error: "Automation folder not found" });
    return;
  }
  res.json(folder);
});

router.put("/automation-folders/:id", requireAuth, requireAdmin("automations"), async (req, res): Promise<void> => {
  const params = UpdateAutomationFolderParams.safeParse(req.params);
  const body = UpdateAutomationFolderBody.safeParse(req.body);
  if (!params.success) {
    res.status(400).json({ error: params.error.message });
    return;
  }
  if (!body.success) {
    res.status(400).json({ error: body.error.message });
    return;
  }
  if (Object.keys(body.data).length === 0) {
    res.status(400).json({ error: "No fields to update" });
    return;
  }
  const [folder] = await db
    .update(automationFoldersTable)
    .set(body.data)
    .where(eq(automationFoldersTable.id, params.data.id))
    .returning();
  if (!folder) {
    res.status(404).json({ error: "Automation folder not found" });
    return;
  }
  res.json(folder);
});

router.delete("/automation-folders/:id", requireAuth, requireAdmin("automations"), async (req, res): Promise<void> => {
  const params = DeleteAutomationFolderParams.safeParse(req.params);
  if (!params.success) {
    res.status(400).json({ error: params.error.message });
    return;
  }
  const [folder] = await db
    .delete(automationFoldersTable)
    .where(eq(automationFoldersTable.id, params.data.id))
    .returning({ id: automationFoldersTable.id });
  if (!folder) {
    res.status(404).json({ error: "Automation folder not found" });
    return;
  }
  res.json({ success: true, message: "Automation folder deleted" });
});

router.post("/automation-folders/reorder", requireAuth, requireAdmin("automations"), async (req, res): Promise<void> => {
  const parsed = ReorderAutomationFoldersBody.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: parsed.error.message });
    return;
  }
  const { entityId, items } = parsed.data;
  if (!(await entityExists(entityId))) {
    res.status(404).json({ error: "Entity not found" });
    return;
  }
  const ids = items.map((item) => item.id);
  if (new Set(ids).size !== ids.length) {
    res.status(400).json({ error: "Duplicate automation folder ids in reorder payload" });
    return;
  }
  if (ids.length > 0) {
    const owned = await db
      .select({ id: automationFoldersTable.id })
      .from(automationFoldersTable)
      .where(and(eq(automationFoldersTable.entityId, entityId), inArray(automationFoldersTable.id, ids)));
    const ownedIds = new Set(owned.map((folder) => folder.id));
    const foreign = ids.filter((id) => !ownedIds.has(id));
    if (foreign.length > 0) {
      res.status(400).json({ error: `Some automation folders do not belong to this entity: ${foreign.join(", ")}` });
      return;
    }
  }
  await db.transaction(async (tx) => {
    for (const item of items) {
      await tx
        .update(automationFoldersTable)
        .set({ sortOrder: item.sortOrder })
        .where(and(eq(automationFoldersTable.id, item.id), eq(automationFoldersTable.entityId, entityId)));
    }
  });
  res.json({ success: true, message: "Reordered" });
});

router.get("/entities/:entityId/automations", requireAuth, requireAdmin("automations"), async (req, res): Promise<void> => {
  const params = ListEntityAutomationsParams.safeParse(req.params);
  if (!params.success) {
    res.status(400).json({ error: params.error.message });
    return;
  }
  if (!(await entityExists(params.data.entityId))) {
    res.status(404).json({ error: "Entity not found" });
    return;
  }
  const automations = await db
    .select()
    .from(entityAutomationsTable)
    .where(eq(entityAutomationsTable.entityId, params.data.entityId))
    .orderBy(asc(entityAutomationsTable.sortOrder), asc(entityAutomationsTable.id));
  res.json(automations);
});

router.post("/entities/:entityId/automations", requireAuth, requireAdmin("automations"), async (req, res): Promise<void> => {
  const params = CreateEntityAutomationParams.safeParse(req.params);
  if (!params.success) {
    res.status(400).json({ error: params.error.message });
    return;
  }
  const rawActions = automationActionSchema.array().safeParse(req.body?.actionsJson);
  const parsed = CreateEntityAutomationBody.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: parsed.error.message });
    return;
  }
  if (!rawActions.success) {
    res.status(400).json({ error: `Invalid actions: ${rawActions.error.message}` });
    return;
  }
  const entityId = params.data.entityId;
  if (!(await entityExists(entityId))) {
    res.status(404).json({ error: "Entity not found" });
    return;
  }
  if (parsed.data.folderId != null && !(await folderBelongsToEntity(parsed.data.folderId, entityId))) {
    res.status(400).json({ error: "Automation folder does not belong to this entity" });
    return;
  }

  const trigger = automationTriggerSchema.safeParse(parsed.data.triggerJson);
  if (!trigger.success) {
    res.status(400).json({ error: `Invalid trigger: ${trigger.error.message}` });
    return;
  }
  const conditions = automationConditionSchema.array().safeParse(parsed.data.conditionsJson ?? []);
  if (!conditions.success) {
    res.status(400).json({ error: `Invalid conditions: ${conditions.error.message}` });
    return;
  }
  const actions = automationActionSchema.array().safeParse(parsed.data.actionsJson ?? []);
  if (!actions.success) {
    res.status(400).json({ error: `Invalid actions: ${actions.error.message}` });
    return;
  }
  const refErr = await validateSpec(entityId, trigger.data, conditions.data, actions.data);
  if (refErr) {
    res.status(400).json({ error: refErr });
    return;
  }

  const [created] = await db
    .insert(entityAutomationsTable)
    .values({
      entityId,
      folderId: parsed.data.folderId ?? null,
      nameJson: parsed.data.nameJson ?? {},
      isActive: parsed.data.isActive ?? true,
      triggerJson: trigger.data,
      conditionsJson: conditions.data,
      conditionConjunction: parsed.data.conditionConjunction ?? "and",
      actionsJson: actions.data,
      sortOrder: parsed.data.sortOrder ?? 0,
    })
    .returning();
  res.status(201).json(created);
});

router.post("/automations/reorder", requireAuth, requireAdmin("automations"), async (req, res): Promise<void> => {
  const parsed = ReorderAutomationsBody.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: parsed.error.message });
    return;
  }
  const { entityId, items } = parsed.data;
  if (!(await entityExists(entityId))) {
    res.status(404).json({ error: "Entity not found" });
    return;
  }
  if (items.length === 0) {
    res.json({ success: true, message: "Reordered" });
    return;
  }
  const ids = items.map((i) => i.id);
  if (new Set(ids).size !== ids.length) {
    res.status(400).json({ error: "Duplicate automation ids in reorder payload" });
    return;
  }
  const owned = await db
    .select({ id: entityAutomationsTable.id })
    .from(entityAutomationsTable)
    .where(and(eq(entityAutomationsTable.entityId, entityId), inArray(entityAutomationsTable.id, ids)));
  const ownedIds = new Set(owned.map((t) => t.id));
  const foreign = ids.filter((id) => !ownedIds.has(id));
  if (foreign.length > 0) {
    res.status(400).json({ error: `Some automations do not belong to this entity: ${foreign.join(", ")}` });
    return;
  }
  await db.transaction(async (tx) => {
    for (const item of items) {
      await tx
        .update(entityAutomationsTable)
        .set({ sortOrder: item.sortOrder })
        .where(and(eq(entityAutomationsTable.id, item.id), eq(entityAutomationsTable.entityId, entityId)));
    }
  });
  res.json({ success: true, message: "Reordered" });
});

router.get("/entities/:entityId/automation-runs", requireAuth, requireAdmin("automations"), async (req, res): Promise<void> => {
  const params = ListEntityAutomationRunsParams.safeParse(req.params);
  if (!params.success) {
    res.status(400).json({ error: params.error.message });
    return;
  }
  if (!(await entityExists(params.data.entityId))) {
    res.status(404).json({ error: "Entity not found" });
    return;
  }
  const runs = await db
    .select()
    .from(entityAutomationRunsTable)
    .where(eq(entityAutomationRunsTable.entityId, params.data.entityId))
    .orderBy(desc(entityAutomationRunsTable.createdAt))
    .limit(200);
  res.json(runs.map(run => ({ ...run, detailJson: safeRunDetail(run.detailJson) })));
});

router.get("/automations/:id", requireAuth, requireAdmin("automations"), async (req, res): Promise<void> => {
  const params = GetAutomationParams.safeParse(req.params);
  if (!params.success) {
    res.status(400).json({ error: params.error.message });
    return;
  }
  const [automation] = await db.select().from(entityAutomationsTable).where(eq(entityAutomationsTable.id, params.data.id));
  if (!automation) {
    res.status(404).json({ error: "Automation not found" });
    return;
  }
  res.json(automation);
});

router.put("/automations/:id", requireAuth, requireAdmin("automations"), async (req, res): Promise<void> => {
  const params = UpdateAutomationParams.safeParse(req.params);
  if (!params.success) {
    res.status(400).json({ error: params.error.message });
    return;
  }
  const rawActions = req.body?.actionsJson === undefined ? null : automationActionSchema.array().safeParse(req.body.actionsJson);
  const parsed = UpdateAutomationBody.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: parsed.error.message });
    return;
  }
  if (rawActions && !rawActions.success) {
    res.status(400).json({ error: `Invalid actions: ${rawActions.error.message}` });
    return;
  }
  const [current] = await db.select().from(entityAutomationsTable).where(eq(entityAutomationsTable.id, params.data.id));
  if (!current) {
    res.status(404).json({ error: "Automation not found" });
    return;
  }
  const entityId = current.entityId;
  const body = parsed.data;
  if (body.folderId != null && !(await folderBelongsToEntity(body.folderId, entityId))) {
    res.status(400).json({ error: "Automation folder does not belong to this entity" });
    return;
  }

  const trigger = body.triggerJson !== undefined ? automationTriggerSchema.safeParse(body.triggerJson) : null;
  if (trigger && !trigger.success) {
    res.status(400).json({ error: `Invalid trigger: ${trigger.error.message}` });
    return;
  }
  const conditions = body.conditionsJson !== undefined ? automationConditionSchema.array().safeParse(body.conditionsJson) : null;
  if (conditions && !conditions.success) {
    res.status(400).json({ error: `Invalid conditions: ${conditions.error.message}` });
    return;
  }
  const actions = body.actionsJson !== undefined ? automationActionSchema.array().safeParse(body.actionsJson) : null;
  if (actions && !actions.success) {
    res.status(400).json({ error: `Invalid actions: ${actions.error.message}` });
    return;
  }

  // Validate the EFFECTIVE final spec (new values where provided, else current).
  if (trigger || conditions || actions) {
    const effTrigger = trigger ? trigger.data : (current.triggerJson as AutomationTrigger);
    const effConditions = conditions ? conditions.data : (current.conditionsJson as AutomationCondition[]);
    const effActions = actions ? actions.data : (current.actionsJson as AutomationAction[]);
    const refErr = await validateSpec(entityId, effTrigger, effConditions, effActions);
    if (refErr) {
      res.status(400).json({ error: refErr });
      return;
    }
  }

  const updateData: Record<string, unknown> = {};
  if (body.folderId !== undefined) updateData.folderId = body.folderId;
  if (body.nameJson != null) updateData.nameJson = body.nameJson;
  if (body.isActive != null) updateData.isActive = body.isActive;
  if (trigger) updateData.triggerJson = trigger.data;
  if (conditions) updateData.conditionsJson = conditions.data;
  if (body.conditionConjunction != null) updateData.conditionConjunction = body.conditionConjunction;
  if (actions) updateData.actionsJson = actions.data;
  if (body.sortOrder != null) updateData.sortOrder = body.sortOrder;
  if (Object.keys(updateData).length === 0) {
    res.status(400).json({ error: "No fields to update" });
    return;
  }

  const [updated] = await db.update(entityAutomationsTable).set(updateData).where(eq(entityAutomationsTable.id, params.data.id)).returning();
  res.json(updated);
});

router.delete("/automations/:id", requireAuth, requireAdmin("automations"), async (req, res): Promise<void> => {
  const params = DeleteAutomationParams.safeParse(req.params);
  if (!params.success) {
    res.status(400).json({ error: params.error.message });
    return;
  }
  const [deleted] = await db.delete(entityAutomationsTable).where(eq(entityAutomationsTable.id, params.data.id)).returning({ id: entityAutomationsTable.id });
  if (!deleted) {
    res.status(404).json({ error: "Automation not found" });
    return;
  }
  res.json({ success: true, message: "Automation deleted" });
});

router.use((error: unknown, _req: any, res: any, next: any) => {
  let cause = error as any;
  for (let i=0; cause && i<6; i++, cause=cause.cause) {
    if (cause.code === "23505" && cause.constraint === "one_interactive_transfer_per_entity") {
      res.status(409).json({error:"Для сущности уже существует интерактивная автоматизация передачи"}); return;
    }
    if (cause.code === "23514" && /Interactive automation|Transfer requires|Only one interactive|Cannot change quantity accounting|Moving automations/.test(cause.message ?? "")) {
      res.status(409).json({error:cause.message}); return;
    }
  }
  next(error);
});
export default router;
