// `TODO Preview` — Webview View in the Secondary Side Bar showing one
// `README.todo` through the same Markdown pipeline as the editor preview.
// Supports keyboard updates (`d` toggle done, `p` cycle priority, `t` cycle type, `s` move section, `r` remove task, `c` copy task)
// and inline task text editing (double-click or context menu `Edit Task`).

import { randomBytes } from "crypto";
import { readFile, writeFile } from "fs/promises";
import * as path from "path";
import * as vscode from "vscode";
import type { PluginContext } from "../plugin";
import { resolveTodoLink } from "../todoEngine/linkUtils";
import { scanWorkspaceTodoDirs } from "../todoEngine/workspaceScanner";
import { archiveDoneTasksInMarkdown } from "./archiveDone";
import { setTodoPreviewFilters } from "./index";
import { expandPlanLinksInHtml, resolvePlanRelativePath } from "./planBrief";
import {
    buildTodoPanelHtml,
    rewriteImageSrcs,
    type TodoPanelFilters,
} from "./panelHtml";
import { listH2Sections, moveTaskBlockToH2 } from "./moveTask";
import { cycleTaskPriorityInMarkdown } from "./priorityCycle";
import { extractTaskCopyTextFromMarkdown } from "./taskCopy";
import { toggleTaskDoneInMarkdown } from "./taskDone";
import {
    extractTaskEditTextFromMarkdown,
    updateTaskTextInMarkdown,
} from "./taskEdit";
import { removeTaskBlockInMarkdown } from "./taskRemove";
import { TODO_FILE_NAME } from "./toggle";
import { cycleTaskTypeInMarkdown } from "./typeCycle";
import { countUnfinishedTasks } from "./unfinishedCount";

export const TODO_PREVIEW_VIEW_ID = "superset.todoPreview";
export const TODO_PREVIEW_BADGE_VIEW_ID = "superset.todoPreviewBadge";
export const TODO_PREVIEW_SELECT_COMMAND = "superset.todoPreviewSelect";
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
const EMPTY_BODY = "<p>No README.todo in this workspace.</p>";

/** Root first, then alphabetical: the default file is the workspace's own. */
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

/** Prefer the open document so unsaved edits show up. */
async function readTodo(file: string): Promise<string> {
    const open = vscode.workspace.textDocuments.find(
        (doc) => doc.uri.scheme === "file" && doc.uri.fsPath === file
    );
    return open ? open.getText() : await readFile(file, "utf8");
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
    private filters: TodoPanelFilters = {
        hideDone: true,
        foldAll: false,
        themeAlt: false,
        wrap: true,
    };

    public constructor(
        private readonly ctx: PluginContext,
        private readonly badgeView?: Pick<vscode.TreeView<unknown>, "badge">
    ) {}

    /** Start event-driven README.todo watching so the container icon badge
     *  populates on window load even before the WebviewView is opened. */
    public start(): void {
        if (this.disposed || this.watchers.length > 0) {
            return;
        }
        const schedule = (uri: vscode.Uri) => {
            // Without a shown file, any README.todo may become the default.
            if (this.file && uri.fsPath !== this.file) {
                return;
            }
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
            watcher.onDidCreate(schedule),
            watcher.onDidDelete(schedule),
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
        view.webview.options = {
            enableScripts: true,
            localResourceRoots: [
                vscode.Uri.joinPath(this.ctx.extensionUri, "styles"),
            ],
        };
        view.webview.onDidReceiveMessage((message) => this.handleMessage(message));
        view.onDidChangeVisibility(() => this.setVisible(view.visible));
        view.onDidDispose(() => {
            this.setVisible(false);
            this.view = undefined;
        });
        this.setVisible(view.visible);
    }

    public async selectFile(): Promise<void> {
        const files = await findTodoFiles(this.ctx.workspaceFolder);
        const pick = await vscode.window.showQuickPick(
            files.map((file) => ({ label: this.relative(file), file })),
            { placeHolder: "Select a README.todo to preview" }
        );
        if (pick) {
            this.file = pick.file;
            await this.refresh();
        }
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
        if (affectsMarkdownPreview) {
            void vscode.commands.executeCommand("markdown.preview.refresh");
        }
    }

    public async archiveDone(uri?: vscode.Uri): Promise<void> {
        let file =
            uri?.scheme === "file" &&
            path.basename(uri.path) === TODO_FILE_NAME
                ? uri.fsPath
                : this.file;
        if (!file) {
            const files = await findTodoFiles(this.ctx.workspaceFolder);
            file = files[0];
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
            if (!(await this.persistEdit(file, result.updated))) {
                return;
            }
            await this.refresh();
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

    private async refreshBadge(): Promise<void> {
        const generation = ++this.badgeGeneration;
        let file: string | undefined;
        let unfinished = 0;
        try {
            const files = await findTodoFiles(this.ctx.workspaceFolder);
            file =
                this.file && files.includes(this.file) ? this.file : files[0];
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
        this.setBadge(unfinished);
    }

    private async refresh(): Promise<void> {
        const generation = ++this.generation;
        this.badgeGeneration++;
        let body = EMPTY_BODY;
        let file: string | undefined;
        try {
            const files = await findTodoFiles(this.ctx.workspaceFolder);
            file =
                this.file && files.includes(this.file) ? this.file : files[0];
            if (file) {
                const markdown = await readTodo(file);
                const unfinished = countUnfinishedTasks(markdown);
                if (!this.disposed && generation === this.generation) {
                    this.file = file;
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
        const stylesUri = vscode.Uri.joinPath(this.ctx.extensionUri, "styles");
        view.webview.options = {
            enableScripts: true,
            localResourceRoots: file
                ? [stylesUri, vscode.Uri.file(path.dirname(file))]
                : [stylesUri],
        };
        const withImages = file
            ? rewriteImageSrcs(body, (src) => {
                  const target = src.replace(/#.*$/, "");
                  return view.webview
                      .asWebviewUri(
                          vscode.Uri.file(
                              path.resolve(
                                  path.dirname(file),
                                  decodeURIComponent(target)
                              )
                          )
                      )
                      .toString();
              })
            : body;
        const renderedBody = file
            ? await expandPlanLinksInHtml(
                  withImages,
                  path.dirname(file),
                  async (absPath) => {
                      try {
                          return await readTodo(absPath);
                      } catch {
                          return undefined;
                      }
                  }
              )
            : withImages;
        if (this.view !== view || generation !== this.generation) {
            return;
        }
        view.description = file ? this.relative(file) : undefined;
        const refocus = this.pendingRefocus;
        this.pendingRefocus = false;
        view.webview.html = buildTodoPanelHtml({
            body: renderedBody,
            cspSource: view.webview.cspSource,
            nonce: randomBytes(16).toString("hex"),
            styleUris: [
                "markdown-preview.css",
                "tree.css",
                "todo-preview.css",
                "todo-panel.css",
            ].map(
                (name) =>
                    view.webview
                        .asWebviewUri(
                            vscode.Uri.joinPath(
                                this.ctx.extensionUri,
                                "styles",
                                name
                            )
                        )
                        .toString()
            ),
            file: file ?? "",
            filters: this.filters,
            refocus,
        });
        if (this.pendingFocusFirstH1) {
            this.pendingFocusFirstH1 = false;
            void view.webview.postMessage({ type: "focusFirstH1" });
        }
        if (this.pendingOpenFind) {
            this.pendingOpenFind = false;
            void view.webview.postMessage({ type: "openFind" });
        }
    }

    private async handleMessage(message: unknown): Promise<void> {
        const { type } = (message ?? {}) as { type?: unknown };
        if (type === "cyclePriority") {
            await this.cyclePriority(message);
            return;
        }
        if (type === "moveTaskPrompt") {
            await this.moveTaskPrompt(message);
            return;
        }
        if (type === "toggleTaskDone") {
            await this.toggleTaskDone(message);
            return;
        }
        if (type === "cycleTaskType") {
            await this.cycleTaskType(message);
            return;
        }
        if (type === "copyTask") {
            await this.copyTask(message);
            return;
        }
        if (type === "copyPlanPath") {
            await this.copyPlanPath(message);
            return;
        }
        if (type === "removeTask") {
            await this.removeTask(message);
            return;
        }
        if (type === "beginEditTask") {
            await this.beginEditTask(message);
            return;
        }
        if (type === "editTaskText") {
            await this.editTaskText(message);
            return;
        }
        await this.openLink(message);
    }

    private async persistEdit(
        file: string,
        updated: string,
        range?: {
            lineIndex: number;
            startCol: number;
            endCol: number;
            text: string;
        }
    ): Promise<boolean> {
        const openDoc = vscode.workspace.textDocuments.find(
            (doc) => doc.uri.scheme === "file" && doc.uri.fsPath === file
        );
        if (!openDoc) {
            await writeFile(file, updated, "utf8");
            return true;
        }
        const edit = new vscode.WorkspaceEdit();
        if (range) {
            edit.replace(
                openDoc.uri,
                new vscode.Range(
                    range.lineIndex,
                    range.startCol,
                    range.lineIndex,
                    range.endCol
                ),
                range.text
            );
        } else {
            const fullRange = new vscode.Range(
                openDoc.positionAt(0),
                openDoc.positionAt(openDoc.getText().length)
            );
            edit.replace(openDoc.uri, fullRange, updated);
        }
        const applied = await vscode.workspace.applyEdit(edit);
        if (applied) {
            await openDoc.save();
        }
        return applied;
    }

    private async cycleTaskType(message: unknown): Promise<void> {
        const { taskIndex, expectedType } = (message ?? {}) as {
            taskIndex?: unknown;
            expectedType?: unknown;
        };
        if (typeof taskIndex !== "number" || !this.file) {
            return;
        }
        const file = this.file;
        try {
            const markdown = await readTodo(file);
            const result = cycleTaskTypeInMarkdown(
                markdown,
                taskIndex,
                typeof expectedType === "string" ? expectedType : undefined
            );
            if (!result) return;

            if (
                !(await this.persistEdit(file, result.updated, {
                    lineIndex: result.lineIndex,
                    startCol: result.startCol,
                    endCol: result.endCol,
                    text: `[${result.nextType}]`,
                }))
            ) {
                return;
            }
            await this.refresh();
        } catch (err) {
            this.ctx.log(`todoPreview: cycleTaskType failed: ${err}`);
            void vscode.window.showErrorMessage(
                `Failed to update task type: ${err}`
            );
        }
    }

    private async toggleTaskDone(message: unknown): Promise<void> {
        const { taskIndex, expectedChecked } = (message ?? {}) as {
            taskIndex?: unknown;
            expectedChecked?: unknown;
        };
        if (typeof taskIndex !== "number" || !this.file) {
            return;
        }
        const file = this.file;
        try {
            const markdown = await readTodo(file);
            const result = toggleTaskDoneInMarkdown(
                markdown,
                taskIndex,
                typeof expectedChecked === "boolean"
                    ? expectedChecked
                    : undefined
            );
            if (!result) return;

            if (
                !(await this.persistEdit(file, result.updated, {
                    lineIndex: result.lineIndex,
                    startCol: result.startCol,
                    endCol: result.endCol,
                    text: `[${result.nextMarker}]`,
                }))
            ) {
                return;
            }
            await this.refresh();
        } catch (err) {
            this.ctx.log(`todoPreview: toggleTaskDone failed: ${err}`);
            void vscode.window.showErrorMessage(
                `Failed to update task status: ${err}`
            );
        }
    }

    private async restoreWebviewFocus(): Promise<void> {
        if (!this.view?.visible) {
            return;
        }
        await vscode.commands.executeCommand(`${TODO_PREVIEW_VIEW_ID}.focus`);
        void this.view?.webview.postMessage({ type: "restoreFocus" });
    }

    private async moveTaskPrompt(message: unknown): Promise<void> {
        const { taskIndex, expectedPriority } = (message ?? {}) as {
            taskIndex?: unknown;
            expectedPriority?: unknown;
        };
        if (typeof taskIndex !== "number" || !this.file) {
            return;
        }
        const file = this.file;
        try {
            const markdown = await readTodo(file);
            const sections = listH2Sections(markdown);
            if (sections.length === 0) {
                void vscode.window.showInformationMessage(
                    "No h2 sections found in README.todo."
                );
                return;
            }
            const pick = await vscode.window.showQuickPick(
                sections.map((s) => ({ label: s.title })),
                { placeHolder: "Move task to section (## ...)" }
            );
            if (!pick) {
                await this.restoreWebviewFocus();
                return;
            }

            const result = moveTaskBlockToH2(
                markdown,
                taskIndex,
                pick.label,
                typeof expectedPriority === "string"
                    ? expectedPriority
                    : undefined
            );
            if (!result) {
                await this.restoreWebviewFocus();
                return;
            }

            if (!(await this.persistEdit(file, result.updated))) {
                await this.restoreWebviewFocus();
                return;
            }
            this.pendingRefocus = true;
            await this.refresh();
            await this.restoreWebviewFocus();
        } catch (err) {
            this.ctx.log(`todoPreview: moveTaskPrompt failed: ${err}`);
            void vscode.window.showErrorMessage(
                `Failed to move task: ${err}`
            );
        }
    }

    private async cyclePriority(message: unknown): Promise<void> {
        const { taskIndex, expectedPriority } = (message ?? {}) as {
            taskIndex?: unknown;
            expectedPriority?: unknown;
        };
        if (typeof taskIndex !== "number" || !this.file) {
            return;
        }
        const file = this.file;
        try {
            const markdown = await readTodo(file);
            const result = cycleTaskPriorityInMarkdown(
                markdown,
                taskIndex,
                typeof expectedPriority === "string"
                    ? expectedPriority
                    : undefined
            );
            if (!result) return;

            if (
                !(await this.persistEdit(file, result.updated, {
                    lineIndex: result.lineIndex,
                    startCol: result.startCol,
                    endCol: result.endCol,
                    text: `[${result.nextPriority}]`,
                }))
            ) {
                return;
            }
            await this.refresh();
        } catch (err) {
            this.ctx.log(`todoPreview: cyclePriority failed: ${err}`);
            void vscode.window.showErrorMessage(
                `Failed to update task priority: ${err}`
            );
        }
    }

    private async copyTask(message: unknown): Promise<void> {
        const { taskIndex } = (message ?? {}) as { taskIndex?: unknown };
        if (typeof taskIndex !== "number" || !this.file) {
            return;
        }
        const file = this.file;
        try {
            const markdown = await readTodo(file);
            const text = extractTaskCopyTextFromMarkdown(markdown, taskIndex);
            if (!text) {
                void this.view?.webview.postMessage({
                    type: "copyTaskResult",
                    taskIndex,
                    ok: false,
                });
                return;
            }
            await vscode.env.clipboard.writeText(text);
            void this.view?.webview.postMessage({
                type: "copyTaskResult",
                taskIndex,
                ok: true,
            });
        } catch (err) {
            this.ctx.log(`todoPreview: copyTask failed: ${err}`);
            void this.view?.webview.postMessage({
                type: "copyTaskResult",
                taskIndex,
                ok: false,
            });
            void vscode.window.showErrorMessage(
                `Failed to copy task: ${err}`
            );
        }
    }

    private async copyPlanPath(message: unknown): Promise<void> {
        const { planIndex, href } = (message ?? {}) as {
            planIndex?: unknown;
            href?: unknown;
        };
        if (
            typeof planIndex !== "number" ||
            typeof href !== "string" ||
            !this.file
        ) {
            return;
        }
        const relativePath = resolvePlanRelativePath(
            href,
            path.dirname(this.file),
            this.ctx.workspaceFolder
        );
        if (!relativePath) {
            void this.view?.webview.postMessage({
                type: "copyPlanPathResult",
                planIndex,
                ok: false,
            });
            return;
        }
        try {
            await vscode.env.clipboard.writeText(relativePath);
            void this.view?.webview.postMessage({
                type: "copyPlanPathResult",
                planIndex,
                ok: true,
            });
        } catch (err) {
            this.ctx.log(`todoPreview: copyPlanPath failed: ${err}`);
            void this.view?.webview.postMessage({
                type: "copyPlanPathResult",
                planIndex,
                ok: false,
            });
            void vscode.window.showErrorMessage(
                `Failed to copy plan path: ${err}`
            );
        }
    }

    private async removeTask(message: unknown): Promise<void> {
        const { taskIndex, expectedChecked } = (message ?? {}) as {
            taskIndex?: unknown;
            expectedChecked?: unknown;
        };
        if (typeof taskIndex !== "number" || !this.file) {
            return;
        }
        const file = this.file;
        try {
            const markdown = await readTodo(file);
            const result = removeTaskBlockInMarkdown(
                markdown,
                taskIndex,
                typeof expectedChecked === "boolean"
                    ? expectedChecked
                    : undefined
            );
            if (!result) {
                return;
            }
            if (!(await this.persistEdit(file, result.updated))) {
                return;
            }
            this.pendingRefocus = true;
            await this.refresh();
        } catch (err) {
            this.ctx.log(`todoPreview: removeTask failed: ${err}`);
            void vscode.window.showErrorMessage(
                `Failed to remove task: ${err}`
            );
        }
    }

    public editTaskFromContext(context?: unknown): void {
        const { taskIndex, expectedChecked } = (context ?? {}) as {
            taskIndex?: unknown;
            expectedChecked?: unknown;
        };
        if (
            typeof taskIndex !== "number" ||
            !Number.isInteger(taskIndex) ||
            taskIndex < 0
        ) {
            return;
        }
        void this.view?.webview.postMessage({
            type: "startEditTask",
            taskIndex,
            expectedChecked:
                typeof expectedChecked === "boolean"
                    ? expectedChecked
                    : undefined,
        });
    }

    private async beginEditTask(message: unknown): Promise<void> {
        const { requestId, taskIndex, expectedChecked } = (message ?? {}) as {
            requestId?: unknown;
            taskIndex?: unknown;
            expectedChecked?: unknown;
        };
        if (typeof taskIndex !== "number" || !this.file) {
            return;
        }
        const file = this.file;
        try {
            const markdown = await readTodo(file);
            const result = extractTaskEditTextFromMarkdown(
                markdown,
                taskIndex,
                typeof expectedChecked === "boolean"
                    ? expectedChecked
                    : undefined
            );
            if (!result) {
                void this.view?.webview.postMessage({
                    type: "taskEditData",
                    requestId,
                    taskIndex,
                    ok: false,
                });
                return;
            }
            void this.view?.webview.postMessage({
                type: "taskEditData",
                requestId,
                taskIndex,
                ok: true,
                checked: result.checked,
                text: result.text,
            });
        } catch (err) {
            this.ctx.log(`todoPreview: beginEditTask failed: ${err}`);
            void this.view?.webview.postMessage({
                type: "taskEditData",
                requestId,
                taskIndex,
                ok: false,
            });
        }
    }

    private async editTaskText(message: unknown): Promise<void> {
        const { taskIndex, expectedChecked, expectedText, newText } =
            (message ?? {}) as {
                taskIndex?: unknown;
                expectedChecked?: unknown;
                expectedText?: unknown;
                newText?: unknown;
            };
        if (
            typeof taskIndex !== "number" ||
            typeof newText !== "string" ||
            !this.file
        ) {
            return;
        }
        const file = this.file;
        try {
            const markdown = await readTodo(file);
            const result = updateTaskTextInMarkdown(
                markdown,
                taskIndex,
                newText,
                typeof expectedChecked === "boolean"
                    ? expectedChecked
                    : undefined,
                typeof expectedText === "string" ? expectedText : undefined
            );
            if (!result) {
                void this.view?.webview.postMessage({
                    type: "editTaskFailed",
                    taskIndex,
                });
                return;
            }
            if (
                !(await this.persistEdit(file, result.updated, {
                    lineIndex: result.lineIndex,
                    startCol: result.startCol,
                    endCol: result.endCol,
                    text: result.replacement,
                }))
            ) {
                void this.view?.webview.postMessage({
                    type: "editTaskFailed",
                    taskIndex,
                });
                return;
            }
            this.pendingRefocus = true;
            await this.refresh();
        } catch (err) {
            this.ctx.log(`todoPreview: editTaskText failed: ${err}`);
            void this.view?.webview.postMessage({
                type: "editTaskFailed",
                taskIndex,
            });
            void vscode.window.showErrorMessage(
                `Failed to update task text: ${err}`
            );
        }
    }

    private async openLink(message: unknown): Promise<void> {
        const { type, href } = (message ?? {}) as {
            type?: unknown;
            href?: unknown;
        };
        if (type !== "openLink" || typeof href !== "string" || !this.file) {
            return;
        }
        try {
            // Markdown hrefs are percent-encoded and may carry a #fragment.
            const target = href.replace(/#.*$/, "");
            const resolved = resolveTodoLink(target, path.dirname(this.file));
            const uri =
                resolved.type === "url"
                    ? vscode.Uri.parse(resolved.uriOrPath)
                    : vscode.Uri.file(decodeURIComponent(resolved.uriOrPath));
            if (uri.scheme !== "file") {
                return;
            }
            await vscode.commands.executeCommand(
                /\.(md|markdown)$/i.test(uri.path)
                    ? "markdown.showPreview"
                    : "vscode.open",
                uri
            );
        } catch (err) {
            void vscode.window.showErrorMessage(`Failed to open link: ${err}`);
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
    const panel = new TodoPreviewPanel(ctx, badgeView);
    panel.setFilters({});
    panel.start();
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
