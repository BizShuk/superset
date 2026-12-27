// CLI Launcher 預設 rows 的 Git repository discovery boundary。
//
// Raw scanner 刻意保留所有兩層 directory candidates，讓 explicit literal / Regex
// entries 可以選取非 repository。Catalog resolution 完成後，才由這裡把剩餘的
// ordinary scan rows 投影成 Git-only tree。

import { stat } from "node:fs/promises";
import * as path from "node:path";
import { listSubdirectories, toEntry, type ScannedFolder } from "./scan";

/** 同時 probe 的 folder 上限；大量兩層 candidates 不得一次打滿 filesystem。 */
const MAX_CONCURRENCY = 8;

export type RepositoryProbe = (dir: string) => Promise<boolean>;

/**
 * 資料夾自己是否帶有 `.git` marker。
 *
 * `.git` 可以是一般 repository 的 directory，也可以是 worktree / submodule 的
 * file。任何讀取失敗都視為不是 repository；不沿 parent directory 往上尋找。
 */
export async function hasOwnGitMarker(dir: string): Promise<boolean> {
    try {
        const marker = await stat(path.join(dir, ".git"));
        return marker.isDirectory() || marker.isFile();
    } catch {
        return false;
    }
}

async function findRepositoryPaths(
    folders: readonly ScannedFolder[],
    probe: RepositoryProbe
): Promise<Set<string>> {
    const candidates = [
        ...new Set(
            folders.flatMap((folder) => [
                folder.entry.path,
                ...folder.children.map((child) => child.path),
            ])
        ),
    ];
    const repositories = new Set<string>();
    let cursor = 0;

    async function worker(): Promise<void> {
        while (cursor < candidates.length) {
            const candidate = candidates[cursor];
            cursor += 1;
            try {
                if (await probe(candidate)) {
                    repositories.add(candidate);
                }
            } catch {
                // Discovery 是 fail-soft UI boundary；單一路徑失敗不可中止整棵樹。
            }
        }
    }

    await Promise.all(
        Array.from(
            { length: Math.min(MAX_CONCURRENCY, candidates.length) },
            () => worker()
        )
    );
    return repositories;
}

/**
 * 只保留 Git repositories。第一層非 repository 若有 repository children，仍作為
 * category container 保留；沒有可見 repository child 的非 repository 則省略。
 */
export async function filterRepositoryFolders(
    folders: readonly ScannedFolder[],
    probe: RepositoryProbe = hasOwnGitMarker
): Promise<ScannedFolder[]> {
    const repositories = await findRepositoryPaths(folders, probe);

    return folders.flatMap((folder) => {
        const children = folder.children.filter((child) =>
            repositories.has(child.path)
        );
        if (!repositories.has(folder.entry.path) && children.length === 0) {
            return [];
        }
        return [{ entry: folder.entry, children }];
    });
}

async function collectSubRepositories(
    root: string,
    maxDepth: number,
    probe: RepositoryProbe
): Promise<string[]> {
    const found: string[] = [];
    const seen = new Set<string>();

    async function walk(dir: string, depth: number): Promise<void> {
        if (depth > maxDepth) {
            return;
        }
        const subdirs = await listSubdirectories(dir);
        for (const sub of subdirs) {
            if (seen.has(sub)) {
                continue;
            }
            seen.add(sub);
            let isRepo = false;
            try {
                isRepo = await probe(sub);
            } catch {
                isRepo = false;
            }
            if (isRepo) {
                found.push(sub);
            }
            if (depth < maxDepth) {
                await walk(sub, depth + 1);
            }
        }
    }

    await walk(root, 1);
    return found.sort((left, right) =>
        path
            .basename(left)
            .localeCompare(path.basename(right), undefined, {
                sensitivity: "base",
            })
    );
}

/**
 * 掃描目前 workspace folder(s) 的 Git repositories：
 * - 若 workspace 本身有 `.git` marker，以它為 top-level 節點，children 為其下所有
 *   sub-repos（最深 `maxDepth` 層，略過 dotfile / node_modules / symlink）。
 * - 若 workspace 本身不是 repository，則掃描其下最多兩層並保留含 sub-repo 的
 *   category container。
 */
export async function scanCurrentWorkspaceRepositories(
    workspacePaths: readonly string[],
    probe: RepositoryProbe = hasOwnGitMarker,
    maxDepth = 3
): Promise<ScannedFolder[]> {
    const folders: ScannedFolder[] = [];
    const seenTopLevel = new Set<string>();

    for (const wsPath of workspacePaths) {
        if (!wsPath || seenTopLevel.has(wsPath)) {
            continue;
        }
        seenTopLevel.add(wsPath);

        let isSelfRepo = false;
        try {
            isSelfRepo = await probe(wsPath);
        } catch {
            isSelfRepo = false;
        }

        if (isSelfRepo) {
            const subRepos = await collectSubRepositories(
                wsPath,
                maxDepth,
                probe
            );
            folders.push({
                entry: toEntry(wsPath),
                children: subRepos.map(toEntry),
            });
            continue;
        }

        const layer1Dirs = await listSubdirectories(wsPath);
        const candidates: ScannedFolder[] = [];
        for (const layer1 of layer1Dirs) {
            const layer2Dirs = await listSubdirectories(layer1);
            candidates.push({
                entry: toEntry(layer1),
                children: layer2Dirs.map(toEntry),
            });
        }
        const filtered = await filterRepositoryFolders(candidates, probe);
        folders.push(...filtered);
    }

    return folders;
}
