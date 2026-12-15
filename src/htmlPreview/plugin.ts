import * as path from "path";
import * as vscode from "vscode";
import type { ExtensionPlugin, PluginContext } from "../plugin";
import { HTMLContentProvider } from "./contentProvider";
import type { PreviewSettings } from "./preview";
import { HTMLPreviewManager } from "./previewManager";
import {
    ExtensionContentSecurityPolicyArbiter,
    PreviewSecuritySelector,
} from "./security";
import { isHTMLFile } from "./topmostLineMonitor";

export const HTML_PREVIEW_PLUGIN_ID = "htmlPreview";

interface ShowPreviewOptions {
    readonly sideBySide?: boolean;
    readonly locked?: boolean;
}

interface OpenDocumentLinkArgs {
    readonly path: string;
    readonly fragment?: string;
}

function showPreview(
    previewManager: HTMLPreviewManager,
    uri: vscode.Uri | undefined,
    options: ShowPreviewOptions
): void {
    let resource = uri;
    if (!(resource instanceof vscode.Uri)) {
        if (vscode.window.activeTextEditor) {
            resource = vscode.window.activeTextEditor.document.uri;
        }
    }

    if (!(resource instanceof vscode.Uri)) {
        if (!vscode.window.activeTextEditor) {
            void vscode.commands.executeCommand("superset.htmlShowSource");
        }
        return;
    }

    const resourceColumn =
        vscode.window.activeTextEditor?.viewColumn ?? vscode.ViewColumn.One;
    previewManager.preview(resource, {
        resourceColumn,
        previewColumn: options.sideBySide
            ? resourceColumn + 1
            : resourceColumn,
        locked: Boolean(options.locked),
    });
}

async function openDocumentLink(args: OpenDocumentLinkArgs): Promise<void> {
    if (!args?.path) {
        return;
    }
    const decodedPath = decodeURIComponent(args.path);
    const tryRevealLine = async (
        editor: vscode.TextEditor,
        fragment?: string
    ) => {
        const match = fragment?.match(/^L(\d+)$/i);
        if (editor && match) {
            const line = Number(match[1]) - 1;
            if (!isNaN(line) && line >= 0) {
                editor.revealRange(
                    new vscode.Range(line, 0, line, 0),
                    vscode.TextEditorRevealType.AtTop
                );
            }
        }
    };

    const tryOpen = async (targetPath: string) => {
        const resource = vscode.Uri.file(targetPath);
        const active = vscode.window.activeTextEditor;
        if (
            active &&
            isHTMLFile(active.document) &&
            active.document.uri.fsPath === resource.fsPath
        ) {
            await tryRevealLine(active, args.fragment);
            return;
        }
        const doc = await vscode.workspace.openTextDocument(resource);
        const editor = await vscode.window.showTextDocument(doc);
        await tryRevealLine(editor, args.fragment);
    };

    try {
        await tryOpen(decodedPath);
    } catch {
        if (path.extname(decodedPath) === "") {
            try {
                await tryOpen(`${decodedPath}.md`);
                return;
            } catch {
                // Fall through to vscode.open
            }
        }
        await vscode.commands.executeCommand(
            "vscode.open",
            vscode.Uri.file(decodedPath)
        );
    }
}

export const htmlPreviewPlugin: ExtensionPlugin = {
    id: HTML_PREVIEW_PLUGIN_ID,
    name: "HTML Preview",
    activate(ctx: PluginContext): void {
        const cspArbiter = new ExtensionContentSecurityPolicyArbiter(
            ctx.globalState,
            ctx.workspaceState
        );
        const contentProvider = new HTMLContentProvider(
            ctx.extensionUri,
            cspArbiter,
            ctx.log
        );
        const previewManager = new HTMLPreviewManager(
            ctx.extensionUri,
            contentProvider,
            ctx.log
        );
        const securitySelector = new PreviewSecuritySelector(
            cspArbiter,
            previewManager
        );

        ctx.registerDisposable(previewManager);

        ctx.registerDisposable(
            vscode.commands.registerCommand(
                "superset.htmlShowPreview",
                (
                    mainUri?: vscode.Uri,
                    allUris?: vscode.Uri[],
                    previewSettings?: PreviewSettings
                ) => {
                    const targets = Array.isArray(allUris)
                        ? allUris
                        : [mainUri];
                    for (const uri of targets) {
                        showPreview(previewManager, uri, {
                            sideBySide: false,
                            locked: previewSettings?.locked,
                        });
                    }
                }
            )
        );

        ctx.registerDisposable(
            vscode.commands.registerCommand(
                "superset.htmlShowPreviewToSide",
                (uri?: vscode.Uri, previewSettings?: PreviewSettings) => {
                    showPreview(previewManager, uri, {
                        sideBySide: true,
                        locked: previewSettings?.locked,
                    });
                }
            )
        );

        ctx.registerDisposable(
            vscode.commands.registerCommand(
                "superset.htmlShowLockedPreviewToSide",
                (uri?: vscode.Uri) => {
                    showPreview(previewManager, uri, {
                        sideBySide: true,
                        locked: true,
                    });
                }
            )
        );

        ctx.registerDisposable(
            vscode.commands.registerCommand("superset.htmlShowSource", async () => {
                const resource = previewManager.activePreviewResource;
                if (resource) {
                    const doc =
                        await vscode.workspace.openTextDocument(resource);
                    await vscode.window.showTextDocument(doc);
                }
            })
        );

        ctx.registerDisposable(
            vscode.commands.registerCommand("superset.htmlPreviewRefresh", () => {
                previewManager.refresh();
            })
        );

        ctx.registerDisposable(
            vscode.commands.registerCommand("superset.htmlPreviewToggleLock", () => {
                previewManager.toggleLock();
            })
        );

        ctx.registerDisposable(
            vscode.commands.registerCommand(
                "superset.htmlShowPreviewSecuritySelector",
                (resource?: string) => {
                    if (previewManager.activePreviewResource) {
                        void securitySelector.showSecuritySelectorForResource(
                            previewManager.activePreviewResource
                        );
                    } else if (resource) {
                        const source = vscode.Uri.parse(resource);
                        void securitySelector.showSecuritySelectorForResource(
                            source.query
                                ? vscode.Uri.parse(source.query)
                                : source
                        );
                    } else if (
                        vscode.window.activeTextEditor &&
                        isHTMLFile(vscode.window.activeTextEditor.document)
                    ) {
                        void securitySelector.showSecuritySelectorForResource(
                            vscode.window.activeTextEditor.document.uri
                        );
                    }
                }
            )
        );

        ctx.registerDisposable(
            vscode.commands.registerCommand(
                "superset.htmlOpenDocumentLink",
                (args: OpenDocumentLinkArgs) => openDocumentLink(args)
            )
        );

        ctx.registerDisposable(
            vscode.commands.registerCommand(
                "superset.htmlMoveCursorToPosition",
                (line: number, character: number) => {
                    const editor = vscode.window.activeTextEditor;
                    if (!editor) {
                        return;
                    }
                    const position = new vscode.Position(line, character);
                    const selection = new vscode.Selection(position, position);
                    editor.revealRange(selection);
                    editor.selection = selection;
                }
            )
        );

        ctx.registerDisposable(
            vscode.workspace.onDidChangeConfiguration(() => {
                previewManager.updateConfiguration();
            })
        );

        ctx.registerDiagnosticsProvider(() => ({
            "htmlPreview.openPreviews": previewManager.previewCount,
        }));

        ctx.log("htmlPreview: registered HTML preview commands and serializer");
    },
};
