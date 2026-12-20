import { fileTimestamp, type FileDateFormat } from "./inbound-file-date";
export interface FileRule {
  fieldKey: string;
  source: string;
  mode?: 'direct' | 'object' | 'array';
  tag?: string;
  filterPath?: string;
  urlPath?: string;
  namePath?: string;
  pick?: 'first' | 'last' | 'all' | 'newest' | 'oldest';
  datePath?: string;
  dateFormat?: FileDateFormat;
  invalidDate?: 'error' | 'skip';
  typeId?: string;
  optional?: boolean;
  skipDownloadError?: boolean;
}
export interface LinesOperand {
  kind: 'lines';
  switchPath: string;
  variants: { equals: string; lines: { path: string; filter?: { path: string; equals: string; valuePath: string } }[] }[];
}
export type InboundOperand =
  | LinesOperand
  | { kind: "source"; path: string }
  | { kind: "result"; step: string; property?: "id" }
  | { kind: "static"; value: unknown };

export type InboundTransform =
  | "trim" | "lower" | "upper" | "normalize_email" | "normalize_phone"
  | "string" | "number" | "boolean" | "date";

export interface InboundValue {
  operand: InboundOperand;
  parenthesisPath?: string;
  transforms?: InboundTransform[];
  default?: unknown;
  concat?: { values: InboundOperand[]; separator?: string };
}

export interface InboundMatch {
  kind: "system_id" | "external" | "fields";
  value?: InboundValue;
  /** Ignore this system-id strategy when its resolved numeric value reaches this bound. */
  maxValueExclusive?: number;
  objectType?: string;
  conditions?: { fieldKey: string; value: InboundValue }[];
  parent?: { fieldKey: string; step: string };
  onMissingExplicitId?: "error" | "continue";
  skipWhenEmpty?: boolean;
}

export interface InboundStep {
  key: string;
  /** Optional administrator-facing title; never used for cross-step references. */
  label?: string;
  source?: string;
  target:
    | { kind: "entity" | "page"; entityId: number; pageId?: number }
    | { kind: "user"; fieldId: number; roleId: number; entityId?: never; pageId?: number };
  operation: "find" | "create" | "update" | "upsert";
  skipUserIfEmpty?: boolean;
  matches?: InboundMatch[];
  values?: Record<string, InboundValue>;
  /** Download one tagged source file into a configured Google Drive file field. */
  files?: FileRule[];
  /** When a match is found, leave it unchanged (upsert/update/page only). */
  updateOnMatch?: boolean;
  skipDuplicate?: { fieldKey: string; relationId: number };
  externalId?: { objectType: string; value: InboundValue };
  /** Fixed relation metadata; target records can only be prior step results. */
  links?: { relationId: number; toStep: string }[];
}

export interface InboundMapping { atomic?: boolean; allowedEvents?: string[]; steps: InboundStep[] }

const STEP_KEY = /^[a-z][a-z0-9_]{0,63}$/;
const FIELD_KEY = /^[a-z][a-z0-9_]*$/;
const USER_FIELD_KEYS = new Set(["email", "firstName", "lastName"]);
const ALLOWED_TRANSFORMS = new Set<InboundTransform>([
  "trim", "lower", "upper", "normalize_email", "normalize_phone",
  "string", "number", "boolean", "date",
]);

export function validateInboundMapping(input: unknown): { ok: true; mapping: InboundMapping } | { ok: false; errors: string[] } {
  const errors: string[] = [];
  if (!input || typeof input !== "object" || Array.isArray(input)) return { ok: false, errors: ["Mapping must be an object"] };
  const candidate = input as Partial<InboundMapping>;
  if (!Array.isArray(candidate.steps) || candidate.steps.length === 0 || candidate.steps.length > 50) {
    return { ok: false, errors: ["Mapping must contain 1..50 ordered steps"] };
  }
  const seen = new Set<string>();
  candidate.steps.forEach((step, index) => {
    const at = `steps[${index}]`;
    if (!step || typeof step !== "object") { errors.push(`${at} must be an object`); return; }
    if (!STEP_KEY.test(step.key ?? "") || seen.has(step.key)) errors.push(`${at}.key is invalid or duplicate`);
    if (step.label !== undefined && (typeof step.label !== "string" || step.label.trim().length === 0 || step.label.length > 160)) {
      errors.push(`${at}.label must be a non-empty string up to 160 characters`);
    }
    if (!["find", "create", "update", "upsert"].includes(step.operation)) errors.push(`${at}.operation is invalid`);
    if (!step.target || !["entity", "page", "user"].includes(step.target.kind)) {
      errors.push(`${at}.target is invalid`);
    } else if (step.target.kind === "user") {
      if (!Number.isInteger(step.target.fieldId) || step.target.fieldId <= 0 || !Number.isInteger(step.target.roleId) || step.target.roleId <= 0)
        errors.push(`${at}.target must contain fixed positive fieldId and roleId`);
    } else if (!Number.isInteger(step.target.entityId) || step.target.entityId <= 0) {
      errors.push(`${at}.target must contain a fixed positive entityId`);
    }
    if (step.target?.kind === "page" && (!Number.isInteger(step.target.pageId) || (step.target.pageId ?? 0) <= 0)) {
      errors.push(`${at}.target.pageId is required`);
    }
    for (const key of Object.keys(step.values ?? {})) {
      const valid = step.target?.kind === "user" ? USER_FIELD_KEYS.has(key) : FIELD_KEY.test(key);
      if (!valid) errors.push(`${at}.values has invalid field key ${key}`);
    }
    for (const [key, value] of Object.entries(step.values ?? {})) validateValue(value, `${at}.values.${key}`, seen, errors);
    if (step.files != null && !Array.isArray(step.files)) errors.push(`${at}.files must be an array`);
    if ((step.files?.length ?? 0) > 0 && step.target?.kind !== "entity") errors.push(`${at}.files is only supported for entity targets`);
    if ((step.files?.length ?? 0) > 20) errors.push(`${at}.files has too many entries`);
    const destinations = new Map<string, Set<string>>();
    for (const [fi, file] of (Array.isArray(step.files) ? step.files : []).entries()) {
      const label = `${at}.files[${fi}]`;
      const path = (p: unknown) => typeof p === 'string' && !!p.trim() && p.length <= 500;
      if (!file || typeof file.fieldKey !== 'string' || !FIELD_KEY.test(file.fieldKey) || !path(file.source)) {
        errors.push(`${label}: выберите поле и путь JSON`); continue;
      }
      const types = destinations.get(file.fieldKey) ?? new Set<string>();
      const typeId = file.typeId || '';
      if (types.has(typeId) || (types.size && (!typeId || types.has(''))) || Object.hasOwn(step.values ?? {}, file.fieldKey)) {
        errors.push(`${label}: поле ${file.fieldKey} или тип документа указан дважды`);
      }
      types.add(typeId);
      destinations.set(file.fieldKey, types);
      if ((file.mode !== undefined && !['direct','object','array'].includes(file.mode)) ||
          (file.pick !== undefined && !['first','last','all','newest','oldest'].includes(file.pick)) ||
          [file.optional,file.skipDownloadError].some(x => x !== undefined && typeof x !== 'boolean') ||
          [file.namePath,file.filterPath,file.typeId,file.urlPath].some(x => x !== undefined && x !== '' && !path(x))) errors.push(`${label}: неверные параметры файла`);
      if (file.mode !== undefined && file.mode !== 'direct' && !path(file.urlPath)) errors.push(`${label}: укажите путь к ссылке`);
      if (file.pick === 'newest' || file.pick === 'oldest') {
        if (file.mode !== 'array' || !path(file.datePath)) errors.push(`${label}: укажите путь к дате в объекте массива файлов`);
        if (file.dateFormat !== undefined && !['auto','iso','seconds','milliseconds'].includes(file.dateFormat)) errors.push(`${label}: неизвестный формат даты`);
        if (file.invalidDate !== undefined && !['error','skip'].includes(file.invalidDate)) errors.push(`${label}: укажите действие при ошибке даты`);
      }
      if (file.pick === 'all' && (file.mode !== 'array' || !path(file.typeId))) errors.push(`${label}: для всех файлов выберите поле нескольких документов и тип документа`);
      if ((file.mode === undefined || (file.mode === 'array' && file.filterPath)) &&
          (typeof file.tag !== 'string' || !file.tag.length || file.tag.length > 255)) errors.push(`${label}: укажите значение фильтра`);
    }
    if (step.updateOnMatch !== undefined && typeof step.updateOnMatch !== "boolean") errors.push(`${at}.updateOnMatch must be boolean`);
    if (step.updateOnMatch !== undefined && step.target?.kind === "user") errors.push(`${at}.updateOnMatch is only supported for entity/page targets`);
    if (step.skipUserIfEmpty !== undefined && (typeof step.skipUserIfEmpty !== "boolean" ||
        step.target?.kind !== "user" || step.operation !== "find" || !step.matches?.length ||
        step.matches.some(m => m.kind !== "fields" && !m.value))) {
      errors.push(`${at}.skipUserIfEmpty requires a user lookup with matching criteria`);
    }
    if (step.skipDuplicate !== undefined) {
      const rule = step.skipDuplicate;
      if (!rule || step.operation !== 'create' || step.target?.kind !== 'entity' ||
          typeof rule.fieldKey !== 'string' || !FIELD_KEY.test(rule.fieldKey) ||
          !Object.hasOwn(step.values ?? {}, rule.fieldKey) || !Number.isInteger(rule.relationId) ||
          !Array.isArray(step.links) || step.links.filter(l => l.relationId === rule.relationId).length !== 1) {
        errors.push(`${at}: для пропуска дублей выберите заполняемое поле и одну связь с предыдущим шагом`);
      }
    }
    for (const link of step.links ?? []) {
      if (!Number.isInteger(link.relationId) || link.relationId <= 0 || !seen.has(link.toStep)) errors.push(`${at}.links must reference an earlier step and fixed relation`);
    }
    for (const [mi, match] of (step.matches ?? []).entries()) {
      if (!["system_id", "external", "fields"].includes(match.kind)) errors.push(`${at}.matches[${mi}].kind is invalid`);
      if (match.maxValueExclusive !== undefined && (match.kind !== "system_id" || !Number.isInteger(match.maxValueExclusive) || match.maxValueExclusive <= 0))
        errors.push(`${at}.matches[${mi}].maxValueExclusive must be a positive integer for system_id matches`);
      if (match.kind === "fields" && (!match.conditions?.length || match.conditions.length > 10)) errors.push(`${at}.matches[${mi}] needs 1..10 AND conditions`);
      for (const condition of match.conditions ?? []) {
        const valid = step.target?.kind === "user" ? USER_FIELD_KEYS.has(condition.fieldKey) : FIELD_KEY.test(condition.fieldKey);
        if (!valid) errors.push(`${at}.matches[${mi}] has invalid field key`);
        validateValue(condition.value, `${at}.matches[${mi}]`, seen, errors);
      }
      if (match.value) validateValue(match.value, `${at}.matches[${mi}].value`, seen, errors);
      if (match.parent && (!seen.has(match.parent.step) || match.parent.step === step.key)) errors.push(`${at}.matches[${mi}].parent references a later/unknown step`);
    }
    seen.add(step.key);
  });
  return errors.length ? { ok: false, errors } : { ok: true, mapping: candidate as InboundMapping };
}

function validateValue(value: InboundValue, at: string, seen: Set<string>, errors: string[]): void {
  if (!value || typeof value !== "object" || !value.operand) { errors.push(`${at} must contain an operand`); return; }
  const operand = value.operand;
  if (value.parenthesisPath !== undefined && (operand.kind !== "source" || typeof value.parenthesisPath !== "string" || !value.parenthesisPath.trim() || value.parenthesisPath.length > 500)) {
    errors.push(`${at}: неверный путь к значению в скобках`);
  }
  if (operand.kind === 'lines') {
    const path = (v: unknown) => typeof v === 'string' && !!v.trim() && v.length <= 500;
    const variants = operand.variants;
    if (!path(operand.switchPath) || !Array.isArray(variants) || !variants.length || variants.length > 10 ||
        variants.some(v => !path(v?.equals) || !Array.isArray(v.lines) || !v.lines.length || v.lines.length > 20 ||
          v.lines.some(l => !path(l?.path) || (l.filter !== undefined &&
            (!path(l.filter?.path) || !path(l.filter?.equals) || !path(l.filter?.valuePath))))) ||
        new Set(variants.map(v => v.equals.trim())).size !== variants.length) {
      errors.push(`${at}: заполните путь условия, уникальные варианты и пути строк`);
    }
  }
  if (!["source", "result", "static", "lines"].includes(operand.kind)) errors.push(`${at}.operand.kind is invalid`);
  if (operand.kind === "source" && (typeof operand.path !== "string" || operand.path.length > 500)) errors.push(`${at}.operand.path is invalid`);
  if (operand.kind === "result" && !seen.has(operand.step)) errors.push(`${at} references a later/unknown step`);
  for (const transform of value.transforms ?? []) if (!ALLOWED_TRANSFORMS.has(transform)) errors.push(`${at} contains an unsafe transform`);
}

/** Dot/bracket path reader. It never evaluates code or follows prototype keys. */
export function readInboundPath(root: unknown, path: string): unknown {
  if (path === "" || path === "$") return root;
  const parts = path.replace(/^\$\.?/, "").replace(/\[(\d+)\]/g, ".$1").split(".").filter(Boolean);
  let value: unknown = root;
  for (const part of parts) {
    if (part === "__proto__" || part === "prototype" || part === "constructor") return undefined;
    if (Array.isArray(value) && /^\d+$/.test(part)) value = value[Number(part)];
    else if (value && typeof value === "object" && Object.prototype.hasOwnProperty.call(value, part)) value = (value as Record<string, unknown>)[part];
    else return undefined;
  }
  return value;
}

export function resolveInboundValue(spec: InboundValue, source: unknown, results: Map<string, { id: number }>): unknown {
  let value: unknown;
  if (spec.concat) {
    value = spec.concat.values.map((o) => resolveOperand(o, source, results) ?? "").join(spec.concat.separator ?? "");
  } else value = resolveOperand(spec.operand, source, results);
  if ((value == null || value === "") && "default" in spec) value = spec.default;
  for (const transform of spec.transforms ?? []) value = applyTransform(transform, value);
  if (spec.parenthesisPath && typeof value === "string" && value.trim()) {
    const extra = readInboundPath(source, spec.parenthesisPath);
    const suffix = typeof extra === "string" || typeof extra === "number" ? String(extra).trim() : "";
    if (suffix) return `${value.trimEnd()} (${suffix})`;
  }
  return value;
}

function resolveOperand(operand: InboundOperand, source: unknown, results: Map<string, { id: number }>): unknown {
  if (operand.kind === 'lines') {
    const discriminator = readInboundPath(source, operand.switchPath.trim());
    const variant = operand.variants.find(v => v.equals.trim() === String(discriminator ?? '').trim());
    if (!variant) return undefined;
    const lines = variant.lines.map(line => {
      let raw = readInboundPath(source, line.path.trim());
      const filter = line.filter;
      if (filter) {
        if (raw == null) return '';
        if (!Array.isArray(raw)) throw Error(`Ожидался массив: ${line.path}`);
        const match = raw.find(item => readInboundPath(item, filter.path.trim()) === filter.equals.trim());
        raw = readInboundPath(match, filter.valuePath.trim());
      }
      if (raw == null) return '';
      if (typeof raw !== 'string' && typeof raw !== 'number') throw Error(`Ожидался текст или число: ${line.path}`);
      return String(raw).trim().replace(/[\r\n]+/g, ' ');
    });
    return lines.join('\n').trimEnd() || undefined;
  }
  if (operand.kind === "source") return readInboundPath(source, operand.path);
  if (operand.kind === "result") return results.get(operand.step)?.id;
  return operand.value;
}

function applyTransform(transform: InboundTransform, value: unknown): unknown {
  if (transform === "trim") return String(value ?? "").trim();
  if (transform === "lower" || transform === "normalize_email") return String(value ?? "").trim().toLowerCase();
  if (transform === "upper") return String(value ?? "").trim().toUpperCase();
  if (transform === "normalize_phone") return String(value ?? "").replace(/[^\d+]/g, "");
  if (transform === "string") return String(value ?? "");
  if (transform === "number") {
    const n = Number(value);
    if (!Number.isFinite(n)) throw new Error("Transform produced an invalid number");
    return n;
  }
  if (transform === "boolean") {
    if (typeof value === "boolean") return value;
    const s = String(value).trim().toLowerCase();
    if (["true", "1", "yes"].includes(s)) return true;
    if (["false", "0", "no"].includes(s)) return false;
    throw new Error("Transform produced an invalid boolean");
  }
  const date = new Date(String(value));
  if (Number.isNaN(date.valueOf())) throw new Error("Transform produced an invalid date");
  return date.toISOString();
}
/** Legacy rules accept either a single tagged object or an array. */
export function inboundFileEntries(source: unknown, rule: FileRule, report?: (message: string) => void) {
  let selection: {count:number; date:string; skipped:number} | undefined;
  const input = readInboundPath(source, rule.source);
  if (input == null || (typeof input === 'string' && !input.trim())) return [];
  const mode = rule.mode ?? 'array';
  let items: unknown[] = [input];
  if (mode === 'array') {
    if (rule.mode && !Array.isArray(input)) throw Error(`Ожидался массив: ${rule.source}`);
    if (Array.isArray(input)) items = input;
    const filter = rule.mode ? rule.filterPath : 'file_tag';
    if (filter) items = items.filter(item => {
      const v = readInboundPath(item, filter);
      return rule.mode ? ['boolean','string','number'].includes(typeof v) && String(v) === rule.tag : v === rule.tag;
    });
    if (rule.pick === 'newest' || rule.pick === 'oldest') {
      if (!rule.datePath?.trim()) throw Error(`${rule.fieldKey}: укажите путь к дате`);
      let best: {item:unknown; time:bigint; date:string} | undefined;
      let skipped=0;
      for (const [index,item] of items.entries()) {
        const raw=readInboundPath(item,rule.datePath.trim());
        const time=fileTimestamp(raw,rule.dateFormat);
        if (time===null) {
          if(rule.invalidDate==='skip') { skipped++; continue; }
          throw Error(`${rule.fieldKey}: у файла № ${index+1} после фильтрации отсутствует или неверна дата (${rule.datePath})`);
        }
        // Strict comparison keeps the first candidate for exact ties.
        if (!best || (rule.pick==='newest' ? time>best.time : time<best.time)) best={item,time,date:String(raw).trim()};
      }
      if (best) selection={count:items.length,date:best.date,skipped};
      else if (items.length) {
        report?.(`${rule.fieldKey}: найдено ${items.length}, нет файлов с корректной датой`);
        // Candidates were supplied but unusable; distinct from an absent tag.
        return [null];
      }
      items=best?[best.item]:[];
    } else if (rule.pick !== 'all') items = rule.pick === 'last' ? items.slice(-1) : items.slice(0,1);
    if (items.length > 20) throw Error('За один раз можно получить до 20 файлов на правило');
  }
  return items.map(item => {
    const url = mode === 'direct' ? item : readInboundPath(item, rule.mode ? rule.urlPath! : 'full_url');
    const nameKey = rule.mode ? rule.namePath : 'file_name';
    const name = nameKey ? readInboundPath(mode === 'direct' ? source : item,nameKey) : undefined;
    if (url == null || url === '') return null;
    if (typeof url !== 'string') throw Error(`Поле ${rule.fieldKey}: ссылка должна быть строкой`);
    let fallback = 'file';
    if (rule.mode) {
      try { fallback = decodeURIComponent(new URL(url).pathname.split('/').pop() || 'file'); } catch { /* Downloader validates URLs. */ }
    }
    const selectedName = typeof name === 'string' && name.trim() ? name : fallback;
    if (selection && report) {
      const label=selectedName.split(/[?#]/)[0].split(/[\\/]/).pop()?.replace(/[\r\n]/g,' ').slice(0,160) || 'file';
      report(`${rule.fieldKey}: найдено ${selection.count}, ${rule.pick==='newest'?'самый новый':'самый старый'} — ${label} (${rule.datePath}: ${selection.date})${selection.skipped?`, пропущено без даты: ${selection.skipped}`:''}`);
    }
    return {url, name:selectedName};
  });
}

// Check the supplied inputs before coercion (Number(null) would become 0).
// A partly filled AND rule is not an absent identity.
export function userSearchRules(step: InboundStep, source: unknown, results: Map<string, {id:number}>, required: boolean) {
  if (!step.skipUserIfEmpty || step.operation !== "find" || step.target.kind !== "user") return step.matches ?? [];
  let supplied = false;
  const eligible = (step.matches ?? []).filter(match => {
    const specs = match.kind === "fields" ? match.conditions?.map(c => c.value) : [match.value];
    if (!specs?.length) throw Error(`Step ${step.key}: missing user search criteria`);
    const present = specs.map(spec => {
      if (!spec) throw Error(`Step ${step.key}: missing user search input`);
      const raw = resolveInboundValue({...spec, transforms: []}, source, results);
      if (raw == null || (typeof raw === "string" && !raw.trim())) return false;
      supplied = true;
      if (typeof raw !== "string" && typeof raw !== "number") throw Error(`Step ${step.key}: invalid user search input`);
      const value = resolveInboundValue(spec, source, results);
      return value != null && String(value).trim() !== "";
    });
    return present.every(Boolean);
  });
  if (eligible.length) return eligible;
  if (supplied) throw Error(`Step ${step.key}: incomplete user search input`);
  if (required) throw Error(`Step ${step.key}: required user data missing`);
  return null;
}

export function omitSkippedUserReferences(step: InboundStep, skipped?: ReadonlySet<string>): InboundStep {
  if (!skipped?.size || !step.values) return step;
  // Omit rather than assign undefined, which would clear an existing user on update.
  const values = Object.fromEntries(Object.entries(step.values).filter(([,v]) =>
    v.concat || v.operand.kind !== "result" || !skipped.has(v.operand.step) || "default" in v));
  return {...step, values};
}
