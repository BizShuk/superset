vi.mock("vscode", () => {
    class EventEmitter<T> {
        private readonly listeners = new Set<(event: T) => void>();
        readonly event = (listener: (event: T) => void) => {
            this.listeners.add(listener);
            return { dispose: () => this.listeners.delete(listener) };
        };
        fire(event: T) {
            for (const listener of this.listeners) {
                listener(event);
            }
        }
        dispose() {
            this.listeners.clear();
        }
    }

    class TreeItem {
        description?: string;
        tooltip?: string;
        contextValue?: string;
        resourceUri?: { fsPath: string; scheme: string; path: string };
        command?: { command: string; title: string; arguments?: unknown[] };

        constructor(
            public label: string,
            public collapsibleState?: number
        ) {}
    }

    const watcherEvents = {
        onDidChange: [] as Array<() => void>,
        onDidCreate: [] as Array<() => void>,
        onDidDelete: [] as Array<() => void>,
        dispose: vi.fn(),
    };
    const createFileSystemWatcher = vi.fn(() => ({
        onDidChange: (cb: () => void) => {
            watcherEvents.onDidChange.push(cb);
            return { dispose: vi.fn() };
        },
        onDidCreate: (cb: () => void) => {
            watcherEvents.onDidCreate.push(cb);
            return { dispose: vi.fn() };
        },
        onDidDelete: (cb: () => void) => {
            watcherEvents.onDidDelete.push(cb);
            return { dispose: vi.fn() };
        },
        dispose: watcherEvents.dispose,
    }));

    return {
        EventEmitter,
        TreeItem,
        TreeItemCollapsibleState: { None: 0, Collapsed: 1, Expanded: 2 },
        RelativePattern: class RelativePattern {
            constructor(
                public base: string,
                public pattern: string
            ) {}
        },
        Uri: {
            file: (fsPath: string) => ({
                scheme: "file",
                fsPath,
                path: fsPath,
            }),
        },
        workspace: {
            createFileSystemWatcher,
        },
        window: {
            showErrorMessage: vi.fn(async () => undefined),
            showWarningMessage: vi.fn(async () => "Discard"),
        },
        __testWatcherEvents: watcherEvents,
    };
});

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import * as vscode from "vscode";
import type { CLIEntry } from "../src/cliLauncher/entries";
import type { SCMActionService } from "../src/cliLauncher/scmActions";
import type { SCMDiffProvider } from "../src/cliLauncher/scmDiff";
import type { GitSCMRepository } from "../src/cliLauncher/scmRepository";
import type { GitChange } from "../src/cliLauncher/scmStatus";
import {
    CHANGE_REFRESH_DEBOUNCE_MS,
    CHANGE_VIEW_ID,
    CLIChangesTreeProvider,
    SCM_TREE_CONTEXT_VALUES,
    type SCMTreeItem,
} from "../src/cliLauncher/scmTree";

function entry(path: string, label = path.split("/").at(-1) ?? path): CLIEntry {
    return { id: path, path, label };
}

function change(
    group: GitChange["group"],
    marker: GitChange["marker"],
    path: string,
    originalPath?: string
): GitChange {
    const untracked = group === "untracked";
    const conflict = marker === "!";
    return {
        group,
        marker,
        path,
        ...(originalPath ? { originalPath } : {}),
        indexStatus: untracked
            ? "?"
            : group === "staged"
              ? "M"
              : conflict
                ? "U"
                : " ",
        workTreeStatus: untracked
            ? "?"
            : group === "staged"
              ? " "
              : conflict
                ? "U"
                : marker === "D"
                  ? "D"
                  : "M",
    };
}

function repositoryMock(): GitSCMRepository {
    return {
        isRepository: vi.fn(async () => true),
        readChanges: vi.fn(async () => []),
        stage: vi.fn(async () => undefined),
        stageAll: vi.fn(async () => undefined),
        unstage: vi.fn(async () => undefined),
        discardWorktreeChanges: vi.fn(async () => undefined),
        discardTrackedChanges: vi.fn(async () => undefined),
        isTrackedInHead: vi.fn(async () => true),
        readHeadFile: vi.fn(async () => ""),
        readIndexFile: vi.fn(async () => ""),
    };
}

function deferred<T>() {
    let resolve!: (value: T) => void;
    const promise = new Promise<T>((done) => {
        resolve = done;
    });
    return { promise, resolve };
}

describe("CLIChangesTreeProvider", () => {
    let repository: GitSCMRepository;
    let actions: Pick<
        SCMActionService,
        "stage" | "stageAll" | "unstage" | "discard"
    >;
    let diff: Pick<SCMDiffProvider, "open">;
    let onRepositoryChanged: ReturnType<typeof vi.fn>;
    let log: ReturnType<typeof vi.fn>;
    let provider: CLIChangesTreeProvider;

    beforeEach(() => {
        repository = repositoryMock();
        actions = {
            stage: vi.fn(async () => undefined),
            stageAll: vi.fn(async () => undefined),
            unstage: vi.fn(async () => undefined),
            discard: vi.fn(async () => undefined),
        };
        diff = { open: vi.fn(async () => undefined) };
        onRepositoryChanged = vi.fn(async () => undefined);
        log = vi.fn();
        provider = new CLIChangesTreeProvider(
            repository,
            actions,
            diff,
            onRepositoryChanged,
            log
        );
        vi.mocked(vscode.window.showErrorMessage).mockClear();
        vi.mocked(vscode.window.showWarningMessage).mockReset();
        vi.mocked(vscode.window.showWarningMessage).mockResolvedValue("Discard");
    });

    afterEach(() => {
        provider.dispose();
    });

    it("starts as an empty native tree with a Repo selection message", async () => {
        expect(CHANGE_VIEW_ID).toBe("superset.cliLauncher.changes");
        expect(provider.message).toContain("Repo");
        await expect(provider.getChildren()).resolves.toEqual([]);
    });

    it("does not render loading as a persistent Tree View message", async () => {
        const pendingChanges = deferred<GitChange[]>();
        vi.mocked(repository.readChanges).mockReturnValueOnce(
            pendingChanges.promise
        );
        const messages: Array<string | undefined> = [];
        const subscription = provider.onDidChangeMessage((message) => {
            messages.push(message);
        });

        const selection = provider.setSelection([entry("/repo/project")]);
        await Promise.resolve();

        expect(messages).not.toContain("Loading changes…");

        pendingChanges.resolve([
            change("unstaged", "U", "src/changed.ts"),
        ]);
        await selection;
        expect(provider.message).toBeUndefined();
        subscription.dispose();
    });

    it("requires one repository and reports native empty states through the view message", async () => {
        await provider.setSelection([entry("/repo/one"), entry("/repo/two")]);
        expect(provider.message).toContain("一次只能檢視一個 repository");
        expect(repository.readChanges).not.toHaveBeenCalled();

        vi.mocked(repository.isRepository).mockResolvedValueOnce(false);
        await provider.setSelection([entry("/repo/category", "category")]);
        expect(provider.message).toContain("category");
        expect(provider.message).toContain("不是 Git repository");

        await provider.setSelection([entry("/repo/clean")]);
        expect(provider.message).toBe("沒有未提交變更。");
    });

    it("uses non-empty change groups as the first native tree level", async () => {
        vi.mocked(repository.readChanges).mockResolvedValueOnce([
            change("untracked", "A", "new.ts"),
            change("staged", "U", "staged.ts"),
            change("unstaged", "D", "deleted.ts"),
        ]);

        await provider.setSelection([entry("/repo/project")]);
        const groups = await provider.getChildren();

        expect(groups.map((group) => group.label)).toEqual([
            "Staged Changes",
            "Unstaged Changes",
            "Untracked Changes",
        ]);
        expect(groups.map((group) => group.description)).toEqual(["1", "1", "1"]);
        expect(groups.map((group) => group.collapsibleState)).toEqual([2, 2, 2]);
        expect(groups.map((group) => group.contextValue)).toEqual([
            SCM_TREE_CONTEXT_VALUES.staged,
            SCM_TREE_CONTEXT_VALUES.unstaged,
            SCM_TREE_CONTEXT_VALUES.untracked,
        ]);
    });

    it("renders compact folders and file resources using native TreeItems", async () => {
        vi.mocked(repository.readChanges).mockResolvedValueOnce([
            change("unstaged", "U", "src/cliLauncher/index.ts"),
            change("unstaged", "D", "README.md"),
        ]);
        await provider.setSelection([entry("/repo/project")]);

        const [group] = await provider.getChildren();
        const children = await provider.getChildren(group);
        expect(children.map((item) => item.label)).toEqual([
            "src/cliLauncher",
            "README.md",
        ]);

        const [folder, rootFile] = children;
        expect(folder.collapsibleState).toBe(2);
        expect(folder.contextValue).toBe(SCM_TREE_CONTEXT_VALUES.unstaged);
        const [nestedFile] = await provider.getChildren(folder);
        expect(nestedFile.label).toBe("index.ts");
        expect(nestedFile.description).toBe("U");
        expect(nestedFile.resourceUri?.fsPath).toBe(
            "/repo/project/src/cliLauncher/index.ts"
        );
        expect(nestedFile.command).toMatchObject({
            command: "superset.cliLauncherOpenChange",
            title: "Open Changes",
        });
        expect(rootFile.description).toBe("D");
    });

    it("opens only current file nodes in the group-aware Diff Editor", async () => {
        const current = change("staged", "U", "src/current.ts");
        vi.mocked(repository.readChanges).mockResolvedValueOnce([current]);
        await provider.setSelection([entry("/repo/project")]);
        const [group] = await provider.getChildren();
        const [folder] = await provider.getChildren(group);
        const [file] = await provider.getChildren(folder);

        await provider.openChange(file);
        await provider.openChange({ scmNodeID: "missing" });

        expect(diff.open).toHaveBeenCalledTimes(1);
        expect(diff.open).toHaveBeenCalledWith("/repo/project", current);
    });

    it("stages a native folder target and refreshes both views", async () => {
        const first = change("unstaged", "U", "src/first.ts");
        const second = change("unstaged", "U", "src/nested/second.ts");
        vi.mocked(repository.readChanges)
            .mockResolvedValueOnce([first, second])
            .mockResolvedValueOnce([
                change("staged", "U", "src/first.ts"),
                change("staged", "U", "src/nested/second.ts"),
            ]);
        await provider.setSelection([entry("/repo/project")]);
        const [group] = await provider.getChildren();
        const [folder] = await provider.getChildren(group);

        await provider.runAction("stage", folder);

        expect(actions.stage).toHaveBeenCalledWith("/repo/project", [
            first,
            second,
        ]);
        expect(onRepositoryChanged).toHaveBeenCalledTimes(1);
        expect(repository.readChanges).toHaveBeenCalledTimes(2);
    });

    it("stages the whole repository from the view title", async () => {
        vi.mocked(repository.readChanges)
            .mockResolvedValueOnce([
                change("unstaged", "U", "updated.ts"),
                change("untracked", "A", "new.ts"),
            ])
            .mockResolvedValueOnce([
                change("staged", "U", "updated.ts"),
                change("staged", "A", "new.ts"),
            ]);
        await provider.setSelection([entry("/repo/project")]);

        await provider.stageAll();
        await provider.stageAll();

        expect(actions.stageAll).toHaveBeenCalledTimes(1);
        expect(actions.stageAll).toHaveBeenCalledWith("/repo/project");
        expect(onRepositoryChanged).toHaveBeenCalledTimes(1);
    });

    it("does not stage all without a loaded repository", async () => {
        await provider.stageAll();
        vi.mocked(repository.isRepository).mockResolvedValueOnce(false);
        await provider.setSelection([entry("/repo/category")]);
        await provider.stageAll();

        expect(actions.stageAll).not.toHaveBeenCalled();
    });

    it("unstages a complete top-level group", async () => {
        const first = change("staged", "U", "first.ts");
        const second = change("staged", "A", "second.ts");
        vi.mocked(repository.readChanges)
            .mockResolvedValueOnce([first, second])
            .mockResolvedValueOnce([]);
        await provider.setSelection([entry("/repo/project")]);
        const [group] = await provider.getChildren();

        await provider.runAction("unstage", group);

        expect(actions.unstage).toHaveBeenCalledWith("/repo/project", [
            first,
            second,
        ]);
    });

    it("confirms once before discarding a native group target", async () => {
        const first = change("untracked", "A", "first.ts");
        const second = change("untracked", "A", "second.ts");
        vi.mocked(repository.readChanges)
            .mockResolvedValueOnce([first, second])
            .mockResolvedValueOnce([]);
        await provider.setSelection([entry("/repo/project")]);
        const [group] = await provider.getChildren();

        await provider.runAction("discard", group);

        expect(vscode.window.showWarningMessage).toHaveBeenCalledWith(
            expect.stringContaining("2 changes"),
            { modal: true },
            "Discard"
        );
        expect(actions.discard).toHaveBeenCalledWith("/repo/project", [
            first,
            second,
        ]);
    });

    it("ignores stale nodes and unsupported group actions", async () => {
        vi.mocked(repository.readChanges).mockResolvedValueOnce([
            change("staged", "U", "staged.ts"),
        ]);
        await provider.setSelection([entry("/repo/project")]);
        const [group] = await provider.getChildren();

        await provider.runAction("stage", group);
        await provider.runAction("unstage", { scmNodeID: "missing" });

        expect(actions.stage).not.toHaveBeenCalled();
        expect(actions.unstage).not.toHaveBeenCalled();
        expect(actions.discard).not.toHaveBeenCalled();
    });

    it("discards stale status reads after the selected repository changes", async () => {
        const firstRead = deferred<GitChange[]>();
        const secondRead = deferred<GitChange[]>();
        vi.mocked(repository.readChanges)
            .mockReturnValueOnce(firstRead.promise)
            .mockReturnValueOnce(secondRead.promise);

        const first = provider.setSelection([entry("/repo/first")]);
        await vi.waitFor(() => {
            expect(repository.readChanges).toHaveBeenCalledTimes(1);
        });
        const second = provider.setSelection([entry("/repo/second")]);
        await vi.waitFor(() => {
            expect(repository.readChanges).toHaveBeenCalledTimes(2);
        });
        secondRead.resolve([change("untracked", "A", "second.ts")]);
        await second;
        firstRead.resolve([change("unstaged", "U", "first.ts")]);
        await first;

        const [group] = await provider.getChildren();
        const [file] = await provider.getChildren(group);
        expect(file.label).toBe("second.ts");
    });

    it("reports mutation failures without accepting raw repository paths", async () => {
        vi.mocked(repository.readChanges).mockResolvedValue([
            change("unstaged", "U", "updated.ts"),
        ]);
        vi.mocked(actions.stage).mockRejectedValueOnce(new Error("stage failed"));
        await provider.setSelection([entry("/repo/project")]);
        const [group] = await provider.getChildren();
        const [file] = await provider.getChildren(group);

        await provider.runAction("stage", file);

        expect(vscode.window.showErrorMessage).toHaveBeenCalledWith(
            expect.stringContaining("stage failed")
        );
        expect(log).toHaveBeenCalledWith(expect.stringContaining("stage failed"));
    });

    it("refreshes immediately on change when visible and defers until shown when hidden", async () => {
        vi.useFakeTimers();
        const watcherState = (
            vscode as unknown as {
                __testWatcherEvents: {
                    onDidChange: Array<() => void>;
                    onDidCreate: Array<(uri?: vscode.Uri) => void>;
                    onDidDelete: Array<() => void>;
                    dispose: ReturnType<typeof vi.fn>;
                };
            }
        ).__testWatcherEvents;
        watcherState.onDidChange.length = 0;
        watcherState.onDidCreate.length = 0;
        watcherState.onDidDelete.length = 0;
        watcherState.dispose.mockClear();

        const externalChanges: string[] = [];
        const localProvider = new CLIChangesTreeProvider(
            repository,
            actions,
            diff,
            onRepositoryChanged,
            log,
            (repoPath) => externalChanges.push(repoPath)
        );
        try {
            vi.mocked(repository.readChanges).mockResolvedValue([]);
            await localProvider.setSelection([entry("/repo/project")]);
            expect(repository.readChanges).toHaveBeenCalledTimes(1);
            // Hidden by default: no watcher created yet.
            expect(vscode.workspace.createFileSystemWatcher).not.toHaveBeenCalled();

            // Change while hidden: no refresh yet, marked dirty.
            localProvider.notifyChange("/repo/project/src/a.ts");
            await vi.advanceTimersByTimeAsync(CHANGE_REFRESH_DEBOUNCE_MS + 50);
            expect(repository.readChanges).toHaveBeenCalledTimes(1);

            // Showing the view starts .git and worktree watchers and flushes dirty refresh immediately.
            localProvider.setVisible(true);
            await Promise.resolve();
            expect(vscode.workspace.createFileSystemWatcher).toHaveBeenCalledTimes(2);
            expect(repository.readChanges).toHaveBeenCalledTimes(2);

            // Unrelated file change is ignored.
            localProvider.notifyChange("/other/repo/file.ts");
            await vi.advanceTimersByTimeAsync(CHANGE_REFRESH_DEBOUNCE_MS + 50);
            expect(repository.readChanges).toHaveBeenCalledTimes(2);

            // Change in selected repo while visible refreshes after debounce.
            localProvider.notifyChange("/repo/project/src/b.ts");
            await vi.advanceTimersByTimeAsync(CHANGE_REFRESH_DEBOUNCE_MS + 50);
            expect(repository.readChanges).toHaveBeenCalledTimes(3);

            // .git watcher event triggers both Change refresh and external callback.
            watcherState.onDidChange[0]?.();
            await vi.advanceTimersByTimeAsync(CHANGE_REFRESH_DEBOUNCE_MS + 50);
            expect(repository.readChanges).toHaveBeenCalledTimes(4);
            expect(externalChanges).toEqual(["/repo/project"]);

            // An unchanged list keeps the rendered tree.
            vi.mocked(repository.readChanges).mockResolvedValue([
                change("untracked", "A", "new.ts"),
            ]);
            const onCreate = watcherState.onDidCreate[1];
            onCreate(vscode.Uri.file("/repo/project/new.ts"));
            await vi.advanceTimersByTimeAsync(CHANGE_REFRESH_DEBOUNCE_MS + 50);
            const [group] = await localProvider.getChildren();
            expect(group.label).toBe("Untracked Changes");
            onCreate(vscode.Uri.file("/repo/project/out/ignored.js"));
            await vi.advanceTimersByTimeAsync(CHANGE_REFRESH_DEBOUNCE_MS + 50);
            expect((await localProvider.getChildren())[0]).toBe(group);

            // Dependency and Git internals never trigger a read.
            vi.mocked(repository.readChanges).mockClear();
            onCreate(vscode.Uri.file("/repo/project/node_modules/a/index.js"));
            onCreate(vscode.Uri.file("/repo/project/.git/objects/ab"));
            await vi.advanceTimersByTimeAsync(CHANGE_REFRESH_DEBOUNCE_MS + 50);
            expect(repository.readChanges).not.toHaveBeenCalled();

            // Hiding disposes both watchers.
            localProvider.setVisible(false);
            expect(watcherState.dispose).toHaveBeenCalledTimes(2);
        } finally {
            localProvider.dispose();
            vi.useRealTimers();
        }
    });
});
