"""Check one file in a worker overlay built by mutator's own code.

Run with mutator's venv interpreter:

    python overlay-check.py <root> <file> <test command or empty> <group dir> <map or empty>
    python overlay-check.py default <root> <file> <group dir>

<root> is the git toplevel, as metrics hands mutator's --root, and <file> is
relative to it; <group dir> is the group's dir relative to <root>, empty for
the toplevel. A given test command is the string mutator is handed, run from
the worker's root as mutator runs it, so a package group's command enters its
dir itself; the group dir only says where the test file names it prints are
relative to. An empty test command runs mutator's default for the file's
language, and only the toplevel group may leave it empty. One worker is built
the way mutator builds its own, under <root>/target/mutation-workers/run-<id>/worker-0,
and the test command runs there: unmodified (the worker baseline), then with a
canary line appended to the worker copy. The canary parses but throws when the
module loads, so a static step in the test command (a type check, `node
--check`, a linter) passes it and only a test that loads the file fails. The
run directory is removed either way. Prints one JSON object:

    {"baseline": "pass" | "fail", "canary": "fail" | "pass", "tail": "<output tail>",
     "tests": null | {"files": [...], "command": "...", "note"?: "..."} | {"why": "...", "note"?: "..."}}

`default` runs no test: it prints {"command": "..."}, mutator's default test
command for <file> with <group dir> as its root, so a package's default is
never one found above it, and exits non-zero when that command would run
anywhere but <group dir>.

`tests` is what each mutant of the file runs, null when the file cannot be
measured. The test files the canary failed are the ones that reach the file, so
`command` runs them first and the whole suite after: a test file missing from
the list costs time, never a wrong outcome. The command is run once with them
appended beforehand, and the list is used only when that run passes, runs fewer
tests than the whole suite and takes at most half its time; `why` says what left
the mutants on the whole suite alone.

With `map`, when the canary failed more than one test file and the whole suite
prints a test count, each of them runs once more on its own under
NODE_V8_COVERAGE, which reaches every child process it starts, and the list
keeps only those that ran a function of the file: a test file that only loads
it, through an entry point that imports every module, kills none of its
mutants. When none ran one, or a run fails, prints no test count or runs no
fewer tests than the whole suite, the canary's list stays and `note` says why;
the last three stop the runs there.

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
import tempfile
from pathlib import Path
from urllib.parse import urlparse
from urllib.request import url2pathname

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


def ran_a_function(coverage: Path, sources: set[Path]) -> bool:
    """V8 lists a script's top level first; a function at offset 0 comes after it."""

    for report in coverage.glob("*.json"):
        for script in json.loads(report.read_text(encoding="utf-8")).get("result", []):
            url = script["url"]
            if not url.startswith("file://"):
                continue
            if Path(url2pathname(urlparse(url).path)).resolve() not in sources:
                continue
            if any(f["ranges"][0]["count"] > 0 for f in script["functions"][1:]):
                return True
    return False


def mapped_files(
    runner: CommandRunner, command: str, where: Path, files: list[str], sources: set[Path], whole: int
) -> tuple[list[str], str | None]:
    reached = []
    for test_file in files:
        with tempfile.TemporaryDirectory(prefix="harry-v8-") as coverage:
            run = runner.run(
                f"(export NODE_V8_COVERAGE={shlex.quote(coverage)}; {command} {shlex.quote(test_file)})",
                where,
                None,
            )
            if run.code != 0:
                return files, f"the per-test coverage run of {test_file} exited {run.code}"
            ran = tests_run(run.output)
            if ran is None:
                return files, f"the per-test coverage run of {test_file} printed no test count"
            if ran >= whole:
                return files, (
                    f"the per-test coverage run of {test_file} ran {ran} tests, "
                    f"against {whole} for the whole suite"
                )
            if ran_a_function(Path(coverage), sources):
                reached.append(test_file)
    if not reached:
        return files, "no covering test file ran a function of it"
    return reached, None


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


def check(
    root: Path, relative: str, override: str | None, group: str, per_test: bool
) -> dict[str, object]:
    source = root / relative
    language = ensure_crapper().discover.language_of(source)
    if language is None:
        raise SystemExit(f"overlay check: {relative} is in no language mutator handles")
    if group and not override:
        raise SystemExit(f"overlay check: package group {group} was handed no test command")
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
        files = failing_test_files(canary.output, where / group, root / group)
        note = None
        whole = tests_run(baseline.output)
        if per_test and len(files) > 1 and whole is not None:
            sources = {(worker / relative).resolve()}
            files, note = mapped_files(
                runner, display_command(command), where, files, sources, whole
            )
        tests = mutant_tests(runner, display_command(command), where, files, baseline)
        if note is not None:
            tests["note"] = note
        return {"baseline": "pass", "canary": "fail", "tail": tail(canary.output), "tests": tests}
    finally:
        delete_tree(base)


def default_command(root: Path, relative: str, group: str) -> dict[str, object]:
    source = root / relative
    language = ensure_crapper().discover.language_of(source)
    if language is None:
        raise SystemExit(f"overlay check: {relative} is in no language mutator handles")
    command, cwd = test_plan(root / group, source, language, None)
    if cwd != (root / group).resolve():
        raise SystemExit(f"overlay check: {relative}'s default test command runs in {cwd}, not {group}")
    return {"command": display_command(command)}


def main(argv: list[str]) -> None:
    if argv[:1] == ["default"] and len(argv) == 4:
        _, root, relative, group = argv
        print(json.dumps(default_command(Path(root).resolve(), relative, group)))
        return
    if len(argv) != 5:
        raise SystemExit(
            "usage: overlay-check.py <root> <file> <test command or empty> <group dir> <map or empty>\n"
            "       overlay-check.py default <root> <file> <group dir>"
        )
    root, relative, override, group, per_test = argv
    print(json.dumps(check(Path(root).resolve(), relative, override or None, group, per_test == "map")))


if __name__ == "__main__":
    main(sys.argv[1:])
