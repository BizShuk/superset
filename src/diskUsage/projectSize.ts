// diskUsage/projectSize — recursive workspace size, skipping symbolic links.
// Symlinks are never followed nor counted: a link into ~/ or a shared cache
// would otherwise inflate the number or loop forever.

import { lstat, readdir } from "node:fs/promises";
import { join } from "node:path";
import { formatBytes } from "./usage";

/** Concurrent `readdir` / `lstat` calls in flight; keeps clear of EMFILE. */
const MAX_CONCURRENCY = 32;

export interface ProjectSize {
    readonly bytes: number;
    readonly files: number;
    /** Directories or files that could not be read and were left out. */
    readonly skipped: number;
}

export interface ProjectSizeRender {
    readonly text: string;
    readonly tooltip: string;
}

/**
 * Sum the apparent size of every regular file under `root`. Symbolic links
 * (to files or directories) are skipped; unreadable entries below the root
 * are counted in `skipped`, while an unreadable root rejects.
 */
export async function measureProjectSize(
    root: string,
    isCancelled: () => boolean = () => false
): Promise<ProjectSize> {
    let bytes = 0;
    let files = 0;
    let skipped = 0;
    const pending: Array<() => Promise<void>> = [];

    const visitDir = async (dir: string, isRoot: boolean): Promise<void> => {
        let entries;
        try {
            entries = await readdir(dir, { withFileTypes: true });
        } catch (error) {
            if (isRoot) throw error;
            skipped++;
            return;
        }
        for (const entry of entries) {
            if (entry.isSymbolicLink()) continue;
            const path = join(dir, entry.name);
            if (entry.isDirectory()) {
                pending.push(() => visitDir(path, false));
            } else if (entry.isFile()) {
                pending.push(async () => {
                    try {
                        // Await before reading `bytes`: `bytes += await x`
                        // captures the old total and loses parallel updates.
                        const { size } = await lstat(path);
                        bytes += size;
                        files++;
                    } catch {
                        skipped++;
                    }
                });
            }
        }
    };

    await visitDir(root, true);
    const worker = async (): Promise<void> => {
        for (let task = pending.pop(); task; task = pending.pop()) {
            if (isCancelled()) return;
            await task();
        }
    };
    // Workers re-check the queue after each task, so directories discovered
    // mid-walk are drained by whichever worker is still running; restart
    // until the queue is empty in case every worker finished early.
    while (pending.length > 0 && !isCancelled()) {
        await Promise.all(Array.from({ length: MAX_CONCURRENCY }, worker));
    }

    return { bytes, files, skipped };
}

export function renderProjectSize(path: string, size: ProjectSize): ProjectSizeRender {
    const skippedLine =
        size.skipped > 0 ? `Unreadable entries skipped: ${size.skipped}\n` : "";
    return {
        text: `$(folder) ${formatBytes(size.bytes)}`,
        tooltip:
            `Project size for ${path}\n` +
            `Files: ${size.files.toLocaleString("en-US")}\n` +
            skippedLine +
            "Symbolic links are not followed or counted.",
    };
}

export function renderProjectSizeScanning(path: string): ProjectSizeRender {
    return {
        text: "$(folder) …",
        tooltip: `Measuring project size for ${path}`,
    };
}

export function renderProjectSizeError(path: string, error: unknown): ProjectSizeRender {
    const message = error instanceof Error ? error.message : String(error);
    return {
        text: "$(folder) —",
        tooltip: `Project size unavailable for ${path}\n${message}`,
    };
}
