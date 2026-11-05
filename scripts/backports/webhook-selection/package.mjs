import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";
import { fileURLToPath } from "node:url";
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../..");
const before = path.join(root, "generated-artifacts/server-hotfix/source");
const after = path.join(root, "generated-artifacts/webhook-backport-work");
const output = path.join(root, "generated-artifacts/erp-webhook-selection");
const files = [
  "artifacts/api-server/src/lib/webhook-field-selection.ts",
  "artifacts/api-server/src/lib/automation-webhook-payload.ts",
  "artifacts/api-server/src/lib/webhook-test-payload.ts",
  "artifacts/api-server/src/routes/automations.ts",
  "artifacts/erp-platform/src/components/WebhookFieldSelector.tsx",
  "artifacts/erp-platform/src/components/WebhookTestButton.tsx",
  "artifacts/erp-platform/src/pages/admin/entity-automations.tsx",
  "lib/db/src/schema/automations.ts",
  "lib/api-spec/openapi.yaml",
  "lib/api-client-react/src/generated/api.schemas.ts",
  "lib/api-zod/src/generated/api.ts",
  "lib/api-zod/src/generated/types/automationAction.ts",
  "lib/api-zod/src/generated/types/webhookTestInput.ts",
  "scripts/src/data/ui-translations.json",
];
const guards = [
  "package.json", "pnpm-lock.yaml", "pnpm-workspace.yaml",
  "artifacts/api-server/package.json", "artifacts/api-server/build.mjs",
  "artifacts/erp-platform/package.json", "artifacts/erp-platform/vite.config.ts",
  "lib/db/package.json",
  "artifacts/api-server/src/lib/automations-engine.ts",
  "artifacts/api-server/src/lib/formula-runtime.ts",
  "artifacts/api-server/src/lib/formula-group-result.ts",
  "artifacts/api-server/src/lib/linked-formula-resolver.ts",
  "artifacts/api-server/src/lib/automation-webhook-display.ts",
  "artifacts/api-server/src/lib/automation-webhook-files.ts",
  "artifacts/api-server/src/lib/automation-webhook-values.ts",
];
const hash = p => fs.existsSync(p) ? crypto.createHash("sha256").update(fs.readFileSync(p)).digest("hex") : null;
// These checksums were supplied by the owner from the running VPS.
const verified = {
  "artifacts/api-server/src/lib/automation-webhook-payload.ts": "ebf0556517708fc8477b0b1b123ea58a15d62d3dbde79acfe81fa01d86de3692",
  "artifacts/api-server/src/lib/webhook-test-payload.ts": "cd99286bc011971e64eb28f762bd52f7e5094af60c6062384d4c693593f81ecc",
  "artifacts/api-server/src/lib/automations-engine.ts": "93ade6405da3be271f7e02fedd609dd9d429c3c48757b1fdd0545274a9239ac0",
  "artifacts/api-server/src/routes/automations.ts": "05c717a75db1f8af4af7ccee840dd6f073254430b3cdeb3b5c552d31a4ab4bdf",
  "artifacts/erp-platform/src/pages/admin/entity-automations.tsx": "4aee99a584339534a7dc082a38369e20d0427048ea8ff8e58d6f99e277917b8e",
  "artifacts/erp-platform/src/components/WebhookTestButton.tsx": "3f755e89ff6d7bf0d6dec0da59b77da69b2b9ecef5956d8f258eed9410c3672c",
  "lib/db/src/schema/automations.ts": "fb739f375bbcb9e0535bdffa065e35abf49f94db22078b300f413f8b68051965",
  "lib/api-spec/openapi.yaml": "586da694c08e36b07646bd5f9bfe08ae25fefd7927d6427e8fdda1f9727eafd1",
  "scripts/src/data/ui-translations.json": "b26c6e7311da16d6c2e5dd6d730bfe53bebd5c83891934ef8c8f52bf550e91cb",
  "package.json": "dad79533c38bbb268a4bf11157ca9f5e8fd4b9de4d33118b1f0f3be5920a0142",
  "pnpm-lock.yaml": "039f4ce8c45fa3a4ddfdb5b31e249c89a607d5424f306b6c978f016cf2c0d4b6",
};
for (const [file, expected] of Object.entries(verified)) if (hash(path.join(before, file)) !== expected) throw Error(`Baseline mismatch: ${file}`);
fs.mkdirSync(output, { recursive: true });
const manifest = { files: [], guards: [] };
for (const file of files) {
  const dest = path.join(output, "files", file);
  fs.mkdirSync(path.dirname(dest), { recursive: true });
  fs.copyFileSync(path.join(after, file), dest);
  manifest.files.push({ file, before: hash(path.join(before, file)), after: hash(dest) });
}
for (const file of guards) {
  const original = hash(path.join(before, file));
  if (!original || original !== hash(path.join(after, file))) throw Error(`Unexpected unrelated change: ${file}`);
  manifest.guards.push({ file, hash: original });
}
fs.writeFileSync(path.join(output, "manifest.json"), JSON.stringify(manifest, null, 2) + "\n");
for (const file of ["install.mjs", "build.sh", "README.md"]) {
  fs.copyFileSync(path.join(root, "scripts/backports/webhook-selection", file), path.join(output, file));
}
// A narrow, optional translation-only script, never run by the installer.
const entries = JSON.parse(fs.readFileSync(path.join(after, "scripts/src/data/ui-translations.json")))
  .filter(x => ["auto.webhookComposition", "auto.webhookChooseFields", "auto.webhookAllFields", "auto.webhookSelectedHint",
    "auto.webhookSelectedCount", "auto.webhookClear", "auto.webhookEntityFields", "auto.webhookNoFields"].includes(x.key));
const quote = s => "'" + s.replaceAll("'", "''") + "'";
fs.writeFileSync(path.join(output, "translations.sql"),
  "BEGIN;\nINSERT INTO public.translations (translation_key, translations_json) VALUES\n" +
  entries.map(({ key, ...labels }) => `(${quote(key)}, ${quote(JSON.stringify(labels))}::jsonb)`).join(",\n") +
  "\nON CONFLICT (translation_key) DO UPDATE SET translations_json=EXCLUDED.translations_json, updated_at=now();\nCOMMIT;\n");
console.log(output, manifest.files.length, "files,", manifest.guards.length, "guards");
