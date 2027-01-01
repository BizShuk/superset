// Focused scope 的資料:目前 workspace 的 git toplevel,加上它的 submodule.
//
// 不讀 `superset.cliLauncher.focused`,也不沿用兩層 scan。`git rev-parse
// --show-toplevel` 從 workspace folder 找出這個視窗的 repository (submodule
// 自己的 `.git` 檔會停在 submodule,不會爬到 superproject)。子列來自
// `git submodule status --recursive`,路徑必須留在 toplevel 底下。

import { execFile } from "node:child_process";
import * as path from "node:path";
import { promisify } from "node:util";
import { isHiddenPath, type HiddenRule } from "./entries";
import { toEntry, type ScannedFolder } from "./scan";

const execFileAsync = promisify(execFile);

const GIT_TIMEOUT_MS = 3000;
const GIT_MAX_BUFFER = 4 * 1024 * 1024;

export type GitRunner = (
    cwd: string,
    args: readonly string[]
) => Promise<string | undefined>;

async function defaultGit(
    cwd: string,
    args: readonly string[]
): Promise<string | undefined> {
    try {
        const { stdout } = await execFileAsync(
            "git",
            ["--no-optional-locks", ...args],
            {
                cwd,
                encoding: "utf8",
                timeout: GIT_TIMEOUT_MS,
                maxBuffer: GIT_MAX_BUFFER,
            }
        );
        return stdout;
    } catch {
        return undefined;
    }
}

/** 解析 `git submodule status` 的相對路徑,維持輸出順序並去重。 */
export function parseSubmoduleStatus(stdout: string): string[] {
    const seen = new Set<string>();
    const paths: string[] = [];
    for (const line of stdout.split("\n")) {
        const match = /^([ +\-U])([0-9a-f]+)\s+(.+)$/i.exec(line);
        if (!match) {
            continue;
        }
        let relative = match[3].trimEnd();
        const describeAt = relative.lastIndexOf(" (");
        if (describeAt > 0 && relative.endsWith(")")) {
            relative = relative.slice(0, describeAt);
        }
        if (relative === "" || seen.has(relative)) {
            continue;
        }
        seen.add(relative);
        paths.push(relative);
    }
    return paths;
}

/** submodule 相對路徑轉成 toplevel 底下的絕對路徑;逃出 toplevel 的略過。 */
export function resolveSubmodulePath(
    root: string,
    relativePath: string
): string | undefined {
    if (
        relativePath === "" ||
        relativePath === "." ||
        path.isAbsolute(relativePath)
    ) {
        return undefined;
    }
    const resolved = path.resolve(root, relativePath);
    if (resolved === root || !resolved.startsWith(`${root}${path.sep}`)) {
        return undefined;
    }
    return resolved;
}

function byName(left: string, right: string): number {
    return path.basename(left).localeCompare(path.basename(right), undefined, {
        sensitivity: "base",
    });
}

/**
 * 每個 workspace folder 對應一個 toplevel。同一個 toplevel 只出現一次。
 * git 失敗或路徑被 hidden 時略過,不讓 Focused scope 變成錯誤畫面。
 */
export async function readCurrentRepoFolders(
    workspacePaths: readonly string[],
    hidden: readonly HiddenRule[],
    homeDir: string,
    git: GitRunner = defaultGit
): Promise<ScannedFolder[]> {
    const seen = new Set<string>();
    const folders: ScannedFolder[] = [];

    for (const start of workspacePaths) {
        if (start.trim() === "") {
            continue;
        }
        const top = (await git(start, ["rev-parse", "--show-toplevel"]))?.trim();
        if (!top || seen.has(top) || isHiddenPath(top, hidden, homeDir)) {
            continue;
        }
        seen.add(top);

        const status = await git(top, ["submodule", "status", "--recursive"]);
        const children = parseSubmoduleStatus(status ?? "")
            .flatMap((relative) => {
                const resolved = resolveSubmodulePath(top, relative);
                return resolved && !isHiddenPath(resolved, hidden, homeDir)
                    ? [resolved]
                    : [];
            })
            .sort(byName)
            .map(toEntry);

        folders.push({ entry: toEntry(top), children });
    }

    return folders;
}
