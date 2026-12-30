// CLI View Container 內的 native `Change` Tree View。
//
// Change groups、compact folders、file resources 與 inline actions 全部交給
// VS Code TreeView renderer；Extension Host 只維護目前 selection 對應的安全資料。

import * as path from "node:path";
import * as vscode from "vscode";
import { isDescendantPath, type CLIEntry } from "./entries";
import type { SCMActionService } from "./scmActions";
import type { SCMDiffProvider } from "./scmDiff";
import { resolveRepositoryPath } from "./scmPath";
import type { GitSCMRepository } from "./scmRepository";
import type {
    GitChange,
    GitChangeGroup,
    GitChangeMarker,
} from "./scmStatus";

export const CHANGE_VIEW_ID = "superset.cliLauncher.changes";

export const SCM_TREE_CONTEXT_VALUES: Record<GitChangeGroup, string> = {
    staged: "superset.cliLauncher.scm.staged",
    unstaged: "superset.cliLauncher.scm.unstaged",
    untracked: "superset.cliLauncher.scm.untracked",
};

export type SCMChangeAction = "stage" | "unstage" | "discard";

type RepositoryChanged = () => void | Promise<void>;
type ExternalChange = (repoPath: string) => void;
type Log = (message: string) => void;
type TreeNodeKind = "group" | "folder" | "change";

export const CHANGE_REFRESH_DEBOUNCE_MS = 250;

const CHANGE_GROUPS: readonly GitChangeGroup[] = [
    "staged",
    "unstaged",
    "untracked",
];

const GROUP_TITLES: Record<GitChangeGroup, string> = {
    staged: "Staged Changes",
    unstaged: "Unstaged Changes",
    untracked: "Untracked Changes",
};

const MARKER_LABELS: Record<GitChangeMarker, string> = {
    U: "Updated",
    A: "Added",
    "!": "Conflict",
    D: "Deleted",
};

interface ChangeReference {
    readonly change: GitChange;
}

interface FolderBranch {
    readonly folders: Map<string, FolderBranch>;
    readonly changes: ChangeReference[];
}

function createBranch(): FolderBranch {
    return { folders: new Map(), changes: [] };
}

function insertChange(branch: FolderBranch, change: GitChange): void {
    const parts = change.path.split("/");
    parts.pop();
    let current = branch;
    for (const segment of parts) {
        if (segment === "") {
            continue;
        }
        let next = current.folders.get(segment);
        if (!next) {
            next = createBranch();
            current.folders.set(segment, next);
        }
        current = next;
    }
    current.changes.push({ change });
}

function displayPath(change: GitChange): string {
    return change.originalPath
        ? `${change.originalPath} → ${change.path}`
        : change.path;
}

function describeError(error: unknown): string {
    return error instanceof Error ? error.message : String(error);
}

function supportsAction(
    group: GitChangeGroup,
    action: SCMChangeAction
): boolean {
    if (action === "discard") {
        return true;
    }
    return group === "staged" ? action === "unstage" : action === "stage";
}

function toNodeID(value: unknown): string | undefined {
    if (typeof value !== "object" || value === null) {
        return undefined;
    }
    const id = (value as { scmNodeID?: unknown }).scmNodeID;
    return typeof id === "string" ? id : undefined;
}

export class SCMTreeItem extends vscode.TreeItem {

    constructor(
        readonly scmNodeID: string,
        readonly kind: TreeNodeKind,
        readonly group: GitChangeGroup,
        readonly changes: readonly GitChange[],
        label: string,
        collapsibleState: vscode.TreeItemCollapsibleState
    ) {
        super(label, collapsibleState);
        this.contextValue = SCM_TREE_CONTEXT_VALUES[group];
    }
}

export class CLIChangesTreeProvider
    implements vscode.TreeDataProvider<SCMTreeItem>, vscode.Disposable
{
    private readonly treeEmitter = new vscode.EventEmitter<
        SCMTreeItem | undefined
    >();
    readonly onDidChangeTreeData = this.treeEmitter.event;

    private readonly messageEmitter = new vscode.EventEmitter<
        string | undefined
    >();
    readonly onDidChangeMessage = this.messageEmitter.event;

    private selected: CLIEntry | undefined;
    /** 畫面上的變更清單；尚未成功載入時為 undefined。 */
    private changes: GitChange[] | undefined;
    private roots: SCMTreeItem[] = [];
    private readonly items = new Map<string, SCMTreeItem>();
    private readonly children = new Map<string, SCMTreeItem[]>();
    private revision = 0;
    private nextNodeID = 0;
    private busy = false;
    private visible = false;
    private dirty = false;
    private debounceTimer?: ReturnType<typeof setTimeout>;
    private gitWatcher?: vscode.FileSystemWatcher;
    private worktreeWatcher?: vscode.FileSystemWatcher;
    private watchedRepoPath?: string;
    private _message: string | undefined =
        "請在 Repo 選取一個 repository。";

    constructor(
        private readonly repository: GitSCMRepository,
        private readonly actions: Pick<
            SCMActionService,
            "stage" | "stageAll" | "unstage" | "discard"
        >,
        private readonly diff: Pick<SCMDiffProvider, "open">,
        private readonly onRepositoryChanged: RepositoryChanged = () =>
            undefined,
        private readonly log: Log = () => undefined,
        private readonly onExternalChange: ExternalChange = () => undefined
    ) {}

    /**
     * 由 `registerViewVisibility` 驅動。可見時啟用 file watchers,並在有待更新
     * 狀態時立刻刷新;隱藏時釋放 watcher 並標記 dirty。
     */
    setVisible(visible: boolean): void {
        if (this.visible === visible) {
            return;
        }
        this.visible = visible;
        if (!visible) {
            this.clearDebounceTimer();
            this.disposeGitWatcher();
            if (this.selected) {
                this.dirty = true;
            }
            return;
        }
        this.syncGitWatcher();
        if (this.dirty && this.selected) {
            this.dirty = false;
            void this.refresh();
        }
    }

    /**
     * 外部變更通知 (檔案存檔、.git 異動、視窗聚焦)。
     * 面板可見時立即以 debounce 刷新;隱藏時只標記 dirty,等再次顯示才刷新。
     */
    notifyChange(targetPath?: string): void {
        const selected = this.selected;
        if (!selected) {
            return;
        }
        if (
            targetPath !== undefined &&
            targetPath !== selected.path &&
            !isDescendantPath(selected.path, targetPath)
        ) {
            return;
        }
        if (!this.visible) {
            this.dirty = true;
            return;
        }
        this.clearDebounceTimer();
        this.debounceTimer = setTimeout(() => {
            this.debounceTimer = undefined;
            if (!this.visible) {
                this.dirty = true;
                return;
            }
            void this.refreshIfChanged();
        }, CHANGE_REFRESH_DEBOUNCE_MS);
        (this.debounceTimer as { unref?: () => void }).unref?.();
    }

    get message(): string | undefined {
        return this._message;
    }

    getTreeItem(element: SCMTreeItem): vscode.TreeItem {
        return element;
    }

    async getChildren(element?: SCMTreeItem): Promise<SCMTreeItem[]> {
        if (!element) {
            return [...this.roots];
        }
        return [...(this.children.get(element.scmNodeID) ?? [])];
    }

    async setSelection(entries: readonly CLIEntry[]): Promise<void> {
        const unique = [
            ...new Map(entries.map((entry) => [entry.path, entry])).values(),
        ];

        if (unique.length === 0) {
            this.revision += 1;
            this.clearTree();
            this.selected = undefined;
            this.dirty = false;
            this.clearDebounceTimer();
            this.disposeGitWatcher();
            this.setMessage("請在 Repo 選取一個 repository。");
            return;
        }
        if (unique.length > 1) {
            this.revision += 1;
            this.clearTree();
            this.selected = undefined;
            this.dirty = false;
            this.clearDebounceTimer();
            this.disposeGitWatcher();
            this.setMessage(
                "一次只能檢視一個 repository，請在 Repo 保留單一選取。"
            );
            return;
        }

        this.selected = unique[0];
        this.dirty = false;
        this.syncGitWatcher();
        await this.loadSelected();
    }

    async refresh(): Promise<void> {
        if (!this.selected) {
            this.fireTreeChange();
            return;
        }
        await this.loadSelected();
    }

    async openChange(target: unknown): Promise<void> {
        const selected = this.selected;
        const node = this.resolveNode(target);
        const change = node?.kind === "change" ? node.changes[0] : undefined;
        if (!selected || !change) {
            return;
        }

        try {
            await this.diff.open(selected.path, change);
        } catch (error: unknown) {
            const detail = describeError(error);
            this.log(`cliLauncher changes: diff failed — ${detail}`);
            await vscode.window.showErrorMessage(
                `CLI Change: 無法開啟 Diff Editor — ${detail}`
            );
        }
    }

    async runAction(action: SCMChangeAction, target: unknown): Promise<void> {
        const selected = this.selected;
        const node = this.resolveNode(target);
        if (
            this.busy ||
            !selected ||
            !node ||
            node.changes.length === 0 ||
            !supportsAction(node.group, action)
        ) {
            return;
        }

        const requestRevision = this.revision;
        if (action === "discard") {
            const count = node.changes.length;
            const choice = await vscode.window.showWarningMessage(
                `Discard ${count} change${count === 1 ? "" : "s"}? Tracked changes cannot be recovered by Git; untracked files move to Trash.`,
                { modal: true },
                "Discard"
            );
            if (
                choice !== "Discard" ||
                requestRevision !== this.revision ||
                this.selected?.path !== selected.path
            ) {
                return;
            }
        }

        await this.mutate(action, selected, () =>
            this.actions[action](selected.path, node.changes)
        );
    }

    /**
     * View title 的 `Stage All Changes`。只在清單已成功載入時執行，
     * 確保 selection 是資料夾自己的 Git repository。
     */
    async stageAll(): Promise<void> {
        const selected = this.selected;
        if (
            this.busy ||
            !selected ||
            !this.changes?.some((change) => change.group !== "staged")
        ) {
            return;
        }
        await this.mutate("stage all", selected, () =>
            this.actions.stageAll(selected.path)
        );
    }

    private async mutate(
        label: string,
        selected: CLIEntry,
        run: () => Promise<void>
    ): Promise<void> {
        this.busy = true;
        try {
            await run();
            if (this.selected?.path === selected.path) {
                await this.loadSelected();
            }
            await this.notifyRepositoryChanged();
        } catch (error: unknown) {
            const detail = describeError(error);
            this.log(`cliLauncher changes: ${label} failed — ${detail}`);
            if (this.selected?.path === selected.path) {
                await this.loadSelected();
            }
            await vscode.window.showErrorMessage(
                `CLI Change: ${label} 失敗 — ${detail}`
            );
        } finally {
            this.busy = false;
        }
    }

    dispose(): void {
        this.revision += 1;
        this.visible = false;
        this.dirty = false;
        this.clearDebounceTimer();
        this.disposeGitWatcher();
        this.selected = undefined;
        this.clearTree();
        this.treeEmitter.dispose();
        this.messageEmitter.dispose();
    }

    private clearDebounceTimer(): void {
        if (this.debounceTimer !== undefined) {
            clearTimeout(this.debounceTimer);
            this.debounceTimer = undefined;
        }
    }

    private disposeGitWatcher(): void {
        this.gitWatcher?.dispose();
        this.gitWatcher = undefined;
        this.worktreeWatcher?.dispose();
        this.worktreeWatcher = undefined;
        this.watchedRepoPath = undefined;
    }

    private syncGitWatcher(): void {
        const repoPath = this.selected?.path;
        if (!this.visible || !repoPath) {
            this.disposeGitWatcher();
            return;
        }
        if (this.watchedRepoPath === repoPath && this.gitWatcher) {
            return;
        }
        this.disposeGitWatcher();
        const pattern = new vscode.RelativePattern(
            repoPath,
            ".git/{index,HEAD,refs/**}"
        );
        const watcher = vscode.workspace.createFileSystemWatcher(pattern);
        const onGitEvent = () => {
            this.notifyChange(repoPath);
            this.onExternalChange(repoPath);
        };
        watcher.onDidChange(onGitEvent);
        watcher.onDidCreate(onGitEvent);
        watcher.onDidDelete(onGitEvent);
        this.gitWatcher = watcher;

        // 新增／刪除 untracked file 不會動到 `.git`，必須另外監看 working tree。
        const worktreeWatcher = vscode.workspace.createFileSystemWatcher(
            new vscode.RelativePattern(repoPath, "**"),
            false,
            true,
            false
        );
        const onWorktreeEvent = (uri: vscode.Uri) => {
            const segments = path
                .relative(repoPath, uri.fsPath)
                .split(path.sep);
            if (
                segments.includes(".git") ||
                segments.includes("node_modules")
            ) {
                return;
            }
            this.notifyChange(uri.fsPath);
        };
        worktreeWatcher.onDidCreate(onWorktreeEvent);
        worktreeWatcher.onDidDelete(onWorktreeEvent);
        this.worktreeWatcher = worktreeWatcher;
        this.watchedRepoPath = repoPath;
    }

    /**
     * 事件驅動的刷新：清單相同就保留現有 tree，避免 ignored build output 之類的
     * 事件讓面板反覆清空重畫。
     */
    private async refreshIfChanged(): Promise<void> {
        const selected = this.selected;
        const shown = this.changes;
        if (selected && shown) {
            const revision = this.revision;
            try {
                const latest = await this.repository.readChanges(
                    selected.path
                );
                if (
                    !this.isCurrent(revision, selected.path) ||
                    JSON.stringify(latest) === JSON.stringify(shown)
                ) {
                    return;
                }
            } catch {
                // 交給下方的完整載入顯示錯誤。
            }
            if (!this.isCurrent(revision, selected.path)) {
                return;
            }
        }
        await this.refresh();
    }

    private async loadSelected(): Promise<void> {
        const selected = this.selected;
        if (!selected) {
            return;
        }

        const revision = ++this.revision;
        this.clearTree();
        // 在 git 操作完成前設定 loading message，避免 VS Code 在「空 tree + 無 message」
        // 時顯示 loading spinner。
        this.setMessage(`正在讀取 ${selected.label}…`);

        try {
            const isRepository = await this.repository.isRepository(
                selected.path
            );
            if (!this.isCurrent(revision, selected.path)) {
                return;
            }
            if (!isRepository) {
                this.setMessage(
                    `${selected.label}：這個路徑不是 Git repository。`
                );
                return;
            }

            const changes = await this.repository.readChanges(selected.path);
            if (!this.isCurrent(revision, selected.path)) {
                return;
            }

            this.changes = changes;
            this.rebuildTree(selected.path, changes);
            this.setMessage(
                changes.length === 0 ? "沒有未提交變更。" : undefined
            );
            this.fireTreeChange();
        } catch (error: unknown) {
            if (!this.isCurrent(revision, selected.path)) {
                return;
            }
            const detail = describeError(error);
            this.log(`cliLauncher changes: refresh failed — ${detail}`);
            this.setMessage(`無法讀取 repository changes：${detail}`);
            this.fireTreeChange();
        }
    }

    private rebuildTree(
        repoPath: string,
        allChanges: readonly GitChange[]
    ): void {
        this.roots = [];
        this.items.clear();
        this.children.clear();
        this.nextNodeID = 0;

        for (const group of CHANGE_GROUPS) {
            const changes = allChanges.filter(
                (change) => change.group === group
            );
            if (changes.length === 0) {
                continue;
            }

            const groupItem = this.createItem(
                "group",
                group,
                changes,
                GROUP_TITLES[group],
                vscode.TreeItemCollapsibleState.Expanded
            );
            groupItem.description = String(changes.length);
            const branch = createBranch();
            for (const change of changes) {
                insertChange(branch, change);
            }
            const children = this.buildBranchChildren(
                repoPath,
                group,
                branch,
                []
            );
            this.children.set(groupItem.scmNodeID, children);
            this.roots.push(groupItem);
        }
    }

    private buildBranchChildren(
        repoPath: string,
        group: GitChangeGroup,
        branch: FolderBranch,
        parentSegments: readonly string[]
    ): SCMTreeItem[] {
        const folders = [...branch.folders.entries()]
            .sort(([left], [right]) => left.localeCompare(right))
            .map(([name, initialBranch]) => {
                const labelSegments = [name];
                const pathSegments = [...parentSegments, name];
                let folderBranch = initialBranch;

                while (
                    folderBranch.changes.length === 0 &&
                    folderBranch.folders.size === 1
                ) {
                    const [nextName, nextBranch] = [
                        ...folderBranch.folders.entries(),
                    ][0];
                    labelSegments.push(nextName);
                    pathSegments.push(nextName);
                    folderBranch = nextBranch;
                }

                const descendants = this.collectChanges(folderBranch);
                const item = this.createItem(
                    "folder",
                    group,
                    descendants,
                    labelSegments.join("/"),
                    vscode.TreeItemCollapsibleState.Expanded
                );
                item.resourceUri = vscode.Uri.file(
                    resolveRepositoryPath(repoPath, pathSegments.join("/"))
                );
                this.children.set(
                    item.scmNodeID,
                    this.buildBranchChildren(
                        repoPath,
                        group,
                        folderBranch,
                        pathSegments
                    )
                );
                return item;
            });

        const files = branch.changes
            .map(({ change }) => change)
            .sort((left, right) => left.path.localeCompare(right.path))
            .map((change) => {
                const item = this.createItem(
                    "change",
                    group,
                    [change],
                    path.posix.basename(change.path),
                    vscode.TreeItemCollapsibleState.None
                );
                item.description = change.marker;
                item.tooltip = `${MARKER_LABELS[change.marker]}: ${displayPath(change)}`;
                item.resourceUri = vscode.Uri.file(
                    resolveRepositoryPath(repoPath, change.path)
                );
                item.command = {
                    command: "superset.cliLauncherOpenChange",
                    title: "Open Changes",
                    arguments: [item],
                };
                return item;
            });

        return [...folders, ...files];
    }

    private collectChanges(branch: FolderBranch): GitChange[] {
        const changes = branch.changes.map(({ change }) => change);
        for (const child of branch.folders.values()) {
            changes.push(...this.collectChanges(child));
        }
        return changes.sort((left, right) => left.path.localeCompare(right.path));
    }

    private createItem(
        kind: TreeNodeKind,
        group: GitChangeGroup,
        changes: readonly GitChange[],
        label: string,
        collapsibleState: vscode.TreeItemCollapsibleState
    ): SCMTreeItem {
        const item = new SCMTreeItem(
            `${this.revision}:${this.nextNodeID++}`,
            kind,
            group,
            changes,
            label,
            collapsibleState
        );
        this.items.set(item.scmNodeID, item);
        return item;
    }

    private resolveNode(target: unknown): SCMTreeItem | undefined {
        const id = toNodeID(target);
        return id ? this.items.get(id) : undefined;
    }

    private isCurrent(revision: number, repoPath: string): boolean {
        return revision === this.revision && this.selected?.path === repoPath;
    }

    private setMessage(message: string | undefined): void {
        if (this._message === message) {
            return;
        }
        this._message = message;
        this.messageEmitter.fire(message);
    }

    private clearTree(): void {
        this.changes = undefined;
        this.roots = [];
        this.items.clear();
        this.children.clear();
        this.fireTreeChange();
    }

    private fireTreeChange(): void {
        this.treeEmitter.fire(undefined);
    }

    private async notifyRepositoryChanged(): Promise<void> {
        try {
            await this.onRepositoryChanged();
        } catch (error: unknown) {
            this.log(
                `cliLauncher changes: path refresh failed — ${describeError(error)}`
            );
        }
    }
}
