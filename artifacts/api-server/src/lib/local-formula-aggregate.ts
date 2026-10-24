import { buildFormulaScope, type FormulaEvaluationOptions } from "@workspace/formula";
type Field = { fieldKey: string; fieldType: string; formulaConfigJson?: any };

/** Only same-record numeric dependencies are supported. No recursive external graph. */
export function localAggregateDependencies(key: string, fields: readonly Field[]): string[] {
  const found = new Set<string>(), visiting = new Set<string>();
  const visit = (key: string) => {
    if (visiting.has(key)) throw new Error("Cyclic aggregate formula");
    if (found.has(key)) return;
    const f = fields.find(f => f.fieldKey === key);
    if (!f || !["number", "percent", "function"].includes(f.fieldType))
      throw new Error(`Aggregate formula requires a local numeric field: ${key}`);
    visiting.add(key);
    if (f.fieldType === "function") {
      const c = f.formulaConfigJson;
      if (!c?.expression || c.sources?.length || c.groupResult?.enabled)
        throw new Error("Aggregate formula cannot contain external sources or grouped results");
      for (const match of c.expression.matchAll(/\{([^{}]+)\}/g)) visit(match[1]);
    }
    visiting.delete(key);
    found.add(key);
  };
  visit(key);
  return [...found];
}

export function evaluateLocalAggregate(key: string, fields: readonly Field[], values: Record<string, unknown>, options: FormulaEvaluationOptions = {}) {
  const keys = new Set(localAggregateDependencies(key, fields));
  const formulas = fields.filter(f => keys.has(f.fieldKey) && f.fieldType === "function")
    .map(f => ({ key: f.fieldKey, expression: f.formulaConfigJson.expression }));
  const scope = buildFormulaScope(values, formulas, { ...options, throwOnError: true, ignoreStoredFormulaValues: true });
  const value = scope[key];
  if (value == null || value === "") return null;
  if (typeof value !== "number" || !Number.isFinite(value)) throw new Error("Aggregate formula did not produce a finite number");
  return Number(value.toPrecision(12));
}
