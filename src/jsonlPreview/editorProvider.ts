import * as crypto from "node:crypto";
import * as vscode from "vscode";
import { escapeHtml, renderRecords } from "./render";

const REFRESH_DELAY_MS = 200;

/** Webview → host: asks for the records on source lines `[start, end)`. */
interface LoadMessage {
    readonly type: "load";
    readonly start: number;
    readonly end: number;
}

/**
 * Read-only custom text editor for JSON Lines. The webview pulls records in
 * pages as the user scrolls, so a long log does not build its whole DOM.
 */
export class JsonlPreviewProvider implements vscode.CustomTextEditorProvider {
    public static readonly viewType = "superset.jsonlPreview";

    public constructor(private readonly extensionUri: vscode.Uri) {}

    public resolveCustomTextEditor(
        document: vscode.TextDocument,
        panel: vscode.WebviewPanel
    ): void {
        const { webview } = panel;
        const resources = vscode.Uri.joinPath(
            this.extensionUri,
            "pkg",
            "resources",
            "jsonlPreview"
        );
        webview.options = {
            enableScripts: true,
            localResourceRoots: [resources],
        };

        let timer: NodeJS.Timeout | undefined;
        const subscriptions = [
            webview.onDidReceiveMessage((message: LoadMessage) => {
                if (message.type !== "load") {
                    return;
                }
                void webview.postMessage({
                    type: "records",
                    start: message.start,
                    end: message.end,
                    lineCount: document.lineCount,
                    html: renderRecords(
                        document,
                        message.start,
                        message.end,
                        vscode.workspace
                            .getConfiguration("editor", document)
                            .get<number>("tabSize", 4)
                    ),
                });
            }),
            vscode.workspace.onDidChangeTextDocument((event) => {
                if (
                    event.document.uri.toString() !== document.uri.toString() ||
                    event.contentChanges.length === 0
                ) {
                    return;
                }
                clearTimeout(timer);
                timer = setTimeout(() => {
                    void webview.postMessage({ type: "changed" });
                }, REFRESH_DELAY_MS);
            }),
            vscode.workspace.onDidChangeConfiguration((event) => {
                if (event.affectsConfiguration("editor.tabSize", document)) {
                    void webview.postMessage({ type: "changed" });
                }
            }),
        ];
        panel.onDidDispose(() => {
            clearTimeout(timer);
            for (const subscription of subscriptions) {
                subscription.dispose();
            }
        });

        webview.html = renderPage(
            webview.cspSource,
            webview.asWebviewUri(vscode.Uri.joinPath(resources, "preview.css")).toString(),
            webview.asWebviewUri(vscode.Uri.joinPath(resources, "preview.js")).toString()
        );
    }
}

function renderPage(cspSource: string, styleUri: string, scriptUri: string): string {
    const nonce = crypto.randomBytes(16).toString("base64");
    return `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="UTF-8">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src ${escapeHtml(cspSource)}; script-src 'nonce-${nonce}';">
<link rel="stylesheet" href="${escapeHtml(styleUri)}">
</head>
<body>
<main id="records"></main>
<div id="more"></div>
<script nonce="${nonce}" src="${escapeHtml(scriptUri)}"></script>
</body>
</html>`;
}
