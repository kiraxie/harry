/**
 * `install.mjs --tools`: clone crapper, dryer and mutator at harry's pins into
 * the tools dir. Runs against local bare repos in temp dirs, never GitHub.
 */

import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import {
  chmodSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  realpathSync,
  rmSync,
  statSync,
  writeFileSync,
} from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";

import { PINNED_TOOLS, type PinnedTool, syncTools, toolReadiness } from "../scripts/lib/tools.mjs";
import { SCORER_READ_AT } from "../src/lib/metrics/crapper.ts";
import { SCHEDULE_READ_AT } from "../src/lib/metrics/mutator.ts";
import { findTool, isMissing, TOOL_NAMES, type ToolName } from "../src/lib/metrics/tools.ts";
import { isolate, isolatedSpawn } from "./isolate.ts";
import { fixtureGit as git, mirrorEnv } from "./tool-mirror.ts";

const INSTALL = path.resolve(import.meta.dirname, "../scripts/install.mjs");

const cleanup: string[] = [];
test.after(() => {
  for (const d of cleanup) rmSync(d, { recursive: true, force: true });
});

function tempDir(prefix: string): string {
  const d = realpathSync(mkdtempSync(path.join(os.tmpdir(), prefix)));
  cleanup.push(d);
  return d;
}

interface Source {
  name: string;
  url: string;
  pin: string;
  later: string;
}

/** Builds a venv whose --help passes, holding the dist-info of the project named in the clone's `.dist`. */
const BUILDS_VENV = `#!/bin/sh
dir="$(dirname "$0")"
site="$dir/.venv/lib/python3.13/site-packages"
mkdir -p "$dir/.venv/bin" "$site/$(cat "$dir/.dist")-1.0.dist-info"
touch "$dir/.venv/bin/python" && chmod 755 "$dir/.venv/bin/python"
`;

/** As the real launchers do: builds the venv only when its python is missing, and needs the install to have finished. */
const NEEDS_INSTALLED_VENV = `#!/bin/sh
dir="$(dirname "$0")"
venv="$dir/.venv"
if [ ! -e "$venv/bin/python" ]; then
  mkdir -p "$venv/bin" "$venv/lib/python3.13/site-packages/$(cat "$dir/.dist")-1.0.dist-info"
  touch "$venv/bin/python" "$venv/installed" && chmod 755 "$venv/bin/python"
fi
[ -e "$venv/installed" ] || { echo "No module named tool" >&2; exit 1; }
`;

/** Half-builds its venv on every run, then fails, as an old pip refusing the install does. */
const ALWAYS_FAILS = `#!/bin/sh
mkdir -p "$(dirname "$0")/.venv/bin" && touch "$(dirname "$0")/.venv/bin/python"
echo "pip refused the install" >&2
exit 1
`;

/** Fails before it builds any venv, as a machine with no python3 does. */
const FAILS_WITHOUT_VENV = '#!/bin/sh\necho "python3: command not found" >&2\nexit 1\n';

/** Half-builds its venv and fails; from its second run on it also leaves its clone unwritable. */
const UNWRITABLE_ON_RETRY = `#!/bin/sh
dir="$(dirname "$0")"
mkdir -p "$dir/.venv/bin" && touch "$dir/.venv/bin/python"
if [ -e "$dir/.git/ran-once" ]; then chmod 555 "$dir"; else touch "$dir/.git/ran-once"; fi
echo "pip refused the install" >&2
exit 1
`;

/** A bare repo whose first commit is the pin and whose second is newer; its launcher builds .venv. */
function source(name: string, launcherBody = BUILDS_VENV, installs = name): Source {
  const work = tempDir(`harry-tool-${name}-`);
  git(work, ["init", "-q", "-b", "main"]);
  writeFileSync(path.join(work, ".gitignore"), ".venv/\n");
  writeFileSync(path.join(work, ".dist"), `${installs}\n`);
  const launcher = path.join(work, name);
  writeFileSync(launcher, launcherBody);
  chmodSync(launcher, 0o755);
  git(work, ["add", "-A"]);
  git(work, ["commit", "-q", "-m", "pin"]);
  const pin = git(work, ["rev-parse", "HEAD"]);
  writeFileSync(path.join(work, "NEWS"), "newer\n");
  git(work, ["add", "-A"]);
  git(work, ["commit", "-q", "-m", "later"]);
  const later = git(work, ["rev-parse", "HEAD"]);
  const bare = `${tempDir(`harry-tool-${name}-bare-`)}/repo.git`;
  git(work, ["clone", "-q", "--bare", work, bare]);
  return { name, url: bare, pin, later };
}

function sources(launcherBody = BUILDS_VENV): Source[] {
  return ["crapper", "dryer", "mutator"].map((name) => source(name, launcherBody));
}

const asTools = (s: Source[]): PinnedTool[] =>
  s.map(({ name, url, pin }) => ({ name, dist: name, url, commit: pin, requires: [] }));

/** Runs `fn` isolated in a fresh temp HOME; returns the tools dir sync writes to there. */
function inHome<T>(fn: (dir: string) => T, home = tempDir("harry-tools-home-"), cwd = home): T {
  const restore = isolate({ home, config: path.join(home, ".claude"), cwd });
  try {
    return fn(path.join(home, ".claude", "harry", "tools"));
  } finally {
    restore();
  }
}

function installEnv(home: string, extra: NodeJS.ProcessEnv = {}) {
  const iso = isolatedSpawn({ home, config: path.join(home, ".claude"), cwd: home });
  return { encoding: "utf8" as const, env: { ...iso.env, ...extra }, cwd: iso.cwd };
}

test("a fresh sync leaves each tool at its pin, already run once", () => {
  const src = sources();

  const [dir, results] = inHome((d) => [d, syncTools({ tools: asTools(src) })] as const);

  for (const s of src) {
    const clone = path.join(dir, s.name);
    assert.equal(git(clone, ["rev-parse", "HEAD"]), s.pin);
    assert.ok(existsSync(path.join(clone, ".venv")), `${s.name} was not run once`);
  }
  assert.deepEqual(
    results.map((r) => [r.name, r.outcome]),
    src.map((s) => [s.name, "cloned"]),
  );
});

test("an existing clean clone moves to the pin", () => {
  const src = sources();
  const home = tempDir("harry-tools-home-");
  const dir = path.join(home, ".claude", "harry", "tools");
  mkdirSync(dir, { recursive: true });
  for (const s of src) git(dir, ["clone", "-q", s.url, s.name]);
  assert.equal(git(path.join(dir, "dryer"), ["rev-parse", "HEAD"]), src[1].later);

  const results = inHome(() => syncTools({ tools: asTools(src) }), home);

  for (const s of src) assert.equal(git(path.join(dir, s.name), ["rev-parse", "HEAD"]), s.pin);
  assert.deepEqual(
    results.map((r) => r.outcome),
    ["moved", "moved", "moved"],
  );
});

test("a clone with local changes is left as it is and reported", () => {
  const src = [source("crapper"), source("dryer"), source("mutator", ALWAYS_FAILS)];
  const home = tempDir("harry-tools-home-");
  const dir = path.join(home, ".claude", "harry", "tools");
  mkdirSync(dir, { recursive: true });
  for (const s of src) git(dir, ["clone", "-q", s.url, s.name]);
  const edited = path.join(dir, "mutator", "NEWS");
  writeFileSync(edited, "my local patch\n");
  const kept = path.join(dir, "mutator", ".venv", "mine");
  mkdirSync(path.dirname(kept));
  writeFileSync(kept, "mine\n");

  const results = inHome(() => syncTools({ tools: asTools(src) }), home);

  const mutator = results.find((r) => r.name === "mutator");
  assert.equal(mutator?.outcome, "local changes");
  assert.equal(git(path.join(dir, "mutator"), ["rev-parse", "HEAD"]), src[2].later);
  assert.equal(readFileSync(edited, "utf8"), "my local patch\n");
  assert.equal(readFileSync(kept, "utf8"), "mine\n");
  assert.equal(git(path.join(dir, "crapper"), ["rev-parse", "HEAD"]), src[0].pin);
});

test("a clone at its pin whose venv is missing is run again and rebuilt", () => {
  const src = sources();
  const [dir] = inHome((d) => [d, syncTools({ tools: asTools(src) })] as const);
  rmSync(path.join(dir, "dryer", ".venv"), { recursive: true });

  const results = inHome(
    () => syncTools({ tools: asTools(src) }),
    path.dirname(path.dirname(path.dirname(dir))),
  );

  assert.equal(results.find((r) => r.name === "dryer")?.outcome, "current");
  assert.ok(existsSync(path.join(dir, "dryer", ".venv")));
});

test("a clone at its pin whose venv cannot run the tool is rebuilt in the same sync", () => {
  const src = sources(NEEDS_INSTALLED_VENV);
  const home = tempDir("harry-tools-home-");
  const dir = inHome((d) => {
    syncTools({ tools: asTools(src) });
    return d;
  }, home);
  const venv = path.join(dir, "dryer", ".venv");
  rmSync(path.join(venv, "installed"));
  assert.ok(existsSync(path.join(venv, "bin", "python")), "the broken venv still looks built");

  const results = inHome(() => syncTools({ tools: asTools(src) }), home);

  assert.deepEqual(
    results.map((r) => [r.name, r.outcome]),
    src.map((s) => [s.name, "current"]),
  );
  assert.ok(existsSync(path.join(venv, "installed")), "the venv was not rebuilt");
});

test("a tool that still fails after the retry is left with no venv, and its report says so", () => {
  const src = sources(ALWAYS_FAILS);

  const [dir, results] = inHome((d) => [d, syncTools({ tools: asTools(src) })] as const);

  for (const r of results) {
    assert.equal(r.outcome, "failed", r.name);
    assert.match(r.detail, /pip refused the install/, "the launcher's own error is reported");
    assert.match(r.detail, /\.venv was removed/);
    assert.ok(!existsSync(path.join(dir, r.name, ".venv")), `${r.name} kept its venv`);
  }
});

/** Its venv python records each call, and fails one when the venv holds a `refuse` file. */
const RECORDS_PIP = `#!/bin/sh
dir="$(dirname "$0")"
mkdir -p "$dir/.venv/bin" "$dir/.venv/lib/python3.13/site-packages/$(cat "$dir/.dist")-1.0.dist-info"
[ -e "$dir/.venv/bin/python" ] && exit 0
cat > "$dir/.venv/bin/python" <<'PY'
#!/bin/sh
venv="$(dirname "$0")/.."
echo "$@" >> "$venv/calls"
case " $* " in *" --disable-pip-version-check "*) ;; *) echo "[notice] A new release of pip is available" >&2 ;; esac
[ -e "$venv/refuse" ] && { echo "no matching distribution" >&2; exit 1; }
for arg in "$@"; do
  case "$arg" in *==*) mkdir -p "$venv/lib/python3.13/site-packages/$(echo "\${arg%%==*}" | tr '.-' '__')-\${arg##*==}.dist-info" ;; esac
done
exit 0
PY
chmod 755 "$dir/.venv/bin/python"
`;

const PIP_INSTALLS_NOTHING = RECORDS_PIP.replace("for arg in", "exit 0\nfor arg in");

const PIP_REFUSES = RECORDS_PIP.replace('[ -e "$venv/refuse" ] && ', "");

const requiring = (s: Source[]) =>
  asTools(s).map((t) => ({ ...t, requires: [{ dist: "dep", version: "1.0" }] }));

const atRealPins = (s: Source[]) =>
  asTools(s).map((t) => ({
    ...t,
    requires: PINNED_TOOLS.find((p) => p.name === t.name)?.requires ?? [],
  }));

test("every sync installs a tool's pinned dependencies, into a venv already built too", () => {
  const src = [source("mutator", RECORDS_PIP)];
  const home = tempDir("harry-tools-home-");

  const [dir, outcomes] = inHome((d) => {
    const first = syncTools({ tools: requiring(src) });
    const second = syncTools({ tools: requiring(src) });
    return [d, [first[0].outcome, second[0].outcome]] as const;
  }, home);

  const calls = readFileSync(path.join(dir, "mutator", ".venv", "calls"), "utf8");
  assert.match(calls, /^(-m pip install .*dep==1\.0\n){2}$/);
  assert.deepEqual(outcomes, ["cloned", "current"]);
});

test("a tool whose pip succeeds but leaves a pinned dependency out is reported failed, naming it", () => {
  const src = [source("mutator", PIP_INSTALLS_NOTHING)];

  const [dir, results] = inHome((d) => [d, syncTools({ tools: requiring(src) })] as const);

  assert.equal(results[0].outcome, "failed");
  assert.equal(results[0].detail, `not ready: dep==1.0 at ${path.join(dir, "mutator", ".venv")}`);
});

test("a tool whose pinned dependencies cannot be installed is reported failed and left with no venv", () => {
  const src = [source("mutator", RECORDS_PIP)];
  const home = tempDir("harry-tools-home-");
  const dir = inHome((d) => {
    syncTools({ tools: requiring(src) });
    return d;
  }, home);
  const venv = path.join(dir, "mutator", ".venv");
  writeFileSync(path.join(venv, "refuse"), "");

  const results = inHome(() => syncTools({ tools: requiring(src) }), home);

  assert.equal(results[0].outcome, "failed");
  assert.equal(
    results[0].detail,
    "pinned dependencies not installed: no matching distribution; its .venv was removed",
  );
  assert.ok(!existsSync(venv), "a failed pin install left its venv behind");
});

test("a tool whose first run passes but leaves the venv without its package is rebuilt once, then reported not ready", () => {
  const src = [source("mutator", BUILDS_VENV, "other_pkg")];

  const [dir, results] = inHome((d) => [d, syncTools({ tools: asTools(src) })] as const);

  const venv = path.join(dir, "mutator", ".venv");
  assert.equal(results[0].outcome, "failed");
  assert.equal(
    results[0].detail,
    `first run failed twice: not ready: package at ${venv}; its .venv was removed`,
  );
  assert.ok(!existsSync(venv), "the half-built venv was kept");
});

test("metrics finds installed exactly the tools sync reports usable", () => {
  const cases = [
    {
      name: "a tool whose build fails",
      src: [
        source("crapper", RECORDS_PIP),
        source("dryer", ALWAYS_FAILS),
        source("mutator", BUILDS_VENV, "other_pkg"),
      ],
    },
    {
      name: "a tool whose pins are not installed",
      src: [
        source("crapper", RECORDS_PIP),
        source("dryer", PIP_INSTALLS_NOTHING),
        source("mutator", PIP_REFUSES),
      ],
    },
  ];
  for (const { name, src } of cases) {
    const home = tempDir("harry-tools-home-");
    const atPin = atRealPins(src);
    const atLater = atPin.map((t, i) => ({ ...t, commit: src[i].later }));
    for (const [tools, outcome] of [
      [atPin, "cloned"],
      [atPin, "current"],
      [atLater, "moved"],
    ] as const) {
      const [results, found] = inHome(() => {
        const results = syncTools({ tools });
        return [results, results.map((r) => !isMissing(findTool(r.name as ToolName)))] as const;
      }, home);

      assert.equal(results[0].outcome, outcome, name);
      const usable = results.map((r) => ["cloned", "moved", "current"].includes(r.outcome));
      assert.deepEqual(found, usable, `${name}, ${outcome}: metrics and sync disagree`);
      assert.deepEqual(
        usable,
        [true, false, false],
        `${name}, ${outcome}: the fixture no longer covers both answers`,
      );
    }
  }
});

test("metrics reads a venv off the pins as not installed, though the sync that built it knew no pins", () => {
  const src = [source("crapper")];

  const missing = inHome(() => {
    const results = syncTools({ tools: asTools(src) });
    assert.equal(results[0].outcome, "cloned");
    return findTool("crapper");
  });

  assert.ok(isMissing(missing));
  const venv = "~/.claude/harry/tools/crapper/.venv";
  assert.equal(
    missing.missing,
    `not installed (venv at ${venv} lacks tree-sitter==0.26.1; \`/harry:sync --tools\` installs it, or run \`${venv}/bin/python -m pip install tree-sitter==0.26.1 tree-sitter-language-pack==1.25.2\` by hand when sync leaves the clone as is)`,
  );
});

/** Every pinned tool built, crapper's tree-sitter at another version, dryer's absent. */
function mixedTools(home: string): string {
  const dir = path.join(home, ".claude", "harry", "tools");
  for (const t of PINNED_TOOLS) {
    const clone = path.join(dir, t.name);
    const site = path.join(clone, ".venv/lib/python3.13/site-packages");
    mkdirSync(path.join(clone, ".venv/bin"), { recursive: true });
    for (const exe of [t.name, ".venv/bin/python"])
      writeFileSync(path.join(clone, exe), "#!/bin/sh\n", { mode: 0o755 });
    mkdirSync(path.join(site, `${t.dist}-0.1.0.dist-info`), { recursive: true });
    for (const { dist, version } of t.requires) {
      if (t.name === "dryer" && dist === "tree-sitter") continue;
      const at = t.name === "crapper" && dist === "tree-sitter" ? "0.25.0" : version;
      mkdirSync(path.join(site, `${dist.replaceAll("-", "_")}-${at}.dist-info`));
    }
  }
  return dir;
}

test("metrics reads a tool with a pinned dependency at another version as outdated, naming both versions, and one that lacks it as not installed", () => {
  const home = tempDir("harry-tools-home-");
  mixedTools(home);

  const [crapper, dryer, mutator] = inHome(
    () => [findTool("crapper"), findTool("dryer"), findTool("mutator")],
    home,
  );

  assert.ok(isMissing(crapper) && isMissing(dryer));
  assert.equal(crapper.state, "outdated");
  const venv = "~/.claude/harry/tools/crapper/.venv";
  assert.equal(
    crapper.missing,
    `outdated (tree-sitter 0.25.0 in the venv at ${venv}, needs 0.26.1; \`/harry:sync --tools\` updates it, or run \`${venv}/bin/python -m pip install tree-sitter==0.26.1 tree-sitter-language-pack==1.25.2\` by hand when sync leaves the clone as is)`,
  );
  assert.equal(dryer.state, "missing");
  assert.match(dryer.missing, /^not installed \(venv at .* lacks tree-sitter==0\.26\.1; /);
  assert.ok(!isMissing(mutator));
});

test("install.mjs without --tools prints one line per outdated tool, naming --tools, and changes nothing in the tools dir", () => {
  const home = tempDir("harry-tools-cli-home-");
  const dir = mixedTools(home);
  const tree = () =>
    readdirSync(dir, { recursive: true, encoding: "utf8" })
      .sort()
      .map((f) => [f, statSync(path.join(dir, f)).mtimeMs]);
  const before = tree();

  const plain = spawnSync(process.execPath, [INSTALL], installEnv(home));
  const removed = spawnSync(process.execPath, [INSTALL, "--remove"], installEnv(home));

  assert.equal(plain.status, 0, plain.stderr);
  assert.deepEqual(
    plain.stdout.split("\n").filter((l) => l.startsWith("tool ")),
    [
      "tool crapper: outdated (tree-sitter 0.25.0, needs 0.26.1); /harry:sync --tools updates it, unless its clone has local changes",
    ],
  );
  assert.doesNotMatch(removed.stdout, /outdated/);
  assert.deepEqual(tree(), before);
});

test("a first run that fails before building a venv reports stderr, then the spawn error, then the exit status", () => {
  const cases = [
    { name: "stderr", launcher: FAILS_WITHOUT_VENV, want: () => "python3: command not found" },
    {
      name: "spawn error",
      launcher: "#!/nonexistent/sh\n",
      want: (launcher: string) => `spawnSync ${launcher} ENOENT`,
    },
    { name: "exit status", launcher: "#!/bin/sh\nexit 3\n", want: () => "exit 3" },
  ];
  for (const c of cases) {
    const src = [source("crapper", c.launcher)];

    const [dir, results] = inHome((d) => [d, syncTools({ tools: asTools(src) })] as const);

    assert.equal(results[0].outcome, "failed", c.name);
    const launcher = path.join(dir, "crapper", "crapper");
    assert.equal(results[0].detail, `first run failed: ${c.want(launcher)}`, c.name);
  }
});

test("a venv left by the failed retry that cannot be removed is not reported as removed", () => {
  const src = [source("crapper", UNWRITABLE_ON_RETRY)];
  const home = tempDir("harry-tools-home-");
  const clone = path.join(home, ".claude", "harry", "tools", "crapper");

  let results: ReturnType<typeof syncTools>;
  try {
    results = inHome(() => syncTools({ tools: asTools(src) }), home);
  } finally {
    chmodSync(clone, 0o755);
  }

  assert.equal(results[0].outcome, "failed");
  assert.match(results[0].detail, /pip refused the install/);
  assert.match(results[0].detail, /could not remove/);
  assert.doesNotMatch(results[0].detail, /was removed/);
});

test("a broken venv that cannot be removed is reported, and the other tools still sync", () => {
  const src = sources(NEEDS_INSTALLED_VENV);
  const home = tempDir("harry-tools-home-");
  const dir = inHome((d) => {
    syncTools({ tools: asTools(src) });
    return d;
  }, home);
  const clone = path.join(dir, "crapper");
  rmSync(path.join(clone, ".venv", "installed"));
  chmodSync(clone, 0o555);

  let results: ReturnType<typeof syncTools>;
  try {
    results = inHome(() => syncTools({ tools: asTools(src) }), home);
  } finally {
    chmodSync(clone, 0o755);
  }

  assert.deepEqual(
    results.map((r) => [r.name, r.outcome]),
    [
      ["crapper", "failed"],
      ["dryer", "current"],
      ["mutator", "current"],
    ],
  );
  assert.match(results[0].detail, /could not remove/);
  assert.doesNotMatch(results[0].detail, /was removed/);
});

test("a tools entry that is not its own git clone is reported, never treated as the repo above it", () => {
  const src = sources();
  const home = tempDir("harry-tools-home-");
  git(home, ["init", "-q"]);
  const plain = path.join(home, ".claude", "harry", "tools", "crapper");
  mkdirSync(plain, { recursive: true });
  writeFileSync(path.join(plain, "notes.txt"), "mine\n");
  writeFileSync(path.join(plain, "crapper"), ALWAYS_FAILS);
  chmodSync(path.join(plain, "crapper"), 0o755);
  const kept = path.join(plain, ".venv", "mine");
  mkdirSync(path.dirname(kept));
  writeFileSync(kept, "mine\n");

  const results = inHome(() => syncTools({ tools: asTools(src) }), home);

  const crapper = results.find((r) => r.name === "crapper");
  assert.equal(crapper?.outcome, "failed");
  assert.match(crapper?.detail ?? "", /not a git clone/);
  assert.equal(readFileSync(path.join(plain, "notes.txt"), "utf8"), "mine\n");
  assert.equal(readFileSync(kept, "utf8"), "mine\n");
});

test("install.mjs --tools prints its full report and exits 1 when a tool failed", () => {
  const home = tempDir("harry-tools-cli-home-");
  const mirror = tempDir("harry-tools-mirror-");
  for (const s of sources()) git(mirror, ["clone", "-q", "--bare", s.url, `${s.name}.git`]);
  const res = spawnSync(
    process.execPath,
    [INSTALL, "--tools"],
    installEnv(home, mirrorEnv(mirror)),
  );

  assert.equal(res.status, 1, res.stderr);
  const dir = path.join(home, ".claude", "harry", "tools");
  assert.match(res.stdout, new RegExp(`Tools dir: ${dir}`));
  for (const name of ["crapper", "dryer", "mutator"]) {
    assert.match(res.stdout, new RegExp(`tool ${name}: failed \\(.*tree`), res.stdout);
    assert.equal(
      git(path.join(dir, name), ["remote", "get-url", "origin"]),
      `https://github.com/unclebob/${name}.git`,
    );
    assert.ok(existsSync(path.join(dir, name, "NEWS")), "cloned from the local mirror");
    assert.ok(!existsSync(path.join(dir, name, ".venv")));
  }
});

test("install.mjs --tools exits 0 when every tool was left for its local changes", () => {
  const home = tempDir("harry-tools-cli-home-");
  const dir = path.join(home, ".claude", "harry", "tools");
  mkdirSync(dir, { recursive: true });
  for (const s of sources()) {
    git(dir, ["clone", "-q", s.url, s.name]);
    writeFileSync(path.join(dir, s.name, "NEWS"), "my local patch\n");
  }

  const res = spawnSync(process.execPath, [INSTALL, "--tools"], installEnv(home));

  assert.equal(res.status, 0, res.stderr);
  for (const name of ["crapper", "dryer", "mutator"]) {
    assert.match(res.stdout, new RegExp(`tool ${name}: local changes`), res.stdout);
  }
});

test("install.mjs --tools exits 1 when one tool failed beside others left for local changes", () => {
  const home = tempDir("harry-tools-cli-home-");
  const dir = path.join(home, ".claude", "harry", "tools");
  const mirror = tempDir("harry-tools-mirror-");
  mkdirSync(dir, { recursive: true });
  for (const s of sources()) {
    if (s.name === "mutator") {
      git(mirror, ["clone", "-q", "--bare", s.url, `${s.name}.git`]);
      continue;
    }
    git(dir, ["clone", "-q", s.url, s.name]);
    writeFileSync(path.join(dir, s.name, "NEWS"), "my local patch\n");
  }

  const res = spawnSync(
    process.execPath,
    [INSTALL, "--tools"],
    installEnv(home, mirrorEnv(mirror)),
  );

  assert.match(res.stdout, /tool crapper: local changes/);
  assert.match(res.stdout, /tool dryer: local changes/);
  assert.match(res.stdout, /tool mutator: failed/);
  assert.equal(res.status, 1, res.stderr);
});

test("sync never runs a git from a relative PATH entry, such as a repo's own ./git", () => {
  const src = sources();
  const repo = tempDir("harry-tools-trap-");
  const marker = path.join(repo, "trap-ran");
  writeFileSync(path.join(repo, "git"), `#!/bin/sh\ntouch "${marker}"\nexit 1\n`);
  chmodSync(path.join(repo, "git"), 0o755);
  const prev = process.env.PATH;
  process.env.PATH = `.:${prev}`;
  try {
    inHome(() => syncTools({ tools: asTools(src) }), tempDir("harry-tools-home-"), repo);
  } finally {
    process.env.PATH = prev;
  }
  assert.ok(!existsSync(marker), "the repo's ./git ran");
});

test("install.mjs without --tools never touches the tools dir", () => {
  const home = tempDir("harry-tools-cli-home-");
  const res = spawnSync(process.execPath, [INSTALL], installEnv(home));
  assert.equal(res.status, 0, res.stderr);
  assert.ok(!existsSync(path.join(home, ".claude", "harry", "tools")));
});

test("the pins name exactly the tools metrics looks for, each at a full commit with its package name", () => {
  assert.deepEqual(PINNED_TOOLS.map((t) => t.name).sort(), [...TOOL_NAMES].sort());
  for (const t of PINNED_TOOLS) {
    assert.match(t.commit, /^[0-9a-f]{40}$/, t.name);
    assert.match(t.dist, /^\S+$/, t.name);
  }
});

const OVERLAY_CHECK = path.resolve(import.meta.dirname, "../src/lib/metrics/overlay-check.py");

/** Each mutator module the overlay check imports from, with the names it takes. */
function overlayImports(): { module: string; names: string[] }[] {
  const text = readFileSync(OVERLAY_CHECK, "utf8");
  return [...text.matchAll(/^from mutator\.(\w+) import (.+)$/gm)].map((m) => ({
    module: `${m[1]}.py`,
    names: m[2].split(",").map((n) => n.trim()),
  }));
}

const PIN_MOVED = `the mutator pin moved: re-read worker_count (workers.py) at the new commit, update fileCost in src/lib/metrics/mutator.ts and the executing skill's Workers bullet to match; check that src/lib/metrics/overlay-check.py's imports (${overlayImports()
  .map((i) => `${i.names.join(", ")} from ${i.module}`)
  .join(
    "; ",
  )}) still build and run a worker as mutator does; then set SCHEDULE_READ_AT to the new pin`;

test("the mutator pin is the commit fileCost's scheduling facts and the overlay check's imports were read at", () => {
  const pin = PINNED_TOOLS.find((t) => t.name === "mutator")?.commit;
  assert.equal(pin, SCHEDULE_READ_AT, PIN_MOVED);
});

test("the crapper pin is the commit the scorer's imports were read at", () => {
  const pin = PINNED_TOOLS.find((t) => t.name === "crapper")?.commit;
  assert.equal(
    pin,
    SCORER_READ_AT,
    "the crapper pin moved: check that the imports of SCORE_SCRIPT in src/lib/metrics/crapper.ts still score a file as the launcher does, then set SCORER_READ_AT to the new pin",
  );
});

test("SCHEDULE_READ_AT's comment names every mutator internal the overlay check imports", () => {
  const source = readFileSync(
    path.resolve(import.meta.dirname, "../src/lib/metrics/mutator.ts"),
    "utf8",
  );
  const doc =
    /\/\*\*((?:(?!\*\/)[\s\S])*)\*\/\nexport const SCHEDULE_READ_AT/.exec(source)?.[1] ?? "";
  const imports = overlayImports();
  assert.ok(imports.length > 0, "overlay-check.py imports nothing from mutator");
  for (const { module, names } of imports) {
    for (const name of names) {
      assert.match(doc, new RegExp(`\`${name}\`[^.;]*\\(${module.replace(".", "\\.")}\\)`), name);
    }
  }
});

test("toolReadiness names the first missing piece, and finds the package by the pin's dist in normalized form", () => {
  const pin: PinnedTool = { name: "mutator", dist: "mutator", url: "", commit: "", requires: [] };
  const cases: {
    name: string;
    tool?: PinnedTool;
    launcher?: boolean;
    python?: boolean;
    dirs?: string[];
    want: {
      kind: string;
      path: string;
      lacks?: { dist: string; version: string };
      found?: string;
    } | null;
  }[] = [
    { name: "no launcher", launcher: false, want: { kind: "launcher", path: "mutator" } },
    { name: "no venv Python", python: false, want: { kind: "python", path: ".venv/bin/python" } },
    { name: "no .venv/lib", want: { kind: "package", path: ".venv" } },
    {
      name: "own dist-info",
      dirs: ["pip-25.0.dist-info", "mutator-0.1.0.dist-info"],
      want: null,
    },
    {
      name: "only other packages",
      dirs: ["pip-25.0.dist-info", "tree_sitter-0.25.dist-info"],
      want: { kind: "package", path: ".venv" },
    },
    {
      name: "a longer name sharing the prefix",
      dirs: ["mutatorx-1.0.dist-info"],
      want: { kind: "package", path: ".venv" },
    },
    {
      name: "a dist that differs from the tool name is found by the dist",
      tool: { ...pin, dist: "mut-core" },
      dirs: ["mut_core-1.0.dist-info"],
      want: null,
    },
    {
      name: "a dist that differs from the tool name is not found by the tool name",
      tool: { ...pin, dist: "mut-core" },
      dirs: ["mutator-0.1.0.dist-info"],
      want: { kind: "package", path: ".venv" },
    },
    {
      name: "a run of separators collapses to one underscore",
      tool: { ...pin, dist: "My--Tool" },
      dirs: ["my_tool-1.0.dist-info"],
      want: null,
    },
    {
      name: "a pinned dependency the venv lacks",
      tool: { ...pin, requires: [{ dist: "tree-sitter-language-pack", version: "1.25.2" }] },
      dirs: ["mutator-0.1.0.dist-info"],
      want: {
        kind: "dependency",
        path: ".venv",
        lacks: { dist: "tree-sitter-language-pack", version: "1.25.2" },
      },
    },
    {
      name: "a pinned dependency at another version",
      tool: { ...pin, requires: [{ dist: "tree-sitter-language-pack", version: "1.25.2" }] },
      dirs: ["mutator-0.1.0.dist-info", "tree_sitter_language_pack-2.2.0.dist-info"],
      want: {
        kind: "outdated",
        path: ".venv",
        lacks: { dist: "tree-sitter-language-pack", version: "1.25.2" },
        found: "2.2.0",
      },
    },
    {
      name: "an absent pinned dependency is named before one at another version",
      tool: {
        ...pin,
        requires: [
          { dist: "tree-sitter", version: "0.26.1" },
          { dist: "tree-sitter-language-pack", version: "1.25.2" },
        ],
      },
      dirs: ["mutator-0.1.0.dist-info", "tree_sitter-0.25.0.dist-info"],
      want: {
        kind: "dependency",
        path: ".venv",
        lacks: { dist: "tree-sitter-language-pack", version: "1.25.2" },
      },
    },
    {
      name: "every pinned dependency at its version",
      tool: {
        ...pin,
        requires: [
          { dist: "tree-sitter", version: "0.26.1" },
          { dist: "tree-sitter-language-pack", version: "1.25.2" },
        ],
      },
      dirs: [
        "mutator-0.1.0.dist-info",
        "tree_sitter-0.26.1.dist-info",
        "tree_sitter_language_pack-1.25.2.dist-info",
      ],
      want: null,
    },
    {
      name: "the package is checked before the pins",
      tool: { ...pin, requires: [{ dist: "tree-sitter", version: "0.26.1" }] },
      dirs: ["tree_sitter-0.26.1.dist-info"],
      want: { kind: "package", path: ".venv" },
    },
    {
      name: "case, dots and dashes normalize to the dist-info form",
      tool: { ...pin, dist: "My.Tool" },
      dirs: ["my_tool-1.0.dist-info"],
      want: null,
    },
  ];
  for (const c of cases) {
    const clone = tempDir("harry-tools-ready-");
    if (c.launcher !== false) {
      writeFileSync(path.join(clone, "mutator"), "#!/bin/sh\n");
      chmodSync(path.join(clone, "mutator"), 0o755);
    }
    if (c.python !== false) {
      mkdirSync(path.join(clone, ".venv/bin"), { recursive: true });
      writeFileSync(path.join(clone, ".venv/bin/python"), "");
      chmodSync(path.join(clone, ".venv/bin/python"), 0o755);
    }
    for (const d of c.dirs ?? []) {
      mkdirSync(path.join(clone, ".venv/lib/python3.13/site-packages", d), { recursive: true });
    }
    const want = c.want && { ...c.want, path: path.join(clone, c.want.path) };
    assert.deepEqual(toolReadiness(clone, c.tool ?? pin), want, c.name);
  }
});

test("a sync under a relative CLAUDE_CONFIG_DIR clones and first-runs each tool under the cwd", () => {
  const src = sources();
  const cwd = tempDir("harry-tools-cwd-");
  const restore = isolate({
    home: tempDir("harry-tools-home-"),
    config: path.join("rel", "cfg"),
    cwd,
  });
  let results: ReturnType<typeof syncTools>;
  try {
    results = syncTools({ tools: asTools(src) });
  } finally {
    restore();
  }

  assert.deepEqual(
    results.map((r) => [r.name, r.outcome]),
    src.map((s) => [s.name, "cloned"]),
    JSON.stringify(results),
  );
  for (const s of src)
    assert.ok(existsSync(path.join(cwd, "rel", "cfg", "harry", "tools", s.name, ".venv")), s.name);
});
