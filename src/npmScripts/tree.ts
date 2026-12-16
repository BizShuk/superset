// NPM Scripts Tree:單層視圖,若存在同名父 script (例如 `test` 與 `test:watch`),
// 子 script 收納在父 script 底下並預設摺疊,點擊展開。

import * as path from "node:path";
import * as vscode from "vscode";
import { findPackageDirs, readPackage } from "./catalog";
import {
    buildRunCommand,
    collectLockfiles,
    detectPackageManager,
} from "./packageManager";
import { scriptKey, type NpmScriptRunner, type ScriptTarget } from "./runner";
import { describeRunState, isActive, type RunPhase } from "./runState";

export interface ScriptNode extends ScriptTarget {
    readonly kind: "script";
    readonly relativeDir: string;
    readonly children: readonly ScriptNode[];
}

const PHASE_ICON: Record<RunPhase, readonly [string, string?]> = {
    idle: ["circle-large-outline"],
    starting: ["loading~spin"],
    running: ["sync~spin", "charts.blue"],
    success: ["pass", "testing.iconPassed"],
    failed: ["error", "testing.iconFailed"],
    stopped: ["debug-stop", "disabledForeground"],
    unknown: ["question"],
};

/** 尋找同 package 內最長的前綴父 script (以 `:` 分隔)。 */
function findParentName(
    name: string,
    allNames: ReadonlySet<string>
): string | undefined {
    let idx = name.lastIndexOf(":");
    while (idx > 0) {
        const prefix = name.slice(0, idx);
        if (allNames.has(prefix)) return prefix;
        idx = name.lastIndexOf(":", idx - 1);
    }
    return undefined;
}

/** 將單一 package 的 scripts 依 `parent:child` 關係組成樹 (無父 script 者維持頂層)。 */
export function groupScriptsByParent(
    flat: readonly ScriptNode[]
): ScriptNode[] {
    const allNames = new Set(flat.map((s) => s.script.name));
    const childrenByParent = new Map<string, ScriptNode[]>();
    const topLevel: ScriptNode[] = [];

    for (const node of flat) {
        const parentName = findParentName(node.script.name, allNames);
        if (parentName) {
            const list = childrenByParent.get(parentName) ?? [];
            list.push(node);
            childrenByParent.set(parentName, list);
        } else {
            topLevel.push(node);
        }
    }

    const attach = (node: ScriptNode): ScriptNode => {
        const rawChildren = childrenByParent.get(node.script.name);
        if (!rawChildren || rawChildren.length === 0) return node;
        return { ...node, children: rawChildren.map(attach) };
    };
    return topLevel.map(attach);
}

/** 掃描第一個 workspace folder 並回傳頂層 script nodes。 */
export async function loadScriptNodes(root: string): Promise<ScriptNode[]> {
    const dirs = await findPackageDirs(root);
    const groups = await Promise.all(
        dirs.map(async (packageDir): Promise<ScriptNode[]> => {
            const parsed = await readPackage(packageDir);
            if (!parsed || parsed.scripts.length === 0) return [];
            const pm = detectPackageManager(
                parsed.packageManager,
                await collectLockfiles(packageDir, root)
            );
            const packageLabel = parsed.name ?? path.basename(packageDir);
            const relativeDir = path.relative(root, packageDir) || ".";
            const flat: ScriptNode[] = parsed.scripts.map((script) => ({
                kind: "script",
                key: scriptKey(packageDir, script.name),
                packageDir,
                packageLabel,
                relativeDir,
                script,
                pm,
                children: [],
            }));
            return groupScriptsByParent(flat);
        })
    );
    return groups.flat();
}

/** 以足夠長的 fence 包住 script 原文,原文含 ``` 也不會破版。 */
function codeBlock(body: string): string {
    const longest = Math.max(
        2,
        ...[...body.matchAll(/`+/g)].map((match) => match[0].length)
    );
    const fence = "`".repeat(longest + 1);
    return `${fence}sh\n${body}\n${fence}`;
}

export function scriptTooltip(node: ScriptNode): string {
    const location =
        node.relativeDir === "." ? "" : `${node.relativeDir} · `;
    return [
        codeBlock(node.script.body),
        "",
        `${location}\`${buildRunCommand(node.pm, node.script.name)}\``,
    ].join("\n");
}

export class NpmScriptsTreeProvider
    implements vscode.TreeDataProvider<ScriptNode>, vscode.Disposable
{
    private readonly changed = new vscode.EventEmitter<
        ScriptNode | undefined
    >();
    private readonly runnerSubscription: vscode.Disposable;
    private roots: ScriptNode[] | undefined;
    private loading: Promise<ScriptNode[]> | undefined;
    private scriptsByKey = new Map<string, ScriptNode>();

    readonly onDidChangeTreeData = this.changed.event;

    constructor(
        private readonly root: string,
        private readonly runner: NpmScriptRunner,
        private readonly now: () => number = Date.now
    ) {
        this.runnerSubscription = runner.onDidChange((key) => {
            const node = this.scriptsByKey.get(key);
            if (node) this.changed.fire(node);
        });
    }

    /** 重掃 package.json;下一次 getChildren 讀到新結果。 */
    refresh(): void {
        this.roots = undefined;
        this.loading = undefined;
        this.changed.fire(undefined);
    }

    /** 只重畫 (例如更新 running 經過時間),不重掃。 */
    redraw(): void {
        this.changed.fire(undefined);
    }

    getScripts(): ScriptNode[] {
        return [...this.scriptsByKey.values()];
    }

    async getChildren(element?: ScriptNode): Promise<ScriptNode[]> {
        if (element) {
            return [...element.children];
        }
        return this.load();
    }

    getTreeItem(node: ScriptNode): vscode.TreeItem {
        const state = this.runner.getState(node.key);
        const hasLog = this.runner.hasLog(node.key);
        const item = new vscode.TreeItem(
            node.script.name,
            node.children.length > 0
                ? vscode.TreeItemCollapsibleState.Collapsed
                : vscode.TreeItemCollapsibleState.None
        );
        item.id = `script:${node.key}`;
        item.description = describeRunState(state, this.now());
        item.tooltip = new vscode.MarkdownString(scriptTooltip(node));
        const [icon, color] = PHASE_ICON[state.phase];
        item.iconPath = color
            ? new vscode.ThemeIcon(icon, new vscode.ThemeColor(color))
            : new vscode.ThemeIcon(icon);
        item.contextValue = `npmScript.${isActive(state.phase) ? "running" : "idle"}${
            hasLog ? ".log" : ""
        }`;
        return item;
    }

    dispose(): void {
        this.runnerSubscription.dispose();
        this.changed.dispose();
    }

    private async load(): Promise<ScriptNode[]> {
        if (this.roots) return this.roots;
        if (!this.loading) {
            const loading = loadScriptNodes(this.root);
            this.loading = loading;
            const roots = await loading;
            if (this.loading !== loading) return this.load();
            this.roots = roots;
            this.scriptsByKey = new Map();
            const index = (nodes: readonly ScriptNode[]) => {
                for (const node of nodes) {
                    this.scriptsByKey.set(node.key, node);
                    index(node.children);
                }
            };
            index(roots);
            return roots;
        }
        await this.loading;
        return this.load();
    }
}
