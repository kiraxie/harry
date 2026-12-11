import { execFileSync } from "node:child_process";

/** git for building fixtures, with the developer's global and system config shut out. */
export function fixtureGit(cwd: string, args: string[]): string {
  return execFileSync("git", ["-c", "user.email=t@e", "-c", "user.name=t", ...args], {
    cwd,
    encoding: "utf8",
    env: { ...process.env, GIT_CONFIG_GLOBAL: "/dev/null", GIT_CONFIG_NOSYSTEM: "1" },
  }).trim();
}

/** The env that makes git fetch `<mirror>/<tool>.git` in place of a pinned tool's GitHub repo. */
export function mirrorEnv(mirror: string): NodeJS.ProcessEnv {
  return {
    GIT_CONFIG_COUNT: "1",
    GIT_CONFIG_KEY_0: `url.${mirror}/.insteadOf`,
    GIT_CONFIG_VALUE_0: "https://github.com/unclebob/",
  };
}
