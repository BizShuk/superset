import * as vscode from "vscode";

export enum HTMLPreviewSecurityLevel {
    Strict = 0,
    AllowInsecureContent = 1,
    AllowScriptsAndAllContent = 2,
    AllowInsecureLocalContent = 3,
}

export interface ContentSecurityPolicyArbiter {
    getSecurityLevelForResource(resource: vscode.Uri): HTMLPreviewSecurityLevel;
    setSecurityLevelForResource(
        resource: vscode.Uri,
        level: HTMLPreviewSecurityLevel
    ): Thenable<void>;
    shouldAllowSvgsForResource(resource: vscode.Uri): boolean;
    shouldDisableSecurityWarnings(): boolean;
    setShouldDisableSecurityWarning(disabled: boolean): Thenable<void>;
}

export interface PreviewRefreshable {
    refresh(): void;
}

export class ExtensionContentSecurityPolicyArbiter
    implements ContentSecurityPolicyArbiter
{
    private readonly legacyTrustedWorkspaceKey = "trusted_preview_workspace:";
    private readonly securityLevelKey = "preview_security_level:";
    private readonly disableSecurityWarningKey =
        "preview_should_show_security_warning:";

    public constructor(
        private readonly globalState: vscode.Memento,
        private readonly workspaceState: vscode.Memento
    ) {}

    public getSecurityLevelForResource(
        resource: vscode.Uri
    ): HTMLPreviewSecurityLevel {
        const key = this.securityLevelKey + this.getRoot(resource);
        const level = this.globalState.get<HTMLPreviewSecurityLevel | undefined>(
            key,
            undefined
        );
        if (typeof level !== "undefined") {
            return level;
        }

        if (
            this.globalState.get<boolean>(
                this.legacyTrustedWorkspaceKey + this.getRoot(resource),
                false
            )
        ) {
            return HTMLPreviewSecurityLevel.AllowScriptsAndAllContent;
        }
        return HTMLPreviewSecurityLevel.Strict;
    }

    public setSecurityLevelForResource(
        resource: vscode.Uri,
        level: HTMLPreviewSecurityLevel
    ): Thenable<void> {
        return this.globalState.update(
            this.securityLevelKey + this.getRoot(resource),
            level
        );
    }

    public shouldAllowSvgsForResource(resource: vscode.Uri): boolean {
        const securityLevel = this.getSecurityLevelForResource(resource);
        return (
            securityLevel === HTMLPreviewSecurityLevel.AllowInsecureContent ||
            securityLevel ===
                HTMLPreviewSecurityLevel.AllowScriptsAndAllContent
        );
    }

    public shouldDisableSecurityWarnings(): boolean {
        return this.workspaceState.get<boolean>(
            this.disableSecurityWarningKey,
            false
        );
    }

    public setShouldDisableSecurityWarning(disabled: boolean): Thenable<void> {
        return this.workspaceState.update(
            this.disableSecurityWarningKey,
            disabled
        );
    }

    private getRoot(resource: vscode.Uri): string {
        if (vscode.workspace.workspaceFolders?.length) {
            const folderForResource =
                vscode.workspace.getWorkspaceFolder(resource);
            if (folderForResource) {
                return folderForResource.uri.toString();
            }
            return vscode.workspace.workspaceFolders[0].uri.toString();
        }
        return resource.toString();
    }
}

export class PreviewSecuritySelector {
    public constructor(
        private readonly cspArbiter: ContentSecurityPolicyArbiter,
        private readonly webviewManager: PreviewRefreshable
    ) {}

    public async showSecuritySelectorForResource(
        resource: vscode.Uri
    ): Promise<void> {
        interface PreviewSecurityPickItem extends vscode.QuickPickItem {
            readonly type: "moreinfo" | "toggle" | HTMLPreviewSecurityLevel;
        }

        const markActive = (when: boolean) => (when ? "• " : "");
        const currentLevel =
            this.cspArbiter.getSecurityLevelForResource(resource);

        const selection =
            await vscode.window.showQuickPick<PreviewSecurityPickItem>(
                [
                    {
                        type: HTMLPreviewSecurityLevel.Strict,
                        label:
                            markActive(
                                currentLevel === HTMLPreviewSecurityLevel.Strict
                            ) + "Strict",
                        description: "Only load secure content",
                    },
                    {
                        type: HTMLPreviewSecurityLevel.AllowInsecureLocalContent,
                        label:
                            markActive(
                                currentLevel ===
                                    HTMLPreviewSecurityLevel.AllowInsecureLocalContent
                            ) + "Allow insecure local content",
                        description:
                            "Enable loading content over http served from localhost",
                    },
                    {
                        type: HTMLPreviewSecurityLevel.AllowInsecureContent,
                        label:
                            markActive(
                                currentLevel ===
                                    HTMLPreviewSecurityLevel.AllowInsecureContent
                            ) + "Allow insecure content",
                        description: "Enable loading content over http",
                    },
                    {
                        type: HTMLPreviewSecurityLevel.AllowScriptsAndAllContent,
                        label:
                            markActive(
                                currentLevel ===
                                    HTMLPreviewSecurityLevel.AllowScriptsAndAllContent
                            ) + "Disable",
                        description:
                            "Allow all content and script execution. Not recommended",
                    },
                    {
                        type: "moreinfo",
                        label: "More Information",
                        description: "",
                    },
                    {
                        type: "toggle",
                        label: this.cspArbiter.shouldDisableSecurityWarnings()
                            ? "Enable preview security warnings in this workspace"
                            : "Disable preview security warning in this workspace",
                        description:
                            "Does not affect the content security level",
                    },
                ],
                {
                    placeHolder:
                        "Select security settings for HTML previews in this workspace",
                }
            );

        if (!selection) {
            return;
        }

        if (selection.type === "moreinfo") {
            await vscode.commands.executeCommand(
                "vscode.open",
                vscode.Uri.parse("https://go.microsoft.com/fwlink/?linkid=854414")
            );
            return;
        }

        if (selection.type === "toggle") {
            await this.cspArbiter.setShouldDisableSecurityWarning(
                !this.cspArbiter.shouldDisableSecurityWarnings()
            );
            return;
        }

        await this.cspArbiter.setSecurityLevelForResource(
            resource,
            selection.type
        );
        this.webviewManager.refresh();
    }
}
