import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";

const CLI = path.resolve(import.meta.dirname, "../src/companion.ts");

const git = (cwd: string, ...args: string[]): void => {
  execFileSync(
    "git",
    ["-c", "user.name=t", "-c", "user.email=t@example.com", "-c", "commit.gpgsign=false", ...args],
    { cwd, stdio: "ignore" },
  );
};

const store = (cwd: string): { status: number | null; stdout: string; stderr: string } => {
  const res = spawnSync(process.execPath, [CLI, "store"], { cwd, encoding: "utf8" });
  return { status: res.status, stdout: res.stdout, stderr: res.stderr };
};

function withRepoAndWorktree(run: (main: string, worktree: string) => void): void {
  const root = realpathSync(mkdtempSync(path.join(os.tmpdir(), "harry-store-test-")));
  try {
    const main = path.join(root, "main");
    mkdirSync(main);
    git(main, "init", "-q", "-b", "main");
    writeFileSync(path.join(main, "a.txt"), "one\n");
    git(main, "add", ".");
    git(main, "commit", "-q", "-m", "init");
    git(main, "worktree", "add", "-q", "-b", "unit", path.join(root, "unit"));
    run(main, path.join(root, "unit"));
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
}

test("store, run from a linked worktree, prints the main checkout's store, index and items by absolute path", () => {
  withRepoAndWorktree((main, worktree) => {
    const local = path.join(main, ".local");
    mkdirSync(path.join(local, "items", "nested"), { recursive: true });
    mkdirSync(path.join(local, "archive"));
    writeFileSync(path.join(local, "INDEX.md"), "# Index\n");
    writeFileSync(path.join(local, "items", "b.md"), "b\n");
    writeFileSync(path.join(local, "items", "a.md"), "a\n");
    writeFileSync(path.join(local, "items", "notes.txt"), "not an item\n");
    writeFileSync(path.join(local, "items", "nested", "c.md"), "below items\n");
    writeFileSync(path.join(local, "archive", "old.md"), "archived\n");

    const res = store(worktree);

    assert.equal(res.status, 0, res.stderr);
    assert.deepEqual(res.stdout.trimEnd().split("\n"), [
      `store: ${local}`,
      `index: ${path.join(local, "INDEX.md")}`,
      `item: ${path.join(local, "items", "a.md")}`,
      `item: ${path.join(local, "items", "b.md")}`,
    ]);
  });
});

test("store says the store is missing, exits 0 and creates no .local in either checkout", () => {
  withRepoAndWorktree((main, worktree) => {
    const res = store(worktree);

    assert.equal(res.status, 0, res.stderr);
    assert.deepEqual(res.stdout.trimEnd().split("\n"), [
      `store: ${path.join(main, ".local")} (missing)`,
      "index: missing",
    ]);
    assert.equal(
      existsSync(path.join(main, ".local")),
      false,
      "created the main checkout's .local",
    );
    assert.equal(
      existsSync(path.join(worktree, ".local")),
      false,
      "created a .local in the worktree",
    );
  });
});

test("store says the index is missing when .local holds none, and still lists the items", () => {
  withRepoAndWorktree((main) => {
    const local = path.join(main, ".local");
    mkdirSync(path.join(local, "items"), { recursive: true });
    writeFileSync(path.join(local, "items", "a.md"), "a\n");

    const res = store(main);

    assert.equal(res.status, 0, res.stderr);
    assert.deepEqual(res.stdout.trimEnd().split("\n"), [
      `store: ${local}`,
      "index: missing",
      `item: ${path.join(local, "items", "a.md")}`,
    ]);
  });
});

test("store outside a git repository fails and prints no store line", () => {
  const dir = realpathSync(mkdtempSync(path.join(os.tmpdir(), "harry-store-nogit-")));
  try {
    const res = store(dir);

    assert.notEqual(res.status, 0, "resolved a store with no repository to resolve it from");
    assert.doesNotMatch(res.stdout, /^store:/m);
    assert.match(
      res.stderr,
      /git rev-parse --path-format=absolute --git-common-dir failed: .*not a git repository/,
    );
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("store with a target dir, run from outside any repo, prints the target worktree's main store", () => {
  withRepoAndWorktree((main, worktree) => {
    const outside = realpathSync(mkdtempSync(path.join(os.tmpdir(), "harry-store-cwd-")));
    try {
      const res = spawnSync(process.execPath, [CLI, "store", worktree], {
        cwd: outside,
        encoding: "utf8",
      });
      assert.equal(res.status, 0, res.stderr);
      assert.deepEqual(res.stdout.trimEnd().split("\n"), [
        `store: ${path.join(main, ".local")} (missing)`,
        "index: missing",
      ]);
    } finally {
      rmSync(outside, { recursive: true, force: true });
    }
  });
});
