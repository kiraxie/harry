import { existsSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { getStoreDir } from "../lib/git.ts";

export function runStore(cwd: string): void {
  const store = getStoreDir(cwd);
  const index = join(store, "INDEX.md");
  const items = join(store, "items");
  const itemFiles = existsSync(items)
    ? readdirSync(items, { withFileTypes: true })
        .filter((entry) => entry.isFile() && entry.name.endsWith(".md"))
        .map((entry) => entry.name)
        .sort()
    : [];
  console.log(
    [
      `store: ${store}${existsSync(store) ? "" : " (missing)"}`,
      `index: ${existsSync(index) ? index : "missing"}`,
      ...itemFiles.map((name) => `item: ${join(items, name)}`),
    ].join("\n"),
  );
}
