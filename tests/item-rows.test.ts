import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import {
  chmodSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  realpathSync,
  rmSync,
  writeFileSync,
} from "node:fs";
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

const CURRENT_MARKER = "---\nshape: 2\n---\n";

const item = (front: string, body = ""): string => `---\n${front}\n---\n# Title\n\n${body}`;

const milestone = (id: string, members: string[], delivered: string[] = []): string =>
  item(
    `id: ${id}\ntype: milestone\nstatus: active`,
    [
      "## Goal / Why\n",
      "## Notes\n",
      "## Members",
      ...members.map((m) => `- ${m}`),
      "",
      "## Delivered",
      ...delivered.map((m) => `- ${m}`),
      "",
    ].join("\n"),
  );

function hashTree(dir: string): Map<string, string> {
  const out = new Map<string, string>();
  for (const entry of readdirSync(dir, { withFileTypes: true, recursive: true })) {
    if (!entry.isFile()) continue;
    const file = path.join(entry.parentPath, entry.name);
    if (file.endsWith(path.join("archive", "arch.md"))) {
      out.set(file, "unreadable");
      continue;
    }
    out.set(file, createHash("sha256").update(readFileSync(file)).digest("hex"));
  }
  return out;
}

test("item-rows, given a target dir with no store marker, lists every item and the membership and nested rows the store holds, writing nothing", () => {
  const root = realpathSync(mkdtempSync(path.join(os.tmpdir(), "harry-item-rows-test-")));
  const archived = path.join(root, ".local", "archive", "arch.md");
  try {
    git(root, "init", "-q", "-b", "main");
    const items = path.join(root, ".local", "items");
    mkdirSync(items, { recursive: true });
    mkdirSync(path.dirname(archived));
    const files: Record<string, string> = {
      "m-a.md": milestone("m-a", [
        "`d1`",
        "d2",
        "**agree**",
        "m-c",
        "[[m-d]]",
        "[CSV export](mdlink.md)",
      ]),
      "m-b.md": milestone(
        "m-b",
        [".local/items/d2.md", "`x-y`"],
        ["nokey (moved from roadmap.md)"],
      ),
      "m-c.md": milestone("m-c", []).replace("## Notes\n", "## Notes\n- plain\n"),
      "m-d.md": milestone("m-d", []).replace("# Title", "- plain\n# Title"),
      "s-out.md": milestone("s-out", ["s-in", "m-d"]),
      "s-in.md": milestone("s-in", []),
      "x-y.md": item("id: x-y\nstatus: backlog\nmilestone: m-a"),
      "d0.md": item("id: d0\nstatus: backlog\nmilestone: gone-zero"),
      "d1.md": item("id: d1\nstatus: backlog\nmilestone: gone-one"),
      "d2.md": item("id: d2\nstatus: backlog\nmilestone: arch"),
      "k-unlinked.md": item("id: k-unlinked\nstatus: backlog\nmilestone: m-b"),
      "nokey.md": item("id: nokey\nstatus: active"),
      "agree.md": item("id: agree\nstatus: backlog\nmilestone: m-a"),
      "plain.md": item("id: plain\nstatus: backlog"),
      "mdlink.md": item("id: mdlink\nstatus: backlog\nmilestone: gone"),
      "bak.md.bak": item("id: bak\nstatus: backlog\nmilestone: gone"),
      "notes.md": "# No frontmatter\n",
    };
    for (const [name, text] of Object.entries(files)) writeFileSync(path.join(items, name), text);
    writeFileSync(archived, item("id: arch\ntype: milestone\nstatus: done"));
    chmodSync(archived, 0o000);
    const before = hashTree(path.join(root, ".local"));

    const res = spawnSync(process.execPath, [CLI, "item-rows", root], {
      cwd: os.tmpdir(),
      encoding: "utf8",
    });

    assert.equal(res.status, 0, res.stderr);
    assert.deepEqual(res.stdout.trimEnd().split("\n"), [
      "current-shape: 2",
      "scanned: agree",
      "scanned: d0",
      "scanned: d1",
      "scanned: d2",
      "scanned: k-unlinked",
      "scanned: m-a",
      "scanned: m-b",
      "scanned: m-c",
      "scanned: m-d",
      "scanned: mdlink",
      "scanned: nokey",
      "scanned: plain",
      "scanned: s-in",
      "scanned: s-out",
      "scanned: x-y",
      "membership: d0 · none · key: gone-zero (dangling) · links: none",
      "membership: d1 · one: m-a · key: gone-one (dangling) · links: m-a",
      "membership: d2 · many: m-a, m-b · key: arch (dangling; the archive holds arch.md) · links: m-a, m-b",
      "membership: k-unlinked · one: m-b · key: m-b · links: none",
      "membership: mdlink · one: m-a · key: gone (dangling) · links: m-a",
      "membership: nokey · one: m-b · key: none · links: m-b",
      "membership: x-y · many: m-a, m-b · key: m-a · links: m-b",
      "nested: m-a → m-c",
      "nested: m-a → m-d",
      "nested: s-out → s-in",
      "nested: s-out → m-d",
    ]);
    assert.deepEqual(hashTree(path.join(root, ".local")), before, "item-rows changed the store");
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test("item-rows with no target dir reads the cwd's repo, printing the current shape when it has no item store", () => {
  const root = realpathSync(mkdtempSync(path.join(os.tmpdir(), "harry-item-rows-test-")));
  try {
    git(root, "init", "-q", "-b", "main");
    const res = spawnSync(process.execPath, [CLI, "item-rows"], { cwd: root, encoding: "utf8" });
    assert.equal(res.status, 0, res.stderr);
    assert.equal(res.stdout, "current-shape: 2\n");
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

function withStore(files: Record<string, string>, run: (root: string) => void): void {
  const root = realpathSync(mkdtempSync(path.join(os.tmpdir(), "harry-item-rows-test-")));
  try {
    git(root, "init", "-q", "-b", "main");
    mkdirSync(path.join(root, ".local", "items"), { recursive: true });
    for (const [rel, text] of Object.entries(files))
      writeFileSync(path.join(root, ".local", rel), text);
    run(root);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
}

const rows = (root: string): string[] => {
  const res = spawnSync(process.execPath, [CLI, "item-rows", root], { encoding: "utf8" });
  assert.equal(res.status, 0, res.stderr);
  return res.stdout.trimEnd().split("\n").filter(Boolean);
};

const drift = {
  "items/ms.md": milestone("ms", []),
  "items/late.md": item("id: late\nstatus: backlog\nmilestone: gone"),
};

test("item-rows with no store marker scans every item and prints the current shape", () => {
  withStore(drift, (root) => {
    assert.deepEqual(rows(root), [
      "current-shape: 2",
      "scanned: late",
      "scanned: ms",
      "membership: late · none · key: gone (dangling) · links: none",
    ]);
  });
});

test("item-rows at the current shape prints nothing, even for an item whose key dangles", () => {
  withStore({ ...drift, "STORE.md": CURRENT_MARKER }, (root) => {
    const res = spawnSync(process.execPath, [CLI, "item-rows", root], { encoding: "utf8" });
    assert.equal(res.status, 0, res.stderr);
    assert.equal(res.stdout, "");
  });
});

for (const shape of ["0", "1"]) {
  test(`item-rows with shape ${shape} recorded scans every item`, () => {
    withStore({ ...drift, "STORE.md": `---\nshape: ${shape}\n---\n` }, (root) => {
      assert.deepEqual(rows(root), [
        "current-shape: 2",
        "scanned: late",
        "scanned: ms",
        "membership: late · none · key: gone (dangling) · links: none",
      ]);
    });
  });
}

test("item-rows scans only items with both id and status", () => {
  withStore(
    {
      "items/ms.md": milestone("ms", []),
      "items/no-status.md": item("id: no-status\nmilestone: gone"),
      "items/no-id.md": item("status: backlog\nmilestone: gone"),
    },
    (root) => {
      assert.deepEqual(rows(root), ["current-shape: 2", "scanned: ms"]);
    },
  );
});

test("item-rows prints a nested line for an inner milestone that has no status", () => {
  withStore(
    {
      "items/outer.md": milestone("outer", ["inner"]),
      "items/inner.md": "---\nid: inner\ntype: milestone\n---\n# Inner\n\n## Members\n",
    },
    (root) => {
      assert.deepEqual(rows(root), ["current-shape: 2", "scanned: outer", "nested: outer → inner"]);
    },
  );
});

test("item-rows on an items dir with no item to scan prints only the current shape", () => {
  withStore({ "items/notes.md": "# No frontmatter\n" }, (root) => {
    assert.deepEqual(rows(root), ["current-shape: 2"]);
  });
});
