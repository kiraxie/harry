import { mkdtempSync, realpathSync, rmSync } from "node:fs";
import os from "node:os";
import path from "node:path";

/**
 * Where a test that reaches harry's installer or tools module runs: HOME, the
 * CLAUDE_CONFIG_DIR value (undefined unsets it) and the cwd. All three are set, so a broken
 * root rule — a mutant in mutator's run included — writes into the test's temp dir, never
 * the user's ~/.claude or this checkout. This module imports nothing from scripts/ or src/:
 * in mutator's worker only the entry test file resolves to the mutated copy.
 */
export interface Isolation {
  home: string;
  config: string | undefined;
  cwd: string;
}

/** Sets the isolation on this process; the returned function restores what was there. */
export function isolate({ home, config, cwd }: Isolation): () => void {
  const saved = { HOME: process.env.HOME, CLAUDE_CONFIG_DIR: process.env.CLAUDE_CONFIG_DIR };
  const savedCwd = process.cwd();
  process.env.HOME = home;
  if (config === undefined) delete process.env.CLAUDE_CONFIG_DIR;
  else process.env.CLAUDE_CONFIG_DIR = config;
  process.chdir(cwd);
  return () => {
    process.chdir(savedCwd);
    for (const [key, value] of Object.entries(saved)) {
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    }
  };
}

/** The env and cwd for spawning a child under the isolation. */
export function isolatedSpawn({ home, config, cwd }: Isolation): {
  env: NodeJS.ProcessEnv;
  cwd: string;
} {
  const env: NodeJS.ProcessEnv = { ...process.env, HOME: home };
  if (config === undefined) delete env.CLAUDE_CONFIG_DIR;
  else env.CLAUDE_CONFIG_DIR = config;
  return { env, cwd };
}

/**
 * Loads a script whose CLI is guarded by import.meta.main isolated in one fresh temp dir,
 * so a guard that wrongly fires on import writes there. `load` is the test's own
 * `() => import("…")`: the specifier must resolve from the test file, which in mutator's
 * worker overlay is the worker's copy.
 */
export async function loadScript<T>(load: () => Promise<T>): Promise<T> {
  const dir = realpathSync(mkdtempSync(path.join(os.tmpdir(), "harry-load-script-")));
  const restore = isolate({ home: dir, config: path.join(dir, ".claude"), cwd: dir });
  try {
    return await load();
  } finally {
    restore();
    rmSync(dir, { recursive: true, force: true });
  }
}
