import * as vscode from "vscode";
import { HTMLPreviewConfigurationManager } from "./config";
import { HTMLContentProvider } from "./contentProvider";
import { HTMLPreview } from "./preview";
import { PreviewRefreshable } from "./security";
import { HTMLFileTopmostLineMonitor } from "./topmostLineMonitor";

/**
 * Custom text editor provider for `superset.htmlPreview`. VS Code owns the
 * webview panel lifecycle (Open With, split, restore after reload); this
 * manager binds an HTMLPreview to each panel it resolves.
 */
export class HTMLPreviewManager
    implements vscode.CustomTextEditorProvider, PreviewRefreshable, vscode.Disposable
{
    private readonly _topmostLineMonitor = new HTMLFileTopmostLineMonitor();
    private readonly _previewConfigurations =
        new HTMLPreviewConfigurationManager();
    private readonly _previews: HTMLPreview[] = [];
    private _activePreview: HTMLPreview | undefined = undefined;
    private readonly _disposables: vscode.Disposable[] = [];

    public constructor(
        private readonly _extensionUri: vscode.Uri,
        private readonly _contentProvider: HTMLContentProvider,
        private readonly _log: (message: string) => void
    ) {
        this._disposables.push(
            this._topmostLineMonitor,
            vscode.window.registerCustomEditorProvider(
                HTMLPreview.viewType,
                this,
                { webviewOptions: { enableFindWidget: true } }
            )
        );
    }

    public get previewCount(): number {
        return this._previews.length;
    }

    public get activePreviewResource(): vscode.Uri | undefined {
        return this._activePreview?.resource;
    }

    /** Toggles the checklist overlay of the focused preview, if any. */
    public toggleActiveChecklist(): void {
        this._activePreview?.toggleChecklist();
    }

    /** Flips the Done mark of the focused preview's document. */
    public toggleActiveDone(): void {
        this._activePreview?.toggleDone();
    }

    public dispose(): void {
        this._activePreview = undefined;
        for (const preview of [...this._previews]) {
            preview.dispose();
        }
        this._previews.length = 0;
        for (const d of this._disposables) {
            d.dispose();
        }
        this._disposables.length = 0;
    }

    public refresh(): void {
        for (const preview of this._previews) {
            preview.refresh();
        }
    }

    public updateConfiguration(): void {
        for (const preview of this._previews) {
            preview.updateConfiguration();
        }
    }

    public resolveCustomTextEditor(
        document: vscode.TextDocument,
        webviewPanel: vscode.WebviewPanel
    ): void {
        const preview = new HTMLPreview(
            webviewPanel,
            document.uri,
            this._extensionUri,
            this._contentProvider,
            this._previewConfigurations,
            this._log,
            this._topmostLineMonitor
        );
        this._previews.push(preview);
        if (webviewPanel.active) {
            this._activePreview = preview;
        }

        preview.onDispose(() => {
            const index = this._previews.indexOf(preview);
            if (index !== -1) {
                this._previews.splice(index, 1);
            }
            if (this._activePreview === preview) {
                this._activePreview = undefined;
            }
        });

        preview.onDidChangeViewState(({ webviewPanel: panel }) => {
            if (panel.active) {
                this._activePreview = preview;
            } else if (this._activePreview === preview) {
                this._activePreview = undefined;
            }
        });

        preview.update();
    }
}
