import * as path from "path";
import { isDone } from "./doneMark";
import * as vscode from "vscode";
import {
    HTMLPreviewConfiguration,
    HTMLPreviewConfigurationManager,
} from "./config";
import {
    ContentSecurityPolicyArbiter,
    HTMLPreviewSecurityLevel,
} from "./security";

const PREVIEW_STRINGS = {
    cspAlertMessageText: "Some content has been disabled in this document",
    cspAlertMessageTitle:
        "Potentially unsafe or insecure content has been disabled in the html preview. Change the HTML preview security setting to allow insecure content or enable scripts",
    cspAlertMessageLabel: "Content Disabled Security Warning",
};

const TAG_REGEX =
    /^\s*?<(p|h[1-6]|img|code|div|blockquote|li)((\s+.*?)(class="(.*?)")(.*?>)|>|>|\/>|\s+.*?>)/;

export function annotateCodeLines(html: string): string {
    return html
        .split(/\r?\n/)
        .map((line, idx) =>
            line.replace(
                TAG_REGEX,
                (
                    _match: string,
                    tag: string,
                    rest: string,
                    beforeClass: string,
                    _classAttr: string,
                    classNames: string,
                    afterClass: string
                ) =>
                    typeof classNames !== "string"
                        ? `<${tag} class="code-line" data-line="${idx + 1}" ${rest}`
                        : `<${tag} ${beforeClass} class="${classNames} code-line" data-line="${idx + 1}" ${afterClass}`
            )
        )
        .join("\n");
}

const LOCALHOST_SOURCES =
    "http://localhost:* http://127.0.0.1:* https://localhost:* https://127.0.0.1:*";

export function buildCspMeta(
    level: HTMLPreviewSecurityLevel,
    cspSource: string,
    _nonce: string
): string {
    const localScriptSrc = `'unsafe-inline' ${cspSource} ${LOCALHOST_SOURCES}`;
    const localConnectSrc = `${cspSource} ${LOCALHOST_SOURCES}`;

    switch (level) {
        case HTMLPreviewSecurityLevel.AllowInsecureContent:
            return `<meta http-equiv="Content-Security-Policy" content="default-src 'none'; img-src ${cspSource} http: https: data:; media-src ${cspSource} http: https: data:; script-src ${localScriptSrc}; connect-src ${localConnectSrc}; style-src ${cspSource} 'unsafe-inline' http: https: data:; font-src ${cspSource} http: https: data:;">`;

        case HTMLPreviewSecurityLevel.AllowInsecureLocalContent:
            return `<meta http-equiv="Content-Security-Policy" content="default-src 'none'; img-src ${cspSource} https: data: http://localhost:* http://127.0.0.1:*; media-src ${cspSource} https: data: http://localhost:* http://127.0.0.1:*; script-src ${localScriptSrc}; connect-src ${localConnectSrc}; style-src ${cspSource} 'unsafe-inline' https: data: http://localhost:* http://127.0.0.1:*; font-src ${cspSource} https: data: http://localhost:* http://127.0.0.1:*;">`;

        case HTMLPreviewSecurityLevel.AllowScriptsAndAllContent:
            return "";

        case HTMLPreviewSecurityLevel.Strict:
        default:
            return `<meta http-equiv="Content-Security-Policy" content="default-src 'none'; img-src ${cspSource} https: data:; media-src ${cspSource} https: data:; script-src ${localScriptSrc}; connect-src ${localConnectSrc}; style-src ${cspSource} 'unsafe-inline' https: data:; font-src ${cspSource} https: data:;">`;
    }
}

export function injectPreviewHtml(
    rawHtml: string,
    headInjection: string,
    bodyClasses: string
): string {
    let result = annotateCodeLines(rawHtml);

    const headOpenMatch = result.match(/<head(\s[^>]*)?>/i);
    if (headOpenMatch && headOpenMatch.index !== undefined) {
        const insertAt = headOpenMatch.index + headOpenMatch[0].length;
        result =
            result.slice(0, insertAt) +
            "\n" +
            headInjection +
            result.slice(insertAt);
    } else {
        const htmlOpenMatch = result.match(/<html(\s[^>]*)?>/i);
        if (htmlOpenMatch && htmlOpenMatch.index !== undefined) {
            const insertAt = htmlOpenMatch.index + htmlOpenMatch[0].length;
            result =
                result.slice(0, insertAt) +
                `\n<head>\n${headInjection}\n</head>` +
                result.slice(insertAt);
        } else {
            result = `<head>\n${headInjection}\n</head>\n` + result;
        }
    }

    const bodyOpenMatch = result.match(/<body(\s[^>]*)?>/i);
    if (bodyOpenMatch && bodyOpenMatch.index !== undefined) {
        const tag = bodyOpenMatch[0];
        const classMatch = tag.match(/\bclass\s*=\s*(["'])(.*?)\1/i);
        let updatedTag: string;
        if (classMatch) {
            updatedTag = tag.replace(
                classMatch[0],
                `class=${classMatch[1]}${classMatch[2]} ${bodyClasses}${classMatch[1]}`
            );
        } else {
            updatedTag = tag.slice(0, -1) + ` class="${bodyClasses}">`;
        }
        result =
            result.slice(0, bodyOpenMatch.index) +
            updatedTag +
            result.slice(bodyOpenMatch.index + tag.length);
    }

    return result;
}

function escapeAttr(value: string): string {
    return value.replace(/&/g, "&amp;").replace(/"/g, "&quot;");
}

export class HTMLContentProvider {
    public constructor(
        private readonly extensionUri: vscode.Uri,
        private readonly cspArbiter: ContentSecurityPolicyArbiter,
        private readonly log: (message: string) => void
    ) {}

    public provideTextDocumentContent(
        webview: vscode.Webview,
        htmlDocument: vscode.TextDocument,
        previewConfigurations: HTMLPreviewConfigurationManager,
        initialLine: number | undefined = undefined
    ): string {
        const sourceUri = htmlDocument.uri;
        const config = previewConfigurations.loadAndCacheConfiguration(sourceUri);
        const initialData = {
            source: sourceUri.toString(),
            line: initialLine,
            lineCount: htmlDocument.lineCount,
            scrollPreviewWithEditor: config.scrollPreviewWithEditor,
            scrollEditorWithPreview: config.scrollEditorWithPreview,
            doubleClickToSwitchToEditor: config.doubleClickToSwitchToEditor,
            disableSecurityWarnings:
                this.cspArbiter.shouldDisableSecurityWarnings(),
            done: isDone(htmlDocument.getText()),
        };

        this.log(`htmlPreview: render ${path.basename(sourceUri.fsPath)}`);

        const nonce = `${Date.now()}${Math.floor(Math.random() * 10000)}`;
        const securityLevel =
            this.cspArbiter.getSecurityLevelForResource(sourceUri);
        const csp = buildCspMeta(securityLevel, webview.cspSource, nonce);
        const baseUri = webview.asWebviewUri(sourceUri).toString();

        const headInjection = [
            `<meta http-equiv="Content-type" content="text/html;charset=UTF-8">`,
            csp,
            `<meta id="vscode-html-preview-data" data-settings="${escapeAttr(JSON.stringify(initialData))}" data-strings="${escapeAttr(JSON.stringify(PREVIEW_STRINGS))}">`,
            `<script src="${this.extensionResourcePath(webview, "pre.js")}" nonce="${nonce}"></script>`,
            `<script src="${this.extensionResourcePath(webview, "index.js")}" nonce="${nonce}"></script>`,
            this.getStyles(webview, sourceUri, config),
            `<base href="${escapeAttr(baseUri)}">`,
        ]
            .filter(Boolean)
            .join("\n");

        const bodyClasses = config.markEditorSelection
            ? "vscode-body showEditorSelection"
            : "vscode-body";

        return injectPreviewHtml(
            htmlDocument.getText(),
            headInjection,
            bodyClasses
        );
    }

    private extensionResourcePath(
        webview: vscode.Webview,
        mediaFile: string
    ): string {
        return webview
            .asWebviewUri(
                vscode.Uri.joinPath(
                    this.extensionUri,
                    "pkg",
                    "resources",
                    "htmlPreview",
                    mediaFile
                )
            )
            .toString();
    }

    private fixHref(
        webview: vscode.Webview,
        resource: vscode.Uri,
        href: string
    ): string {
        if (!href) {
            return href;
        }
        const hrefUri = vscode.Uri.parse(href);
        if (hrefUri.scheme === "http" || hrefUri.scheme === "https") {
            return hrefUri.toString();
        }
        if (path.isAbsolute(href) || hrefUri.scheme === "file") {
            return webview.asWebviewUri(vscode.Uri.file(href)).toString();
        }
        const root = vscode.workspace.getWorkspaceFolder(resource);
        if (root) {
            return webview
                .asWebviewUri(
                    vscode.Uri.file(path.join(root.uri.fsPath, href))
                )
                .toString();
        }
        return webview
            .asWebviewUri(
                vscode.Uri.file(path.join(path.dirname(resource.fsPath), href))
            )
            .toString();
    }

    private getStyles(
        webview: vscode.Webview,
        resource: vscode.Uri,
        config: HTMLPreviewConfiguration
    ): string {
        if (!config.styles.length) {
            return "";
        }
        return config.styles
            .map(
                (style) =>
                    `<link rel="stylesheet" class="code-user-style" data-source="${escapeAttr(style)}" href="${this.fixHref(webview, resource, style)}" type="text/css" media="screen">`
            )
            .join("\n");
    }
}
