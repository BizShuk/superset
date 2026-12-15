import * as vscode from "vscode";

export function isHTMLFile(document: vscode.TextDocument): boolean {
    return document.languageId === "html";
}

export function getVisibleLine(editor: vscode.TextEditor): number | undefined {
    if (!editor.visibleRanges.length) {
        return undefined;
    }

    const firstVisiblePosition = editor.visibleRanges[0].start;
    const lineNumber = firstVisiblePosition.line;
    const line = editor.document.lineAt(lineNumber);
    const progress = firstVisiblePosition.character / (line.text.length + 2);
    return lineNumber + progress;
}

export class HTMLFileTopmostLineMonitor implements vscode.Disposable {
    private readonly disposables: vscode.Disposable[] = [];
    private readonly pendingUpdates = new Map<string, number>();
    private readonly timers = new Map<string, ReturnType<typeof setTimeout>>();
    private readonly throttleMs = 50;

    private readonly _onDidChangeTopmostLineEmitter = new vscode.EventEmitter<{
        resource: vscode.Uri;
        line: number;
    }>();
    public readonly onDidChangeTopmostLine =
        this._onDidChangeTopmostLineEmitter.event;

    public constructor() {
        this.disposables.push(
            vscode.window.onDidChangeTextEditorVisibleRanges((event) => {
                if (isHTMLFile(event.textEditor.document)) {
                    const line = getVisibleLine(event.textEditor);
                    if (typeof line === "number") {
                        this.updateLine(event.textEditor.document.uri, line);
                    }
                }
            })
        );
    }

    public dispose(): void {
        for (const timer of this.timers.values()) {
            clearTimeout(timer);
        }
        this.timers.clear();
        this.pendingUpdates.clear();
        this._onDidChangeTopmostLineEmitter.dispose();
        for (const d of this.disposables) {
            d.dispose();
        }
        this.disposables.length = 0;
    }

    private updateLine(resource: vscode.Uri, line: number): void {
        const key = resource.toString();
        this.pendingUpdates.set(key, line);
        if (!this.timers.has(key)) {
            const timer = setTimeout(() => {
                this.timers.delete(key);
                const latest = this.pendingUpdates.get(key);
                if (typeof latest === "number") {
                    this.pendingUpdates.delete(key);
                    this._onDidChangeTopmostLineEmitter.fire({
                        resource,
                        line: latest,
                    });
                }
            }, this.throttleMs);
            timer.unref?.();
            this.timers.set(key, timer);
        }
    }
}
