// Tree provider 的過濾行為。`vscode` 只 mock 到 tree item 需要的表面,
// settings 與檔案系統掃描則整包換掉,讓測試只針對「過濾字串如何影響樹」。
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
        workspace: {
        },
    };
});

import { describe, it, expect, vi, beforeEach } from "vitest";
import * as os from "node:os";
import {
    normalizeEntrySelectors,
    normalizeHiddenRules,
    type CLIEntry,
    type EntrySelector,
    type HiddenRule,
} from "../src/cliLauncher/entries";
import type { GitFolderStatus } from "../src/cliLauncher/gitStatus";
import type { ScannedFolder } from "../src/cliLauncher/scan";

const HOME = os.homedir();

let pinned: CLIEntry[] = [];
let selectors: EntrySelector[] = [];
let scanned: ScannedFolder[] = [];
/** `superset.cliLauncher.hidden` 的 normalized literal / Regex rules。 */
let hidden: HiddenRule[] = [];
/** Focused scope 回傳的目前 repo 與 submodule。 */
let currentRepo: ScannedFolder[] = [];
/** 預設 discovery 中具備自身 `.git` marker 的路徑。 */
let repositoryPaths = new Set<string>();
/** 路徑 → git 分支與行數增減;沒有列出的路徑代表不是 repository。 */
let gitStatus = new Map<string, GitFolderStatus>();
let gitReads = 0;
/** 每次 `pullGitFolders` 收到的路徑批次;`Refresh` 才會有值。 */
let pulled: string[][] = [];

interface FakeTrackedTerminal {
    id: string;
    path: string;
    phase: "idle" | "pending" | "running";
    terminal: {
        name: string;
        show: ReturnType<typeof vi.fn>;
    };
}

class FakeTerminalSource {
    private readonly records = new Map<string, FakeTrackedTerminal[]>();
    private readonly listeners = new Set<(path: string) => void>();

    readonly onDidChange = (listener: (path: string) => void) => {
        this.listeners.add(listener);
        return { dispose: () => this.listeners.delete(listener) };
    };

    getByPath(path: string): FakeTrackedTerminal[] {
        return this.records.get(path) ?? [];
    }

    countUnderPath(path: string): number {
        let count = 0;
        for (const [trackedPath, records] of this.records) {
            if (trackedPath === path || trackedPath.startsWith(`${path}/`)) {
                count += records.length;
            }
        }
        return count;
    }

    set(path: string, records: FakeTrackedTerminal[]): void {
        this.records.set(path, records);
        for (const listener of this.listeners) {
            listener(path);
        }
    }
}

type ProviderWithTerminalSource = new (
    source: FakeTerminalSource,
    intervalMs?: number,
    initialSyncFilter?: "all" | "unsynced",
    initialScope?: "all" | "focused"
) => InstanceType<typeof CLILauncherTreeProvider>;

function allModeProvider() {
    return new CLILauncherTreeProvider(undefined, undefined, "all", "all");
}

function providerWith(source: FakeTerminalSource) {
    const Provider =
        CLILauncherTreeProvider as unknown as ProviderWithTerminalSource;
    return new Provider(source, undefined, "all", "all");
}

/** 自動重刷測試用:縮短間隔,不必等真正的 5 分鐘。 */
function withInterval(intervalMs: number) {
    const Provider = CLILauncherTreeProvider as unknown as ProviderWithTerminalSource;
    return new Provider(new FakeTerminalSource(), intervalMs, "all", "all");
}

function tracked(
    id: string,
    path: string,
    name: string,
    phase: FakeTrackedTerminal["phase"]
): FakeTrackedTerminal {
    return {
        id,
        path,
        phase,
        terminal: { name, show: vi.fn() },
    };
}

vi.mock("../src/cliLauncher/config", () => ({
    loadEntries: () => pinned,
    loadEntrySelectors: () => selectors,
    loadRoots: () => [`${HOME}/projects`],
    loadHiddenRules: () => hidden,
}));

vi.mock("../src/cliLauncher/currentRepo", () => ({
    readCurrentRepoFolders: async () => currentRepo,
}));

vi.mock("../src/cliLauncher/scan", () => ({
    scanRoots: async () => scanned,
}));

vi.mock("../src/cliLauncher/repositoryDiscovery", () => ({
    filterRepositoryFolders: async (folders: ScannedFolder[]) =>
        folders.flatMap((folder) => {
            const children = folder.children.filter((child) =>
                repositoryPaths.has(child.path)
            );
            return repositoryPaths.has(folder.entry.path) || children.length > 0
                ? [{ entry: folder.entry, children }]
                : [];
        }),
}));

// 只換掉會 spawn `git` 的那一支;格式化仍走真實實作,description 的字串格式
// 才會被這裡的斷言釘住。
vi.mock("../src/cliLauncher/gitStatus", async (importOriginal) => ({
    ...(await importOriginal<typeof import("../src/cliLauncher/gitStatus")>()),
    pullGitFolders: async (dirs: readonly string[]) => {
        pulled.push([...dirs]);
    },
    readGitFolderStatusMap: async (dirs: readonly string[]) => {
        gitReads += 1;
        return new Map(
            dirs
                .filter((dir) => gitStatus.has(dir))
                .map((dir) => [dir, gitStatus.get(dir)!])
        );
    },
}));

const {
    AUTO_REFRESH_INTERVAL_MS,
    CLILauncherTreeProvider,
    REFRESH_DEBOUNCE_MS,
} = await import("../src/cliLauncher/tree");

function entry(target: string, label?: string): CLIEntry {
    return {
        id: target,
        label: label ?? target.slice(target.lastIndexOf("/") + 1),
        path: target,
    };
}

beforeEach(() => {
    pinned = [entry("/opt/tools/cli", "Ops CLI")];
    selectors = normalizeEntrySelectors(pinned, HOME);
    scanned = [
        {
            entry: entry(`${HOME}/projects/platform`),
            children: [
                entry(`${HOME}/projects/platform/superset`),
                entry(`${HOME}/projects/platform/gateway`),
            ],
        },
        {
            entry: entry(`${HOME}/projects/ai`),
            children: [entry(`${HOME}/projects/ai/sessiond`)],
        },
    ];
    repositoryPaths = new Set(
        scanned.flatMap((folder) => [
            folder.entry.path,
            ...folder.children.map((child) => child.path),
        ])
    );
    gitStatus = new Map();
    gitReads = 0;
    pulled = [];
    hidden = [];
    currentRepo = [];
});

describe("CLILauncherTreeProvider", () => {
    it("defaults to the current repo and the all sync filter", () => {
        const provider = new CLILauncherTreeProvider();
        expect(provider.getScope()).toBe("focused");
        expect(provider.getSyncFilter()).toBe("all");
        provider.dispose();
    });

    it("lists pinned entries before scanned folders", async () => {
        const provider = allModeProvider();

        const items = await provider.getChildren();
        expect(items.map((item) => item.label)).toEqual([
            "Ops CLI",
            "platform",
            "ai",
        ]);
        provider.dispose();
    });

    it("resolves parents and exposes the displayed roots so rows can be revealed", async () => {
        const source = new FakeTerminalSource();
        const platform = `${HOME}/projects/platform`;
        source.set(platform, [tracked("t1", platform, "claude", "idle")]);
        const provider = providerWith(source);

        const roots = await provider.getChildren();
        const reads = gitReads;
        expect(provider.getRootItems()).toBe(roots);
        expect(gitReads).toBe(reads);
        expect(provider.getParent(roots[1])).toBeUndefined();

        const children = await provider.getChildren(roots[1]);
        expect(children).toHaveLength(3);
        for (const child of children) {
            expect(provider.getParent(child)).toBe(roots[1]);
        }
        provider.dispose();
    });

    it("shows the current repo and its submodules while Scope is focused", async () => {
        const platform = `${HOME}/projects/platform`;
        currentRepo = [
            {
                entry: entry(platform),
                children: [
                    entry(`${platform}/gateway`),
                    entry(`${platform}/superset`),
                ],
            },
        ];
        const provider = new CLILauncherTreeProvider(
            undefined,
            undefined,
            "all",
            "focused"
        );

        const items = await provider.getChildren();
        expect(items.map((item) => item.label)).toEqual(["platform"]);
        expect(items[0].contextValue).toBe("superset.cliLauncher.folder");

        const children = await provider.getChildren(items[0]);
        expect(children.map((item) => item.label)).toEqual([
            "gateway",
            "superset",
        ]);
        expect(children.map((item) => item.contextValue)).toEqual([
            "superset.cliLauncher.folder",
            "superset.cliLauncher.folder",
        ]);
        provider.dispose();
    });

    it("keeps the full catalog while Scope is all", async () => {
        currentRepo = [
            {
                entry: entry(`${HOME}/projects/platform`),
                children: [entry(`${HOME}/projects/platform/superset`)],
            },
        ];
        const provider = allModeProvider();

        const items = await provider.getChildren();
        expect(items.map((item) => item.label)).toEqual([
            "Ops CLI",
            "platform",
            "ai",
        ]);
        expect(items[0].contextValue).toBe("superset.cliLauncher.entry");
        const platformChildren = await provider.getChildren(items[1]);
        expect(platformChildren.map((item) => item.contextValue)).toEqual([
            "superset.cliLauncher.folder",
            "superset.cliLauncher.folder",
        ]);
        provider.dispose();
    });

    it("shows only repositories by default while explicit entries can add non-repositories", async () => {
        const category = `${HOME}/projects/platform`;
        const repository = `${category}/superset`;
        const explicitRegex = `${category}/notes`;
        const directRepository = `${HOME}/projects/direct-repo`;
        const plainChild = `${directRepository}/plain-child`;
        const omitted = `${HOME}/projects/archive`;
        const explicitLiteral = `${HOME}/projects/scratch`;
        scanned = [
            {
                entry: entry(category),
                children: [entry(repository), entry(explicitRegex)],
            },
            {
                entry: entry(directRepository),
                children: [entry(plainChild)],
            },
            { entry: entry(omitted), children: [] },
            { entry: entry(explicitLiteral), children: [] },
        ];
        repositoryPaths = new Set([repository, directRepository]);
        selectors = normalizeEntrySelectors(
            [
                { path: explicitLiteral, label: "Scratch" },
                { regex: "(?:^|/)notes$" },
            ],
            HOME
        );

        const provider = allModeProvider();
        const items = await provider.getChildren();

        expect(items.map((item) => item.label)).toEqual([
            "Scratch",
            "notes",
            "platform",
            "direct-repo",
        ]);
        expect(
            (await provider.getChildren(items[2])).map((item) => item.label)
        ).toEqual(["superset"]);
        expect(await provider.getChildren(items[3])).toEqual([]);
        provider.dispose();
    });

    it("describes each row with its branch and line deltas", async () => {
        gitStatus.set("/opt/tools/cli", {
            branch: "release",
            added: 12,
            removed: 3,
            ahead: 0,
            behind: 0,
            hasUpstream: true,
        });
        gitStatus.set(`${HOME}/projects/platform`, {
            branch: "master",
            added: 0,
            removed: 0,
            ahead: 0,
            behind: 0,
            hasUpstream: true,
        });

        const provider = allModeProvider();
        const items = await provider.getChildren();

        expect(items.map((item) => item.description)).toEqual([
            "release↑0↓0(+12,-3)", // 釘選的 repo
            "master↑0↓0", // 零改動:領先／落後仍要顯示,行數增減省略
            "", // 不是 repository
        ]);
        provider.dispose();
    });

    it("drops the divergence for a branch without an upstream", async () => {
        gitStatus.set(`${HOME}/projects/platform`, {
            branch: "w-local",
            added: 0,
            removed: 0,
            ahead: 0,
            behind: 0,
            hasUpstream: false,
        });

        const provider = allModeProvider();
        const items = await provider.getChildren();

        expect(items[1].description).toBe("w-local");
        expect(items[1].tooltip).toEqual({
            value: "`w-local`\n\nCLI terminals: 0",
        });
        provider.dispose();
    });

    it("keeps the tooltip to git status and terminal count", async () => {
        gitStatus.set("/opt/tools/cli", {
            branch: "release",
            added: 2,
            removed: 1,
            ahead: 0,
            behind: 0,
            hasUpstream: true,
        });
        const source = new FakeTerminalSource();
        source.set("/opt/tools/cli", [
            tracked("t-1", "/opt/tools/cli", "Ops CLI · claude", "idle"),
        ]);
        const provider = providerWith(source);

        const items = await provider.getChildren();
        expect(items[0].tooltip).toEqual({
            value: "`release↑0↓0(+2,-1)`\n\nCLI terminals: 1",
        });
        // 不是 repository 的資料夾只剩 terminal 數。
        expect(items[2].tooltip).toEqual({ value: "CLI terminals: 0" });
        provider.dispose();
    });

    it("re-scans on an interval only while the view is visible", async () => {
        vi.useFakeTimers();
        try {
            const provider = withInterval(1000);
            let refreshes = 0;
            provider.onDidChangeTreeData(() => {
                refreshes += 1;
            });

            // 隱藏時不排 timer:掃描沒有快取,看不見的面板重掃是純浪費。
            vi.advanceTimersByTime(3000);
            expect(refreshes).toBe(0);

            provider.setVisible(true);
            vi.advanceTimersByTime(2500);
            expect(refreshes).toBe(2);

            provider.setVisible(false);
            vi.advanceTimersByTime(5000);
            expect(refreshes).toBe(2);

            provider.setVisible(true);
            provider.dispose();
            vi.advanceTimersByTime(5000);
            expect(refreshes).toBe(2);
        } finally {
            vi.useRealTimers();
        }
    });

    it("defaults to a 30s auto refresh", () => {
        expect(AUTO_REFRESH_INTERVAL_MS).toBe(300_000);
    });

    it("pulls the rows already on screen and redraws twice", async () => {
        const provider = allModeProvider();
        const items = await provider.getChildren();
        await provider.getChildren(items[1]); // 展開第二層,它也要一起 pull
        let refreshes = 0;
        provider.onDidChangeTreeData(() => {
            refreshes += 1;
        });

        await provider.refreshWithPull();

        expect(pulled).toEqual([
            [
                "/opt/tools/cli",
                `${HOME}/projects/platform`,
                `${HOME}/projects/ai`,
                `${HOME}/projects/platform/superset`,
                `${HOME}/projects/platform/gateway`,
            ],
        ]);
        // 先重畫一次不等網路,pull 完再重畫一次讓分支與領先／落後跟上。
        expect(refreshes).toBe(2);
        provider.dispose();
    });

    it("does not pull when nothing has been materialised yet", async () => {
        const provider = allModeProvider();

        await provider.refreshWithPull();

        expect(pulled).toEqual([]);
        provider.dispose();
    });

    it("applies literal hidden rules to the resolved scan catalog", async () => {
        hidden = normalizeHiddenRules(
            [`${HOME}/projects/platform`],
            HOME
        );
        const provider = allModeProvider();
        const items = await provider.getChildren();

        expect(items.map((item) => item.label)).toEqual(["Ops CLI", "ai"]);
        provider.dispose();
    });

    it("expands Regex entries before scanned folders and renders them as scan-derived rows", async () => {
        selectors = normalizeEntrySelectors(
            [
                { regex: "(?:^|/)superset$" },
                { path: "/opt/tools/cli", label: "Ops CLI" },
            ],
            HOME
        );
        const provider = allModeProvider();
        const items = await provider.getChildren();

        expect(items.map((item) => item.label)).toEqual([
            "superset",
            "Ops CLI",
            "platform",
            "ai",
        ]);
        expect(items[0].contextValue).toBe(
            "superset.cliLauncher.folder"
        );
        const platformChildren = await provider.getChildren(items[2]);
        expect(platformChildren.map((item) => item.label)).toEqual([
            "gateway",
        ]);
        provider.dispose();
    });

    it("lets hidden Regex rules suppress Dynamic Entries but not literal entries", async () => {
        const target = `${HOME}/projects/platform/superset`;
        selectors = normalizeEntrySelectors(
            [
                { regex: "(?:^|/)superset$" },
                { path: target, label: "Explicit Superset" },
            ],
            HOME
        );
        hidden = normalizeHiddenRules(
            [{ regex: "(?:^|/)superset$" }],
            HOME
        );
        const provider = allModeProvider();
        const items = await provider.getChildren();

        expect(items.map((item) => item.label)).toEqual([
            "Explicit Superset",
            "platform",
            "ai",
        ]);
        expect(items[0].contextValue).toBe(
            "superset.cliLauncher.entry"
        );
        provider.dispose();
    });

    it("describes second layer rows with their own branch", async () => {
        gitStatus.set(`${HOME}/projects/platform/superset`, {
            branch: "w-cli-git",
            added: 4,
            removed: 0,
            ahead: 0,
            behind: 0,
            hasUpstream: true,
        });

        const provider = allModeProvider();
        const items = await provider.getChildren();
        const children = await provider.getChildren(items[1]);

        // 資料夾預設展開:兩層狀態必須一次批次讀完。
        expect(gitReads).toBe(1);
        expect(children.map((item) => item.description)).toEqual([
            "w-cli-git↑0↓0(+4,-0)",
            "",
        ]);
        provider.dispose();
    });

    it("shows terminal count before git and renders focusable terminal children", async () => {
        gitStatus.set("/opt/tools/cli", {
            branch: "release",
            added: 2,
            removed: 1,
            ahead: 0,
            behind: 0,
            hasUpstream: true,
        });
        const source = new FakeTerminalSource();
        source.set("/opt/tools/cli", [
            tracked("t-1", "/opt/tools/cli", "Ops CLI · claude", "pending"),
            tracked("t-2", "/opt/tools/cli", "Ops CLI · agy", "idle"),
        ]);
        const provider = providerWith(source);

        const [pathItem] = await provider.getChildren();
        expect(pathItem.description).toBe("🟡 2 · release↑0↓0(+2,-1)");
        expect(pathItem.collapsibleState).toBe(2); // Expanded
        // icon 固定色,不跟 count 來源聯動。
        expect(pathItem.iconPath).toEqual({
            id: "folder",
            color: { id: "charts.blue" },
        });

        const children = await provider.getChildren(pathItem);
        expect(children.map((item) => item.label)).toEqual([
            "Ops CLI · claude",
            "Ops CLI · agy",
        ]);
        expect(children.map((item) => item.description)).toEqual([
            "running",
            "idle",
        ]);
        expect(children.map((item) => item.iconPath)).toEqual([
            { id: "terminal", color: { id: "charts.blue" } },
            { id: "terminal", color: { id: "charts.blue" } },
        ]);
        expect(children[0].command).toEqual({
            command: "superset.focus",
            title: "Focus Terminal",
            arguments: [source.getByPath("/opt/tools/cli")[0].terminal],
        });

        source.set("/opt/tools/cli", [
            tracked("t-1", "/opt/tools/cli", "Ops CLI · claude", "idle"),
            tracked("t-2", "/opt/tools/cli", "Ops CLI · agy", "idle"),
        ]);
        expect(children[0].description).toBe("idle");
        provider.dispose();
    });

    it("lists terminals before nested folders and refreshes status without rereading git", async () => {
        const source = new FakeTerminalSource();
        const provider = providerWith(source);
        const items = await provider.getChildren();
        const platform = items[1];
        const readsAfterRoot = gitReads;

        source.set(`${HOME}/projects/platform`, [
            tracked(
                "t-3",
                `${HOME}/projects/platform`,
                "platform · agy",
                "running"
            ),
        ]);

        expect(gitReads).toBe(readsAfterRoot);
        expect(platform.description).toBe("🟡 1");
        const children = await provider.getChildren(platform);
        expect(children.map((item) => item.label)).toEqual([
            "platform · agy",
            "superset",
            "gateway",
        ]);
        provider.dispose();
    });

    it("sums descendant terminal counts into the ancestor rows", async () => {
        const source = new FakeTerminalSource();
        const provider = providerWith(source);
        const items = await provider.getChildren();
        const platform = items[1];
        const [superset] = await provider.getChildren(platform);

        source.set(`${HOME}/projects/platform/superset`, [
            tracked(
                "t-4",
                `${HOME}/projects/platform/superset`,
                "superset · claude",
                "running"
            ),
        ]);

        // 自己開的是 🟡;父列數字全來自子資料夾,所以換成 🔵。icon 維持固定色。
        expect(superset.description).toBe("🟡 1");
        expect(platform.description).toBe("🔵 1");
        expect(superset.iconPath).toEqual({
            id: "folder",
            color: { id: "charts.blue" },
        });
        expect(platform.iconPath).toEqual({
            id: "folder",
            color: { id: "charts.blue" },
        });
        expect(platform.tooltip).toEqual({ value: "CLI terminals: 1" });
        // 父列的數字含子孫,但展開後只會列出屬於它自己的 terminal (這裡是 0)。
        expect(
            (await provider.getChildren(platform)).map((item) => item.label)
        ).toEqual(["superset", "gateway"]);
        // 只有祖先鏈受影響,同層的其他 root 維持原樣。
        expect(items[2].description).toBe("");

        // 重新建立整棵樹時同樣要算進去,不能只在 terminal 事件路徑成立。
        provider.refresh();
        const rebuilt = await provider.getChildren();
        expect(rebuilt[1].description).toBe("🔵 1");
        provider.dispose();
    });

    it("keeps the own-terminal mark when the count mixes both levels", async () => {
        const source = new FakeTerminalSource();
        const provider = providerWith(source);
        const items = await provider.getChildren();
        const platform = items[1];

        source.set(`${HOME}/projects/platform`, [
            tracked(
                "t-5",
                `${HOME}/projects/platform`,
                "platform · agy",
                "idle"
            ),
        ]);
        source.set(`${HOME}/projects/platform/superset`, [
            tracked(
                "t-6",
                `${HOME}/projects/platform/superset`,
                "superset · claude",
                "running"
            ),
        ]);

        expect(platform.description).toBe("🟡 2");
        provider.dispose();
    });

    it("filters unsynced while keeping parents with matching children visible", async () => {
        const clean = {
            branch: "master",
            added: 0,
            removed: 0,
            ahead: 0,
            behind: 0,
            hasUpstream: true,
            hasUncommitted: false,
        };
        const ahead = {
            ...clean,
            ahead: 1,
        };
        const dirty = {
            ...clean,
            hasUncommitted: true,
        };

        // /opt/tools/cli is synced
        gitStatus.set("/opt/tools/cli", clean);
        // platform itself is a synced repo, but its unexpanded child superset is dirty
        gitStatus.set(`${HOME}/projects/platform`, clean);
        gitStatus.set(`${HOME}/projects/platform/superset`, dirty);
        gitStatus.set(`${HOME}/projects/platform/gateway`, clean);
        // ai has ahead status itself and synced child sessiond
        gitStatus.set(`${HOME}/projects/ai`, ahead);
        gitStatus.set(`${HOME}/projects/ai/sessiond`, clean);

        const provider = new CLILauncherTreeProvider(
            undefined,
            undefined,
            "unsynced",
            "all"
        );
        expect(provider.getSyncFilter()).toBe("unsynced");

        // unsynced: platform still shows because unexpanded child superset is dirty;
        // ai shows because ai itself is ahead; synced Ops CLI is hidden.
        const unsyncedItems = await provider.getChildren();
        expect(unsyncedItems.map((i) => i.label)).toEqual(["platform", "ai"]);
        expect(unsyncedItems[0].collapsibleState).toBe(2); // Expanded by default
        expect(
            (await provider.getChildren(unsyncedItems[0])).map((i) => i.label)
        ).toEqual(["superset"]);
        expect(await provider.getChildren(unsyncedItems[1])).toEqual([]);

        // copy: only paths matching the filter, without the navigation parent.
        const copied = async () =>
            (await provider.listFilteredEntries()).map(({ path }) => path);
        expect(await copied()).toEqual([
            `${HOME}/projects/platform/superset`,
            `${HOME}/projects/ai`,
        ]);
        currentRepo = [
            {
                entry: entry(`${HOME}/projects/platform`),
                children: [
                    entry(`${HOME}/projects/platform/superset`),
                    entry(`${HOME}/projects/platform/gateway`),
                ],
            },
        ];
        provider.setScope("focused");
        expect(await copied()).toEqual([`${HOME}/projects/platform/superset`]);
        provider.setSyncFilter("all");
        expect(await copied()).toEqual([
            `${HOME}/projects/platform`,
            `${HOME}/projects/platform/superset`,
            `${HOME}/projects/platform/gateway`,
        ]);
        provider.setScope("all");
        expect(await copied()).toHaveLength(6);

        // all: shows everything without filtering
        provider.setSyncFilter("all");
        expect((await provider.getChildren()).map((i) => i.label)).toEqual([
            "Ops CLI",
            "platform",
            "ai",
        ]);

        provider.dispose();
    });

    it("shows a spinner icon on the repo item while syncing", async () => {
        const provider = allModeProvider();
        const changedEvents: unknown[] = [];
        const sub = provider.onDidChangeTreeData((event) => {
            changedEvents.push(event);
        });

        const platformPath = `${HOME}/projects/platform`;
        const items = await provider.getChildren();
        const platform = items[1];
        expect((platform.iconPath as { id: string }).id).toBe("folder");

        // Starting sync switches icon to sync~spin and fires only that item.
        provider.setPathSyncing(platformPath, true);
        expect((platform.iconPath as { id: string }).id).toBe("sync~spin");
        expect(changedEvents).toEqual([[platform]]);

        // Overlapping sync keeps spinning until all complete.
        provider.setPathSyncing(platformPath, true);
        expect(changedEvents).toHaveLength(1);

        // Spinner stays active across a full re-render.
        const refreshed = await provider.getChildren();
        expect((refreshed[1].iconPath as { id: string }).id).toBe("sync~spin");

        // First completion keeps spinning.
        provider.setPathSyncing(platformPath, false);
        expect((refreshed[1].iconPath as { id: string }).id).toBe("sync~spin");
        expect(changedEvents).toHaveLength(1);

        // Final completion restores folder icon.
        provider.setPathSyncing(platformPath, false);
        expect((refreshed[1].iconPath as { id: string }).id).toBe("folder");
        expect(changedEvents).toHaveLength(2);
        expect(changedEvents[1]).toEqual([refreshed[1]]);

        sub.dispose();
        provider.dispose();
    });

    it("refreshes git status immediately when visible and defers until shown when hidden", async () => {
        vi.useFakeTimers();
        const provider = allModeProvider();
        try {
            const platformPath = `${HOME}/projects/platform`;
            gitStatus.set(platformPath, {
                branch: "master",
                added: 0,
                removed: 0,
                ahead: 0,
                behind: 0,
                hasUpstream: true,
            });
            const items = await provider.getChildren();
            const platform = items[1];
            expect(platform.description).toBe("master↑0↓0");
            expect(gitReads).toBe(1);

            // While hidden: update git status & notify -> no immediate read.
            gitStatus.set(platformPath, {
                branch: "master",
                added: 3,
                removed: 1,
                ahead: 0,
                behind: 0,
                hasUpstream: true,
            });
            provider.notifyChange(`${platformPath}/src/file.ts`);
            await vi.advanceTimersByTimeAsync(REFRESH_DEBOUNCE_MS + 50);
            expect(gitReads).toBe(1);

            // Showing the view triggers the deferred refresh immediately.
            const changedEvents: unknown[] = [];
            const sub = provider.onDidChangeTreeData((event) => {
                changedEvents.push(event);
            });
            provider.setVisible(true);
            expect(changedEvents).toEqual([undefined]);

            // Reload items after full refresh.
            const refreshed = await provider.getChildren();
            expect(refreshed[1].description).toBe("master↑0↓0(+3,-1)");
            const readsAfterShow = gitReads;

            // Unrelated file change is ignored.
            provider.notifyChange("/completely/different/repo/a.ts");
            await vi.advanceTimersByTimeAsync(REFRESH_DEBOUNCE_MS + 50);
            expect(gitReads).toBe(readsAfterShow);

            // While visible: change inside repo updates just that row after debounce.
            gitStatus.set(platformPath, {
                branch: "master",
                added: 5,
                removed: 2,
                ahead: 0,
                behind: 0,
                hasUpstream: true,
            });
            changedEvents.length = 0;
            provider.notifyChange(`${platformPath}/src/other.ts`);
            await vi.advanceTimersByTimeAsync(REFRESH_DEBOUNCE_MS + 50);
            expect(gitReads).toBe(readsAfterShow + 1);
            expect(refreshed[1].description).toBe("master↑0↓0(+5,-2)");
            expect(changedEvents).toEqual([[refreshed[1]]]);

            sub.dispose();
        } finally {
            provider.dispose();
            vi.useRealTimers();
        }
    });
});
