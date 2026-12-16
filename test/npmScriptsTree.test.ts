import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import * as path from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";

vi.mock("vscode", () => {
    class EventEmitter<T> {
        private listeners = new Set<(e: T) => void>();
        event = (listener: (e: T) => void) => {
            this.listeners.add(listener);
            return { dispose: () => this.listeners.delete(listener) };
        };
        fire(e: T) {
            for (const l of this.listeners) l(e);
        }
        dispose() {
            this.listeners.clear();
        }
    }
    return {
        EventEmitter,
        TreeItemCollapsibleState: { None: 0, Collapsed: 1, Expanded: 2 },
        TreeItem: class TreeItem {
            constructor(
                public label: string,
                public collapsibleState?: number
            ) {}
        },
        MarkdownString: class MarkdownString {
            constructor(public value: string) {}
        },
        ThemeIcon: class ThemeIcon {
            constructor(
                public id: string,
                public color?: { id: string }
            ) {}
        },
        ThemeColor: class ThemeColor {
            constructor(public id: string) {}
        },
    };
});

import type { NpmScriptRunner } from "../src/npmScripts/runner";
import type { RunState } from "../src/npmScripts/runState";
import { NpmScriptsTreeProvider, type ScriptNode } from "../src/npmScripts/tree";

describe("NpmScriptsTreeProvider", () => {
    const tempDirs: string[] = [];

    afterEach(async () => {
        await Promise.all(
            tempDirs.splice(0).map((dir) => rm(dir, { recursive: true, force: true }))
        );
    });

    it("renders single-view scripts, collapses parent/child scripts by default, and triggers only via play button", async () => {
        const root = await mkdtemp(path.join(tmpdir(), "npm-scripts-tree-"));
        tempDirs.push(root);
        await mkdir(path.join(root, "sub"), { recursive: true });
        await writeFile(
            path.join(root, "package.json"),
            JSON.stringify({
                name: "demo",
                packageManager: "pnpm@12.0.0",
                scripts: {
                    dev: "vite",
                    test: "vitest run",
                    "test:watch": "vitest",
                    "install:remote": "./install-remote.sh",
                    install: "pnpm run build",
                    "run:setup": "./run.sh",
                },
            })
        );
        await writeFile(
            path.join(root, "sub", "package.json"),
            JSON.stringify({ name: "empty", scripts: {} })
        );

        let devState: RunState = {
            phase: "running",
            startedAt: 1000,
            stopRequested: false,
        };
        let devHasLog = true;
        const listeners = new Set<(key: string) => void>();
        const fakeRunner = {
            onDidChange: (cb: (key: string) => void) => {
                listeners.add(cb);
                return { dispose: () => listeners.delete(cb) };
            },
            getState: (key: string) =>
                key.endsWith("#dev")
                    ? devState
                    : { phase: "idle", stopRequested: false },
            hasLog: (key: string) => key.endsWith("#dev") && devHasLog,
        } as unknown as NpmScriptRunner;

        const provider = new NpmScriptsTreeProvider(
            root,
            fakeRunner,
            () => 61_000
        );
        const roots = (await provider.getChildren()) as ScriptNode[];
        expect(roots.map((n) => n.script.name)).toEqual([
            "dev",
            "test",
            "install",
            "run:setup",
        ]);

        const devItem = provider.getTreeItem(roots[0]);
        expect(devItem.collapsibleState).toBe(0);
        expect(devItem.description).toBe("running · 1m");
        expect((devItem.iconPath as { id: string }).id).toBe("sync~spin");
        expect(devItem.contextValue).toBe("npmScript.running.log");
        expect(devItem.command).toBeUndefined();
        expect((devItem.tooltip as { value: string }).value).toContain("vite");
        expect((devItem.tooltip as { value: string }).value).toContain(
            "pnpm run 'dev'"
        );

        const testItem = provider.getTreeItem(roots[1]);
        expect(testItem.collapsibleState).toBe(1);
        expect(testItem.command).toBeUndefined();
        const testChildren = await provider.getChildren(roots[1]);
        expect(testChildren.map((n) => n.script.name)).toEqual(["test:watch"]);

        const installChildren = await provider.getChildren(roots[2]);
        expect(installChildren.map((n) => n.script.name)).toEqual([
            "install:remote",
        ]);

        const fired: unknown[] = [];
        provider.onDidChangeTreeData((n) => fired.push(n));
        devState = {
            phase: "success",
            startedAt: 1000,
            endedAt: 5000,
            exitCode: 0,
            stopRequested: false,
        };
        devHasLog = true;
        for (const l of listeners) l(roots[0].key);
        expect(fired).toEqual([roots[0]]);
        provider.dispose();
    });
});
