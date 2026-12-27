// Toggle a `README.todo` between its Custom Editor TODO preview and the
// source text editor. `README.todo` opens as source by default; this command
// switches to the shared `superset.todoPreviewEditor` preview and back.

import * as path from "path";
import * as vscode from "vscode";
import type { PluginContext } from "../plugin";
import { TODO_PREVIEW_EDITOR_VIEW_TYPE } from "./editorProvider";

export const TODO_TOGGLE_PREVIEW_COMMAND = "superset.todoTogglePreview";
export const TODO_FILE_NAME = "README.todo";
export { TODO_PREVIEW_EDITOR_VIEW_TYPE };

export function isTodoFile(uri: vscode.Uri): boolean {
    return path.basename(uri.path) === TODO_FILE_NAME;
}

/** Active tab when it is the Markdown preview of a `README.todo`. */
function activeTodoPreviewTab(): vscode.Tab | undefined {
    const tab = vscode.window.tabGroups.activeTabGroup.activeTab;
    const input = tab?.input;
    return input instanceof vscode.TabInputCustom &&
        input.viewType === TODO_PREVIEW_EDITOR_VIEW_TYPE &&
        isTodoFile(input.uri)
        ? tab
        : undefined;
}

/**
 * Preview active -> reveal the source editor and close the preview tab.
 * Source active (or a `README.todo` passed from a menu) -> open the preview
 * in the same column.
 */
export async function toggleTodoPreview(uri?: vscode.Uri): Promise<void> {
    const previewTab = activeTodoPreviewTab();
    if (previewTab && !(uri instanceof vscode.Uri)) {
        const resource = (previewTab.input as vscode.TabInputCustom).uri;
        await vscode.commands.executeCommand(
            "vscode.openWith",
            resource,
            "default",
            previewTab.group.viewColumn
        );
        await vscode.window.tabGroups.close(previewTab);
        return;
    }
    const resource =
        uri instanceof vscode.Uri
            ? uri
            : vscode.window.activeTextEditor?.document.uri;
    if (!resource || !isTodoFile(resource)) {
        return;
    }
    await vscode.commands.executeCommand(
        "vscode.openWith",
        resource,
        TODO_PREVIEW_EDITOR_VIEW_TYPE,
        vscode.window.activeTextEditor?.viewColumn ?? vscode.ViewColumn.Active
    );
}

export function registerTodoTogglePreview(ctx: PluginContext): void {
    ctx.registerDisposable(
        vscode.commands.registerCommand(
            TODO_TOGGLE_PREVIEW_COMMAND,
            (uri?: vscode.Uri) => toggleTodoPreview(uri)
        )
    );
}
