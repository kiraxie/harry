#!/usr/bin/env node

import process from "node:process";
import { runAsk } from "./commands/ask.ts";
import { runItemRows } from "./commands/item-rows.ts";
import { runMetrics } from "./commands/metrics.ts";
import { runReview } from "./commands/review.ts";
import { QUERY_TIMEOUT_MS, runSetup } from "./commands/setup.ts";
import { runStore } from "./commands/store.ts";
import { toSlots } from "./lib/agent-slots.ts";
import { AGENT_NAMES, REASONING_EFFORTS } from "./lib/agents.ts";
import {
  assertKnownFlags,
  extractTask,
  flagEnum,
  flagPositiveInt,
  flagRequiredString,
  flagSetting,
  parseArgs,
} from "./lib/args.ts";

// Every binary is resolved on a POSIX PATH and spawned without a shell; on
// Windows that fails in confusing ways, so refuse up front instead.
if (process.platform === "win32") {
  console.error("harry's companion supports macOS and Linux only; Windows is not supported.");
  process.exit(1);
}

function printUsage(): void {
  console.log(
    [
      "Usage:",
      "  companion setup [--json] [agent flags]",
      "  companion review [--base <ref>] [--reasoning <low|medium|high|xhigh>]",
      "                   [--context <text|@file|@->] [--spec <text|@file|@->]",
      "                   [--architecture | --rereview <text|@file|@-> | --fix-check <text|@file|@->]",
      "                   [agent flags] [focus...]",
      '  companion ask "<prompt>" [--reasoning <low|medium|high|xhigh>] [--context <text|@file|@->] [--isolated]',
      "                [--only <second|third>] [agent flags]",
      "  agent flags: [--second <codex|gemini|claude>] [--second-model <name>]",
      "               [--third <codex|gemini|claude|none>] [--third-model <name>]",
      "  companion metrics --base <ref> --out <file> [--only <dir>]",
      "                    [--test-command <cmd>] [--coverage-command <cmd>]",
      "                    [--max-workers <n>] [--max-mutants <n>]",
      "  companion metrics --base <ref> --plan [--only <dir>]",
      "                    [--test-command <cmd>] [--coverage-command <cmd>]",
      "                    [--max-workers <n>] [--max-mutants <n>]",
      "  companion metrics --audit --out <dir> [--run-tests]",
      "  companion store [targetDir]",
      "  companion item-rows [targetDir]",
      "",
      "Commands:",
      "  setup       Check that the second and third agents can run",
      "  review      Review the branch or working tree (read-only)",
      "  ask         Ask a single prompt (read-only) and print the answer",
      "  metrics     Run the installed crapper, dryer and mutator; write a facts file",
      "  store       Print the main checkout's .local path, its index and its item files",
      "  item-rows   Print the current item-store shape, the items to migrate and their membership and nested-milestone rows",
      "",
      "agents:",
      "  The second agent (default codex) runs; when it is missing, fails, prints nothing or",
      "  passes 30 minutes, the third (default gemini) does. The same agent twice is tried once.",
      "  A model left empty is the CLI's own setting, or sonnet for claude.",
      "  --only runs one of the two with no fallback, as a debate voice.",
      "",
      "metrics with --base (a unit's changed files):",
      "  A JavaScript or TypeScript file is measured from the dir of the nearest package.json",
      "  at or above it with a `test` script: coverage and mutator run there, and --only names",
      "  it. When none has one, it is the nearest package.json, and without --test-command its",
      "  files are listed as not measured.",
      "  mutator runs only the mutation sites on lines <base>...HEAD added or modified.",
      "  Each file is first checked in a worker mutator builds: a file whose tests fail",
      "  there without a mutant, or that no test sees there, is listed as not measured",
      "  and never handed to mutator. The test files that fail once the file is broken are",
      "  the ones that load it. In a Node group with no --coverage-command, each of them runs",
      "  once more alone under NODE_V8_COVERAGE, and those that ran none of the file's functions",
      "  are dropped, unless none ran one or a run fails, prints no test count or runs no fewer",
      "  tests than the whole suite, which stops the runs. The rest cover it: when the command",
      "  with them appended passes, runs fewer tests than the whole suite and takes at most",
      "  half its time, each mutant runs them first and the whole suite only when they leave",
      "  it alive. Otherwise its mutants run the whole suite; the facts file says which, per",
      "  file. Failing files and test counts are read from node --test, vitest and pytest",
      "  output.",
      "  A test that imports a file by its package name (`@scope/pkg`), not a relative path,",
      "  loads the checkout's copy and never sees its mutants: a file only such tests reach is",
      "  listed as not measured, and a mutant only they would kill can read as a survivor.",
      "  --plan                  Print per group and file the sites on changed lines,",
      "                          mutator's workers and rounds for them (honouring",
      "                          --max-workers) and the check's runs, the cores and the load",
      "                          averages, then an Estimate: line of coverage runs, baselines",
      "                          (one per file) and test-command rounds (a check run counts",
      "                          as one round), assuming every checked file passes the check;",
      "                          in a Node group with no --coverage-command the check also",
      "                          runs each test file the broken file fails once alone, and",
      "                          Estimate: does not count those runs;",
      "                          with --max-mutants, for the sites the cap selects;",
      "                          run no test, write nothing",
      "  --only <dir>            Only the groups at this repo-relative dir ('.' is the root)",
      "  --test-command <cmd>    The shell command mutator runs for its baseline, in the group",
      "                          dir, and for every mutant, in that dir of a linked copy of the repo;",
      "                          test file paths are appended to it to run those files alone",
      "  --coverage-command <cmd> Replaces the coverage run: a shell command run in the group",
      "                          dir that leaves lcov.info under target/coverage/ or coverage/",
      "                          (both command flags need a single group dir; use --only)",
      "  --max-workers <n>       Passed to mutator: mutants of one file run at once",
      "  --max-mutants <n>       Run the first n changed-line sites by file, then line,",
      "                          finishing the last line; a file the check rejects takes",
      "                          none of n, and the files after the cap go unchecked, their",
      "                          sites listed as not selected; a file with no test command is",
      "                          listed as not measured wherever it falls",
      "",
      "metrics facts file:",
      "  With --base, a `Tools:` line under the `Base:` line gives dryer, crapper and",
      "  mutator one state each: `not installed`, `skipped` (no changed source file),",
      "  `failed`, or `ran`, then in parentheses what it left out, when anything:",
      "    dryer    nothing to count",
      "    crapper  groups: `groups failed`, `coverage failed`, `no coverage`",
      "    mutator  groups: `coverage failed`, `no coverage`; files: `files failed`,",
      "             `files not measured`",
      "  Its last line is `Exit: <code>`: 0 for a run that ended with the checkout as it",
      "  was, non-zero for one that left paths, listed above it under `## Checkout`.",
      "  A run that is interrupted or stops on an error writes no facts file.",
    ].join("\n"),
  );
}

async function main(): Promise<void> {
  const { command, args, flags } = parseArgs(process.argv.slice(2));

  // `--help` after a command (e.g. `companion review --help`) must print usage,
  // not launch a real run. Handle it before dispatch, for every command.
  if (flags.help === true) {
    printUsage();
    return;
  }

  // Reject typo'd / unknown flags before dispatch so they never silently change
  // behavior (an unrecognized flag used to be swallowed).
  assertKnownFlags(command, flags);

  const slots = toSlots({
    second: flagEnum(flags, "second", AGENT_NAMES),
    secondModel: flagSetting(flags, "second-model"),
    third: flagEnum(flags, "third", [...AGENT_NAMES, "none"]),
    thirdModel: flagSetting(flags, "third-model"),
  });

  switch (command) {
    case "setup": {
      await runSetup({
        slots,
        json: flags.json === true,
        timeoutMs: QUERY_TIMEOUT_MS,
      });
      break;
    }

    case "review": {
      await runReview(process.cwd(), {
        slots,
        base: flagRequiredString(flags, "base"),
        reasoning: flagEnum(flags, "reasoning", REASONING_EFFORTS),
        context: flagRequiredString(flags, "context"),
        spec: flagRequiredString(flags, "spec"),
        architecture: flags.architecture === true,
        rereview: flagRequiredString(flags, "rereview"),
        fixCheck: flagRequiredString(flags, "fix-check"),
        focusText: args.join(" "),
      });
      break;
    }

    case "ask": {
      await runAsk(process.cwd(), {
        prompt: extractTask(args, flags),
        slots,
        only: flagEnum(flags, "only", ["second", "third"]),
        reasoning: flagEnum(flags, "reasoning", REASONING_EFFORTS),
        context: flagRequiredString(flags, "context"),
        isolated: flags.isolated === true,
      });
      break;
    }

    case "metrics": {
      await runMetrics(process.cwd(), {
        base: flagRequiredString(flags, "base"),
        out: flagRequiredString(flags, "out"),
        audit: flags.audit === true,
        runTests: flags["run-tests"] === true,
        plan: flags.plan === true,
        only: flagRequiredString(flags, "only"),
        testCommand: flagRequiredString(flags, "test-command"),
        coverageCommand: flagRequiredString(flags, "coverage-command"),
        maxWorkers: flagPositiveInt(flags, "max-workers"),
        maxMutants: flagPositiveInt(flags, "max-mutants"),
      });
      break;
    }

    case "store": {
      runStore(args[0] ?? process.cwd());
      break;
    }

    case "item-rows": {
      runItemRows(args[0] ?? process.cwd());
      break;
    }

    case "help":
    case "--help":
    case "-h":
      printUsage();
      break;

    default:
      console.error(`Unknown command: ${command}`);
      printUsage();
      process.exit(1);
  }
}

main().catch((err: Error) => {
  console.error(`\nFatal error: ${err.message}`);
  if (process.env.DEBUG) console.error(err.stack);
  process.exit(1);
});
