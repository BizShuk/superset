import * as vscode from "vscode";
import { HTMLPreviewConfigurationManager } from "./config";
import { HTMLContentProvider } from "./contentProvider";
import { HTMLPreview, PreviewSettings } from "./preview";
import { PreviewRefreshable } from "./security";
import { HTMLFileTopmostLineMonitor } from "./topmostLineMonitor";

export class HTMLPreviewManager
    implements vscode.WebviewPanelSerializer, PreviewRefreshable, vscode.Disposable
{
    private static readonly htmlPreviewActiveContextKey = "htmlPreviewFocus";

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
            vscode.window.registerWebviewPanelSerializer(
                HTMLPreview.viewType,
                this
            )
        );
    }

    public get previewCount(): number {
        return this._previews.length;
    }

    public get activePreviewResource(): vscode.Uri | undefined {
        return this._activePreview?.resource;
    }

    public dispose(): void {
        this.setPreviewActiveContext(false);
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

    public preview(
        resource: vscode.Uri,
        previewSettings: PreviewSettings
    ): void {
        let preview = this.getExistingPreview(resource, previewSettings);
        if (preview) {
            preview.reveal(previewSettings.previewColumn);
        } else {
            preview = this.createNewPreview(resource, previewSettings);
        }
        preview.update(resource);
    }

    public toggleLock(): void {
        const preview = this._activePreview;
        if (!preview) {
            return;
        }
        preview.toggleLock();

        for (const otherPreview of [...this._previews]) {
            if (otherPreview !== preview && preview.matches(otherPreview)) {
                otherPreview.dispose();
            }
        }
    }

    public async deserializeWebviewPanel(
        webview: vscode.WebviewPanel,
        state: { resource: string; locked?: boolean; line?: number }
    ): Promise<void> {
        if (!state?.resource) {
            webview.dispose();
            return;
        }
        const preview = await HTMLPreview.revive(
            webview,
            state,
            this._extensionUri,
            this._contentProvider,
            this._previewConfigurations,
            this._log,
            this._topmostLineMonitor
        );
        this.registerPreview(preview);
    }

    private getExistingPreview(
        resource: vscode.Uri,
        previewSettings: PreviewSettings
    ): HTMLPreview | undefined {
        return this._previews.find((preview) =>
            preview.matchesResource(
                resource,
                previewSettings.previewColumn,
                previewSettings.locked
            )
        );
    }

    private createNewPreview(
        resource: vscode.Uri,
        previewSettings: PreviewSettings
    ): HTMLPreview {
        const preview = HTMLPreview.create(
            resource,
            previewSettings.previewColumn,
            previewSettings.locked,
            this._extensionUri,
            this._contentProvider,
            this._previewConfigurations,
            this._log,
            this._topmostLineMonitor
        );

        this.setPreviewActiveContext(true);
        this._activePreview = preview;
        return this.registerPreview(preview);
    }

    private registerPreview(preview: HTMLPreview): HTMLPreview {
        this._previews.push(preview);

        preview.onDispose(() => {
            const existing = this._previews.indexOf(preview);
            if (existing === -1) {
                return;
            }
            this._previews.splice(existing, 1);
            if (this._activePreview === preview) {
                this.setPreviewActiveContext(false);
                this._activePreview = undefined;
            }
        });

        preview.onDidChangeViewState(({ webviewPanel }) => {
            for (const otherPreview of [...this._previews]) {
                if (preview !== otherPreview && preview.matches(otherPreview)) {
                    otherPreview.dispose();
                }
            }
            this.setPreviewActiveContext(webviewPanel.active);
            this._activePreview = webviewPanel.active ? preview : undefined;
        });

        return preview;
    }

    private setPreviewActiveContext(value: boolean): void {
        void vscode.commands.executeCommand(
            "setContext",
            HTMLPreviewManager.htmlPreviewActiveContextKey,
            value
        );
    }
}
