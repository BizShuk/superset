import * as vscode from "vscode";

export class HTMLPreviewConfiguration {
    public static getForResource(
        resource: vscode.Uri
    ): HTMLPreviewConfiguration {
        return new HTMLPreviewConfiguration(resource);
    }

    public readonly doubleClickToSwitchToEditor: boolean;
    public readonly scrollEditorWithPreview: boolean;
    public readonly scrollPreviewWithEditor: boolean;
    public readonly markEditorSelection: boolean;
    public readonly styles: readonly string[];

    private constructor(resource: vscode.Uri) {
        const htmlConfig = vscode.workspace.getConfiguration("html", resource);

        this.scrollPreviewWithEditor = Boolean(
            htmlConfig.get<boolean>("preview.scrollPreviewWithEditor", true)
        );
        this.scrollEditorWithPreview = Boolean(
            htmlConfig.get<boolean>("preview.scrollEditorWithPreview", true)
        );
        this.doubleClickToSwitchToEditor = Boolean(
            htmlConfig.get<boolean>("preview.doubleClickToSwitchToEditor", true)
        );
        this.markEditorSelection = Boolean(
            htmlConfig.get<boolean>("preview.markEditorSelection", true)
        );
        this.styles = htmlConfig.get<string[]>("styles", []);
    }

    public isEqualTo(otherConfig: HTMLPreviewConfiguration): boolean {
        if (
            this.doubleClickToSwitchToEditor !==
                otherConfig.doubleClickToSwitchToEditor ||
            this.scrollEditorWithPreview !==
                otherConfig.scrollEditorWithPreview ||
            this.scrollPreviewWithEditor !==
                otherConfig.scrollPreviewWithEditor ||
            this.markEditorSelection !== otherConfig.markEditorSelection ||
            this.styles.length !== otherConfig.styles.length
        ) {
            return false;
        }

        for (let i = 0; i < this.styles.length; i++) {
            if (this.styles[i] !== otherConfig.styles[i]) {
                return false;
            }
        }
        return true;
    }
}

export class HTMLPreviewConfigurationManager {
    private readonly previewConfigurationsForWorkspaces = new Map<
        string,
        HTMLPreviewConfiguration
    >();

    public loadAndCacheConfiguration(
        resource: vscode.Uri
    ): HTMLPreviewConfiguration {
        const config = HTMLPreviewConfiguration.getForResource(resource);
        this.previewConfigurationsForWorkspaces.set(
            this.getKey(resource),
            config
        );
        return config;
    }

    public hasConfigurationChanged(resource: vscode.Uri): boolean {
        const key = this.getKey(resource);
        const currentConfig = this.previewConfigurationsForWorkspaces.get(key);
        const newConfig = HTMLPreviewConfiguration.getForResource(resource);
        return !currentConfig || !currentConfig.isEqualTo(newConfig);
    }

    private getKey(resource: vscode.Uri): string {
        const folder = vscode.workspace.getWorkspaceFolder(resource);
        return folder ? folder.uri.toString() : "";
    }
}
