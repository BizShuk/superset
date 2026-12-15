import * as path from "path";
import * as vscode from "vscode";
import { scanCheckboxes, setCheckedAttribute } from "./checklist";
import { HTMLPreviewConfigurationManager } from "./config";
import { doneEdits, isDone } from "./doneMark";
import { HTMLContentProvider } from "./contentProvider";
import {
    getVisibleLine,
    HTMLFileTopmostLineMonitor,
} from "./topmostLineMonitor";

export class HTMLPreview implements vscode.Disposable {
    public static readonly viewType = "superset.htmlPreview";

    private readonly _resource: vscode.Uri;
    private readonly editor: vscode.WebviewPanel;
    private throttleTimer: ReturnType<typeof setTimeout> | undefined;
    private line: number | undefined = undefined;
    private readonly disposables: vscode.Disposable[] = [];
    private firstUpdate = true;
    private currentVersion?: { resource: vscode.Uri; version: number };
    private forceUpdate = false;
    private isScrolling = false;
    private _disposed = false;
    // Serializes source writes (checkbox, Done) so each sees the previous edit.
    private sourceEdits: Promise<void> = Promise.resolve();

    private readonly _onDisposeEmitter = new vscode.EventEmitter<void>();
    public readonly onDispose = this._onDisposeEmitter.event;

    private readonly _onDidChangeViewStateEmitter =
        new vscode.EventEmitter<vscode.WebviewPanelOnDidChangeViewStateEvent>();
    public readonly onDidChangeViewState =
        this._onDidChangeViewStateEmitter.event;

    /**
     * Binds a preview to the webview panel VS Code created for a
     * `superset.htmlPreview` custom editor. The resource is fixed for the
     * panel's lifetime: one custom editor = one document.
     */
    public constructor(
        webview: vscode.WebviewPanel,
        resource: vscode.Uri,
        private readonly _extensionUri: vscode.Uri,
        private readonly _contentProvider: HTMLContentProvider,
        private readonly _previewConfigurations: HTMLPreviewConfigurationManager,
        private readonly _log: (message: string) => void,
        topmostLineMonitor: HTMLFileTopmostLineMonitor
    ) {
        this._resource = resource;
        this.editor = webview;
        this.editor.webview.options = HTMLPreview.getWebviewOptions(
            _extensionUri,
            resource
        );

        this.disposables.push(
            this.editor.onDidDispose(() => {
                this.dispose();
            }),
            this.editor.onDidChangeViewState((e) => {
                this._onDidChangeViewStateEmitter.fire(e);
            }),
            this.editor.webview.onDidReceiveMessage((e) => {
                if (!e || e.source !== this._resource.toString()) {
                    return;
                }
                switch (e.type) {
                    case "command":
                        void vscode.commands.executeCommand(
                            e.body.command,
                            ...(Array.isArray(e.body.args) ? e.body.args : [])
                        );
                        break;
                    case "revealLine":
                        this.onDidScrollPreview(e.body.line);
                        break;
                    case "didClick":
                        void this.onDidClickPreview(e.body.line);
                        break;
                    case "toggleCheckbox":
                        this.enqueueCheckboxEdit(e.body?.index, e.body?.checked);
                        break;
                }
            }),
            vscode.workspace.onDidChangeTextDocument((event) => {
                if (this.isPreviewOf(event.document.uri)) {
                    this.update();
                }
            }),
            topmostLineMonitor.onDidChangeTopmostLine((event) => {
                if (this.isPreviewOf(event.resource)) {
                    this.updateForView(event.resource, event.line);
                }
            }),
            vscode.window.onDidChangeTextEditorSelection((event) => {
                if (this.isPreviewOf(event.textEditor.document.uri)) {
                    this.postMessage({
                        type: "onDidChangeTextEditorSelection",
                        line: event.selections[0].active.line,
                        source: this.resource.toString(),
                    });
                }
            })
        );
    }

    public get resource(): vscode.Uri {
        return this._resource;
    }

    public dispose(): void {
        if (this._disposed) {
            return;
        }
        this._disposed = true;
        if (this.throttleTimer) {
            clearTimeout(this.throttleTimer);
            this.throttleTimer = undefined;
        }
        this._onDisposeEmitter.fire();
        this._onDisposeEmitter.dispose();
        this._onDidChangeViewStateEmitter.dispose();
        this.editor.dispose();
        for (const d of this.disposables) {
            d.dispose();
        }
        this.disposables.length = 0;
    }

    public update(): void {
        for (const editor of vscode.window.visibleTextEditors) {
            if (this.isPreviewOf(editor.document.uri)) {
                this.line = getVisibleLine(editor);
                break;
            }
        }

        if (!this.throttleTimer) {
            if (this.firstUpdate) {
                void this.doUpdate();
            } else {
                this.throttleTimer = setTimeout(() => {
                    this.throttleTimer = undefined;
                    void this.doUpdate();
                }, 300);
                this.throttleTimer.unref?.();
            }
        }

        this.firstUpdate = false;
    }

    public refresh(): void {
        this.forceUpdate = true;
        if (this.throttleTimer) {
            clearTimeout(this.throttleTimer);
            this.throttleTimer = undefined;
        }
        this.firstUpdate = true;
        this.update();
    }

    /**
     * Flips the document's Done mark in the source. The resulting document
     * change re-renders the preview, which shows or hides the badge.
     */
    public toggleDone(): void {
        this.enqueueEdit(async () => {
            const document = await vscode.workspace.openTextDocument(this._resource);
            const text = document.getText();
            const done = !isDone(text);
            const edit = new vscode.WorkspaceEdit();
            for (const change of doneEdits(text, done)) {
                edit.replace(
                    this._resource,
                    new vscode.Range(
                        document.positionAt(change.start),
                        document.positionAt(change.end)
                    ),
                    change.text
                );
            }
            const applied = await vscode.workspace.applyEdit(edit);
            this._log(`htmlPreview: done -> ${done} (${applied ? "applied" : "rejected"})`);
        });
    }

    /** Shows or hides the checklist overlay inside this preview. */
    public toggleChecklist(): void {
        this.postMessage({
            type: "toggleChecklist",
            source: this._resource.toString(),
        });
    }

    public updateConfiguration(): void {
        if (this._previewConfigurations.hasConfigurationChanged(this._resource)) {
            this.refresh();
        }
    }

    private isPreviewOf(resource: vscode.Uri): boolean {
        return this._resource.fsPath === resource.fsPath;
    }

    private updateForView(
        resource: vscode.Uri,
        topLine: number | undefined
    ): void {
        if (!this.isPreviewOf(resource)) {
            return;
        }
        if (this.isScrolling) {
            this.isScrolling = false;
            return;
        }
        if (typeof topLine === "number") {
            this._log(`htmlPreview: updateForView ${path.basename(resource.fsPath)}:${Math.floor(topLine)}`);
            this.line = topLine;
            this.postMessage({
                type: "updateView",
                line: topLine,
                source: resource.toString(),
            });
        }
    }

    private postMessage(msg: unknown): void {
        if (!this._disposed) {
            void this.editor.webview.postMessage(msg);
        }
    }

    private async doUpdate(): Promise<void> {
        if (this._disposed) {
            return;
        }
        const resource = this._resource;
        if (this.throttleTimer) {
            clearTimeout(this.throttleTimer);
            this.throttleTimer = undefined;
        }

        const document = await vscode.workspace.openTextDocument(resource);
        if (this._disposed) {
            return;
        }
        if (
            !this.forceUpdate &&
            this.currentVersion &&
            this.currentVersion.resource.fsPath === resource.fsPath &&
            this.currentVersion.version === document.version
        ) {
            if (typeof this.line === "number") {
                this.updateForView(resource, this.line);
            }
            return;
        }
        this.forceUpdate = false;

        this.currentVersion = { resource, version: document.version };
        const content = this._contentProvider.provideTextDocumentContent(
            this.editor.webview,
            document,
            this._previewConfigurations,
            this.line
        );
        if (!this._disposed) {
            this.editor.webview.html = content;
        }
    }

    private static getWebviewOptions(
        extensionUri: vscode.Uri,
        resource: vscode.Uri
    ): vscode.WebviewOptions {
        return {
            enableScripts: true,
            enableCommandUris: true,
            localResourceRoots: HTMLPreview.getLocalResourceRoots(
                extensionUri,
                resource
            ),
        };
    }

    private static getLocalResourceRoots(
        extensionUri: vscode.Uri,
        resource: vscode.Uri
    ): vscode.Uri[] {
        const baseRoots: vscode.Uri[] = [
            vscode.Uri.joinPath(
                extensionUri,
                "pkg",
                "resources",
                "htmlPreview"
            ),
        ];

        const folder = vscode.workspace.getWorkspaceFolder(resource);
        if (folder) {
            return baseRoots.concat(folder.uri);
        }

        if (!resource.scheme || resource.scheme === "file") {
            return baseRoots.concat(
                vscode.Uri.file(path.dirname(resource.fsPath))
            );
        }

        return baseRoots;
    }

    private onDidScrollPreview(line: number): void {
        if (typeof line !== "number" || isNaN(line) || line < 0) {
            return;
        }
        this.line = line;
        for (const editor of vscode.window.visibleTextEditors) {
            if (!this.isPreviewOf(editor.document.uri)) {
                continue;
            }
            const maxLine = Math.max(0, editor.document.lineCount - 1);
            const sourceLine = Math.min(Math.floor(line), maxLine);
            const fraction = line - Math.floor(line);
            const text = editor.document.lineAt(sourceLine).text;
            const start = Math.floor(fraction * text.length);
            this.isScrolling = true;
            editor.revealRange(
                new vscode.Range(sourceLine, start, sourceLine + 1, 0),
                vscode.TextEditorRevealType.AtTop
            );
        }
    }

    private enqueueCheckboxEdit(index: unknown, checked: unknown): void {
        if (
            typeof index !== "number" ||
            !Number.isInteger(index) ||
            index < 0 ||
            typeof checked !== "boolean"
        ) {
            return;
        }
        this.enqueueEdit(() => this.writeCheckbox(index, checked));
    }

    private enqueueEdit(write: () => Promise<void>): void {
        this.sourceEdits = this.sourceEdits
            .then(() => (this._disposed ? undefined : write()))
            .catch((err: unknown) => {
                this._log(`htmlPreview: source write failed: ${String(err)}`);
                void vscode.window.showErrorMessage(
                    `HTML Preview: failed to update the document: ${String(err)}`
                );
            });
    }

    private async writeCheckbox(index: number, checked: boolean): Promise<void> {
        if (this._disposed) {
            return;
        }
        const document = await vscode.workspace.openTextDocument(this._resource);
        const text = document.getText();
        const entry = scanCheckboxes(text)[index];
        if (!entry || entry.disabled || entry.checked === checked) {
            // Stale overlay: re-render so it matches the source again.
            this.refresh();
            return;
        }
        const tag = text.slice(entry.start, entry.end);
        const edit = new vscode.WorkspaceEdit();
        edit.replace(
            this._resource,
            new vscode.Range(
                document.positionAt(entry.start),
                document.positionAt(entry.end)
            ),
            setCheckedAttribute(tag, checked)
        );
        const applied = await vscode.workspace.applyEdit(edit);
        this._log(
            `htmlPreview: checkbox #${index + 1} -> ${checked ? "checked" : "unchecked"} (${applied ? "applied" : "rejected"})`
        );
        if (!applied) {
            this.refresh();
        }
    }

    private async onDidClickPreview(line: number): Promise<void> {
        if (typeof line !== "number" || isNaN(line) || line < 0) {
            return;
        }
        for (const visibleEditor of vscode.window.visibleTextEditors) {
            if (this.isPreviewOf(visibleEditor.document.uri)) {
                const editor = await vscode.window.showTextDocument(
                    visibleEditor.document,
                    visibleEditor.viewColumn
                );
                const maxLine = Math.max(0, editor.document.lineCount - 1);
                const position = new vscode.Position(
                    Math.min(Math.floor(line), maxLine),
                    0
                );
                editor.selection = new vscode.Selection(position, position);
                return;
            }
        }

        const doc = await vscode.workspace.openTextDocument(this._resource);
        await vscode.window.showTextDocument(doc);
    }
}
