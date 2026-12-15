import * as path from "path";
import * as vscode from "vscode";
import { HTMLPreviewConfigurationManager } from "./config";
import { HTMLContentProvider } from "./contentProvider";
import {
    getVisibleLine,
    HTMLFileTopmostLineMonitor,
    isHTMLFile,
} from "./topmostLineMonitor";

export interface PreviewSettings {
    readonly resourceColumn: vscode.ViewColumn;
    readonly previewColumn: vscode.ViewColumn;
    readonly locked: boolean;
}

export class HTMLPreview implements vscode.Disposable {
    public static readonly viewType = "superset.htmlPreview";

    private _resource: vscode.Uri;
    private _locked: boolean;

    private readonly editor: vscode.WebviewPanel;
    private throttleTimer: ReturnType<typeof setTimeout> | undefined;
    private line: number | undefined = undefined;
    private readonly disposables: vscode.Disposable[] = [];
    private firstUpdate = true;
    private currentVersion?: { resource: vscode.Uri; version: number };
    private forceUpdate = false;
    private isScrolling = false;
    private _disposed = false;

    private readonly _onDisposeEmitter = new vscode.EventEmitter<void>();
    public readonly onDispose = this._onDisposeEmitter.event;

    private readonly _onDidChangeViewStateEmitter =
        new vscode.EventEmitter<vscode.WebviewPanelOnDidChangeViewStateEvent>();
    public readonly onDidChangeViewState =
        this._onDidChangeViewStateEmitter.event;

    public static async revive(
        webview: vscode.WebviewPanel,
        state: { resource: string; locked?: boolean; line?: number },
        extensionUri: vscode.Uri,
        contentProvider: HTMLContentProvider,
        previewConfigurations: HTMLPreviewConfigurationManager,
        log: (message: string) => void,
        topmostLineMonitor: HTMLFileTopmostLineMonitor
    ): Promise<HTMLPreview> {
        const resource = vscode.Uri.parse(state.resource);
        const locked = Boolean(state.locked);
        const line = state.line;

        const preview = new HTMLPreview(
            webview,
            resource,
            locked,
            extensionUri,
            contentProvider,
            previewConfigurations,
            log,
            topmostLineMonitor
        );

        preview.editor.webview.options = HTMLPreview.getWebviewOptions(
            extensionUri,
            resource
        );

        if (typeof line === "number" && !isNaN(line)) {
            preview.line = line;
        }
        await preview.doUpdate();
        return preview;
    }

    public static create(
        resource: vscode.Uri,
        previewColumn: vscode.ViewColumn,
        locked: boolean,
        extensionUri: vscode.Uri,
        contentProvider: HTMLContentProvider,
        previewConfigurations: HTMLPreviewConfigurationManager,
        log: (message: string) => void,
        topmostLineMonitor: HTMLFileTopmostLineMonitor
    ): HTMLPreview {
        const webview = vscode.window.createWebviewPanel(
            HTMLPreview.viewType,
            HTMLPreview.getPreviewTitle(resource, locked),
            previewColumn,
            {
                enableFindWidget: true,
                ...HTMLPreview.getWebviewOptions(extensionUri, resource),
            }
        );

        return new HTMLPreview(
            webview,
            resource,
            locked,
            extensionUri,
            contentProvider,
            previewConfigurations,
            log,
            topmostLineMonitor
        );
    }

    private constructor(
        webview: vscode.WebviewPanel,
        resource: vscode.Uri,
        locked: boolean,
        private readonly _extensionUri: vscode.Uri,
        private readonly _contentProvider: HTMLContentProvider,
        private readonly _previewConfigurations: HTMLPreviewConfigurationManager,
        private readonly _log: (message: string) => void,
        topmostLineMonitor: HTMLFileTopmostLineMonitor
    ) {
        this._resource = resource;
        this._locked = locked;
        this.editor = webview;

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
                }
            }),
            vscode.workspace.onDidChangeTextDocument((event) => {
                if (this.isPreviewOf(event.document.uri)) {
                    this.refresh();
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
            }),
            vscode.window.onDidChangeActiveTextEditor((editor) => {
                if (editor && isHTMLFile(editor.document) && !this._locked) {
                    this.update(editor.document.uri);
                }
            })
        );
    }

    public get resource(): vscode.Uri {
        return this._resource;
    }

    public get state(): {
        resource: string;
        locked: boolean;
        line: number | undefined;
    } {
        return {
            resource: this.resource.toString(),
            locked: this._locked,
            line: this.line,
        };
    }

    public get position(): vscode.ViewColumn | undefined {
        return this.editor.viewColumn;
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

    public update(resource: vscode.Uri): void {
        const editor = vscode.window.activeTextEditor;
        if (editor && editor.document.uri.fsPath === resource.fsPath) {
            this.line = getVisibleLine(editor);
        }

        const isResourceChange = resource.fsPath !== this._resource.fsPath;
        if (isResourceChange && this.throttleTimer) {
            clearTimeout(this.throttleTimer);
            this.throttleTimer = undefined;
        }

        this._resource = resource;

        if (!this.throttleTimer) {
            if (isResourceChange || this.firstUpdate) {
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
        this.update(this._resource);
    }

    public updateConfiguration(): void {
        if (this._previewConfigurations.hasConfigurationChanged(this._resource)) {
            this.refresh();
        }
    }

    public matchesResource(
        otherResource: vscode.Uri,
        otherPosition: vscode.ViewColumn | undefined,
        otherLocked: boolean
    ): boolean {
        if (this.position !== otherPosition) {
            return false;
        }
        if (this._locked) {
            return otherLocked && this.isPreviewOf(otherResource);
        }
        return !otherLocked;
    }

    public matches(otherPreview: HTMLPreview): boolean {
        return this.matchesResource(
            otherPreview._resource,
            otherPreview.position,
            otherPreview._locked
        );
    }

    public reveal(viewColumn: vscode.ViewColumn): void {
        this.editor.reveal(viewColumn);
    }

    public toggleLock(): void {
        this._locked = !this._locked;
        this.editor.title = HTMLPreview.getPreviewTitle(
            this._resource,
            this._locked
        );
    }

    private get iconPath(): { light: vscode.Uri; dark: vscode.Uri } {
        const root = vscode.Uri.joinPath(
            this._extensionUri,
            "pkg",
            "resources",
            "htmlPreview"
        );
        return {
            light: vscode.Uri.joinPath(root, "Preview.svg"),
            dark: vscode.Uri.joinPath(root, "Preview_inverse.svg"),
        };
    }

    private isPreviewOf(resource: vscode.Uri): boolean {
        return this._resource.fsPath === resource.fsPath;
    }

    private static getPreviewTitle(
        resource: vscode.Uri,
        locked: boolean
    ): string {
        const name = path.basename(resource.fsPath);
        return locked ? `[Preview] ${name}` : `Preview ${name}`;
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
            this.line,
            this.state
        );
        if (!this._disposed && this._resource === resource) {
            this.editor.title = HTMLPreview.getPreviewTitle(
                this._resource,
                this._locked
            );
            this.editor.iconPath = this.iconPath;
            this.editor.webview.options = HTMLPreview.getWebviewOptions(
                this._extensionUri,
                resource
            );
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
