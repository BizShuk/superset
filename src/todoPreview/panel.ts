// `TODO Preview` — Webview View in the Secondary Side Bar showing one
// `README.todo` through the same rendering/editing controller as the
// `README.todo` Custom Editor (`editorProvider.ts`).

import * as path from "path";
import * as vscode from "vscode";
import type { PluginContext } from "../plugin";
import { scanWorkspaceTodoDirs } from "../todoEngine/workspaceScanner";
import { archiveDoneTasksInMarkdown } from "./archiveDone";
import { TodoPreviewEditorProvider } from "./editorProvider";
import { setTodoPreviewFilters } from "./index";
import type { TodoPanelFilters } from "./panelHtml";
import { isTodoFile, TODO_FILE_NAME } from "./toggle";
import { countUnfinishedTasks } from "./unfinishedCount";
import {
    EMPTY_TODO_BODY,
    persistTodoEdit,
    readTodo,
    renderTodoWebviewHtml,
    TodoWebviewController,
    TODO_PREVIEW_EDITOR_VIEW_TYPE,
} from "./webviewController";

export const TODO_PREVIEW_VIEW_ID = "superset.todoPreview";
export const TODO_PREVIEW_BADGE_VIEW_ID = "superset.todoPreviewBadge";
export const TODO_PREVIEW_TITLE = "Markdown Preview";
export const TODO_PREVIEW_SELECT_COMMAND = "superset.todoPreviewSelect";
export const TODO_PREVIEW_PREV_COMMAND = "superset.todoPreviewPrev";
export const TODO_PREVIEW_NEXT_COMMAND = "superset.todoPreviewNext";
export const TODO_PREVIEW_TOGGLE_COMMAND = "superset.todoPreviewToggle";
export const TODO_PREVIEW_FIND_COMMAND = "superset.todoPreviewFind";
export const TODO_PREVIEW_ARCHIVE_DONE_COMMAND = "superset.todoPreviewArchiveDone";
export const TODO_PREVIEW_EDIT_TASK_COMMAND = "superset.todoPreviewEditTask";
/** View Title buttons: each pair swaps on one context key. */
const FILTER_COMMANDS: Record<string, Partial<TodoPanelFilters>> = {
    "superset.todoPreviewShowAll": { hideDone: false },
    "superset.todoPreviewHideDone": { hideDone: true },
    "superset.todoPreviewFoldAll": { foldAll: true },
    "superset.todoPreviewUnfoldAll": { foldAll: false },
    "superset.todoPreviewThemeAlt": { themeAlt: true },
    "superset.todoPreviewThemeDefault": { themeAlt: false },
    "superset.todoPreviewNoWrap": { wrap: false },
    "superset.todoPreviewWrap": { wrap: true },
};
const REFRESH_DELAY_MS = 200;

/** Only the workspace root README.todo is loaded by default. */
async function findRootTodoFile(
    workspaceFolder: string
): Promise<string | undefined> {
    const dirs = await scanWorkspaceTodoDirs(workspaceFolder, 0, true);
    return dirs[0] ? path.join(dirs[0], TODO_FILE_NAME) : undefined;
}

/** Check whether an explicitly selected README.todo still exists (case-exact). */
async function hasTodoFile(filePath: string): Promise<boolean> {
    const dirs = await scanWorkspaceTodoDirs(path.dirname(filePath), 0, true);
    return dirs.length > 0;
}

/** Root first, then alphabetical: used when the user explicitly selects a file. */
async function findTodoFiles(workspaceFolder: string): Promise<string[]> {
    const maxDepth = vscode.workspace
        .getConfiguration("superset.todo")
        .get<number>("maxDepth", 5);
    const dirs = await scanWorkspaceTodoDirs(
        workspaceFolder,
        Math.min(10, Math.max(1, maxDepth)),
        true
    );
    return dirs.sort().map((dir) => path.join(dir, TODO_FILE_NAME));
}

export class TodoPreviewPanel implements vscode.WebviewViewProvider {
    private view: vscode.WebviewView | undefined;
    private file: string | undefined;
    private watchers: vscode.Disposable[] = [];
    private timer: NodeJS.Timeout | undefined;
    private generation = 0;
    private badgeGeneration = 0;
    private disposed = false;
    private pendingFocusFirstH1 = false;
    private pendingOpenFind = false;
    private pendingRefocus = false;
    private hasMultiple = false;
    private filters: TodoPanelFilters = {
        hideDone: true,
        foldAll: false,
        themeAlt: false,
        wrap: true,
    };
    private readonly controller: TodoWebviewController;

    public constructor(
        private readonly ctx: PluginContext,
        private readonly badgeView?: Pick<vscode.TreeView<unknown>, "badge">,
        private readonly editorProvider?: TodoPreviewEditorProvider
    ) {
        this.controller = new TodoWebviewController({
            ctx,
            getWebview: () => this.view?.webview,
            getFile: () => this.file,
            isVisible: () => Boolean(this.view?.visible),
            focusView: async () => {
                await vscode.commands.executeCommand(
                    `${TODO_PREVIEW_VIEW_ID}.focus`
                );
            },
            requestRefresh: () => this.refresh(),
            markPendingRefocus: () => {
                this.pendingRefocus = true;
            },
            selectFile: () => this.selectFile(),
            navigateFile: (delta) => this.navigateFile(delta),
        });
    }

    public getFilters(): TodoPanelFilters {
        return this.filters;
    }

    /** Start event-driven README.todo watching so the container icon badge
     *  populates on window load even before the WebviewView is opened. */
    public start(): void {
        if (this.disposed || this.watchers.length > 0) {
            return;
        }
        const rootFile = path.join(this.ctx.workspaceFolder, TODO_FILE_NAME);
        const schedule = (uri: vscode.Uri) => {
            // Without a selected file, only the root README.todo becomes the default.
            const target = this.file ?? rootFile;
            if (uri.fsPath !== target) {
                return;
            }
            clearTimeout(this.timer);
            this.timer = setTimeout(() => {
                void (this.view?.visible ? this.refresh() : this.refreshBadge());
            }, REFRESH_DELAY_MS);
        };
        const scheduleListChange = () => {
            clearTimeout(this.timer);
            this.timer = setTimeout(() => {
                void (this.view?.visible ? this.refresh() : this.refreshBadge());
            }, REFRESH_DELAY_MS);
        };
        const watcher = vscode.workspace.createFileSystemWatcher(
            new vscode.RelativePattern(
                this.ctx.workspaceFolder,
                `**/${TODO_FILE_NAME}`
            )
        );
        this.watchers = [
            watcher,
            watcher.onDidChange(schedule),
            watcher.onDidCreate(scheduleListChange),
            watcher.onDidDelete(scheduleListChange),
            vscode.workspace.onDidChangeTextDocument((event) => {
                if (path.basename(event.document.uri.path) === TODO_FILE_NAME) {
                    schedule(event.document.uri);
                }
            }),
        ];
        if (!this.view?.visible) {
            void this.refreshBadge();
        }
    }

    public resolveWebviewView(view: vscode.WebviewView): void {
        this.view = view;
        view.title = TODO_PREVIEW_TITLE;
        view.webview.options = {
            enableScripts: true,
            localResourceRoots: [
                vscode.Uri.joinPath(
                    this.ctx.extensionUri,
                    "pkg",
                    "resources",
                    "styles"
                ),
            ],
        };
        view.webview.onDidReceiveMessage((message) =>
            this.controller.handleMessage(message)
        );
        view.onDidChangeVisibility(() => this.setVisible(view.visible));
        view.onDidDispose(() => {
            this.setVisible(false);
            this.view = undefined;
        });
        this.setVisible(view.visible);
    }

    public async selectFile(): Promise<void> {
        const files = await findTodoFiles(this.ctx.workspaceFolder);
        this.setHasMultiple(files.length > 1);
        const pick = await vscode.window.showQuickPick(
            files.map((file) => ({ label: this.relative(file), file })),
            { placeHolder: "Select a README.todo to preview" }
        );
        if (pick) {
            this.file = pick.file;
            await this.refresh();
        }
    }

    public async navigateFile(delta: -1 | 1): Promise<void> {
        const files = await findTodoFiles(this.ctx.workspaceFolder);
        this.setHasMultiple(files.length > 1);
        if (files.length <= 1) {
            return;
        }
        const currentIndex = this.file ? files.indexOf(this.file) : -1;
        const nextIndex =
            currentIndex < 0
                ? delta > 0
                    ? 0
                    : files.length - 1
                : (currentIndex + delta + files.length) % files.length;
        this.file = files[nextIndex];
        await this.refresh();
    }

    /** Hiding closes the Secondary Side Bar: VS Code cannot hide one view. */
    public async toggle(): Promise<void> {
        if (this.view?.visible) {
            await vscode.commands.executeCommand(
                "workbench.action.closeAuxiliaryBar"
            );
            return;
        }
        this.pendingFocusFirstH1 = true;
        await vscode.commands.executeCommand(`${TODO_PREVIEW_VIEW_ID}.focus`);
        if (this.view?.visible) {
            void this.view.webview.postMessage({ type: "focusFirstH1" });
            this.pendingFocusFirstH1 = false;
        }
    }

    public async openFind(): Promise<void> {
        if (this.editorProvider?.openFindInActive()) {
            return;
        }
        if (this.view?.visible) {
            void this.view.webview.postMessage({ type: "openFind" });
            return;
        }
        this.pendingOpenFind = true;
        await vscode.commands.executeCommand(`${TODO_PREVIEW_VIEW_ID}.focus`);
        if (this.view?.visible) {
            void this.view.webview.postMessage({ type: "openFind" });
            this.pendingOpenFind = false;
        }
    }

    public editTaskFromContext(context?: unknown): void {
        if (this.editorProvider?.editTaskInActive(context)) {
            return;
        }
        this.controller.editTaskFromContext(context);
    }

    public setFilters(change: Partial<TodoPanelFilters>): void {
        this.filters = { ...this.filters, ...change };
        const affectsMarkdownPreview =
            "hideDone" in change ||
            "foldAll" in change ||
            "themeAlt" in change;
        setTodoPreviewFilters(this.filters);
        for (const [key, value] of Object.entries(this.filters)) {
            void vscode.commands.executeCommand(
                "setContext",
                `superset.todoPreview.${key}`,
                value
            );
        }
        void this.view?.webview.postMessage({
            type: "filters",
            filters: this.filters,
        });
        this.editorProvider?.syncFilters(this.filters);
        if (affectsMarkdownPreview) {
            void vscode.commands.executeCommand("markdown.preview.refresh");
        }
    }

    public async archiveDone(uri?: vscode.Uri): Promise<void> {
        let file =
            uri?.scheme === "file" && isTodoFile(uri)
                ? uri.fsPath
                : (this.editorProvider?.getActiveFile() ?? this.file);
        if (!file) {
            file = await findRootTodoFile(this.ctx.workspaceFolder);
        }
        if (!file) {
            void vscode.window.showInformationMessage(
                "No README.todo found in this workspace."
            );
            return;
        }
        try {
            const markdown = await readTodo(file);
            const result = archiveDoneTasksInMarkdown(markdown);
            if (!result) {
                void vscode.window.showInformationMessage(
                    "No completed tasks to archive."
                );
                return;
            }
            if (!(await persistTodoEdit(file, result.updated))) {
                return;
            }
            await this.refresh();
            this.editorProvider?.refreshAll();
            void vscode.commands.executeCommand("markdown.preview.refresh");
            void vscode.window.showInformationMessage(
                `Archived ${result.archivedCount} done task${result.archivedCount === 1 ? "" : "s"}.`
            );
        } catch (err) {
            this.ctx.log(`todoPreview: archiveDone failed: ${err}`);
            void vscode.window.showErrorMessage(
                `Failed to archive done tasks: ${err}`
            );
        }
    }

    public dispose(): void {
        this.disposed = true;
        this.generation++;
        this.badgeGeneration++;
        clearTimeout(this.timer);
        for (const watcher of this.watchers) {
            watcher.dispose();
        }
        this.watchers = [];
        this.view = undefined;
    }

    /** Heavy HTML rendering runs only while the view is visible; the
     *  lightweight badge watcher stays active until dispose(). */
    private setVisible(visible: boolean): void {
        this.generation++;
        clearTimeout(this.timer);
        if (!visible) {
            return;
        }
        void this.refresh();
    }

    private setHasMultiple(value: boolean): void {
        this.hasMultiple = value;
        void vscode.commands.executeCommand(
            "setContext",
            "superset.todoPreview.hasMultiple",
            this.hasMultiple
        );
    }

    private setBadge(unfinished: number): void {
        if (!this.badgeView) {
            return;
        }
        this.badgeView.badge =
            unfinished > 0
                ? {
                      value: unfinished,
                      tooltip: `${unfinished} unfinished P0–P2 task${unfinished === 1 ? "" : "s"}`,
                  }
                : undefined;
    }

    private async resolveTargetFile(): Promise<string | undefined> {
        if (this.file && (await hasTodoFile(this.file))) {
            return this.file;
        }
        return await findRootTodoFile(this.ctx.workspaceFolder);
    }

    private async refreshBadge(): Promise<void> {
        const generation = ++this.badgeGeneration;
        let file: string | undefined;
        let unfinished = 0;
        let multiple = false;
        try {
            const files = await findTodoFiles(this.ctx.workspaceFolder);
            multiple = files.length > 1;
            file = await this.resolveTargetFile();
            if (file) {
                const markdown = await readTodo(file);
                unfinished = countUnfinishedTasks(markdown);
            }
        } catch (err) {
            this.ctx.log(`todoPreview: badge refresh failed: ${err}`);
            return;
        }
        if (this.disposed || generation !== this.badgeGeneration) {
            return;
        }
        this.file = file;
        this.setHasMultiple(multiple);
        this.setBadge(unfinished);
    }

    private async refresh(): Promise<void> {
        const generation = ++this.generation;
        this.badgeGeneration++;
        let body = EMPTY_TODO_BODY;
        let file: string | undefined;
        let multiple = false;
        try {
            const files = await findTodoFiles(this.ctx.workspaceFolder);
            multiple = files.length > 1;
            file = await this.resolveTargetFile();
            if (file) {
                const markdown = await readTodo(file);
                const unfinished = countUnfinishedTasks(markdown);
                if (!this.disposed && generation === this.generation) {
                    this.file = file;
                    this.setHasMultiple(multiple);
                    this.setBadge(unfinished);
                }
                // Runs the contributed markdown-it plugins, so the output
                // matches the editor preview.
                body = await vscode.commands.executeCommand<string>(
                    "markdown.api.render",
                    markdown
                );
            } else if (!this.disposed && generation === this.generation) {
                this.file = undefined;
                this.setHasMultiple(multiple);
                this.setBadge(0);
            }
        } catch (err) {
            this.ctx.log(`todoPreview: render failed: ${err}`);
            body = "<p>Failed to render README.todo. See Superset: Show Logs.</p>";
        }
        const view = this.view;
        if (!view || this.disposed || generation !== this.generation) {
            return;
        }
        this.file = file;
        const refocus = this.pendingRefocus;
        this.pendingRefocus = false;
        const html = await renderTodoWebviewHtml({
            webview: view.webview,
            ctx: this.ctx,
            file,
            body,
            filters: this.filters,
            refocus,
        });
        if (this.view !== view || generation !== this.generation) {
            return;
        }
        view.description = file ? this.relative(file) : undefined;
        view.webview.html = html;
        if (this.pendingFocusFirstH1) {
            this.pendingFocusFirstH1 = false;
            void view.webview.postMessage({ type: "focusFirstH1" });
        }
        if (this.pendingOpenFind) {
            this.pendingOpenFind = false;
            void view.webview.postMessage({ type: "openFind" });
        }
    }

    private relative(file: string): string {
        return path.relative(this.ctx.workspaceFolder, file);
    }
}

export function registerTodoPreviewPanel(ctx: PluginContext): void {
    // Hidden TreeView owns the container icon badge so it appears on window
    // load before VS Code lazily resolves the WebviewView.
    const badgeView = vscode.window.createTreeView(TODO_PREVIEW_BADGE_VIEW_ID, {
        treeDataProvider: {
            getChildren: () => [],
            getTreeItem: (item: vscode.TreeItem) => item,
        },
    });
    ctx.registerDisposable(badgeView);
    let panel!: TodoPreviewPanel;
    const editorProvider = new TodoPreviewEditorProvider(ctx, () =>
        panel.getFilters()
    );
    panel = new TodoPreviewPanel(ctx, badgeView, editorProvider);
    panel.setFilters({});
    panel.start();
    ctx.registerDisposable(editorProvider);
    ctx.registerDisposable(
        vscode.window.registerCustomEditorProvider(
            TODO_PREVIEW_EDITOR_VIEW_TYPE,
            editorProvider,
            { webviewOptions: { retainContextWhenHidden: false } }
        )
    );
    ctx.registerDisposable(panel);
    ctx.registerDisposable(
        vscode.window.registerWebviewViewProvider(TODO_PREVIEW_VIEW_ID, panel)
    );
    ctx.registerDisposable(
        vscode.commands.registerCommand(TODO_PREVIEW_SELECT_COMMAND, () =>
            panel.selectFile()
        )
    );
    ctx.registerDisposable(
        vscode.commands.registerCommand(TODO_PREVIEW_PREV_COMMAND, () =>
            panel.navigateFile(-1)
        )
    );
    ctx.registerDisposable(
        vscode.commands.registerCommand(TODO_PREVIEW_NEXT_COMMAND, () =>
            panel.navigateFile(1)
        )
    );
    ctx.registerDisposable(
        vscode.commands.registerCommand(TODO_PREVIEW_TOGGLE_COMMAND, () =>
            panel.toggle()
        )
    );
    ctx.registerDisposable(
        vscode.commands.registerCommand(TODO_PREVIEW_FIND_COMMAND, () =>
            panel.openFind()
        )
    );
    ctx.registerDisposable(
        vscode.commands.registerCommand(
            TODO_PREVIEW_ARCHIVE_DONE_COMMAND,
            (uri?: vscode.Uri) => panel.archiveDone(uri)
        )
    );
    ctx.registerDisposable(
        vscode.commands.registerCommand(
            TODO_PREVIEW_EDIT_TASK_COMMAND,
            (context?: unknown) => panel.editTaskFromContext(context)
        )
    );
    for (const [command, change] of Object.entries(FILTER_COMMANDS)) {
        ctx.registerDisposable(
            vscode.commands.registerCommand(command, () =>
                panel.setFilters(change)
            )
        );
    }
}
