// package.json 探索與解析。純 Node.js,不 import `vscode`,方便以暫存目錄測試。
//
// 掃描只走第一個 workspace folder,深度有界;略過 node_modules、dot 目錄與建置輸出,
// 避免把相依套件或 build artifact 的 package.json 列進面板。

import { readdir, readFile } from "node:fs/promises";
import * as path from "node:path";

export const MAX_SCAN_DEPTH = 4;

const SKIPPED_DIRS = new Set(["node_modules", "out", "dist", "build"]);

export interface NpmScript {
    readonly name: string;
    /** package.json 裡的 script 原文。 */
    readonly body: string;
}

export interface ParsedPackage {
    readonly name?: string;
    readonly packageManager?: string;
    readonly scripts: readonly NpmScript[];
}

/** 解析 package.json 文字;格式錯誤時回 `undefined`,由呼叫端略過。 */
export function parsePackageJson(text: string): ParsedPackage | undefined {
    let raw: unknown;
    try {
        raw = JSON.parse(text);
    } catch {
        return undefined;
    }
    if (!raw || typeof raw !== "object" || Array.isArray(raw)) {
        return undefined;
    }
    const record = raw as Record<string, unknown>;
    const scripts: NpmScript[] = [];
    const rawScripts = record.scripts;
    if (rawScripts && typeof rawScripts === "object" && !Array.isArray(rawScripts)) {
        for (const [name, body] of Object.entries(rawScripts)) {
            if (typeof body === "string") {
                scripts.push({ name, body });
            }
        }
    }
    return {
        name: typeof record.name === "string" && record.name ? record.name : undefined,
        packageManager:
            typeof record.packageManager === "string"
                ? record.packageManager
                : undefined,
        scripts,
    };
}

/** 回傳 root 以下 (含 root) 所有 package.json 的目錄,依路徑排序,root 在最前。 */
export async function findPackageDirs(
    root: string,
    maxDepth = MAX_SCAN_DEPTH
): Promise<string[]> {
    const found: string[] = [];
    const walk = async (dir: string, depth: number): Promise<void> => {
        let entries;
        try {
            entries = await readdir(dir, { withFileTypes: true });
        } catch {
            return;
        }
        if (entries.some((e) => e.isFile() && e.name === "package.json")) {
            found.push(dir);
        }
        if (depth >= maxDepth) return;
        await Promise.all(
            entries
                .filter(
                    (e) =>
                        e.isDirectory() &&
                        !e.name.startsWith(".") &&
                        !SKIPPED_DIRS.has(e.name)
                )
                .map((e) => walk(path.join(dir, e.name), depth + 1))
        );
    };
    await walk(root, 0);
    return found.sort((a, b) =>
        a === root ? -1 : b === root ? 1 : a.localeCompare(b)
    );
}

export async function readPackage(
    dir: string
): Promise<ParsedPackage | undefined> {
    try {
        return parsePackageJson(
            await readFile(path.join(dir, "package.json"), "utf8")
        );
    } catch {
        return undefined;
    }
}
