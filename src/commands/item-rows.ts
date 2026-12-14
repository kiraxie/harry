import { existsSync, readdirSync, readFileSync } from "node:fs";
import { basename, join } from "node:path";
import { getStoreDir } from "../lib/git.ts";

interface Item {
  id: string;
  front: Map<string, string>;
  members: string[];
  delivered: string[];
}

function frontmatter(text: string): Map<string, string> {
  const front = new Map<string, string>();
  const lines = text.split("\n");
  if (lines[0]?.trim() !== "---") return front;
  for (const line of lines.slice(1)) {
    if (line.trim() === "---") return front;
    const match = /^([\w-]+):\s*(.*)$/.exec(line);
    if (match?.[1] !== undefined) front.set(match[1], (match[2] ?? "").trim());
  }
  return new Map();
}

function linkId(line: string): string | undefined {
  const rest = line.replace(/^\s*-\s+/, "");
  const target = /^\[[^\]]*\]\(([^)\s]+)\)/.exec(rest)?.[1] ?? /^[`*[]*([\w./-]+)/.exec(rest)?.[1];
  return target === undefined ? undefined : basename(target).replace(/\.md$/, "");
}

function links(text: string, heading: string): string[] {
  const out: string[] = [];
  let inside = false;
  for (const line of text.split("\n")) {
    if (/^#{1,6}\s/.test(line)) {
      inside = line.trim() === heading;
      continue;
    }
    if (!inside || !/^\s*-\s+\S/.test(line)) continue;
    const id = linkId(line);
    if (id !== undefined) out.push(id);
  }
  return out;
}

function readItems(dir: string): Item[] {
  if (!existsSync(dir)) return [];
  return readdirSync(dir, { withFileTypes: true })
    .filter((entry) => entry.isFile() && entry.name.endsWith(".md"))
    .map((entry) => entry.name)
    .sort()
    .map((name) => {
      const text = readFileSync(join(dir, name), "utf8");
      return {
        id: name.slice(0, -".md".length),
        front: frontmatter(text),
        members: links(text, "## Members"),
        delivered: links(text, "## Delivered"),
      };
    });
}

const ITEM_STORE_SHAPE = "2";

function recordedShape(store: string): string | undefined {
  const marker = join(store, "STORE.md");
  return existsSync(marker) ? frontmatter(readFileSync(marker, "utf8")).get("shape") : undefined;
}

function itemRows(store: string): string[] {
  if (recordedShape(store) === ITEM_STORE_SHAPE) return [];
  const items = readItems(join(store, "items"));
  const scanned = items.filter((it) => it.front.has("id") && it.front.has("status"));
  const isScanned = new Set(scanned.map((it) => it.id));
  const milestones = items.filter((it) => it.front.get("type") === "milestone");
  const isMilestone = new Set(milestones.map((it) => it.id));
  const out = [`current-shape: ${ITEM_STORE_SHAPE}`, ...scanned.map((it) => `scanned: ${it.id}`)];

  for (const it of scanned) {
    if (isMilestone.has(it.id)) continue;
    const linking = milestones
      .filter((m) => m.members.includes(it.id) || m.delivered.includes(it.id))
      .map((m) => m.id);
    const key = it.front.get("milestone") || undefined;
    if (key === undefined && linking.length === 0) continue;
    if (key !== undefined && linking.length === 1 && linking[0] === key) continue;
    const named = [...new Set([...(key && isMilestone.has(key) ? [key] : []), ...linking])].sort();
    const branch =
      named.length === 0 ? "none" : `${named.length === 1 ? "one" : "many"}: ${named.join(", ")}`;
    let keyText = key ?? "none";
    if (key !== undefined && !isMilestone.has(key)) {
      const archived = existsSync(join(store, "archive", `${key}.md`));
      keyText += archived ? ` (dangling; the archive holds ${key}.md)` : " (dangling)";
    }
    out.push(
      `membership: ${it.id} · ${branch} · key: ${keyText} · links: ${linking.join(", ") || "none"}`,
    );
  }

  for (const outer of milestones) {
    for (const inner of outer.members) {
      if (inner === outer.id || !isMilestone.has(inner)) continue;
      if (isScanned.has(outer.id) || isScanned.has(inner))
        out.push(`nested: ${outer.id} → ${inner}`);
    }
  }
  return out;
}

export function runItemRows(cwd: string): void {
  const rows = itemRows(getStoreDir(cwd));
  if (rows.length > 0) console.log(rows.join("\n"));
}
