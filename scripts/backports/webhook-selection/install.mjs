import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";
import os from "node:os";
import { fileURLToPath } from "node:url";

const here = path.dirname(fileURLToPath(import.meta.url));
const [mode, rootArg, backupArg] = process.argv.slice(2);
if (!["check", "verify", "apply", "restore"].includes(mode) || !rootArg) {
  throw new Error("Usage: node install.mjs check|verify|apply PROJECT; node install.mjs restore PROJECT BACKUP");
}
const root = fs.realpathSync(rootArg);
const manifest = JSON.parse(fs.readFileSync(path.join(here, "manifest.json"), "utf8"));
const hash = p => {
  try { return crypto.createHash("sha256").update(fs.readFileSync(p)).digest("hex"); }
  catch (e) { if (e.code === "ENOENT") return null; throw e; }
};
function checkedPath(base, relative) {
  if (!relative || path.isAbsolute(relative) || relative.split("/").some(s => ["", ".", ".."].includes(s))) throw Error("Invalid manifest path");
  const target = path.join(base, relative);
  let cursor = target;
  while (cursor !== base) {
    try { if (fs.lstatSync(cursor).isSymbolicLink()) throw Error(`Symlink not supported: ${relative}`); }
    catch (e) { if (e.code !== "ENOENT") throw e; }
    cursor = path.dirname(cursor);
  }
  return target;
}
for (const entry of manifest.files) {
  checkedPath(root, entry.file);
  if (hash(checkedPath(here, `files/${entry.file}`)) !== entry.after) throw Error(`Повреждён комплект: ${entry.file}`);
}
for (const entry of manifest.guards) {
  if (hash(checkedPath(root, entry.file)) !== entry.hash) throw Error(`Основа отличается: ${entry.file}. Изменений нет; не обходите проверку.`);
}
for (const entry of manifest.files) {
  const expected = ["restore", "verify"].includes(mode) ? entry.after : entry.before;
  if (hash(checkedPath(root, entry.file)) !== expected) throw Error(`Версия файла отличается: ${entry.file}. Изменений нет; не обходите проверку.`);
}
if (mode === "check" || mode === "verify") {
  console.log(`Проверка пройдена: ${manifest.files.length} файлов обновления, ${manifest.guards.length} файлов основы. Изменений нет.`);
  process.exit(0);
}
const dists = ["artifacts/api-server/dist", "artifacts/erp-platform/dist"];
function copy(source, target) {
  fs.mkdirSync(path.dirname(target), { recursive: true });
  fs.copyFileSync(source, target);
}
function restoreFiles(backup) {
  for (const entry of manifest.files) {
    const dest = checkedPath(root, entry.file);
    if (entry.before === null) fs.rmSync(dest, { force: true });
    else copy(path.join(backup, "files", entry.file), dest);
  }
}
if (mode === "apply") {
  const parent = path.join(os.homedir(), "erp-webhook-backups");
  if (parent === root || parent.startsWith(root + path.sep)) throw Error("Backup must be outside project");
  fs.mkdirSync(parent, { recursive: true, mode: 0o700 });
  if (fs.lstatSync(parent).isSymbolicLink()) throw Error("Backup path must not be a symlink");
  fs.chmodSync(parent, 0o700);
  const backup = fs.mkdtempSync(path.join(parent, "selection-"));
  fs.chmodSync(backup, 0o700);
  for (const entry of manifest.files) {
    if (entry.before !== null) {
      copy(path.join(root, entry.file), path.join(backup, "files", entry.file));
      if (hash(path.join(backup, "files", entry.file)) !== entry.before) throw Error("Backup checksum mismatch");
    }
  }
  const savedDists = [];
  for (const relative of dists) {
    const source = checkedPath(root, relative);
    if (fs.existsSync(source)) {
      fs.mkdirSync(path.dirname(path.join(backup, relative)), { recursive: true });
      fs.cpSync(source, path.join(backup, relative), { recursive: true });
      savedDists.push(relative);
    }
  }
  fs.writeFileSync(path.join(backup, "manifest.json"), JSON.stringify(manifest));
  fs.writeFileSync(path.join(backup, "builds.json"), JSON.stringify(savedDists));
  console.log(`Резервная копия: ${backup}`);
  try {
    for (const entry of manifest.files) {
      copy(path.join(here, "files", entry.file), path.join(root, entry.file));
      if (hash(path.join(root, entry.file)) !== entry.after) throw Error(`Copy failed: ${entry.file}`);
    }
  } catch (error) {
    restoreFiles(backup);
    throw error;
  }
  console.log("Исходники обновлены. БД, .env, nginx, PM2 и работающая ERP не изменены. Продолжите по README.");
} else {
  if (!backupArg) throw Error("Backup path required");
  const backup = fs.realpathSync(backupArg);
  const saved = JSON.parse(fs.readFileSync(path.join(backup, "manifest.json"), "utf8"));
  if (JSON.stringify(saved) !== JSON.stringify(manifest)) throw Error("Backup belongs to another update");
  for (const entry of manifest.files) {
    if (entry.before !== null && hash(path.join(backup, "files", entry.file)) !== entry.before) throw Error(`Damaged backup: ${entry.file}`);
  }
  const savedDists = JSON.parse(fs.readFileSync(path.join(backup, "builds.json"), "utf8"));
  if (!Array.isArray(savedDists) || savedDists.some(p => !dists.includes(p))) throw Error("Invalid saved build list");
  for (const relative of savedDists) {
    checkedPath(root, relative);
    if (!fs.statSync(path.join(backup, relative)).isDirectory()) throw Error("Missing saved build");
  }
  restoreFiles(backup);
  for (const relative of savedDists) {
    fs.rmSync(path.join(root, relative), { recursive: true, force: true });
    fs.cpSync(path.join(backup, relative), path.join(root, relative), { recursive: true });
  }
  console.log("Исходники и сохранённые сборки восстановлены. БД не изменена. Перезапустите erp-davidov по README.");
}
