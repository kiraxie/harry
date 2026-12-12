import os from "node:os";

/**
 * Where a test runs: HOME, the CLAUDE_CONFIG_DIR value (undefined unsets it) and the cwd.
 * This module imports nothing from scripts/ or src/: in mutator's worker only the entry test
 * file resolves to the mutated copy.
 */
export interface Isolation {
  home: string;
  config: string | undefined;
  cwd: string;
}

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

export function isolatedSpawn({ home, config, cwd }: Isolation): {
  env: NodeJS.ProcessEnv;
  cwd: string;
} {
  const env: NodeJS.ProcessEnv = { ...process.env, HOME: home };
  if (config === undefined) delete env.CLAUDE_CONFIG_DIR;
  else env.CLAUDE_CONFIG_DIR = config;
  return { env, cwd };
}

const OUTER = "HARRY_TEST_OUTER_LOCATION";

export function keepOuter(): void {
  const outer: Isolation = {
    home: os.homedir(),
    config: process.env.CLAUDE_CONFIG_DIR,
    cwd: process.cwd(),
  };
  process.env[OUTER] = JSON.stringify(outer);
}

export function outerLocation(): Isolation {
  const outer = process.env[OUTER];
  if (outer === undefined) throw new Error(`${OUTER} is not set: run the tests with \`pnpm test\``);
  return JSON.parse(outer);
}
