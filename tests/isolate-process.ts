import { mkdtempSync, realpathSync, rmSync } from "node:fs";
import os from "node:os";
import path from "node:path";

import { isolate, keepOuter } from "./isolate.ts";

// The runner loads this too, and has to keep the cwd it finds the test files from.
if (process.env.NODE_TEST_CONTEXT) {
  const dir = realpathSync(mkdtempSync(path.join(os.tmpdir(), "harry-test-process-")));
  keepOuter();
  isolate({ home: dir, config: path.join(dir, ".claude"), cwd: dir });
  process.on("exit", () => rmSync(dir, { recursive: true, force: true }));
}
