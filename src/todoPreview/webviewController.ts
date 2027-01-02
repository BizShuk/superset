// Shared rendering and message-handling logic for both the Secondary Side Bar
// `TODO Preview` WebviewView and the `README.todo` Custom Editor WebviewPanel.

import { randomBytes } from "crypto";
import { readFile, writeFile } from "fs/promises";
import * as path from "path";
import * as vscode from "vscode";
import type { PluginContext } from "../plugin";
import { resolveTodoLink } from "../todoEngine/linkUtils";
import { copyImageDualToClipboard } from "./imageClipboard";
import { resolveSymlinkedImageRoots } from "./imageRoots";
import { listH2Sections, moveTaskBlockToH2 } from "./moveTask";
import {
    buildTodoPanelHtml,
    rewriteImageSrcs,
    type TodoPanelFilters,
} from "./panelHtml";
import { expandPlanLinksInHtml, resolvePlanRelativePath } from "./planBrief";
import { cycleTaskPriorityInMarkdown } from "./priorityCycle";
import { extractSectionCopyTextFromMarkdown } from "./sectionCopy";
import { extractTaskCopyTextFromMarkdown } from "./taskCopy";
import { toggleTaskDoneInMarkdown } from "./taskDone";
import {
    extractTaskEditTextFromMarkdown,
    updateTaskTextInMarkdown,
} from "./taskEdit";
import { removeTaskBlockInMarkdown } from "./taskRemove";
import { cycleTaskTypeInMarkdown } from "./typeCycle";

export const TODO_PREVIEW_EDITOR_VIEW_TYPE = "superset.todoPreviewEditor";
export const EMPTY_TODO_BODY =
    '<div class="todo-empty"><p>No <code>README.todo</code> found in the root folder.</p><button type="button" class="todo-select-btn">Select other README.todo</button></div>';
export const TODO_STYLE_FILES = [
    "markdown-preview.css",
    "tree.css",
    "mermaid.css",
    "todo-preview.css",
    "md-nav.css",
    "todo-panel.css",
] as const;
export const TODO_SCRIPT_FILES = [
    "mermaid.min.js",
    "md-mermaid.js",
    "md-nav.js",
    "md-scale.js",
    "md-frontmatter.js",
] as const;

export interface TodoEditRange {
    lineIndex: number;
    startCol: number;
    endCol: number;
    text: string;
}

/** Prefer the open document so unsaved edits show up. */
export async function readTodo(file: string): Promise<string> {
    const open = vscode.workspace.textDocuments.find(
        (doc) => doc.uri.scheme === "file" && doc.uri.fsPath === file
    );
    return open ? open.getText() : await readFile(file, "utf8");
}

/** Persist an edit via WorkspaceEdit when the file is open, otherwise write directly. */
export async function persistTodoEdit(
    file: string,
    updated: string,
    range?: TodoEditRange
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

export interface RenderTodoWebviewParams {
    readonly webview: vscode.Webview;
    readonly ctx: PluginContext;
    readonly file: string | undefined;
    readonly body: string;
    readonly filters: TodoPanelFilters;
    readonly refocus: boolean;
}

/** Apply resource roots, rewrite image URIs, expand plan links, and build final HTML. */
export async function renderTodoWebviewHtml({
    webview,
    ctx,
    file,
    body,
    filters,
    refocus,
}: RenderTodoWebviewParams): Promise<string> {
    const stylesUri = vscode.Uri.joinPath(
        ctx.extensionUri,
        "pkg",
        "resources",
        "styles"
    );
    const mediaUri = vscode.Uri.joinPath(
        ctx.extensionUri,
        "pkg",
        "resources",
        "media"
    );
    const localResourceRoots: vscode.Uri[] = [stylesUri, mediaUri];
    if (file) {
        const fileUri = vscode.Uri.file(file);
        localResourceRoots.push(vscode.Uri.file(path.dirname(file)));
        const workspaceFolder = vscode.workspace.getWorkspaceFolder(fileUri);
        if (workspaceFolder) {
            localResourceRoots.push(workspaceFolder.uri);
        }
    }
    const imagePaths: string[] = [];
    const withImages = file
        ? rewriteImageSrcs(body, (src) => {
              const target = src.replace(/#.*$/, "");
              const imagePath = path.resolve(
                  path.dirname(file),
                  decodeURIComponent(target)
              );
              imagePaths.push(imagePath);
              return webview
                  .asWebviewUri(vscode.Uri.file(imagePath))
                  .toString();
          })
        : body;
    const symlinkedRoots = await resolveSymlinkedImageRoots(
        imagePaths,
        localResourceRoots.map((root) => root.fsPath)
    );
    webview.options = {
        enableScripts: true,
        localResourceRoots: [
            ...localResourceRoots,
            ...symlinkedRoots.map((root) => vscode.Uri.file(root)),
        ],
    };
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
    const displayPath = file
        ? (() => {
              const rel = path.relative(ctx.workspaceFolder, file);
              if (!rel || rel.startsWith("..")) {
                  return file;
              }
              return `${path.basename(ctx.workspaceFolder)}/${rel}`;
          })()
        : undefined;
    return buildTodoPanelHtml({
        body: renderedBody,
        cspSource: webview.cspSource,
        nonce: randomBytes(16).toString("hex"),
        styleUris: TODO_STYLE_FILES.map((name) =>
            webview
                .asWebviewUri(
                    vscode.Uri.joinPath(
                        ctx.extensionUri,
                        "pkg",
                        "resources",
                        "styles",
                        name
                    )
                )
                .toString()
        ),
        scriptUris: TODO_SCRIPT_FILES.map((name) =>
            webview
                .asWebviewUri(
                    vscode.Uri.joinPath(
                        ctx.extensionUri,
                        "pkg",
                        "resources",
                        "media",
                        name
                    )
                )
                .toString()
        ),
        file: file ?? "",
        displayPath,
        filters,
        refocus,
    });
}

export interface TodoWebviewHost {
    readonly ctx: PluginContext;
    getWebview(): vscode.Webview | undefined;
    getFile(): string | undefined;
    isVisible(): boolean;
    focusView(): Promise<void>;
    requestRefresh(): Promise<void>;
    markPendingRefocus(): void;
    selectFile?(): Promise<void>;
    navigateFile?(delta: -1 | 1): Promise<void>;
}

/** Handles all interactive webview messages for a single README.todo surface. */
export class TodoWebviewController {
    public constructor(private readonly host: TodoWebviewHost) {}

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
        void this.host.getWebview()?.postMessage({
            type: "startEditTask",
            taskIndex,
            expectedChecked:
                typeof expectedChecked === "boolean"
                    ? expectedChecked
                    : undefined,
        });
    }

    public async handleMessage(message: unknown): Promise<void> {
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
        if (type === "copySection") {
            await this.copySection(message);
            return;
        }
        if (type === "copyImage") {
            await this.copyImage(message);
            return;
        }
        if (type === "copyCode") {
            await this.copyCode(message);
            return;
        }
        if (type === "copyText") {
            await this.copyText(message);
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
        if (type === "selectTodoFile") {
            await this.host.selectFile?.();
            return;
        }
        if (type === "navigateTodoFile") {
            const { delta } = (message ?? {}) as { delta?: unknown };
            if (delta === -1 || delta === 1) {
                await this.host.navigateFile?.(delta);
            }
            return;
        }
        await this.openLink(message);
    }

    private async cycleTaskType(message: unknown): Promise<void> {
        const { taskIndex, expectedType } = (message ?? {}) as {
            taskIndex?: unknown;
            expectedType?: unknown;
        };
        const file = this.host.getFile();
        if (typeof taskIndex !== "number" || !file) {
            return;
        }
        try {
            const markdown = await readTodo(file);
            const result = cycleTaskTypeInMarkdown(
                markdown,
                taskIndex,
                typeof expectedType === "string" ? expectedType : undefined
            );
            if (!result) return;

            if (
                !(await persistTodoEdit(file, result.updated, {
                    lineIndex: result.lineIndex,
                    startCol: result.startCol,
                    endCol: result.endCol,
                    text: `[${result.nextType}]`,
                }))
            ) {
                return;
            }
            await this.host.requestRefresh();
        } catch (err) {
            this.host.ctx.log(`todoPreview: cycleTaskType failed: ${err}`);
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
        const file = this.host.getFile();
        if (typeof taskIndex !== "number" || !file) {
            return;
        }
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
                !(await persistTodoEdit(file, result.updated, {
                    lineIndex: result.lineIndex,
                    startCol: result.startCol,
                    endCol: result.endCol,
                    text: `[${result.nextMarker}]`,
                }))
            ) {
                return;
            }
            await this.host.requestRefresh();
        } catch (err) {
            this.host.ctx.log(`todoPreview: toggleTaskDone failed: ${err}`);
            void vscode.window.showErrorMessage(
                `Failed to update task status: ${err}`
            );
        }
    }

    private async restoreWebviewFocus(): Promise<void> {
        if (!this.host.isVisible()) {
            return;
        }
        await this.host.focusView();
        void this.host.getWebview()?.postMessage({ type: "restoreFocus" });
    }

    private async moveTaskPrompt(message: unknown): Promise<void> {
        const { taskIndex, expectedPriority } = (message ?? {}) as {
            taskIndex?: unknown;
            expectedPriority?: unknown;
        };
        const file = this.host.getFile();
        if (typeof taskIndex !== "number" || !file) {
            return;
        }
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

            if (!(await persistTodoEdit(file, result.updated))) {
                await this.restoreWebviewFocus();
                return;
            }
            this.host.markPendingRefocus();
            await this.host.requestRefresh();
            await this.restoreWebviewFocus();
        } catch (err) {
            this.host.ctx.log(`todoPreview: moveTaskPrompt failed: ${err}`);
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
        const file = this.host.getFile();
        if (typeof taskIndex !== "number" || !file) {
            return;
        }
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
                !(await persistTodoEdit(file, result.updated, {
                    lineIndex: result.lineIndex,
                    startCol: result.startCol,
                    endCol: result.endCol,
                    text: `[${result.nextPriority}]`,
                }))
            ) {
                return;
            }
            await this.host.requestRefresh();
        } catch (err) {
            this.host.ctx.log(`todoPreview: cyclePriority failed: ${err}`);
            void vscode.window.showErrorMessage(
                `Failed to update task priority: ${err}`
            );
        }
    }

    private async copyTask(message: unknown): Promise<void> {
        const { taskIndex } = (message ?? {}) as { taskIndex?: unknown };
        const file = this.host.getFile();
        if (typeof taskIndex !== "number" || !file) {
            return;
        }
        try {
            const markdown = await readTodo(file);
            const text = extractTaskCopyTextFromMarkdown(markdown, taskIndex);
            if (!text) {
                void vscode.window.showErrorMessage(
                    "Failed to copy task: it was not found in the source file."
                );
                void this.host.getWebview()?.postMessage({
                    type: "copyTaskResult",
                    taskIndex,
                    ok: false,
                });
                return;
            }
            await vscode.env.clipboard.writeText(text);
            void this.host.getWebview()?.postMessage({
                type: "copyTaskResult",
                taskIndex,
                ok: true,
            });
        } catch (err) {
            this.host.ctx.log(`todoPreview: copyTask failed: ${err}`);
            void this.host.getWebview()?.postMessage({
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
        const file = this.host.getFile();
        if (
            typeof planIndex !== "number" ||
            typeof href !== "string" ||
            !file
        ) {
            return;
        }
        const relativePath = resolvePlanRelativePath(
            href,
            path.dirname(file),
            this.host.ctx.workspaceFolder
        );
        if (!relativePath) {
            void this.host.getWebview()?.postMessage({
                type: "copyPlanPathResult",
                planIndex,
                ok: false,
            });
            return;
        }
        try {
            await vscode.env.clipboard.writeText(relativePath);
            void this.host.getWebview()?.postMessage({
                type: "copyPlanPathResult",
                planIndex,
                ok: true,
            });
        } catch (err) {
            this.host.ctx.log(`todoPreview: copyPlanPath failed: ${err}`);
            void this.host.getWebview()?.postMessage({
                type: "copyPlanPathResult",
                planIndex,
                ok: false,
            });
            void vscode.window.showErrorMessage(
                `Failed to copy plan path: ${err}`
            );
        }
    }

    private async copySection(message: unknown): Promise<void> {
        const { sectionIndex } = (message ?? {}) as {
            sectionIndex?: unknown;
        };
        const file = this.host.getFile();
        if (typeof sectionIndex !== "number" || !file) {
            return;
        }
        try {
            const markdown = await readTodo(file);
            const text = extractSectionCopyTextFromMarkdown(
                markdown,
                sectionIndex,
                path.dirname(file)
            );
            if (!text) {
                void this.host.getWebview()?.postMessage({
                    type: "copySectionResult",
                    sectionIndex,
                    ok: false,
                });
                return;
            }
            await vscode.env.clipboard.writeText(text);
            void this.host.getWebview()?.postMessage({
                type: "copySectionResult",
                sectionIndex,
                ok: true,
            });
        } catch (err) {
            this.host.ctx.log(`todoPreview: copySection failed: ${err}`);
            void this.host.getWebview()?.postMessage({
                type: "copySectionResult",
                sectionIndex,
                ok: false,
            });
            void vscode.window.showErrorMessage(
                `Failed to copy section: ${err}`
            );
        }
    }

    private async copyImage(message: unknown): Promise<void> {
        const { imgIndex, src } = (message ?? {}) as {
            imgIndex?: unknown;
            src?: unknown;
        };
        const file = this.host.getFile();
        if (
            typeof imgIndex !== "number" ||
            typeof src !== "string" ||
            !file
        ) {
            return;
        }
        try {
            await copyImageDualToClipboard(src, path.dirname(file));
            void this.host.getWebview()?.postMessage({
                type: "copyImageResult",
                imgIndex,
                ok: true,
            });
        } catch (err) {
            this.host.ctx.log(`todoPreview: copyImage failed: ${err}`);
            void this.host.getWebview()?.postMessage({
                type: "copyImageResult",
                imgIndex,
                ok: false,
            });
            void vscode.window.showErrorMessage(
                `Failed to copy image: ${err}`
            );
        }
    }

    private async copyCode(message: unknown): Promise<void> {
        const { codeIndex, text } = (message ?? {}) as {
            codeIndex?: unknown;
            text?: unknown;
        };
        if (typeof codeIndex !== "number" || typeof text !== "string") {
            return;
        }
        try {
            await vscode.env.clipboard.writeText(text);
            void this.host.getWebview()?.postMessage({
                type: "copyCodeResult",
                codeIndex,
                ok: true,
            });
        } catch (err) {
            this.host.ctx.log(`todoPreview: copyCode failed: ${err}`);
            void this.host.getWebview()?.postMessage({
                type: "copyCodeResult",
                codeIndex,
                ok: false,
            });
            void vscode.window.showErrorMessage(
                `Failed to copy code: ${err}`
            );
        }
    }

    private async copyText(message: unknown): Promise<void> {
        const { text } = (message ?? {}) as { text?: unknown };
        if (typeof text !== "string" || !text.trim()) {
            return;
        }
        try {
            await vscode.env.clipboard.writeText(text);
        } catch (err) {
            this.host.ctx.log(`todoPreview: copyText failed: ${err}`);
            void vscode.window.showErrorMessage(
                `Failed to copy text: ${err}`
            );
        }
    }

    private async removeTask(message: unknown): Promise<void> {
        const { taskIndex, expectedChecked } = (message ?? {}) as {
            taskIndex?: unknown;
            expectedChecked?: unknown;
        };
        const file = this.host.getFile();
        if (typeof taskIndex !== "number" || !file) {
            return;
        }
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
            if (!(await persistTodoEdit(file, result.updated))) {
                return;
            }
            this.host.markPendingRefocus();
            await this.host.requestRefresh();
        } catch (err) {
            this.host.ctx.log(`todoPreview: removeTask failed: ${err}`);
            void vscode.window.showErrorMessage(
                `Failed to remove task: ${err}`
            );
        }
    }

    private async beginEditTask(message: unknown): Promise<void> {
        const { requestId, taskIndex, expectedChecked } = (message ?? {}) as {
            requestId?: unknown;
            taskIndex?: unknown;
            expectedChecked?: unknown;
        };
        const file = this.host.getFile();
        if (typeof taskIndex !== "number" || !file) {
            return;
        }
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
                void this.host.getWebview()?.postMessage({
                    type: "taskEditData",
                    requestId,
                    taskIndex,
                    ok: false,
                });
                return;
            }
            void this.host.getWebview()?.postMessage({
                type: "taskEditData",
                requestId,
                taskIndex,
                ok: true,
                checked: result.checked,
                text: result.text,
            });
        } catch (err) {
            this.host.ctx.log(`todoPreview: beginEditTask failed: ${err}`);
            void this.host.getWebview()?.postMessage({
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
        const file = this.host.getFile();
        if (
            typeof taskIndex !== "number" ||
            typeof newText !== "string" ||
            !file
        ) {
            return;
        }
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
                void this.host.getWebview()?.postMessage({
                    type: "editTaskFailed",
                    taskIndex,
                });
                return;
            }
            if (
                !(await persistTodoEdit(file, result.updated, {
                    lineIndex: result.lineIndex,
                    startCol: result.startCol,
                    endCol: result.endCol,
                    text: result.replacement,
                }))
            ) {
                void this.host.getWebview()?.postMessage({
                    type: "editTaskFailed",
                    taskIndex,
                });
                return;
            }
            this.host.markPendingRefocus();
            await this.host.requestRefresh();
        } catch (err) {
            this.host.ctx.log(`todoPreview: editTaskText failed: ${err}`);
            void this.host.getWebview()?.postMessage({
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
        const file = this.host.getFile();
        if (type !== "openLink" || typeof href !== "string" || !file) {
            return;
        }
        try {
            // Markdown hrefs are percent-encoded and may carry a #fragment.
            const target = href.replace(/#.*$/, "");
            const resolved = resolveTodoLink(target, path.dirname(file));
            const uri =
                resolved.type === "url"
                    ? vscode.Uri.parse(resolved.uriOrPath)
                    : vscode.Uri.file(decodeURIComponent(resolved.uriOrPath));
            if (uri.scheme !== "file") {
                return;
            }
            if (/\.(md|markdown)$/i.test(uri.path)) {
                // Same preview as the one the link was clicked in.
                await vscode.commands.executeCommand(
                    "vscode.openWith",
                    uri,
                    TODO_PREVIEW_EDITOR_VIEW_TYPE
                );
                return;
            }
            await vscode.commands.executeCommand("vscode.open", uri);
        } catch (err) {
            void vscode.window.showErrorMessage(`Failed to open link: ${err}`);
        }
    }
}
