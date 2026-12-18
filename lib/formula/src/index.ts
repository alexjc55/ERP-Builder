/**
 * Tiny safe formula evaluator for `function`-type fields. Expressions reference
 * other fields of the same record via `{field_key}` and are evaluated at read
 * time. No `eval`/`Function` is used — a hand-written tokenizer + recursive
 * descent parser keeps evaluation sandboxed (only the whitelisted operators and
 * functions below can run).
 *
 * Supported:
 *   - numbers, 'strings', "strings", true/false
 *   - field refs: {price}, {qty}, and opaque qualified refs such as
 *     {page:42.total} (the complete text between braces is the lookup key)
 *   - arithmetic: + - * / %   (unary -)
 *   - comparison: == != < > <= >=
 *   - logic: && || !
 *   - ternary: cond ? a : b
 *   - parentheses
 *   - functions: if, round, floor, ceil, abs, min, max, sum, average, concat,
 *     upper, lower, trim, replace, contains, startsWith, endsWith, len,
 *     coalesce, today, daysBetween, workingDaysBetween, daysSince, daysUntil
 *
 * `+` adds when both operands are numbers, otherwise concatenates as text.
 */

export type FormulaValue = number | string | boolean | null;

export const DEFAULT_FORMULA_TIME_ZONE = "Asia/Jerusalem";
/** Default Israeli workweek, expressed as ISO weekdays (Monday = 1, Sunday = 7). */
export const DEFAULT_WORKING_DAYS = [7, 1, 2, 3, 4] as const;

export function isValidFormulaWorkingDays(workingDays: readonly number[]): boolean {
  return (
    workingDays.length >= 1 &&
    workingDays.length <= 7 &&
    workingDays.every(
      (day, index) =>
        Number.isInteger(day) &&
        day >= 1 &&
        day <= 7 &&
        workingDays.indexOf(day) === index,
    )
  );
}

export interface FormulaEvaluationOptions {
  /** IANA time-zone identifier used by current-date helpers such as today(). */
  timeZone?: string;
  /** Optional clock override for deterministic tests and multi-formula batches. */
  now?: Date;
  /** ISO weekdays considered working days (Monday = 1, Sunday = 7). */
  workingDays?: readonly number[];
  /** Opt-in aggregate boundary: errors/cycles must not become a plausible zero. */
  throwOnError?: boolean;
  /** Read-time recomputation must ignore stale stored values of formula fields. */
  ignoreStoredFormulaValues?: boolean;
}

export class FormulaComputationError extends Error {}

const MS_PER_DAY = 24 * 60 * 60 * 1000;
const ISO_DATE_OR_DATETIME_RE =
  /^(\d{4})-(\d{2})-(\d{2})(?:T(?:[01]\d|2[0-3]):[0-5]\d(?::[0-5]\d(?:\.\d{1,9})?)?(?:Z|[+-](?:[01]\d|2[0-3]):[0-5]\d)?)?$/;
const TIME_ZONE_CACHE_LIMIT = 128;
const DAY_FORMATTER_OPTIONS = {
  year: "numeric",
  month: "2-digit",
  day: "2-digit",
} as const;
const timeZoneValidity = new Map<string, boolean>();
const dayFormatters = new Map<string, Intl.DateTimeFormat>();

function readLru<K, V>(cache: Map<K, V>, key: K): V | undefined {
  const value = cache.get(key);
  if (value === undefined) return undefined;
  cache.delete(key);
  cache.set(key, value);
  return value;
}

function writeLru<K, V>(cache: Map<K, V>, key: K, value: V, limit = TIME_ZONE_CACHE_LIMIT): void {
  cache.delete(key);
  cache.set(key, value);
  while (cache.size > limit) {
    const oldest = cache.keys().next();
    if (oldest.done) break;
    cache.delete(oldest.value);
  }
}

function createDayFormatter(timeZone: string): Intl.DateTimeFormat {
  return new Intl.DateTimeFormat("en-US", {
    timeZone,
    ...DAY_FORMATTER_OPTIONS,
  });
}

export function isValidFormulaTimeZone(timeZone: string): boolean {
  if (!timeZone || timeZone.length > 100) return false;
  const cached = readLru(timeZoneValidity, timeZone);
  if (cached !== undefined) return cached;
  try {
    // Use the same formatter shape as todayInTimeZone so validation and
    // rendering share one ICU allocation on a new valid timezone.
    const formatter = createDayFormatter(timeZone);
    formatter.format();
    writeLru(timeZoneValidity, timeZone, true);
    writeLru(dayFormatters, timeZone, formatter);
    return true;
  } catch {
    writeLru(timeZoneValidity, timeZone, false);
    return false;
  }
}

/**
 * Convert a date/date-time scalar to a UTC calendar-day ordinal. Stored date
 * fields use YYYY-MM-DD and datetime fields use ISO strings, so reading the
 * leading calendar part avoids fractional results and DST differences.
 */
function toCalendarDay(value: FormulaValue): number | null {
  if (typeof value !== "string" || value.trim() === "") return null;
  const match = ISO_DATE_OR_DATETIME_RE.exec(value.trim());
  if (!match) return null;
  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  const date = new Date(0);
  date.setUTCHours(0, 0, 0, 0);
  date.setUTCFullYear(year, month - 1, day);
  if (
    date.getUTCFullYear() !== year ||
    date.getUTCMonth() !== month - 1 ||
    date.getUTCDate() !== day
  ) {
    return null;
  }
  return Math.trunc(date.getTime() / MS_PER_DAY);
}

// Last computed calendar day per time zone, keyed by whole UTC second. Every
// IANA offset is a whole number of minutes, so a local date can only change on
// a whole-second boundary: reusing the value within one second is exact. This
// matters because today()/daysSince() run once per row and ICU formatting
// dominated table-wide recomputation.
const todayBySecond = new Map<string, { second: number; value: string }>();

function todayInTimeZone(options?: FormulaEvaluationOptions): string {
  const requested = options?.timeZone ?? DEFAULT_FORMULA_TIME_ZONE;
  const timeZone = isValidFormulaTimeZone(requested) ? requested : DEFAULT_FORMULA_TIME_ZONE;
  const now = options?.now ?? new Date();
  const second = Math.floor(now.getTime() / 1000);
  const memo = todayBySecond.get(timeZone);
  if (memo && memo.second === second) return memo.value;
  let formatter = readLru(dayFormatters, timeZone);
  if (!formatter) {
    formatter = createDayFormatter(timeZone);
    writeLru(dayFormatters, timeZone, formatter);
  }
  const parts = formatter.formatToParts(now);
  const year = parts.find((part) => part.type === "year")?.value ?? "";
  const month = parts.find((part) => part.type === "month")?.value ?? "";
  const day = parts.find((part) => part.type === "day")?.value ?? "";
  const value = `${year}-${month}-${day}`;
  if (Number.isFinite(second)) {
    todayBySecond.delete(timeZone);
    todayBySecond.set(timeZone, { second, value });
    while (todayBySecond.size > TIME_ZONE_CACHE_LIMIT) {
      const oldest = todayBySecond.keys().next();
      if (oldest.done) break;
      todayBySecond.delete(oldest.value);
    }
  }
  return value;
}

function daysBetweenValues(start: FormulaValue, end: FormulaValue): number | null {
  const startDay = toCalendarDay(start);
  const endDay = toCalendarDay(end);
  return startDay == null || endDay == null ? null : endDay - startDay;
}

function normalizedWorkingDays(options?: FormulaEvaluationOptions): ReadonlySet<number> {
  const requested = options?.workingDays;
  if (!Array.isArray(requested) || !isValidFormulaWorkingDays(requested)) {
    return new Set(DEFAULT_WORKING_DAYS);
  }
  return new Set(requested);
}

function isoWeekday(calendarDay: number): number {
  // 1970-01-01 (ordinal 0) was Thursday (ISO weekday 4).
  return ((calendarDay + 3) % 7 + 7) % 7 + 1;
}

function workingDaysBetweenValues(
  start: FormulaValue,
  end: FormulaValue,
  options?: FormulaEvaluationOptions,
): number | null {
  const startDay = toCalendarDay(start);
  const endDay = toCalendarDay(end);
  if (startDay == null || endDay == null) return null;
  if (startDay === endDay) return 0;
  if (endDay < startDay) {
    const forward = workingDaysBetweenValues(end, start, options);
    return forward == null ? null : -forward;
  }

  const workingDays = normalizedWorkingDays(options);
  const span = endDay - startDay;
  const wholeWeeks = Math.floor(span / 7);
  let result = wholeWeeks * workingDays.size;
  const remainder = span % 7;
  for (let offset = 1; offset <= remainder; offset++) {
    if (workingDays.has(isoWeekday(startDay + offset))) result++;
  }
  return result;
}

type Tok =
  | { t: "num"; v: number }
  | { t: "str"; v: string }
  | { t: "ident"; v: string }
  | { t: "field"; v: string }
  | { t: "op"; v: string }
  | { t: "punc"; v: string };

const TWO_CHAR_OPS = ["==", "!=", "<=", ">=", "&&", "||"];
const ONE_CHAR_OPS = ["+", "-", "*", "/", "%", "<", ">", "!"];

function tokenize(src: string): Tok[] {
  const toks: Tok[] = [];
  let i = 0;
  const n = src.length;
  while (i < n) {
    const c = src[i];
    if (c === " " || c === "\t" || c === "\n" || c === "\r") {
      i++;
      continue;
    }
    if (c === "{") {
      const end = src.indexOf("}", i);
      if (end === -1) throw new Error("Незакрытая { в формуле");
      const key = src.slice(i + 1, end).trim();
      if (!key) throw new Error("Пустая ссылка на поле в формуле");
      // Deliberately do not parse qualified references here. A source resolver
      // can use any stable qualification scheme and supply that exact key in
      // `values`; legacy flat field keys continue to work unchanged.
      toks.push({ t: "field", v: key });
      i = end + 1;
      continue;
    }
    if (c === '"' || c === "'") {
      let j = i + 1;
      let s = "";
      while (j < n && src[j] !== c) {
        s += src[j];
        j++;
      }
      if (j >= n) throw new Error("Незакрытая строка в формуле");
      toks.push({ t: "str", v: s });
      i = j + 1;
      continue;
    }
    if (/[0-9]/.test(c) || (c === "." && /[0-9]/.test(src[i + 1] ?? ""))) {
      let j = i;
      let num = "";
      while (j < n && /[0-9.]/.test(src[j])) {
        num += src[j];
        j++;
      }
      toks.push({ t: "num", v: Number(num) });
      i = j;
      continue;
    }
    if (/[a-zA-Z_]/.test(c)) {
      let j = i;
      let id = "";
      while (j < n && /[a-zA-Z0-9_]/.test(src[j])) {
        id += src[j];
        j++;
      }
      toks.push({ t: "ident", v: id });
      i = j;
      continue;
    }
    if (c === "(" || c === ")" || c === "," || c === "?" || c === ":") {
      toks.push({ t: "punc", v: c });
      i++;
      continue;
    }
    const two = src.slice(i, i + 2);
    if (TWO_CHAR_OPS.includes(two)) {
      toks.push({ t: "op", v: two });
      i += 2;
      continue;
    }
    if (ONE_CHAR_OPS.includes(c)) {
      toks.push({ t: "op", v: c });
      i++;
      continue;
    }
    throw new Error(`Недопустимый символ '${c}' в формуле`);
  }
  return toks;
}

// ---- AST ----
type Node =
  | { k: "num"; v: number }
  | { k: "str"; v: string }
  | { k: "bool"; v: boolean }
  | { k: "field"; v: string }
  | { k: "unary"; op: string; e: Node }
  | { k: "bin"; op: string; l: Node; r: Node }
  | { k: "ternary"; c: Node; a: Node; b: Node }
  | { k: "call"; name: string; args: Node[] };

class Parser {
  private pos = 0;
  constructor(private toks: Tok[]) {}

  private peek(): Tok | undefined {
    return this.toks[this.pos];
  }
  private next(): Tok | undefined {
    return this.toks[this.pos++];
  }
  private eat(t: string, v: string): void {
    const tok = this.peek();
    if (!tok || tok.t !== t || tok.v !== v) throw new Error(`Ожидалось '${v}' в формуле`);
    this.pos++;
  }

  parse(): Node {
    const node = this.ternary();
    if (this.pos < this.toks.length) throw new Error("Лишние символы в формуле");
    return node;
  }

  private ternary(): Node {
    const cond = this.logicalOr();
    const tok = this.peek();
    if (tok && tok.t === "punc" && tok.v === "?") {
      this.pos++;
      const a = this.ternary();
      this.eat("punc", ":");
      const b = this.ternary();
      return { k: "ternary", c: cond, a, b };
    }
    return cond;
  }

  private binLevel(ops: string[], next: () => Node): Node {
    let left = next();
    for (;;) {
      const tok = this.peek();
      if (tok && tok.t === "op" && ops.includes(tok.v)) {
        this.pos++;
        const right = next();
        left = { k: "bin", op: tok.v, l: left, r: right };
      } else {
        return left;
      }
    }
  }

  private logicalOr(): Node {
    return this.binLevel(["||"], () => this.logicalAnd());
  }
  private logicalAnd(): Node {
    return this.binLevel(["&&"], () => this.equality());
  }
  private equality(): Node {
    return this.binLevel(["==", "!="], () => this.comparison());
  }
  private comparison(): Node {
    return this.binLevel(["<", ">", "<=", ">="], () => this.additive());
  }
  private additive(): Node {
    return this.binLevel(["+", "-"], () => this.multiplicative());
  }
  private multiplicative(): Node {
    return this.binLevel(["*", "/", "%"], () => this.unary());
  }

  private unary(): Node {
    const tok = this.peek();
    if (tok && tok.t === "op" && (tok.v === "-" || tok.v === "!")) {
      this.pos++;
      return { k: "unary", op: tok.v, e: this.unary() };
    }
    return this.primary();
  }

  private primary(): Node {
    const tok = this.next();
    if (!tok) throw new Error("Неожиданный конец формулы");
    if (tok.t === "num") return { k: "num", v: tok.v };
    if (tok.t === "str") return { k: "str", v: tok.v };
    if (tok.t === "field") return { k: "field", v: tok.v };
    if (tok.t === "punc" && tok.v === "(") {
      const e = this.ternary();
      this.eat("punc", ")");
      return e;
    }
    if (tok.t === "ident") {
      if (tok.v === "true") return { k: "bool", v: true };
      if (tok.v === "false") return { k: "bool", v: false };
      const after = this.peek();
      if (after && after.t === "punc" && after.v === "(") {
        this.pos++;
        const args: Node[] = [];
        if (!(this.peek()?.t === "punc" && this.peek()?.v === ")")) {
          args.push(this.ternary());
          while (this.peek()?.t === "punc" && this.peek()?.v === ",") {
            this.pos++;
            args.push(this.ternary());
          }
        }
        this.eat("punc", ")");
        return { k: "call", name: tok.v.toLowerCase(), args };
      }
      throw new Error(`Неизвестный идентификатор '${tok.v}' — используйте {ключ_поля} для ссылок`);
    }
    throw new Error("Синтаксическая ошибка в формуле");
  }
}

function toNum(v: FormulaValue): number {
  if (typeof v === "number") return v;
  if (typeof v === "boolean") return v ? 1 : 0;
  if (v == null || v === "") return 0;
  const n = Number(v);
  return Number.isFinite(n) ? n : 0;
}

function toStr(v: FormulaValue): string {
  if (v == null) return "";
  return String(v);
}

function toBool(v: FormulaValue): boolean {
  if (typeof v === "boolean") return v;
  if (typeof v === "number") return v !== 0;
  if (v == null) return false;
  return v !== "";
}

function isNumeric(v: FormulaValue): boolean {
  return typeof v === "number" || (typeof v === "string" && v.trim() !== "" && Number.isFinite(Number(v)));
}

function evalNode(
  node: Node,
  vars: Record<string, unknown>,
  options?: FormulaEvaluationOptions,
): FormulaValue {
  switch (node.k) {
    case "num":
      return node.v;
    case "str":
      return node.v;
    case "bool":
      return node.v;
    case "field": {
      const raw = vars[node.v];
      if (raw == null) return null;
      if (typeof raw === "number" || typeof raw === "boolean" || typeof raw === "string") return raw;
      return String(raw);
    }
    case "unary": {
      const e = evalNode(node.e, vars, options);
      return node.op === "-" ? -toNum(e) : !toBool(e);
    }
    case "ternary":
      return toBool(evalNode(node.c, vars, options))
        ? evalNode(node.a, vars, options)
        : evalNode(node.b, vars, options);
    case "bin": {
      const l = evalNode(node.l, vars, options);
      const r = evalNode(node.r, vars, options);
      switch (node.op) {
        case "+": {
          // Spreadsheet semantics: an EMPTY operand (null/"") next to a numeric
          // one counts as 0 — `{price}+{extra}` with extra unfilled must stay a
          // NUMBER (so decimals rounding applies), not fall back to string
          // concatenation. Concat still happens when a side is genuine text.
          const lEmpty = l == null || (typeof l === "string" && l.trim() === "");
          const rEmpty = r == null || (typeof r === "string" && r.trim() === "");
          if ((isNumeric(l) || lEmpty) && (isNumeric(r) || rEmpty)) return toNum(l) + toNum(r);
          return toStr(l) + toStr(r);
        }
        case "-":
          return toNum(l) - toNum(r);
        case "*":
          return toNum(l) * toNum(r);
        case "/": {
          const d = toNum(r);
          if (d === 0 && options?.throwOnError) throw new FormulaComputationError("Division by zero.");
          return d === 0 ? null : toNum(l) / d;
        }
        case "%": {
          const d = toNum(r);
          if (d === 0 && options?.throwOnError) throw new FormulaComputationError("Modulo by zero.");
          return d === 0 ? null : toNum(l) % d;
        }
        case "==":
          return isNumeric(l) && isNumeric(r) ? toNum(l) === toNum(r) : toStr(l) === toStr(r);
        case "!=":
          return isNumeric(l) && isNumeric(r) ? toNum(l) !== toNum(r) : toStr(l) !== toStr(r);
        case "<":
          return isNumeric(l) && isNumeric(r) ? toNum(l) < toNum(r) : toStr(l) < toStr(r);
        case ">":
          return isNumeric(l) && isNumeric(r) ? toNum(l) > toNum(r) : toStr(l) > toStr(r);
        case "<=":
          return isNumeric(l) && isNumeric(r) ? toNum(l) <= toNum(r) : toStr(l) <= toStr(r);
        case ">=":
          return isNumeric(l) && isNumeric(r) ? toNum(l) >= toNum(r) : toStr(l) >= toStr(r);
        case "&&":
          return toBool(l) && toBool(r);
        case "||":
          return toBool(l) ? l : r;
        default:
          throw new Error(`Неизвестный оператор ${node.op}`);
      }
    }
    case "call": {
      const a = node.args.map((arg) => evalNode(arg, vars, options));
      switch (node.name) {
        case "if":
          return toBool(a[0]) ? a[1] ?? null : a[2] ?? null;
        case "round": {
          const d = a[1] != null ? toNum(a[1]) : 0;
          const f = 10 ** d;
          return Math.round(toNum(a[0]) * f) / f;
        }
        case "floor":
          return Math.floor(toNum(a[0]));
        case "ceil":
          return Math.ceil(toNum(a[0]));
        case "abs":
          return Math.abs(toNum(a[0]));
        case "min":
          return a.length ? Math.min(...a.map(toNum)) : null;
        case "max":
          return a.length ? Math.max(...a.map(toNum)) : null;
        case "sum":
          return a.reduce<number>((acc, v) => acc + toNum(v), 0);
        case "average":
          return a.length
            ? a.reduce<number>((acc, v) => acc + toNum(v), 0) / a.length
            : null;
        case "concat":
          return a.map(toStr).join("");
        case "upper":
          return toStr(a[0]).toUpperCase();
        case "lower":
          return toStr(a[0]).toLowerCase();
        case "trim":
          return toStr(a[0]).trim();
        case "replace": {
          const input = toStr(a[0]);
          const search = toStr(a[1]);
          return search === "" ? input : input.split(search).join(toStr(a[2]));
        }
        case "contains":
          return toStr(a[0]).includes(toStr(a[1]));
        case "startswith":
          return toStr(a[0]).startsWith(toStr(a[1]));
        case "endswith":
          return toStr(a[0]).endsWith(toStr(a[1]));
        case "len":
          return toStr(a[0]).length;
        case "coalesce":
          return a.find((v) => v != null && v !== "") ?? null;
        case "today":
          return todayInTimeZone(options);
        case "daysbetween":
          return daysBetweenValues(a[0] ?? null, a[1] ?? null);
        case "workingdaysbetween":
          return workingDaysBetweenValues(a[0] ?? null, a[1] ?? null, options);
        case "dayssince":
          return daysBetweenValues(a[0] ?? null, todayInTimeZone(options));
        case "daysuntil":
          return daysBetweenValues(todayInTimeZone(options), a[0] ?? null);
        default:
          throw new Error(`Неизвестная функция '${node.name}'`);
      }
    }
  }
}

/**
 * Evaluate a formula. Returns the computed value, or throws on a parse/eval
 * error (callers should catch and show a fallback). An empty expression yields
 * null.
 */
export function evaluateFormula(
  expression: string,
  values: Record<string, unknown>,
  options?: FormulaEvaluationOptions,
): FormulaValue {
  const expr = (expression ?? "").trim();
  if (!expr) return null;
  return evalNode(parseFormulaCached(expr), values, options);
}

// Parsed expressions are immutable trees (evalNode never mutates them), so one
// parse can serve every row of a table. Parse failures are not cached and keep
// throwing the same error on every evaluation.
const PARSED_FORMULA_CACHE_LIMIT = 2000;
const parsedFormulas = new Map<string, Node>();

function parseFormulaCached(expr: string): Node {
  const cached = readLru(parsedFormulas, expr);
  if (cached) return cached;
  const ast = new Parser(tokenize(expr)).parse();
  writeLru(parsedFormulas, expr, ast, PARSED_FORMULA_CACHE_LIMIT);
  return ast;
}

export interface FormulaFieldDef {
  key: string;
  expression: string;
  decimals?: number | null;
}

/**
 * Build a values scope that lets one `function`-type (formula) field reference
 * another formula's computed result. A formula's value is never stored, so the
 * plain `base` map (record valuesJson, page values, …) does not contain it — a
 * reference like `{other_formula}` would otherwise resolve to null.
 *
 * The returned Proxy resolves keys as follows: a key present in `base` (any
 * stored field) returns its stored value; a key that is a formula field and is
 * NOT in `base` is evaluated on first access and memoized. Self/cyclic
 * references resolve to null (cycle guard) so a bad config can never infinitely
 * recurse. The cached formula result is the RAW (unrounded) value, so chained
 * formulas keep full precision — each display/total site still rounds to its
 * own `decimals`.
 *
 * Returns `base` unchanged when there are no formula fields (zero overhead).
 */
export function buildFormulaScope(
  base: Record<string, unknown>,
  formulas: FormulaFieldDef[],
  options?: FormulaEvaluationOptions,
): Record<string, unknown> {
  const defs = new Map<string, FormulaFieldDef>();
  for (const f of formulas) {
    if (f.key && ((f.expression ?? "").trim() || options?.throwOnError)) defs.set(f.key, f);
  }
  if (defs.size === 0) return base;

  const cache = new Map<string, FormulaValue>();
  const inProgress = new Set<string>();

  const scope: Record<string, unknown> = new Proxy(base, {
    get(target, prop) {
      if (typeof prop === "string" && defs.has(prop) && (!(prop in target) || options?.ignoreStoredFormulaValues)) {
        if (cache.has(prop)) return cache.get(prop);
        if (inProgress.has(prop)) {
          if (options?.throwOnError) throw new FormulaComputationError(`Formula "${prop}" has a circular dependency.`);
          return null; // cycle guard
        }
        inProgress.add(prop);
        let val: FormulaValue = null;
        try {
          if (options?.throwOnError && !(defs.get(prop)!.expression ?? "").trim()) {
            throw new FormulaComputationError(`Formula "${prop}" has no expression.`);
          }
          val = evaluateFormula(defs.get(prop)!.expression, scope, options);
        } catch (error) {
          if (options?.throwOnError) {
            throw error instanceof FormulaComputationError ? error : new FormulaComputationError(
              `Cannot evaluate formula "${prop}": ${error instanceof Error ? error.message : String(error)}`,
            );
          }
          val = null;
        } finally {
          inProgress.delete(prop);
        }
        cache.set(prop, val);
        return val;
      }
      return (target as Record<string, unknown>)[prop as string];
    },
    has(target, prop) {
      return prop in target || (typeof prop === "string" && defs.has(prop));
    },
  });
  return scope;
}

/**
 * Normalize a user/stored "decimal places" value into a bounded integer (0–10),
 * or null when absent/invalid. Used at every write/display boundary so the
 * integer contract holds even when a value is persisted directly via the API
 * (the generated Zod only enforces min/max, not integer-ness).
 */
export function normalizeDecimals(input: unknown): number | null {
  if (input == null || input === "") return null;
  const n = Number(input);
  if (!Number.isFinite(n)) return null;
  return Math.min(10, Math.max(0, Math.round(n)));
}

/**
 * Strip binary floating-point noise from a computed number by rounding to 12
 * significant digits: 7879.299999999999 → 7879.3. This is a deliberate lossy
 * precision policy (spreadsheet-style): values needing more than 12 significant
 * digits are rounded, which is acceptable for this ERP's business data, while FP
 * artifacts always show up beyond that boundary. Must be applied CONSISTENTLY —
 * per-row before summing AND on the final aggregate — wherever a formula result
 * is displayed or aggregated WITHOUT an explicit `decimals` setting, so totals
 * always equal the sum of the visible cell values.
 */
export function cleanFpNoise(n: number): number {
  if (!Number.isFinite(n)) return n;
  return Number(n.toPrecision(12));
}

/**
 * Display helper: evaluate and render the result as a string, or "—"/error.
 * When `decimals` is provided and the result is a finite number, the value is
 * rounded and shown with exactly that many decimal places. Non-numeric results
 * (text/boolean) ignore `decimals`.
 */
export function formatFormulaValue(
  v: unknown,
  decimals?: number | null,
): { text: string; error: boolean; bool?: boolean; numeric?: boolean } {
  if (v == null || v === "") return { text: "—", error: false };
  if (typeof v === "boolean") return { text: v ? "Да" : "Нет", error: false, bool: v };
  const d = normalizeDecimals(decimals);
  if (typeof v === "number" && d != null && Number.isFinite(v)) {
    return { text: v.toFixed(d), error: false, numeric: true };
  }
  // No decimals configured: still never expose binary FP noise
  // (7879.299999999999) — clean to 12 significant digits before rendering.
  if (typeof v === "number") return { text: String(cleanFpNoise(v)), error: false, numeric: true };
  return { text: String(v), error: false };
}

export function formatFormulaResult(
  expression: string,
  values: Record<string, unknown>,
  decimals?: number | null,
  options?: FormulaEvaluationOptions,
): { text: string; error: boolean; bool?: boolean; numeric?: boolean } {
  try {
    return formatFormulaValue(evaluateFormula(expression, values, options), decimals);
  } catch {
    return { text: "Ошибка формулы", error: true };
  }
}

/**
 * Server-materialized formula values are authoritative. Their protected source
 * tokens are deliberately omitted from HTTP responses, so the browser must not
 * re-evaluate the expression and turn a valid result back into null.
 */
export function formatFormulaFieldResult(
  fieldKey: string,
  expression: string,
  values: Record<string, unknown>,
  decimals?: number | null,
  options?: FormulaEvaluationOptions,
): { text: string; error: boolean; bool?: boolean; numeric?: boolean } {
  return Object.prototype.hasOwnProperty.call(values, fieldKey)
    ? formatFormulaValue(values[fieldKey], decimals)
    : formatFormulaResult(expression, values, decimals, options);
}

export { PAGE_CURRENT_DATE, dateInputNow, isDateType } from "./dateDefault";
