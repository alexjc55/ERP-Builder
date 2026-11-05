import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";

const workspace = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../..");
const bundle = path.resolve(workspace, process.env.WEBHOOK_TEST_BUNDLE ?? "generated-artifacts/erp-webhook-selection");
const baseline = path.resolve(workspace, process.env.WEBHOOK_TEST_BASELINE ?? "generated-artifacts/server-hotfix/source");
const manifest = JSON.parse(fs.readFileSync(path.join(bundle, "manifest.json")));
function fixture() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "webhook-install-test-"));
  const root = path.join(dir, "site"), home = path.join(dir, "home");
  fs.mkdirSync(home);
  for (const entry of [...manifest.files.filter(f => f.before), ...manifest.guards]) {
    const dest = path.join(root, entry.file);
    fs.mkdirSync(path.dirname(dest), { recursive: true });
    fs.copyFileSync(path.join(baseline, entry.file), dest);
  }
  for (const file of ["artifacts/api-server/dist/index.mjs", "artifacts/erp-platform/dist/public/index.html"]) {
    const dest = path.join(root, file);
    fs.mkdirSync(path.dirname(dest), { recursive: true });
    fs.writeFileSync(dest, "original-build");
  }
  fs.writeFileSync(path.join(root, ".env"), "DO_NOT_TOUCH=fixture");
  const run = (mode, backup, pkg = bundle) => spawnSync(process.execPath,
    [path.join(pkg, "install.mjs"), mode, root, ...(backup ? [backup] : [])],
    { env: { ...process.env, HOME: home }, encoding: "utf8" });
  return { dir, root, home, run };
}
test("verified apply/restore preserves secrets, source bytes and saved builds", () => {
  const f = fixture();
  try {
    assert.equal(f.run("check").status, 0);
    assert.equal(fs.existsSync(path.join(f.home, "erp-webhook-backups")), false);
    const applied = f.run("apply");
    assert.equal(applied.status, 0, applied.stderr);
    const parent = path.join(f.home, "erp-webhook-backups");
    const backup = path.join(parent, fs.readdirSync(parent)[0]);
    assert.equal(fs.statSync(parent).mode & 0o777, 0o700);
    assert.equal(f.run("verify").status, 0);
    assert.equal(f.run("apply").status, 1, "double apply must refuse");
    assert.equal(fs.readFileSync(path.join(f.root, ".env"), "utf8"), "DO_NOT_TOUCH=fixture");
    fs.writeFileSync(path.join(f.root, "artifacts/api-server/dist/index.mjs"), "new-build");
    const restored = f.run("restore", backup);
    assert.equal(restored.status, 0, restored.stderr);
    assert.equal(f.run("check").status, 0);
    assert.equal(fs.readFileSync(path.join(f.root, "artifacts/api-server/dist/index.mjs"), "utf8"), "original-build");
  } finally { fs.rmSync(f.dir, { recursive: true, force: true }); }
});
test("mismatched baseline aborts before any replacement or backup", () => {
  const f = fixture();
  try {
    const file = manifest.guards[0].file;
    fs.appendFileSync(path.join(f.root, file), "\nchanged");
    assert.equal(f.run("apply").status, 1);
    assert.equal(fs.existsSync(path.join(f.home, "erp-webhook-backups")), false);
    for (const entry of manifest.files.filter(x => x.before)) {
      assert.deepEqual(fs.readFileSync(path.join(f.root, entry.file)), fs.readFileSync(path.join(baseline, entry.file)));
    }
  } finally { fs.rmSync(f.dir, { recursive: true, force: true }); }
});
test("tampered bundle and symlink target are rejected", () => {
  const f = fixture();
  try {
    const pkg = path.join(f.dir, "bundle");
    fs.cpSync(bundle, pkg, { recursive: true });
    fs.appendFileSync(path.join(pkg, "files", manifest.files[0].file), "tamper");
    assert.equal(f.run("apply", undefined, pkg).status, 1);
    const file = manifest.files.find(x => x.before).file;
    fs.rmSync(path.join(f.root, file));
    fs.symlinkSync(path.join(baseline, file), path.join(f.root, file));
    assert.equal(f.run("apply").status, 1);
    assert.equal(fs.existsSync(path.join(f.home, "erp-webhook-backups")), false);
  } finally { fs.rmSync(f.dir, { recursive: true, force: true }); }
});

test("build script promotes index last and restores API on build failure", () => {
  for (const fail of [false, true]) {
    const f = fixture();
    try {
      assert.equal(f.run("apply").status, 0);
      const parent = path.join(f.home, "erp-webhook-backups");
      const backup = path.join(parent, fs.readdirSync(parent)[0]);
      const bin = path.join(f.dir, "bin");
      fs.mkdirSync(bin);
      // Stub the compiler only; the actual production builds are tested separately.
      fs.writeFileSync(path.join(bin, "corepack"), `#!/usr/bin/env bash
set -e
if [[ "$*" == *"@workspace/erp-platform"* ]]; then
  dest="\${!#}"
  mkdir -p "$dest/assets"
  printf 'new-index' > "$dest/index.html"
  printf 'asset' > "$dest/assets/new.js"
else
  rm -rf artifacts/api-server/dist
  mkdir -p artifacts/api-server/dist
  ${fail ? "exit 17" : "printf new-api > artifacts/api-server/dist/index.mjs"}
fi
`, { mode: 0o755 });
      const result = spawnSync("bash", [path.join(bundle, "build.sh"), f.root, backup],
        { env: { ...process.env, HOME: f.home, PATH: `${bin}:${process.env.PATH}` }, encoding: "utf8" });
      assert.equal(result.status, fail ? 17 : 0, result.stderr);
      const publicDir = path.join(f.root, "artifacts/erp-platform/dist/public");
      assert.equal(fs.readFileSync(path.join(publicDir, "index.html"), "utf8"), fail ? "original-build" : "new-index");
      assert.equal(fs.readFileSync(path.join(f.root, "artifacts/api-server/dist/index.mjs"), "utf8"), fail ? "original-build" : "new-api");
      if (!fail) assert.equal(fs.statSync(publicDir).mode & 0o777, 0o755);
    } finally { fs.rmSync(f.dir, { recursive: true, force: true }); }
  }
});
