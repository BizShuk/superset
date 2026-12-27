// Custom Text Editor for `README.todo` that shares the exact same Webview
// rendering and message-handling logic (`TodoWebviewController`) as the
// Secondary Side Bar `TODO Preview` panel.

import * as vscode from "vscode";
import type { PluginContext } from "../plugin";
import type { TodoPanelFilters } from "./panelHtml";
import {
    readTodo,
    renderTodoWebviewHtml,
    TodoWebviewController,
} from "./webviewController";

export const TODO_PREVIEW_EDITOR_VIEW_TYPE = "superset.todoPreviewEditor";
const REFRESH_DELAY_MS = 200;

interface ActiveEditorSession {
    readonly document: vscode.TextDocument;
    readonly panel: vscode.WebviewPanel;
    readonly controller: TodoWebviewController;
    refresh(): Promise<void>;
    postFilters(filters: TodoPanelFilters): void;
    openFind(): void;
    dispose(): void;
}

export class TodoPreviewEditorProvider
    implements vscode.CustomTextEditorProvider, vscode.Disposable
{
    private readonly sessions = new Set<ActiveEditorSession>();
    private activeSession: ActiveEditorSession | undefined;
    private disposed = false;

    public constructor(
        private readonly ctx: PluginContext,
        private readonly getFilters: () => TodoPanelFilters
    ) {}

    public async resolveCustomTextEditor(
        document: vscode.TextDocument,
        webviewPanel: vscode.WebviewPanel
    ): Promise<void> {
        let timer: NodeJS.Timeout | undefined;
        let generation = 0;
        let pendingRefocus = webviewPanel.active;
        let sessionDisposed = false;

        const file = document.uri.fsPath;

        const refresh = async (): Promise<void> => {
            if (sessionDisposed || this.disposed) {
                return;
            }
            const currentGen = ++generation;
            let body: string;
            try {
                const markdown = await readTodo(file);
                body = await vscode.commands.executeCommand<string>(
                    "markdown.api.render",
                    markdown
                );
            } catch (err) {
                this.ctx.log(`todoPreviewEditor: render failed: ${err}`);
                body =
                    "<p>Failed to render README.todo. See Superset: Show Logs.</p>";
            }
            if (sessionDisposed || this.disposed || currentGen !== generation) {
                return;
            }
            const refocus = pendingRefocus;
            pendingRefocus = false;
            const html = await renderTodoWebviewHtml({
                webview: webviewPanel.webview,
                ctx: this.ctx,
                file,
                body,
                filters: this.getFilters(),
                refocus,
            });
            if (sessionDisposed || this.disposed || currentGen !== generation) {
                return;
            }
            webviewPanel.webview.html = html;
        };

        const controller = new TodoWebviewController({
            ctx: this.ctx,
            getWebview: () => (sessionDisposed ? undefined : webviewPanel.webview),
            getFile: () => file,
            isVisible: () => !sessionDisposed && webviewPanel.visible,
            focusView: async () => {
                if (!sessionDisposed) {
                    webviewPanel.reveal();
                }
            },
            requestRefresh: refresh,
            markPendingRefocus: () => {
                pendingRefocus = true;
            },
        });

        const schedule = (): void => {
            clearTimeout(timer);
            timer = setTimeout(() => {
                void refresh();
            }, REFRESH_DELAY_MS);
        };

        const docSub = vscode.workspace.onDidChangeTextDocument((event) => {
            if (event.document.uri.toString() === document.uri.toString()) {
                schedule();
            }
        });
        const msgSub = webviewPanel.webview.onDidReceiveMessage((message) =>
            controller.handleMessage(message)
        );
        const stateSub = webviewPanel.onDidChangeViewState((event) => {
            if (event.webviewPanel.active) {
                this.activeSession = session;
            }
            if (event.webviewPanel.visible) {
                schedule();
            }
        });

        const session: ActiveEditorSession = {
            document,
            panel: webviewPanel,
            controller,
            refresh,
            postFilters: (filters: TodoPanelFilters) => {
                if (!sessionDisposed) {
                    void webviewPanel.webview.postMessage({
                        type: "filters",
                        filters,
                    });
                }
            },
            openFind: () => {
                if (!sessionDisposed) {
                    void webviewPanel.webview.postMessage({ type: "openFind" });
                }
            },
            dispose: () => {
                sessionDisposed = true;
                generation++;
                clearTimeout(timer);
                docSub.dispose();
                msgSub.dispose();
                stateSub.dispose();
                this.sessions.delete(session);
                if (this.activeSession === session) {
                    this.activeSession = undefined;
                }
            },
        };

        this.sessions.add(session);
        if (webviewPanel.active) {
            this.activeSession = session;
        }
        webviewPanel.onDidDispose(() => session.dispose());
        await refresh();
    }

    public hasActiveSession(): boolean {
        return this.activeSession !== undefined && this.activeSession.panel.active;
    }

    public getActiveFile(): string | undefined {
        if (!this.activeSession || !this.activeSession.panel.active) {
            return undefined;
        }
        return this.activeSession.document.uri.fsPath;
    }

    public openFindInActive(): boolean {
        if (!this.activeSession || !this.activeSession.panel.active) {
            return false;
        }
        this.activeSession.openFind();
        return true;
    }

    public editTaskInActive(context?: unknown): boolean {
        if (!this.activeSession || !this.activeSession.panel.active) {
            return false;
        }
        this.activeSession.controller.editTaskFromContext(context);
        return true;
    }

    public syncFilters(filters: TodoPanelFilters): void {
        for (const session of this.sessions) {
            session.postFilters(filters);
        }
    }

    public refreshAll(): void {
        for (const session of this.sessions) {
            void session.refresh();
        }
    }

    public dispose(): void {
        this.disposed = true;
        for (const session of [...this.sessions]) {
            session.dispose();
        }
        this.sessions.clear();
        this.activeSession = undefined;
    }
}
