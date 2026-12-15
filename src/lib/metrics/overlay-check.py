"""Check one file in a worker overlay built by mutator's own code.

Run with mutator's venv interpreter:

    python overlay-check.py <group root> <file> <test command or empty>

<file> is relative to the group root; an empty test command runs mutator's
default for the file's language. One worker is built the way mutator builds
its own, under <group root>/target/mutation-workers/run-<id>/worker-0, and the
test command runs there: unmodified (the worker baseline), then with a
canary line appended to the worker copy. The canary parses but throws when the
module loads, so a static step in the test command (a type check, `node
--check`, a linter) passes it and only a test that loads the file fails. The
run directory is removed either way. Prints one JSON object:

    {"baseline": "pass" | "fail", "canary": "fail" | "pass", "tail": "<output tail>",
     "tests": null | {"files": [...], "command": "..."} | {"why": "..."}}

`tests` is what each mutant of the file runs, null when the file cannot be
measured. The test files the canary failed are the ones that reach the file, so
`command` runs them first and the whole suite after: a test file missing from
the list costs time, never a wrong outcome. The command is run once with them
appended beforehand, and the list is used only when that run passes, runs fewer
tests than the whole suite and takes at most half its time; `why` says what left
the mutants on the whole suite alone.

Limits, each erring one known way:
- Java and Rust take a syntax error, since no statement appended after the
  top level runs at load; their compile step reads every file, so such a file
  always reads as seen. Any other language with no CANARIES row exits non-zero,
  so the mutator section fails rather than measuring with the wrong canary.
- A file tests only run as a spawned script that exits before its last
  statement (`process.exit`, `sys.exit` under a `__main__` guard) never reaches
  the canary, so it reads unseen and is listed not measured.
- A formatter whose style differs from the canary line still fails on it, so
  the file reads as seen.

The mutator names imported below are the ones `SCHEDULE_READ_AT` in
src/lib/metrics/mutator.ts lists; a pin bump re-reads them. The language names
CANARIES and SYNTAX_LANGUAGES key on are crapper's (`discover.language_of`, the
values of `discover.EXTENSIONS`), read at crapper's own pin, which
SCHEDULE_READ_AT does not hold; a test compares the two sets on an installed
crapper.
"""

from __future__ import annotations

import json
import os
import re
import shlex
import sys
from pathlib import Path

from mutator.crapper_link import ensure_crapper
from mutator.runner import CommandResult, CommandRunner, display_command, test_plan
from mutator.workers import create_workers, delete_tree, mapped_cwd, new_run_dir

MARKER = "harry-overlay-canary"
# Per language, by the name crapper's language_of gives: a top-level statement
# that parses and throws when the module loads. Each is appended to the file
# with its trailing newlines stripped, its leading blank lines the ones the
# language's default formatter wants: two for Python (PEP 8 E305 after a
# top-level def or class), one elsewhere.
CANARIES = {
    "typescript": f'\n\nthrow new Error("{MARKER}");\n',
    "python": f'\n\n\nraise RuntimeError("{MARKER}")\n',
    "clojure": f'\n\n(throw (ex-info "{MARKER}" {{}}))\n',
    "go": f'\n\nfunc init() {{ panic("{MARKER}") }}\n',
}
# Unbalanced closers, which no language mutator handles parses at the top level.
SYNTAX_CANARY = "\n\n)]}\n"
# The languages whose canary is SYNTAX_CANARY: none of their statements runs
# at load from after the file's top level.
SYNTAX_LANGUAGES = {"java", "rust"}
TAIL_LINES = 20
ANSI = re.compile(r"\x1b\[[0-9;]*[A-Za-z]")
FAILING_FILE = (
    # node --test: the spec reporter, then tap
    re.compile(r"^\s*test at (.+?):\d+:\d+$", re.MULTILINE),
    re.compile(r"^\s*location: '(.+?):\d+:\d+'$", re.MULTILINE),
    # vitest, with |name| when the project has one
    re.compile(r"^ FAIL  (?:\|[^|\n]+\| )?(.+?)(?: > .*| \[ .*)$", re.MULTILINE),
    # pytest
    re.compile(r"^(?:FAILED|ERROR) (.+?)(?:::.*| - .*|)$", re.MULTILINE),
)
# A command may chain runners, so every total counts.
TOTALS = (
    # node --test: the spec reporter, then tap
    re.compile(r"^(?:ℹ|#) tests (\d+)$", re.MULTILINE),
    # vitest
    re.compile(r"^ +Tests  .*\((\d+)\)$", re.MULTILINE),
)
# pytest's summary line, "6 passed, 1 skipped in 0.12s", bare or framed in "=".
PYTEST_SUMMARY = re.compile(r"^(?:=+ )?(\d+ [a-z].*) in [\d.]+s(?: \(.*\))?(?: =+)?$", re.MULTILINE)
PYTEST_COUNT = re.compile(r"(\d+) (?:passed|failed|skipped|xfailed|xpassed|errors?)\b")


def tail(output: str) -> str:
    return "\n".join(output.splitlines()[-TAIL_LINES:])


def canary_for(relative: str, language: str) -> bytes:
    if language in CANARIES:
        return CANARIES[language].encode("utf-8")
    if language in SYNTAX_LANGUAGES:
        return SYNTAX_CANARY.encode("utf-8")
    raise SystemExit(
        f"overlay check: no canary for {relative}'s language {language}; "
        "add a CANARIES row or a SYNTAX_LANGUAGES entry for it"
    )


def failing_test_files(output: str, where: Path, root: Path) -> list[str]:
    """A runner that resolves the worker's symlinks names the file under `root`."""

    text = ANSI.sub("", output)
    found = set()
    for pattern in FAILING_FILE:
        for name in pattern.findall(text):
            for base in (where, root):
                relative = os.path.relpath(where / name, base)
                if not relative.startswith(("..", "-")) and (where / relative).is_file():
                    found.add(relative)
    return sorted(found)


def tests_run(output: str) -> int | None:
    text = ANSI.sub("", output)
    totals = [n for pattern in TOTALS for n in pattern.findall(text)]
    totals += [n for line in PYTEST_SUMMARY.findall(text) for n in PYTEST_COUNT.findall(line)]
    return sum(map(int, totals)) if totals else None


def count(files: list[str]) -> str:
    return f"{len(files)} covering test file{'' if len(files) == 1 else 's'}"


def mutant_tests(
    runner: CommandRunner, command: str, where: Path, files: list[str], baseline: CommandResult
) -> dict[str, object]:
    if not files:
        return {"why": "the failing run named no test file"}
    covering = f"({command} {' '.join(shlex.quote(f) for f in files)})"
    trial = runner.run(covering, where, None)
    if trial.code != 0:
        return {
            "why": f"the test command fails with its {count(files)} appended:\n{tail(trial.output)}"
        }
    ran, whole = tests_run(trial.output), tests_run(baseline.output)
    if ran is None or whole is None:
        return {"why": "the test command's output gives no test count"}
    if not 0 < ran < whole:
        return {
            "why": f"the test command ran {ran} tests with its {count(files)} appended, "
            f"against {whole} for the whole suite"
        }
    if trial.seconds * 2 > baseline.seconds:
        return {
            "why": f"its {count(files)} take{'s' if len(files) == 1 else ''} more than half the "
            f"whole suite's time ({trial.seconds:.1f} s against {baseline.seconds:.1f} s)"
        }
    return {"files": files, "command": f"{covering} && ({command})"}


def check(root: Path, relative: str, override: str | None) -> dict[str, object]:
    source = root / relative
    language = ensure_crapper().discover.language_of(source)
    if language is None:
        raise SystemExit(f"overlay check: {relative} is in no language mutator handles")
    canary_line = canary_for(relative, language)
    command, cwd = test_plan(root, source, language, override)
    original = source.read_bytes()
    runner = CommandRunner()
    base = new_run_dir(root)
    try:
        worker = create_workers(base, root, relative, original, 1)[0]
        where = mapped_cwd(worker, root, cwd)
        baseline = runner.run(command, where, None)
        if baseline.code != 0:
            return {
                "baseline": "fail",
                "canary": "fail",
                "tail": tail(baseline.output),
                "tests": None,
            }
        (worker / relative).write_bytes(original.rstrip(b"\r\n") + canary_line)
        canary = runner.run(command, where, None)
        if canary.code == 0:
            return {"baseline": "pass", "canary": "pass", "tail": tail(canary.output), "tests": None}
        (worker / relative).write_bytes(original)
        files = failing_test_files(canary.output, where, root)
        tests = mutant_tests(runner, display_command(command), where, files, baseline)
        return {"baseline": "pass", "canary": "fail", "tail": tail(canary.output), "tests": tests}
    finally:
        delete_tree(base)


def main(argv: list[str]) -> None:
    if len(argv) != 3:
        raise SystemExit("usage: overlay-check.py <group root> <file> <test command or empty>")
    root, relative, override = argv
    print(json.dumps(check(Path(root).resolve(), relative, override or None)))


if __name__ == "__main__":
    main(sys.argv[1:])
