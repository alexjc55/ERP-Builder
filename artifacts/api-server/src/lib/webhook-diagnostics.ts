/** Diagnostics are an allowlist, never a serialized exception or receiver body. */
export type WebhookDiagnostic = {
  stage: "preparation" | "delivery";
  code: string;
  statusCode?: number;
  fieldId?: number;
  pageId?: number;
};
const codes = new Set(["preparation_failed", "group_limit", "projection_limit", "dependency_limit",
  "record_missing", "invalid_url", "blocked_address", "payload_too_large", "timeout",
  "network_error", "dns_error", "redirect_not_allowed", "http_error"]);
export class WebhookPreparationError extends Error {
  constructor(public diagnostic: WebhookDiagnostic) {
    super(diagnostic.code);
  }
}
export function preparationDiagnostic(error: unknown): WebhookDiagnostic {
  if (error instanceof WebhookPreparationError) return error.diagnostic;
  const message = error instanceof Error ? error.message : "";
  const code = /^Webhook grouped formulas exceed \d+ candidate records$/.test(message) ? "group_limit"
    : /^Webhook projection exceeds /.test(message) ? "projection_limit"
    : message === "Webhook linked formula cycle or dependency depth limit exceeded" ? "dependency_limit"
    : message === "Webhook record no longer exists" ? "record_missing"
    : message === "Webhook payload exceeds 2 MB" ? "payload_too_large" : "preparation_failed";
  return { stage: "preparation", code };
}
export function safeDiagnostic(raw: unknown): WebhookDiagnostic | undefined {
  if (!raw || typeof raw !== "object") return;
  const d = raw as Record<string, unknown>;
  if ((d.stage !== "preparation" && d.stage !== "delivery") || typeof d.code !== "string" || !codes.has(d.code)) return;
  const result: WebhookDiagnostic = { stage: d.stage, code: d.code };
  for (const key of ["statusCode", "fieldId", "pageId"] as const) {
    const n = d[key];
    if (typeof n === "number" && Number.isSafeInteger(n) && n > 0 &&
        (key !== "statusCode" || (n >= 100 && n <= 599))) result[key] = n;
  }
  return result;
}
/** Also strips old raw errors from the history API. */
export function safeRunDetail(raw: unknown): Record<string, unknown> {
  if (!raw || typeof raw !== "object") return {};
  const d = raw as Record<string, unknown>;
  const result: Record<string, unknown> = {};
  if (Array.isArray(d.actions)) result.actions = d.actions.map((a) => {
    const item = a && typeof a === "object" ? a as Record<string, unknown> : {};
    return { ok: item.ok === true, diagnostic: safeDiagnostic(item.diagnostic) };
  });
  if (typeof d.error === "string") {
    const diagnostic = preparationDiagnostic(new Error(d.error.replace(/^Error: /, "")));
    if (diagnostic.code !== "preparation_failed") result.diagnostic = diagnostic;
  }
  return result;
}
