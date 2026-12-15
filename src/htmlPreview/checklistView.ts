import * as vscode from "vscode";
import type { PluginContext } from "../plugin";
import { registerViewVisibility } from "../plugin/viewVisibility";
import { scanCheckboxes, type ChecklistEntry } from "./checklist";
import { isDone } from "./doneMark";
import type { HTMLPreviewManager } from "./previewManager";

export const CHECKLIST_VIEW_ID = "superset.htmlChecklist";
const REVEAL_COMMAND = "superset.htmlRevealCheckbox";
const DONE_CONTEXT_KEY = "superset.htmlChecklist.done";

interface ChecklistRow {
    readonly index: number;
    readonly entry: ChecklistEntry;
}

/**
 * Native `HTML Checklist` Tree View for the focused HTML Preview. Rows are
 * the source's checkboxes (`scanCheckboxes`): the native checkbox writes the
 * `checked` attribute back, the label scrolls the preview to it. The view
 * title carries the document's Done toggle.
 */
class ChecklistTreeProvider implements vscode.TreeDataProvider<ChecklistRow> {
    private readonly _onDidChangeTreeData = new vscode.EventEmitter<void>();
    public readonly onDidChangeTreeData = this._onDidChangeTreeData.event;
    private rows: ChecklistRow[] = [];
    private done = false;

    public constructor(private readonly previews: HTMLPreviewManager) {}

    public get isDone(): boolean {
        return this.done;
    }

    public get summary(): string {
        const checked = this.rows.filter((row) => row.entry.checked).length;
        return this.rows.length === 0 ? "" : `${checked}/${this.rows.length}`;
    }

    /** Re-reads the focused preview's source; the source is the only truth. */
    public async reload(): Promise<void> {
        const resource = this.previews.activePreview?.resource;
        let text = "";
        if (resource) {
            try {
                text = (await vscode.workspace.openTextDocument(resource)).getText();
            } catch {
                text = "";
            }
        }
        this.rows = scanCheckboxes(text).map((entry, index) => ({ index, entry }));
        this.done = isDone(text);
        this._onDidChangeTreeData.fire();
    }

    public getChildren(row?: ChecklistRow): ChecklistRow[] {
        return row ? [] : this.rows;
    }

    public getTreeItem(row: ChecklistRow): vscode.TreeItem {
        const item = new vscode.TreeItem(
            row.entry.label || `Checkbox ${row.index + 1}`
        );
        item.id = `${row.index}`;
        if (row.entry.disabled) {
            // VS Code has no read-only checkbox; show the state as text.
            item.description = row.entry.checked ? "disabled · checked" : "disabled";
        } else {
            item.checkboxState = row.entry.checked
                ? vscode.TreeItemCheckboxState.Checked
                : vscode.TreeItemCheckboxState.Unchecked;
        }
        item.tooltip = "Go to checkbox";
        item.command = {
            command: REVEAL_COMMAND,
            title: "Go to Checkbox",
            arguments: [row.index],
        };
        return item;
    }

    public dispose(): void {
        this._onDidChangeTreeData.dispose();
    }
}

export function registerChecklistView(
    ctx: PluginContext,
    previews: HTMLPreviewManager
): void {
    const provider = new ChecklistTreeProvider(previews);
    const view = vscode.window.createTreeView(CHECKLIST_VIEW_ID, {
        treeDataProvider: provider,
        manageCheckboxStateManually: true,
    });
    let visible = false;

    const reload = async (): Promise<void> => {
        if (!visible) {
            return;
        }
        await provider.reload();
        view.description = provider.summary;
        void vscode.commands.executeCommand(
            "setContext",
            DONE_CONTEXT_KEY,
            provider.isDone
        );
    };

    ctx.registerDisposable(provider);
    ctx.registerDisposable(view);
    ctx.registerTreeView(CHECKLIST_VIEW_ID, view, provider);
    ctx.registerDisposable(
        registerViewVisibility(view, (isVisible) => {
            visible = isVisible;
            void reload();
        })
    );
    ctx.registerDisposable(previews.onDidChangeActivePreview(() => void reload()));
    ctx.registerDisposable(
        vscode.workspace.onDidChangeTextDocument((event) => {
            const resource = previews.activePreview?.resource;
            if (resource && event.document.uri.fsPath === resource.fsPath) {
                void reload();
            }
        })
    );
    ctx.registerDisposable(
        view.onDidChangeCheckboxState(async (event) => {
            const preview = previews.activePreview;
            if (preview) {
                for (const [row, state] of event.items) {
                    await preview.setCheckbox(
                        row.index,
                        state === vscode.TreeItemCheckboxState.Checked
                    );
                }
            }
            // A rejected or stale write leaves the source unchanged.
            await reload();
        })
    );
    ctx.registerDisposable(
        vscode.commands.registerCommand(REVEAL_COMMAND, (index: unknown) => {
            if (typeof index === "number") {
                previews.activePreview?.revealCheckbox(index);
            }
        })
    );
    const toggleDone = async (): Promise<void> => {
        await previews.activePreview?.toggleDone();
        await reload();
    };
    ctx.registerDisposable(
        vscode.commands.registerCommand("superset.htmlMarkDone", toggleDone)
    );
    ctx.registerDisposable(
        vscode.commands.registerCommand("superset.htmlMarkNotDone", toggleDone)
    );
    ctx.registerDisposable({
        dispose: () => {
            void vscode.commands.executeCommand("setContext", DONE_CONTEXT_KEY, false);
        },
    });
}
