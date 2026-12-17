import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, realpathSync, symlinkSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";

import { pluginRoot } from "../src/lib/plugin-root.ts";

test("the plugin root is the entry path's grandparent as started, a symlinked entry not followed, so a mutator worker reads its own files", () => {
  const base = realpathSync(mkdtempSync(path.join(os.tmpdir(), "harry-plugin-root-")));
  mkdirSync(path.join(base, "checkout/src"), { recursive: true });
  mkdirSync(path.join(base, "worker/src"), { recursive: true });
  writeFileSync(path.join(base, "checkout/src/companion.ts"), "");
  symlinkSync(
    path.join(base, "checkout/src/companion.ts"),
    path.join(base, "worker/src/companion.ts"),
  );
  const started = process.argv[1];
  process.argv[1] = path.join(base, "worker/src/companion.ts");
  try {
    assert.equal(pluginRoot(), path.join(base, "worker"));
  } finally {
    process.argv[1] = started;
  }
});
