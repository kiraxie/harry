import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  realpathSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";

import { isolatedSpawn } from "./isolate.ts";

const PRELOAD = new URL("./isolate-process.ts", import.meta.url).href;
const INSTALLER = new URL("../scripts/lib/install-laws.mjs", import.meta.url).href;

test("this test process has its own home, config dir and cwd", () => {
  const home = os.homedir();
  assert.notEqual(
    home,
    os.userInfo().homedir,
    "run the tests with `pnpm test`, which isolates them",
  );
  assert.ok(home.startsWith(`${realpathSync(os.tmpdir())}${path.sep}`), home);
  assert.equal(process.env.CLAUDE_CONFIG_DIR, path.join(home, ".claude"));
  assert.equal(process.cwd(), home);
});

test("an install in a test that does not isolate itself stays in the process's own temp dir", () => {
  const dir = realpathSync(mkdtempSync(path.join(os.tmpdir(), "harry-outer-")));
  try {
    const outer = { home: path.join(dir, "home"), cwd: path.join(dir, "checkout") };
    mkdirSync(outer.home);
    mkdirSync(outer.cwd);
    const file = path.join(dir, "install.test.mjs");
    const report = path.join(dir, "report.json");
    writeFileSync(
      file,
      `import { existsSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { run } from ${JSON.stringify(INSTALLER)};
test("install", () => {
  run();
  const installed = existsSync(path.join(os.homedir(), ".claude", "CLAUDE.md"));
  writeFileSync(${JSON.stringify(report)}, JSON.stringify({ home: os.homedir(), installed }));
});
`,
    );
    const { env, cwd } = isolatedSpawn({ ...outer, config: path.join(outer.home, ".claude") });
    delete env.NODE_TEST_CONTEXT;
    const r = spawnSync(process.execPath, ["--import", PRELOAD, "--test", file], {
      encoding: "utf8",
      env,
      cwd,
    });
    assert.equal(r.status, 0, r.stdout + r.stderr);
    const seen = JSON.parse(readFileSync(report, "utf8"));
    assert.equal(seen.installed, true, "the install wrote nothing, so this run proves nothing");
    assert.deepEqual(readdirSync(outer.home), [], "the outer home gained a file");
    assert.deepEqual(readdirSync(outer.cwd), [], "the outer cwd gained a file");
    assert.ok(!existsSync(seen.home), `the temp home outlived its process: ${seen.home}`);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
