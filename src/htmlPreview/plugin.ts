import * as path from "path";
import * as vscode from "vscode";
import type { ExtensionPlugin, PluginContext } from "../plugin";
import { registerChecklistView } from "./checklistView";
import { HTMLContentProvider } from "./contentProvider";
import { HTMLPreview } from "./preview";
import { HTMLPreviewManager } from "./previewManager";
import {
    ExtensionContentSecurityPolicyArbiter,
    PreviewSecuritySelector,
} from "./security";
import { isHTMLFile } from "./topmostLineMonitor";

export const HTML_PREVIEW_PLUGIN_ID = "htmlPreview";

interface OpenDocumentLinkArgs {
    readonly path: string;
    readonly fragment?: string;
}

/**
 * Opens `resource` (or the active HTML text editor) in the
 * `superset.htmlPreview` custom editor via VS Code's own `vscode.openWith`.
 */
async function showPreview(
    uri: vscode.Uri | undefined,
    sideBySide: boolean
): Promise<void> {
    const resource =
        uri instanceof vscode.Uri
            ? uri
            : vscode.window.activeTextEditor?.document.uri;
    if (!resource) {
        return;
    }
    const column = sideBySide
        ? vscode.ViewColumn.Beside
        : (vscode.window.activeTextEditor?.viewColumn ?? vscode.ViewColumn.Active);
    await vscode.commands.executeCommand(
        "vscode.openWith",
        resource,
        HTMLPreview.viewType,
        column
    );
}

/** The resource of the active tab when it is an HTML Preview custom editor. */
function activePreviewTabUri(): vscode.Uri | undefined {
    const input = vscode.window.tabGroups.activeTabGroup.activeTab?.input;
    return input instanceof vscode.TabInputCustom &&
        input.viewType === HTMLPreview.viewType
        ? input.uri
        : undefined;
}

/**
 * Follows a local link clicked inside the preview. HTML targets stay in the
 * `superset.htmlPreview` custom editor so navigation behaves like a browser;
 * every other local file opens as text (with `#L<n>` line reveal).
 */
export async function openDocumentLink(args: OpenDocumentLinkArgs): Promise<void> {
    if (!args?.path) {
        return;
    }
    const decodedPath = decodeURIComponent(args.path);
    if (/\.html?$/i.test(decodedPath)) {
        await vscode.commands.executeCommand(
            "vscode.openWith",
            vscode.Uri.file(decodedPath),
            HTMLPreview.viewType,
            vscode.window.activeTextEditor?.viewColumn ?? vscode.ViewColumn.Active
        );
        return;
    }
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
                "superset.htmlTogglePreview",
                async (mainUri?: vscode.Uri, allUris?: vscode.Uri[]) => {
                    // Explorer / tab context menus pass the target files.
                    if (mainUri instanceof vscode.Uri) {
                        const targets = Array.isArray(allUris) ? allUris : [mainUri];
                        for (const uri of targets) {
                            await showPreview(uri, false);
                        }
                        return;
                    }
                    const previewUri = activePreviewTabUri();
                    if (previewUri) {
                        await vscode.commands.executeCommand(
                            "vscode.openWith",
                            previewUri,
                            "default"
                        );
                        return;
                    }
                    await showPreview(undefined, false);
                }
            )
        );

        ctx.registerDisposable(
            vscode.commands.registerCommand(
                "superset.htmlShowPreviewToSide",
                (uri?: vscode.Uri) => showPreview(uri, true)
            )
        );

        registerChecklistView(ctx, previewManager);

        ctx.registerDisposable(
            vscode.commands.registerCommand("superset.htmlPreviewRefresh", () => {
                previewManager.refresh();
            })
        );

        ctx.registerDisposable(
            vscode.commands.registerCommand(
                "superset.htmlShowPreviewSecuritySelector",
                (resource?: string) => {
                    // A focused HTML text editor wins: the last focused
                    // preview stays remembered after focus leaves it.
                    const activeText = vscode.window.activeTextEditor;
                    if (activeText && isHTMLFile(activeText.document)) {
                        void securitySelector.showSecuritySelectorForResource(
                            activeText.document.uri
                        );
                    } else if (previewManager.activePreviewResource) {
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

        ctx.log("htmlPreview: registered HTML preview commands and custom editor");
    },
};
