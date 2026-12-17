import { existsSync, mkdirSync, symlinkSync } from "node:fs";
import path from "node:path";
import { isolate, outerLocation } from "./isolate.ts";

export interface RealTool {
  name: string;
  python: string;
  absent: string | false;
}

export function realTool(name: string, pythonOf: (name: string) => string): RealTool {
  const restore = isolate(outerLocation());
  try {
    const python = pythonOf(name);
    return { name, python, absent: existsSync(python) ? false : `${name} is not installed` };
  } finally {
    restore();
  }
}

/** A real tool parsing under a fresh HOME downloads its grammars there; the developer's has them. */
export const GRAMMAR_HOME = { HOME: outerLocation().home };

export function linkRealTool(home: string, tool: RealTool): void {
  const tools = path.join(home, ".claude/harry/tools");
  mkdirSync(tools, { recursive: true });
  symlinkSync(path.resolve(tool.python, "../../.."), path.join(tools, tool.name));
}
