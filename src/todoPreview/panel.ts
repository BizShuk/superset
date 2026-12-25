// `TODO Preview` — Webview View in the Secondary Side Bar showing one
// `README.todo` through the same Markdown pipeline as the editor preview.
// Read-only: mutations stay with the `TODO` Tree View.

import { randomBytes } from "crypto";
import { readFile } from "fs/promises";
import * as path from "path";
import * as vscode from "vscode";
import type { PluginContext } from "../plugin";
import { resolveTodoLink } from "../todoEngine/linkUtils";
import { scanWorkspaceTodoDirs } from "../todoEngine/workspaceScanner";
import {
    buildTodoPanelHtml,
    rewriteImageSrcs,
    type TodoPanelFilters,
} from "./panelHtml";
import { TODO_FILE_NAME } from "./toggle";

export const TODO_PREVIEW_VIEW_ID = "superset.todoPreview";
export const TODO_PREVIEW_SELECT_COMMAND = "superset.todoPreviewSelect";
export const TODO_PREVIEW_TOGGLE_COMMAND = "superset.todoPreviewToggle";
/** View Title buttons: each pair swaps on one context key. */
const FILTER_COMMANDS: Record<string, Partial<TodoPanelFilters>> = {
    "superset.todoPreviewShowAll": { hideDone: false },
    "superset.todoPreviewHideDone": { hideDone: true },
    "superset.todoPreviewFoldAll": { foldAll: true },
    "superset.todoPreviewUnfoldAll": { foldAll: false },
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
    private filters: TodoPanelFilters = { hideDone: true, foldAll: false };

    public constructor(private readonly ctx: PluginContext) {}

    public resolveWebviewView(view: vscode.WebviewView): void {
        this.view = view;
        view.webview.options = {
            enableScripts: true,
            localResourceRoots: [
                vscode.Uri.joinPath(this.ctx.extensionUri, "styles"),
            ],
        };
        view.webview.onDidReceiveMessage((message) => this.openLink(message));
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
        await vscode.commands.executeCommand(
            this.view?.visible
                ? "workbench.action.closeAuxiliaryBar"
                : `${TODO_PREVIEW_VIEW_ID}.focus`
        );
    }

    public setFilters(change: Partial<TodoPanelFilters>): void {
        this.filters = { ...this.filters, ...change };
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
    }

    public dispose(): void {
        this.setVisible(false);
        this.view = undefined;
    }

    /** Watchers exist only while the view is visible. */
    private setVisible(visible: boolean): void {
        this.generation++;
        clearTimeout(this.timer);
        for (const watcher of this.watchers) {
            watcher.dispose();
        }
        this.watchers = [];
        if (!visible) {
            return;
        }
        const schedule = (uri: vscode.Uri) => {
            // Without a shown file, any README.todo may become the default.
            if (this.file && uri.fsPath !== this.file) {
                return;
            }
            clearTimeout(this.timer);
            this.timer = setTimeout(() => void this.refresh(), REFRESH_DELAY_MS);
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
        void this.refresh();
    }

    private async refresh(): Promise<void> {
        const generation = ++this.generation;
        let body = EMPTY_BODY;
        let file: string | undefined;
        try {
            const files = await findTodoFiles(this.ctx.workspaceFolder);
            file =
                this.file && files.includes(this.file) ? this.file : files[0];
            if (file) {
                // Runs the contributed markdown-it plugins, so the output
                // matches the editor preview.
                body = await vscode.commands.executeCommand<string>(
                    "markdown.api.render",
                    await readTodo(file)
                );
            }
        } catch (err) {
            this.ctx.log(`todoPreview: render failed: ${err}`);
            body = "<p>Failed to render README.todo. See Superset: Show Logs.</p>";
        }
        const view = this.view;
        if (!view || generation !== this.generation) {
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
        const renderedBody = file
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
        view.description = file ? this.relative(file) : undefined;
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
        });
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
    const panel = new TodoPreviewPanel(ctx);
    panel.setFilters({});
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
    for (const [command, change] of Object.entries(FILTER_COMMANDS)) {
        ctx.registerDisposable(
            vscode.commands.registerCommand(command, () =>
                panel.setFilters(change)
            )
        );
    }
}
