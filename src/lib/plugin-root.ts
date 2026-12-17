import { dirname, resolve } from "node:path";

/**
 * `process.argv[1]` rather than `import.meta` (empty in the CJS bundle) or
 * `__dirname` (absent in ESM source). The entry file sits one directory below
 * the repo root from source (`src/companion.ts`) and from the committed bundle
 * (`dist/companion.cjs`) alike, so its grandparent is the root in both. A symlinked
 * entry is not followed: in a mutator worker it links back to the checkout, whose
 * unmutated files the worker's run would then read.
 */
export function pluginRoot(): string {
  return dirname(dirname(resolve(process.argv[1])));
}
