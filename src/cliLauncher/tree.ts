// 「CLI」側邊面板的 TreeDataProvider。
//
// 刻意用 native tree view 而不是 webview:`view/item/context` 的 `inline` group
// 原生支援每列多顆按鈕 (claude / agy / git pull / git push),不需要自己維護 HTML 與 CSP。
//
// 樹的形狀:root (預設 `~/projects`) 本身不是節點,top level 直接是
// `<root>/<layer1>`,展開後是 `<root>/<layer1>/<layer2>`,不再往下。
// `superset.cliLauncher.entries` 的 literal Pinned Paths 與 Regex Dynamic Entries
// 排在一般 Git repository 結果之前；兩者維持各自的移除語意。
//
// 面板可見時每 5 分鐘自動重刷一次
// (`AUTO_REFRESH_INTERVAL_MS`),讓 git 狀態跟得上外部的 commit / checkout;這一輪
// 只讀本地,不連遠端。`Refresh` (`refreshWithPull`) 才會對畫面上的 repository 跑
// `git fetch` 加 fast-forward,把落後的分支快轉到 upstream,並讓未推送／未拉取的
// commit 數反映遠端當下的狀態。
//
// 每一列的 description 顯示該路徑的 git 分支、與 upstream 的差距與行數增減
// (見 `gitStatus.ts`),
// 有 CLI-created terminal 時在最前面加 `🟡 <count>`;這個數字含子孫路徑,收合的
// 第一層才看得出底下的第二層正在跑東西。自己沒開、數字全來自子資料夾時改用
// `🔵` —— 用顏色而不是額外文字,省下 description 的橫向空間。tree item icon 固定
// 上色 (folder / terminal 皆 `charts.blue`),不跟 count 來源或 phase 聯動;來源
// 語意只留在 description 的 🟡 / 🔵。停在預設分支且零改動的資料夾不顯示 git
// 段落,完整狀態改由 tooltip 提供。tooltip 只帶 git 狀態與 terminal 數。展開
// path 後先列 terminal,再列原本的第二層資料夾；點 terminal row 沿用
// `superset.focus`。

import * as os from "node:os";
import * as vscode from "vscode";
import { buildCLILauncherCatalog } from "./catalog";
import {
    loadEntrySelectors,
    loadFocusedPaths,
    loadHiddenRules,
    loadRoots,
} from "./config";
import { isDescendantPath, type CLIEntry } from "./entries";
import { projectFocusedPaths } from "./focus";
import {
    pullGitFolders,
    formatGitFolderStatus,
    matchesSyncFilter,
    readGitFolderStatusMap,
    type GitFolderStatus,
    type SyncFilterMode,
} from "./gitStatus";
import {
    filterRepositoryFolders,
} from "./repositoryDiscovery";
import { scanRoots } from "./scan";
import type { TrackedCLITerminal } from "./terminalTracker";

/** 手動釘選的項目;只有這種才提供 `Unpin Path`。 */
export const ENTRY_CONTEXT_VALUE = "superset.cliLauncher.entry";

/** Scan-derived 資料夾；包含 Git repository 與必要的 category container。 */
export const FOLDER_CONTEXT_VALUE = "superset.cliLauncher.folder";

/** exact Focused row 的 context suffix，供 Add/Remove Focus menu 互斥顯示。 */
export const FOCUSED_CONTEXT_SUFFIX = ".focused";

function pathContextValue(base: string, focused: boolean): string {
    return focused ? `${base}${FOCUSED_CONTEXT_SUFFIX}` : base;
}

/** CLI Launcher 建立的 terminal child row，不提供 path 的 inline agent buttons。 */
export const TERMINAL_CONTEXT_VALUE = "superset.cliLauncher.terminal";

export interface CLITerminalSource {
    readonly onDidChange: vscode.Event<string>;
    /** 只屬於這個路徑本身的 terminal;展開後列出來的就是這一批。 */
    getByPath(path: string): readonly TrackedCLITerminal[];
    /** 這個路徑加上所有子孫路徑的 terminal 數;description 的數字用這個。 */
    countUnderPath(path: string): number;
}

const EMPTY_TERMINAL_SOURCE: CLITerminalSource = {
    onDidChange: () => ({ dispose: () => undefined }),
    getByPath: () => [],
    countUnderPath: () => 0,
};

/** 一列要顯示的 terminal 數量:自己的,以及含子孫的總數。 */
interface TerminalCounts {
    own: number;
    total: number;
}

/** 自己有 terminal。 */
const OWN_TERMINAL_MARK = "🟡";

/** 自己沒有,數字全來自子資料夾。 */
const DESCENDANT_TERMINAL_MARK = "🔵";

/** Tree item icon 固定色 (與 Activity Bar CLI cyan 對齊);不跟 count / phase 聯動。 */
const ITEM_ICON_COLOR = new vscode.ThemeColor("charts.blue");

const FOLDER_ICON = new vscode.ThemeIcon("folder", ITEM_ICON_COLOR);
const FOLDER_SYNCING_ICON = new vscode.ThemeIcon("sync~spin", ITEM_ICON_COLOR);
const TERMINAL_ICON = new vscode.ThemeIcon("terminal", ITEM_ICON_COLOR);

/**
 * description 只放`一個`數字 (含子孫的總數),來源改用顏色表示:自己有 terminal
 * 是 🟡,自己沒開、數字全來自底下是 🔵。用顏色而不是額外文字是為了省 description
 * 的橫向空間 —— 那一列還要塞 git 分支與行數增減。
 */
function formatPathDescription(git: string, counts: TerminalCounts): string {
    if (counts.total === 0) {
        return git;
    }
    const mark = counts.own > 0 ? OWN_TERMINAL_MARK : DESCENDANT_TERMINAL_MARK;
    const count = `${mark} ${counts.total}`;
    return git === "" ? count : `${count} · ${git}`;
}

export class CLIEntryTreeItem extends vscode.TreeItem {
    readonly children: readonly CLIEntry[];
    /** 分支、領先／落後與行數增減;不是 repository 時是空字串。 */
    private gitSummary: string;
    private terminalCounts: TerminalCounts;

    constructor(
        readonly entry: CLIEntry,
        options: {
            id: string;
            contextValue: string;
            children?: readonly CLIEntry[];
            /** 該路徑的 git 分支與行數增減;不是 repository 時省略。 */
            git?: GitFolderStatus;
            /** 這個路徑自己的 terminal 數;決定展開後有沒有 terminal rows。 */
            terminalCount?: number;
            /** 含子孫路徑的總數;省略時等於自己的數量。 */
            totalTerminalCount?: number;
            /** 是否正在執行 git pull / push;為 true 時顯示旋轉圖示。 */
            syncing?: boolean;
        }
    ) {
        const children = options.children ?? [];
        const terminalCount = options.terminalCount ?? 0;
        const hasChildren = children.length > 0 || terminalCount > 0;
        super(
            entry.label,
            hasChildren
                ? vscode.TreeItemCollapsibleState.Expanded
                : vscode.TreeItemCollapsibleState.None
        );

        this.children = children;
        this.gitSummary = formatGitFolderStatus(options.git);
        this.id = options.id;
        this.terminalCounts = {
            own: terminalCount,
            total: options.totalTerminalCount ?? terminalCount,
        };
        this.setSyncing(options.syncing ?? false);
        this.updateTerminalCount(this.terminalCounts);
        this.contextValue = options.contextValue;
        // 刻意不設 `this.command`:點擊只做選取／展開,不會直接開 terminal。
        // 要開空的 terminal 請用右鍵選單的 `Open Terminal at Path`。
    }

    setSyncing(syncing: boolean): void {
        this.iconPath = syncing ? FOLDER_SYNCING_ICON : FOLDER_ICON;
    }

    updateGitStatus(git: GitFolderStatus | undefined): void {
        this.gitSummary = formatGitFolderStatus(git);
        this.renderDescriptionAndTooltip();
    }

    /**
     * 展開狀態看`自己`的 terminal 數 (只有自己的會變成 child rows),
     * description 看`含子孫`的總數。
     */
    updateTerminalCount(counts: TerminalCounts): void {
        this.terminalCounts = counts;
        const hasChildren = this.children.length > 0 || counts.own > 0;
        this.collapsibleState = hasChildren
            ? vscode.TreeItemCollapsibleState.Expanded
            : vscode.TreeItemCollapsibleState.None;
        this.renderDescriptionAndTooltip();
    }

    private renderDescriptionAndTooltip(): void {
        this.description = formatPathDescription(
            this.gitSummary,
            this.terminalCounts
        );
        // tooltip 只回答兩件事:這個路徑現在的 git 狀態,以及開了幾個 CLI terminal。
        this.tooltip = new vscode.MarkdownString(
            [
                ...(this.gitSummary === "" ? [] : [`\`${this.gitSummary}\``]),
                `CLI terminals: ${this.terminalCounts.total}`,
            ].join("\n\n")
        );
    }
}

export class CLITerminalTreeItem extends vscode.TreeItem {
    tracked: TrackedCLITerminal;

    constructor(tracked: TrackedCLITerminal) {
        super(tracked.terminal.name, vscode.TreeItemCollapsibleState.None);
        this.tracked = tracked;
        this.id = tracked.id;
        this.iconPath = TERMINAL_ICON;
        this.update(tracked);
        this.contextValue = TERMINAL_CONTEXT_VALUE;
    }

    update(tracked: TrackedCLITerminal): void {
        this.tracked = tracked;
        this.label = tracked.terminal.name;
        this.description = tracked.phase === "idle" ? "idle" : "running";
        this.command = {
            command: "superset.focus",
            title: "Focus Terminal",
            arguments: [tracked.terminal],
        };
    }
}

export type CLILauncherTreeItem = CLIEntryTreeItem | CLITerminalTreeItem;

/**
 * 自動重刷間隔。git 分支與行數增減沒有可訂閱的事件來源,只能定期重讀;5 分鐘
 * 對「切過去看一眼」夠即時,又不至於讓 `readdir` + `git` 變成常駐負載。
 */
export const AUTO_REFRESH_INTERVAL_MS = 300_000;

/** 檔案存檔或 git 狀態變更時的 debounce 視窗,避免連續事件打爆 git。 */
export const REFRESH_DEBOUNCE_MS = 250;

/** 預設只顯示未同步的 repository,一打開就看到需要處理的項目。 */
export const DEFAULT_SYNC_FILTER: SyncFilterMode = "unsynced";

/** 路徑範圍模式:`all` (完整 catalog) / `focused` (只看 Focus list)。 */
export type ScopeMode = "all" | "focused";

/** 預設顯示完整 catalog。 */
export const DEFAULT_SCOPE_MODE: ScopeMode = "all";

export class CLILauncherTreeProvider
    implements vscode.TreeDataProvider<CLILauncherTreeItem>, vscode.Disposable
{
    private readonly changed = new vscode.EventEmitter<
        CLILauncherTreeItem | CLILauncherTreeItem[] | undefined
    >();
    private readonly terminalChangeSubscription: vscode.Disposable;
    private readonly pathItems = new Map<string, Set<CLIEntryTreeItem>>();
    private readonly terminalItems = new Map<string, CLITerminalTreeItem>();
    private readonly syncingPaths = new Map<string, number>();
    private readonly folderChildren = new WeakMap<
        CLIEntryTreeItem,
        Promise<CLIEntryTreeItem[]>
    >();
    /** 每個 child row 的上層列;top level 不在內。供 `getParent` 使用。 */
    private readonly parents = new WeakMap<
        CLILauncherTreeItem,
        CLIEntryTreeItem
    >();
    /** 最近一次交給 VS Code 的 top level 列。 */
    private rootItems: readonly CLIEntryTreeItem[] = [];
    private focusedPaths = new Set<string>();
    /** 最近一次批次讀到的兩層 git 狀態;第二層列直接取用,不再各自查詢。 */
    private gitStatus: Map<string, GitFolderStatus> = new Map();

    readonly onDidChangeTreeData = this.changed.event;

    private readonly rowsLoaded = new vscode.EventEmitter<void>();
    /** 一批列已交給 VS Code 並完成登記；此時 `TreeView.selection` 才解析得到它們。 */
    readonly onDidLoadRows = this.rowsLoaded.event;
    private rowsLoadedTimer?: ReturnType<typeof setTimeout>;

    /** View 目前可見與否;自動重刷是 UI-only work,只在可見時進行。 */
    private visible = false;
    private dirty = false;
    private refreshTimer?: ReturnType<typeof setInterval>;
    private debounceTimer?: ReturnType<typeof setTimeout>;
    private pendingFullRefresh = false;
    private readonly pendingGitPaths = new Set<string>();
    /** 是否已有一輪 pull 在跑;連按 `Refresh` 不該疊出併發連線。 */
    private pulling = false;
    /** 同步狀態篩選模式;預設只顯示未同步。 */
    private syncFilter: SyncFilterMode;
    /** 路徑範圍篩選模式;預設顯示完整 catalog。 */
    private scope: ScopeMode;

    constructor(
        private readonly terminalSource: CLITerminalSource = EMPTY_TERMINAL_SOURCE,
        private readonly autoRefreshIntervalMs: number = AUTO_REFRESH_INTERVAL_MS,
        initialSyncFilter: SyncFilterMode = DEFAULT_SYNC_FILTER,
        initialScope: ScopeMode = DEFAULT_SCOPE_MODE
    ) {
        this.syncFilter = initialSyncFilter;
        this.scope = initialScope;
        this.terminalChangeSubscription = terminalSource.onDidChange((path) => {
            this.refreshTerminalPath(path);
        });
    }

    /**
     * 由 `registerViewVisibility` 驅動。面板看不見時不重掃 —— 掃描沒有快取,
     * 隱藏的面板每 5 分鐘打一輪 `readdir` + `git` 只是純浪費。
     */
    setVisible(visible: boolean): void {
        if (this.visible === visible) {
            return;
        }
        this.visible = visible;
        if (!visible) {
            if (this.debounceTimer !== undefined) {
                clearTimeout(this.debounceTimer);
                this.debounceTimer = undefined;
                this.dirty = true;
            }
            this.pendingFullRefresh = false;
            this.pendingGitPaths.clear();
        }
        this.syncRefreshTimer();
        if (visible && this.dirty) {
            this.dirty = false;
            this.refresh();
        }
    }

    /**
     * 外部變更通知 (檔案存檔、.git 異動、視窗聚焦)。
     * 面板可見時立即以 debounce 刷新;隱藏時只標記 dirty,等再次顯示才刷新。
     */
    notifyChange(targetPath?: string): void {
        let owningPath: string | undefined;
        if (targetPath !== undefined) {
            owningPath = this.findOwningPath(targetPath);
            if (!owningPath) {
                // 不在目前顯示的 repo 內,直接忽略。
                return;
            }
        }

        if (!this.visible) {
            this.dirty = true;
            return;
        }

        if (owningPath === undefined) {
            this.pendingFullRefresh = true;
            this.pendingGitPaths.clear();
        } else if (!this.pendingFullRefresh) {
            this.pendingGitPaths.add(owningPath);
        }

        if (this.debounceTimer !== undefined) {
            clearTimeout(this.debounceTimer);
        }
        this.debounceTimer = setTimeout(() => {
            this.debounceTimer = undefined;
            this.flushPendingRefresh();
        }, REFRESH_DEBOUNCE_MS);
        (this.debounceTimer as { unref?: () => void }).unref?.();
    }

    private findOwningPath(targetPath: string): string | undefined {
        let best: string | undefined;
        for (const itemPath of this.pathItems.keys()) {
            if (itemPath === targetPath || isDescendantPath(itemPath, targetPath)) {
                if (!best || itemPath.length > best.length) {
                    best = itemPath;
                }
            }
        }
        return best;
    }

    private flushPendingRefresh(): void {
        if (!this.visible) {
            this.pendingFullRefresh = false;
            this.pendingGitPaths.clear();
            this.dirty = true;
            return;
        }
        if (this.pendingFullRefresh) {
            this.pendingFullRefresh = false;
            this.pendingGitPaths.clear();
            this.refresh();
            return;
        }
        const paths = [...this.pendingGitPaths];
        this.pendingGitPaths.clear();
        if (paths.length === 0) {
            return;
        }
        void this.refreshPathsGitStatus(paths);
    }

    private async refreshPathsGitStatus(
        paths: readonly string[]
    ): Promise<void> {
        const status = await readGitFolderStatusMap(paths);
        if (!this.visible) {
            this.dirty = true;
            return;
        }
        const updated: CLIEntryTreeItem[] = [];
        for (const targetPath of paths) {
            const items = this.pathItems.get(targetPath);
            if (!items || items.size === 0) {
                continue;
            }
            const gitStatus = status.get(targetPath);
            if (gitStatus) {
                this.gitStatus.set(targetPath, gitStatus);
            } else {
                this.gitStatus.delete(targetPath);
            }
            for (const item of items) {
                item.updateGitStatus(gitStatus);
                updated.push(item);
            }
        }
        if (updated.length > 0) {
            this.changed.fire(updated);
        }
    }

    private syncRefreshTimer(): void {
        if (this.refreshTimer !== undefined) {
            clearInterval(this.refreshTimer);
            this.refreshTimer = undefined;
        }
        if (!this.visible || this.autoRefreshIntervalMs <= 0) {
            return;
        }
        this.refreshTimer = setInterval(() => {
            this.refresh();
        }, this.autoRefreshIntervalMs);
        // 週期 timer 不得成為讓孤兒 extension host 活著的那個 handle。
        (this.refreshTimer as { unref?: () => void }).unref?.();
    }

    getSyncFilter(): SyncFilterMode {
        return this.syncFilter;
    }

    setSyncFilter(mode: SyncFilterMode): void {
        if (this.syncFilter === mode) {
            return;
        }
        this.syncFilter = mode;
        this.refresh();
    }

    getScope(): ScopeMode {
        return this.scope;
    }

    setScope(mode: ScopeMode): void {
        if (this.scope === mode) {
            return;
        }
        this.scope = mode;
        this.refresh();
    }

    setPathSyncing(path: string, syncing: boolean): void {
        const prev = this.syncingPaths.get(path) ?? 0;
        const next = syncing ? prev + 1 : Math.max(0, prev - 1);
        if (next === 0) {
            this.syncingPaths.delete(path);
        } else {
            this.syncingPaths.set(path, next);
        }
        const wasSyncing = prev > 0;
        const isSyncing = next > 0;
        if (wasSyncing === isSyncing) {
            return;
        }
        const items = this.pathItems.get(path);
        if (!items || items.size === 0) {
            return;
        }
        for (const item of items) {
            item.setSyncing(isSyncing);
        }
        this.changed.fire([...items]);
    }

    refresh(): void {
        this.dirty = false;
        this.pendingFullRefresh = false;
        this.pendingGitPaths.clear();
        if (this.debounceTimer !== undefined) {
            clearTimeout(this.debounceTimer);
            this.debounceTimer = undefined;
        }
        this.pathItems.clear();
        this.terminalItems.clear();
        this.changed.fire(undefined);
    }

    /**
     * `Refresh` 按鈕的行為:先立刻重畫一次 (路徑清單與本地 git 狀態不必等網路),
     * 再對`目前畫面上`的路徑跑 `git fetch` + fast-forward (等同
     * `git pull --ff-only`),完成後重畫第二次讓分支與領先／落後的數字反映遠端
     * 現在的狀態。
     *
     * 只處理已經材料化的列 (top level 加上展開過的第二層) —— 沒展開的資料夾
     * 使用者現在看不到,替它連遠端只是白花時間與流量。
     *
     * 同一時間只允許一輪;連按按鈕不該疊出好幾組併發連線,也不該讓同一個
     * repository 同時有兩個 git 在動工作區。
     */
    async refreshWithPull(): Promise<void> {
        const paths = [...this.pathItems.keys()];
        this.refresh();
        if (this.pulling || paths.length === 0) {
            return;
        }
        this.pulling = true;
        try {
            await pullGitFolders(paths);
        } finally {
            this.pulling = false;
        }
        this.refresh();
    }

    getTreeItem(item: CLILauncherTreeItem): vscode.TreeItem {
        return item;
    }

    async getChildren(
        item?: CLILauncherTreeItem
    ): Promise<CLILauncherTreeItem[]> {
        if (!item) {
            const items = await this.topLevelItems();
            this.rootItems = items;
            this.scheduleRowsLoaded();
            return items;
        }
        if (item instanceof CLITerminalTreeItem) {
            return [];
        }

        const terminals = this.terminalSource
            .getByPath(item.entry.path)
            .map((tracked) => this.getTerminalItem(tracked));
        const folders = await this.getFolderChildren(item);
        const children = [...terminals, ...folders];
        for (const child of children) {
            this.parents.set(child, item);
        }
        this.scheduleRowsLoaded();
        return children;
    }

    /** VS Code 在 `getChildren()` resolve 之後才登記各列，因此延到下一個 macrotask。 */
    private scheduleRowsLoaded(): void {
        clearTimeout(this.rowsLoadedTimer);
        this.rowsLoadedTimer = setTimeout(() => this.rowsLoaded.fire(), 0);
    }

    /** `TreeView.reveal()` 的必要條件;缺少時 VS Code 直接拋錯。 */
    getParent(item: CLILauncherTreeItem): CLIEntryTreeItem | undefined {
        return this.parents.get(item);
    }

    /**
     * 畫面上現有的 top level 列。`Unfold All` 用這份而不呼叫 `getChildren()`,
     * 避免重掃並讓 `pathItems` 指向沒有顯示的新列。
     */
    getRootItems(): readonly CLIEntryTreeItem[] {
        return this.rootItems;
    }

    dispose(): void {
        this.visible = false;
        this.dirty = false;
        this.pendingFullRefresh = false;
        this.pendingGitPaths.clear();
        if (this.debounceTimer !== undefined) {
            clearTimeout(this.debounceTimer);
            this.debounceTimer = undefined;
        }
        this.syncRefreshTimer();
        this.terminalChangeSubscription.dispose();
        this.pathItems.clear();
        this.terminalItems.clear();
        this.syncingPaths.clear();
        clearTimeout(this.rowsLoadedTimer);
        this.rowsLoaded.dispose();
        this.changed.dispose();
    }

    /** 第二層列只建立一次；terminal event 重用同一份結果。 */
    private getFolderChildren(
        parent: CLIEntryTreeItem
    ): Promise<CLIEntryTreeItem[]> {
        const cached = this.folderChildren.get(parent);
        if (cached) {
            return cached;
        }
        const loading = this.loadFolderChildren(parent);
        this.folderChildren.set(parent, loading);
        return loading;
    }

    private async loadFolderChildren(
        parent: CLIEntryTreeItem
    ): Promise<CLIEntryTreeItem[]> {
        return parent.children.map((child) => {
            const counts = this.terminalCounts(child.path);
            return this.registerPathItem(
                new CLIEntryTreeItem(child, {
                    id: `${parent.id}/${child.path}`,
                    contextValue: pathContextValue(
                        FOLDER_CONTEXT_VALUE,
                        this.focusedPaths.has(child.path)
                    ),
                    git: this.gitStatus.get(child.path),
                    terminalCount: counts.own,
                    totalTerminalCount: counts.total,
                    syncing: this.syncingPaths.has(child.path),
                })
            );
        });
    }

    /**
     * `Copy All Paths` 的內容:符合目前 Scope 與 Sync Filter 的路徑,順序同面板。
     * 只為了導覽而保留的第一層 (自己不符合、底下有符合的) 不算在內。
     */
    async listFilteredEntries(): Promise<CLIEntry[]> {
        const { entries, folders, focusedPaths, status } =
            await this.loadProjection();
        const focused = new Set(focusedPaths);
        return [
            ...entries.map(({ entry }) => entry),
            ...folders.flatMap((folder) => [folder.entry, ...folder.children]),
        ].filter(
            ({ path }) =>
                (this.scope === "all" || focused.has(path)) &&
                matchesSyncFilter(status.get(path), this.syncFilter)
        );
    }

    /** 掃描、套用 Scope 並讀取 git 狀態;Tree View 與複製共用同一份 projection。 */
    private async loadProjection() {
        const focusedPaths = loadFocusedPaths();
        const home = os.homedir();
        const catalog = buildCLILauncherCatalog(
            loadEntrySelectors(),
            await scanRoots(loadRoots(), home),
            loadHiddenRules(),
            home
        );
        const defaultFolders = await filterRepositoryFolders(
            catalog.folders
        );
        const projection = projectFocusedPaths(
            catalog.entries,
            defaultFolders,
            focusedPaths,
            this.scope === "focused"
        );
        const { entries, folders } = projection;

        // 一次把這一層要顯示的路徑全部問完,再分配給各列;逐列 await 會把數十次
        // git 呼叫串成序列,面板要等最後一個才畫得出來。資料夾預設展開,所以一併查詢
        // 第二層子路徑,避免每個資料夾展開時各自再 spawn 一批 git。
        const pathsToQuery = [
            ...entries.map(({ entry }) => entry.path),
            ...folders.map((folder) => folder.entry.path),
            ...folders.flatMap((folder) =>
                folder.children.map((child) => child.path)
            ),
        ];
        const status = await readGitFolderStatusMap(pathsToQuery);
        return { entries, folders, focusedPaths, status };
    }

    private async topLevelItems(): Promise<CLIEntryTreeItem[]> {
        this.pathItems.clear();
        const { entries, folders, focusedPaths, status } =
            await this.loadProjection();
        this.focusedPaths = new Set(focusedPaths);
        this.gitStatus = status;

        const visibleEntries =
            this.syncFilter === "all"
                ? entries
                : entries.filter(({ entry }) =>
                      matchesSyncFilter(status.get(entry.path), this.syncFilter)
                  );

        const items = visibleEntries.map(({ entry, source }) => {
            const counts = this.terminalCounts(entry.path);
            const baseContextValue =
                source === "literal"
                    ? ENTRY_CONTEXT_VALUE
                    : FOLDER_CONTEXT_VALUE;
            return this.registerPathItem(
                new CLIEntryTreeItem(entry, {
                    id: `${source}:${entry.path}`,
                    contextValue: pathContextValue(
                        baseContextValue,
                        this.focusedPaths.has(entry.path)
                    ),
                    git: status.get(entry.path),
                    terminalCount: counts.own,
                    totalTerminalCount: counts.total,
                    syncing: this.syncingPaths.has(entry.path),
                })
            );
        });

        for (const folder of folders) {
            let children = folder.children;
            if (this.syncFilter !== "all") {
                const matchingChildren = folder.children.filter((child) =>
                    matchesSyncFilter(status.get(child.path), this.syncFilter)
                );
                const selfMatches = matchesSyncFilter(
                    status.get(folder.entry.path),
                    this.syncFilter
                );
                if (!selfMatches && matchingChildren.length === 0) {
                    continue;
                }
                children = matchingChildren;
            }
            const counts = this.terminalCounts(folder.entry.path);
            items.push(
                this.registerPathItem(
                    new CLIEntryTreeItem(folder.entry, {
                        id: `scan:${folder.entry.path}`,
                        contextValue: pathContextValue(
                            FOLDER_CONTEXT_VALUE,
                            this.focusedPaths.has(folder.entry.path)
                        ),
                        children,
                        git: status.get(folder.entry.path),
                        terminalCount: counts.own,
                        totalTerminalCount: counts.total,
                        syncing: this.syncingPaths.has(folder.entry.path),
                    })
                )
            );
        }

        return items;
    }

    private registerPathItem(item: CLIEntryTreeItem): CLIEntryTreeItem {
        const items = this.pathItems.get(item.entry.path) ?? new Set();
        items.add(item);
        this.pathItems.set(item.entry.path, items);
        return item;
    }

    private getTerminalItem(tracked: TrackedCLITerminal): CLITerminalTreeItem {
        const existing = this.terminalItems.get(tracked.id);
        if (existing) {
            existing.update(tracked);
            return existing;
        }
        const item = new CLITerminalTreeItem(tracked);
        this.terminalItems.set(tracked.id, item);
        return item;
    }

    private terminalCounts(path: string): TerminalCounts {
        return {
            own: this.terminalSource.getByPath(path).length,
            total: this.terminalSource.countUnderPath(path),
        };
    }

    private refreshTerminalPath(path: string): void {
        const trackedTerminals = this.terminalSource.getByPath(path);
        const liveIDs = new Set(trackedTerminals.map((tracked) => tracked.id));
        const terminalItems: CLITerminalTreeItem[] = [];

        for (const tracked of trackedTerminals) {
            const item = this.terminalItems.get(tracked.id);
            if (item) {
                item.update(tracked);
                terminalItems.push(item);
            }
        }
        for (const [id, item] of this.terminalItems) {
            if (item.tracked.path === path && !liveIDs.has(id)) {
                this.terminalItems.delete(id);
            }
        }

        // 這個路徑自己的列,加上所有祖先列 —— 祖先的 `🟡` 含子孫,不跟著更新就會
        // 停在舊數字。仍然只碰受影響的列,不重掃 roots 也不重跑 git。
        const pathItems: CLIEntryTreeItem[] = [];
        for (const [itemPath, items] of this.pathItems) {
            if (itemPath !== path && !isDescendantPath(itemPath, path)) {
                continue;
            }
            const counts = this.terminalCounts(itemPath);
            for (const item of items) {
                item.updateTerminalCount(counts);
                pathItems.push(item);
            }
        }

        if (pathItems.length === 0 && terminalItems.length === 0) {
            return;
        }
        this.changed.fire([...pathItems, ...terminalItems]);
    }
}
