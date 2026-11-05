import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";
import { fileURLToPath } from "node:url";
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../..");
const before = path.join(root, "generated-artifacts/webhook-backport-work");
const after = path.join(root, "generated-artifacts/webhook-related-backport-work");
const output = path.join(root, "generated-artifacts/erp-webhook-related");
const previous = JSON.parse(fs.readFileSync(path.join(root, "generated-artifacts/erp-webhook-selection/manifest.json")));
const hash = file => fs.existsSync(file) ? crypto.createHash("sha256").update(fs.readFileSync(file)).digest("hex") : null;
// The previous installer verified this chain on the VPS. The new installer
// checks its exact final bytes again on the server; never assume git HEAD alone.
for (const entry of previous.files) {
  if (hash(path.join(before, entry.file)) !== entry.after) throw Error(`Previous package mismatch: ${entry.file}`);
}
for (const entry of previous.guards) {
  if (hash(path.join(before, entry.file)) !== entry.hash) throw Error(`Previous guard mismatch: ${entry.file}`);
}
const files = [
  "artifacts/api-server/src/lib/webhook-field-selection.ts",
  "artifacts/api-server/src/lib/automation-webhook-payload.ts",
  "artifacts/api-server/src/lib/webhook-test-payload.ts",
  "artifacts/api-server/src/lib/automation-webhook-values.ts",
  "artifacts/api-server/src/lib/automation-webhook-files.ts",
  "artifacts/api-server/src/routes/automations.ts",
  "artifacts/erp-platform/src/components/WebhookFieldSelector.tsx",
  "lib/db/src/schema/automations.ts",
  "lib/api-spec/openapi.yaml",
  "lib/api-client-react/src/generated/api.ts",
  "lib/api-zod/src/generated/api.ts",
  "scripts/src/data/ui-translations.json",
];
const guardFiles = [...new Set([...previous.files, ...previous.guards].map(x => x.file)
  .filter(f => !files.includes(f)).concat([
    "lib/api-spec/orval.config.ts", "artifacts/api-server/src/lib/webhook-delivery.ts",
  ]))];
const manifest = { files: [], guards: [] };
fs.mkdirSync(output, { recursive: true });
for (const file of files) {
  if (!hash(path.join(before, file)) || !hash(path.join(after, file))) throw Error(`Missing file: ${file}`);
  const target = path.join(output, "files", file);
  fs.mkdirSync(path.dirname(target), { recursive: true });
  fs.copyFileSync(path.join(after, file), target);
  manifest.files.push({ file, before: hash(path.join(before, file)), after: hash(target) });
}
for (const file of guardFiles) {
  if (!hash(path.join(before, file)) || hash(path.join(before, file)) !== hash(path.join(after, file))) throw Error(`Unrelated change: ${file}`);
  manifest.guards.push({ file, hash: hash(path.join(before, file)) });
}
fs.writeFileSync(path.join(output, "manifest.json"), JSON.stringify(manifest, null, 2) + "\n");
for (const file of ["install.mjs", "build.sh"]) fs.copyFileSync(path.join(root, "scripts/backports/webhook-selection", file), path.join(output, file));
fs.copyFileSync(path.join(root, "scripts/backports/webhook-related/README.md"), path.join(output, "README.md"));
const translations = JSON.parse(fs.readFileSync(path.join(after, "scripts/src/data/ui-translations.json")))
  .filter(x => ["auto.webhookRelation", "auto.webhookRelatedFields", "auto.webhookRelatedHint", "auto.webhookNoRelations"].includes(x.key));
if (translations.length !== 4) throw Error("Missing translations");
const quote = s => "'" + s.replaceAll("'", "''") + "'";
fs.writeFileSync(path.join(output, "translations.sql"), "BEGIN;\nINSERT INTO public.translations (translation_key, translations_json) VALUES\n" +
  translations.map(({key, ...labels}) => `(${quote(key)}, ${quote(JSON.stringify(labels))}::jsonb)`).join(",\n") +
  "\nON CONFLICT (translation_key) DO UPDATE SET translations_json=EXCLUDED.translations_json, updated_at=now();\nCOMMIT;\n");
console.log(output, manifest.files.length, "files", manifest.guards.length, "guards");
