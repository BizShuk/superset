import * as crypto from "node:crypto";
import * as fs from "node:fs/promises";
import * as os from "node:os";
import * as path from "node:path";

export const DEFAULT_MEDIA_CACHE_DIR = path.join(
    os.tmpdir(),
    "superset-media-preview"
);

export const MAX_SOURCE_BYTES = 500 * 1024 * 1024; // 500 MB
export const MAX_AUTO_REENCODE_BYTES = 100 * 1024 * 1024; // 100 MB
export const MAX_CACHE_BYTES = 512 * 1024 * 1024; // 512 MB
export const CACHE_TTL_MS = 7 * 24 * 60 * 60 * 1000; // 7 days

export interface PruneCacheOptions {
    readonly maxBytes?: number;
    readonly ttlMs?: number;
    readonly nowMs?: number;
    readonly removeTmp?: boolean;
}

export interface PruneCacheResult {
    readonly removedCount: number;
    readonly remainingBytes: number;
}

/**
 * Deterministic short cache key tied to path, size, mtime, and output profile
 * so modifying the source file naturally invalidates the previous artifact.
 */
export function computeCacheKey(
    filePath: string,
    sizeBytes: number,
    mtimeMs: number,
    profile: string
): string {
    return crypto
        .createHash("sha256")
        .update(`${filePath}\0${sizeBytes}\0${mtimeMs}\0${profile}`)
        .digest("hex")
        .slice(0, 16);
}

export async function ensureCacheDir(cacheDir: string): Promise<void> {
    await fs.mkdir(cacheDir, { recursive: true });
}

export async function fileExistsNonEmpty(filePath: string): Promise<boolean> {
    try {
        const stat = await fs.stat(filePath);
        return stat.isFile() && stat.size > 0;
    } catch {
        return false;
    }
}

export async function touchFile(
    filePath: string,
    now: Date = new Date()
): Promise<void> {
    try {
        await fs.utimes(filePath, now, now);
    } catch {
        // Best-effort LRU bump; ignore races if another prune removed it.
    }
}

export async function clearCache(cacheDir: string): Promise<void> {
    await fs.rm(cacheDir, { recursive: true, force: true });
}

export async function removeTmpFiles(cacheDir: string): Promise<number> {
    let entries: string[];
    try {
        entries = await fs.readdir(cacheDir);
    } catch {
        return 0;
    }
    let removed = 0;
    for (const name of entries) {
        if (!name.includes(".tmp.")) {
            continue;
        }
        try {
            await fs.unlink(path.join(cacheDir, name));
            removed += 1;
        } catch {
            // Ignore race conditions during teardown.
        }
    }
    return removed;
}

interface CacheFileInfo {
    readonly fullPath: string;
    readonly size: number;
    readonly mtimeMs: number;
}

/**
 * Removes expired (> TTL) entries and then evicts oldest-accessed files (LRU
 * via mtimeMs) until total cache size fits under `maxBytes`.
 */
export async function pruneCache(
    cacheDir: string,
    options: PruneCacheOptions = {}
): Promise<PruneCacheResult> {
    const maxBytes = options.maxBytes ?? MAX_CACHE_BYTES;
    const ttlMs = options.ttlMs ?? CACHE_TTL_MS;
    const nowMs = options.nowMs ?? Date.now();
    const removeTmp = options.removeTmp ?? false;

    let entries: string[];
    try {
        entries = await fs.readdir(cacheDir);
    } catch {
        return { removedCount: 0, remainingBytes: 0 };
    }

    let removedCount = 0;
    const survivors: CacheFileInfo[] = [];

    for (const name of entries) {
        const fullPath = path.join(cacheDir, name);
        if (name.includes(".tmp.")) {
            if (removeTmp) {
                try {
                    await fs.unlink(fullPath);
                    removedCount += 1;
                } catch {
                    // Ignore unlink failure.
                }
            }
            continue;
        }
        try {
            const stat = await fs.stat(fullPath);
            if (!stat.isFile()) {
                continue;
            }
            if (nowMs - stat.mtimeMs > ttlMs) {
                await fs.unlink(fullPath);
                removedCount += 1;
                continue;
            }
            survivors.push({ fullPath, size: stat.size, mtimeMs: stat.mtimeMs });
        } catch {
            // Ignore unreadable or concurrently deleted files.
        }
    }

    // Oldest first for LRU eviction.
    survivors.sort((a, b) => a.mtimeMs - b.mtimeMs);
    let totalBytes = survivors.reduce((sum, item) => sum + item.size, 0);

    for (const item of survivors) {
        if (totalBytes <= maxBytes) {
            break;
        }
        try {
            await fs.unlink(item.fullPath);
            totalBytes -= item.size;
            removedCount += 1;
        } catch {
            // Ignore unlink failure.
        }
    }

    return { removedCount, remainingBytes: Math.max(0, totalBytes) };
}
