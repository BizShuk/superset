import * as vscode from "vscode";
import type { ExtensionPlugin, PluginContext } from "../plugin";
import { JsonlPreviewProvider } from "./editorProvider";

export const JSONL_PREVIEW_PLUGIN_ID = "jsonlPreview";
export const JSONL_TOGGLE_PREVIEW_COMMAND_ID = "superset.jsonlTogglePreview";
export const JSONL_FOLD_ALL_COMMAND_ID = "superset.jsonlFoldAll";
export const JSONL_UNFOLD_ALL_COMMAND_ID = "superset.jsonlUnfoldAll";

/**
 * Switches the active tab between the preview and the text editor. Menus pass
 * the clicked file (and the Explorer selection), which opens as a preview
 * unless it is the preview already on screen.
 */
export async function toggleJsonlPreview(
    uri?: vscode.Uri,
    selection?: unknown
): Promise<void> {
    const input = vscode.window.tabGroups.activeTabGroup.activeTab?.input;
    if (
        input instanceof vscode.TabInputCustom &&
        input.viewType === JsonlPreviewProvider.viewType &&
        (!uri || uri.toString() === input.uri.toString())
    ) {
        await vscode.commands.executeCommand("vscode.openWith", input.uri, "default");
        return;
    }

    const active = input instanceof vscode.TabInputText ? input.uri : undefined;
    const targets: Array<vscode.Uri | undefined> = Array.isArray(selection)
        ? selection
        : [uri ?? active];
    for (const target of targets) {
        if (target) {
            await vscode.commands.executeCommand(
                "vscode.openWith",
                target,
                JsonlPreviewProvider.viewType
            );
        }
    }
}

export const jsonlPreviewPlugin: ExtensionPlugin = {
    id: JSONL_PREVIEW_PLUGIN_ID,
    name: "JSONL Preview",
    activate(ctx: PluginContext): void {
        const provider = new JsonlPreviewProvider(ctx.extensionUri);
        ctx.registerDisposable(
            vscode.window.registerCustomEditorProvider(
                JsonlPreviewProvider.viewType,
                provider,
                { webviewOptions: { enableFindWidget: true } }
            )
        );
        ctx.registerDisposable(
            vscode.commands.registerCommand(
                JSONL_TOGGLE_PREVIEW_COMMAND_ID,
                toggleJsonlPreview
            )
        );
        ctx.registerDisposable(
            vscode.commands.registerCommand(JSONL_FOLD_ALL_COMMAND_ID, () =>
                provider.setFoldAll(true)
            )
        );
        ctx.registerDisposable(
            vscode.commands.registerCommand(JSONL_UNFOLD_ALL_COMMAND_ID, () =>
                provider.setFoldAll(false)
            )
        );
        ctx.log("jsonlPreview: registered JSONL preview command and custom editor");
    },
};
