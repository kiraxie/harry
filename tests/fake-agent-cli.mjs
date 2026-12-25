#!/usr/bin/env node
/**
 * Fake `agy` and `claude` CLIs: both print their answer on stdout. Installed by a
 * test as a shell shim first on PATH that passes the CLI's name as the first
 * argument. Behaviour is driven by env, `<NAME>` being AGY or CLAUDE:
 *   FAKE_AGENT_RECORD_DIR  where to write `<name>.argv.json` and `<name>.stdin.txt`
 *   FAKE_<NAME>_EXIT       exit code (default 0)
 *   FAKE_<NAME>_STDOUT     the answer (default `answer from <name>`)
 *   FAKE_<NAME>_STDERR     text written to stderr
 *   FAKE_<NAME>_WRITE      paths, one per line, it tries to write; the ones it could
 *                          go to `<name>.wrote.json`
 *   FAKE_<NAME>_LOGIN      `in` (default) | `out` — `models` and `auth status`
 */

import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";

const [name, ...argv] = process.argv.slice(2);
const setting = (key) => process.env[`FAKE_${name.toUpperCase()}_${key}`];

if (argv[0] === "--version") {
  process.stdout.write(name === "agy" ? "1.5.16\n" : "2.1.357 (Claude Code)\n");
  process.exit(0);
}
if (argv[0] === "models" || (argv[0] === "auth" && argv[1] === "status")) {
  process.exit((setting("LOGIN") ?? "in") === "in" ? 0 : 1);
}

const stdin = readFileSync(0, "utf8");
const recordDir = process.env.FAKE_AGENT_RECORD_DIR;
if (recordDir) {
  mkdirSync(recordDir, { recursive: true });
  writeFileSync(path.join(recordDir, `${name}.argv.json`), JSON.stringify(argv));
  writeFileSync(path.join(recordDir, `${name}.stdin.txt`), stdin);
  const wrote = (setting("WRITE") ?? "")
    .split("\n")
    .filter(Boolean)
    .filter((file) => {
      try {
        writeFileSync(file, "x");
        return true;
      } catch {
        return false;
      }
    });
  writeFileSync(path.join(recordDir, `${name}.wrote.json`), JSON.stringify(wrote));
}
if (setting("STDERR")) process.stderr.write(setting("STDERR"));
process.stdout.write(setting("STDOUT") ?? `answer from ${name}\n`);
process.exitCode = Number(setting("EXIT") ?? "0");
