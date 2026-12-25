import { existsSync, realpathSync } from "node:fs";
import { homedir } from "node:os";
import { dirname, join } from "node:path";

const TEMP_DIRS = ["/private/tmp", "/private/var/folders"];
const TERMINALS =
  '(require-any (literal "/dev/ptmx") (literal "/dev/tty") (regex #"^/dev/ttys[0-9]+$"))';
/** Parts of agy's data that it runs or obeys, so a run must not change them. */
const FIXED_DATA = ["settings.json", "hooks.json", "skills", "bin", "builtin", "plugin_cli_shims"];

const quote = (path: string): string => `"${path.replaceAll("\\", "\\\\").replaceAll('"', '\\"')}"`;
const subpath = (path: string): string => `(subpath ${quote(path)})`;
const literal = (path: string): string => `(literal ${quote(path)})`;

const parents = (path: string): string[] =>
  dirname(path) === path ? [] : [dirname(path), ...parents(dirname(path))];

export interface GeminiSandbox {
  /** Real paths: the kernel matches a process by the file it runs. */
  agy: string;
  sandboxExec: string;
  protectedDirs: readonly string[];
}

/**
 * Only the agy process itself gets the network, its data dir and macOS's services.
 * The commands it runs do not: with the network one could `git push`, and through a
 * service (`open`, Apple Events) one could start a program outside the sandbox. For
 * the same reason a command cannot start a second agy.
 *
 * The last matching rule wins: a protected dir may sit in a temp dir, and agy's data
 * may sit in a protected dir (a run from the home directory).
 *
 * DEBT: launchd answers on a port no rule here can cover, so only running
 * /bin/launchctl is denied. Another program speaking its protocol could restart a job
 * the user already has loaded, or disable one, which outlasts a reboot; launchd itself
 * refuses to add, stop or remove one. Fine for code the user trusts; for code they do
 * not, run Gemini on a separate machine or VM.
 */
export function geminiSandboxProfile({ agy, sandboxExec, protectedDirs }: GeminiSandbox): string {
  const link = join(realpathSync(homedir()), ".gemini", "antigravity-cli");
  const data = existsSync(link) ? realpathSync(link) : link;
  const isAgy = `(process-path ${quote(agy)})`;
  // Renamed away with its parent, a protected dir would be at a path no rule names.
  const renamable = [...new Set(protectedDirs.flatMap(parents))];
  const notAgy = `(require-not ${isAgy})`;
  return [
    "(version 1)",
    "(allow default)",
    "(deny file-write*)",
    `(allow file-write* ${[...TEMP_DIRS, "/dev/fd"].map(subpath).join(" ")} (literal "/dev/null"))`,
    `(allow file-write* (require-all ${isAgy} ${TERMINALS}))`,
    `(deny file-write* ${[...protectedDirs.map(subpath), ...renamable.map(literal)].join(" ")})`,
    `(allow file-write* (require-all ${isAgy} ${subpath(data)}))`,
    `(deny file-write* ${literal(data)} ${FIXED_DATA.map((name) => subpath(join(data, name))).join(" ")})`,
    // With a terminal open even for reading, a command could type into the user's shell.
    `(deny file-read* (require-all ${notAgy} ${TERMINALS}))`,
    `(deny network* ${notAgy})`,
    `(deny mach-lookup ${notAgy})`,
    '(allow mach-lookup (global-name "com.apple.system.opendirectoryd.libinfo"))',
    "(deny lsopen)",
    "(deny signal)",
    "(allow signal (target same-sandbox))",
    '(deny process-exec (literal "/bin/launchctl"))',
    `(deny process-exec (require-all ${literal(agy)} (require-not (process-path ${quote(sandboxExec)}))))`,
  ].join("\n");
}
