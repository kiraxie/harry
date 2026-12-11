// secret-guard.mjs and hooks/hooks.json cannot import this and carry their own copy of
// the rule; tests/harry-dir-contract.test.ts pins them to it.

import { homedir } from "node:os";
import { join, resolve } from "node:path";

/** @returns {string} */
export function configRoot() {
  const dir = process.env.CLAUDE_CONFIG_DIR;
  return dir ? resolve(dir) : join(homedir(), ".claude");
}

/** @returns {string} */
export function harryDir() {
  return join(configRoot(), "harry");
}
