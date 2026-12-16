// Package manager 偵測與 run command 組裝。純函式,不 import `vscode`。

import { access } from "node:fs/promises";
import * as path from "node:path";
import { quoteShellArg } from "../shellCommand";

export type PackageManager = "pnpm" | "yarn" | "bun" | "npm";

const LOCKFILES: ReadonlyArray<readonly [string, PackageManager]> = [
    ["pnpm-lock.yaml", "pnpm"],
    ["yarn.lock", "yarn"],
    ["bun.lockb", "bun"],
    ["bun.lock", "bun"],
    ["package-lock.json", "npm"],
];

const KNOWN = new Set<PackageManager>(["pnpm", "yarn", "bun", "npm"]);

/**
 * 依 `packageManager` 欄位 (例如 `pnpm@12.4.1`) 決定;沒有時用最近的 lockfile;
 * 都沒有就是 `npm`。`lockfilesByDir` 由近到遠排列 (package 目錄 → workspace root)。
 */
export function detectPackageManager(
    packageManagerField: string | undefined,
    lockfilesByDir: ReadonlyArray<ReadonlySet<string>>
): PackageManager {
    const declared = packageManagerField?.split("@")[0] as PackageManager | undefined;
    if (declared && KNOWN.has(declared)) {
        return declared;
    }
    for (const files of lockfilesByDir) {
        for (const [lockfile, pm] of LOCKFILES) {
            if (files.has(lockfile)) return pm;
        }
    }
    return "npm";
}

/** 從 package 目錄往上到 root (含) 收集存在的 lockfile 名稱。 */
export async function collectLockfiles(
    packageDir: string,
    root: string
): Promise<Set<string>[]> {
    const dirs: string[] = [];
    let current = packageDir;
    for (;;) {
        dirs.push(current);
        if (current === root) break;
        const parent = path.dirname(current);
        if (parent === current || !current.startsWith(root)) break;
        current = parent;
    }
    return Promise.all(
        dirs.map(async (dir) => {
            const present = new Set<string>();
            await Promise.all(
                LOCKFILES.map(async ([lockfile]) => {
                    try {
                        await access(path.join(dir, lockfile));
                        present.add(lockfile);
                    } catch {
                        // 不存在就略過。
                    }
                })
            );
            return present;
        })
    );
}

/** 實際送進 terminal 的命令:不含 `cd`,供 tooltip 顯示。 */
export function buildRunCommand(pm: PackageManager, script: string): string {
    return `${pm} run ${quoteShellArg(script)}`;
}

/** 送進 terminal 的整行:自帶 `cd`,重用的 terminal 即使 cwd 被改過也在正確目錄執行。 */
export function buildTerminalLine(
    packageDir: string,
    pm: PackageManager,
    script: string
): string {
    return `cd ${quoteShellArg(packageDir)} && ${buildRunCommand(pm, script)}`;
}
