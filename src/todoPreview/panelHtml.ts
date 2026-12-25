// Pure HTML builder for the `TODO Preview` Webview View — no `vscode` import.

export interface TodoPanelHtmlOptions {
    /** HTML rendered by VS Code's Markdown engine (or an empty-state message). */
    readonly body: string;
    readonly cspSource: string;
    readonly nonce: string;
    readonly styleUris: readonly string[];
    /** Identifies the shown file so fold/scroll state never leaks across files. */
    readonly file: string;
    /** Filter state, owned by the host because its buttons are in the View Title. */
    readonly filters: TodoPanelFilters;
}

export interface TodoPanelFilters {
    readonly hideDone: boolean;
    readonly foldAll: boolean;
}

// Every refresh replaces the whole document, so section fold / scroll state is
// kept in the webview state; filter state always comes from the host. Links with a web scheme stay with VS Code; the
// rest are file links the host has to resolve against the README.todo folder.
const PANEL_SCRIPT = `
const api = acquireVsCodeApi();
const file = document.body.dataset.file;
const boxes = [...document.querySelectorAll(".sec-tgl")];
const applyFilters = ({ hideDone, foldAll }) => {
    const hide = document.getElementById("hide-done");
    const fold = document.getElementById("fold-all");
    if (hide) hide.checked = hideDone;
    if (fold) fold.checked = foldAll;
};
applyFilters(JSON.parse(document.body.dataset.filters));
window.addEventListener("message", (event) => {
    if (event.data.type === "filters") applyFilters(event.data.filters);
});
const saved = api.getState();
if (saved && saved.file === file) {
    for (const box of boxes) {
        if (box.id in saved.boxes) box.checked = saved.boxes[box.id];
    }
    window.scrollTo(0, saved.scroll);
}
const save = () => api.setState({
    file,
    scroll: window.scrollY,
    boxes: Object.fromEntries(boxes.map((box) => [box.id, box.checked])),
});
document.addEventListener("change", save);
window.addEventListener("scroll", save);
document.addEventListener("click", (event) => {
    const link = event.target.closest("a[href]");
    const href = link && link.getAttribute("href");
    if (!href || /^(#|https?:|mailto:)/i.test(href)) return;
    event.preventDefault();
    api.postMessage({ type: "openLink", href });
});
`;

function escapeAttribute(value: string): string {
    return value
        .replace(/&/g, "&amp;")
        .replace(/"/g, "&quot;")
        .replace(/</g, "&lt;")
        .replace(/>/g, "&gt;");
}

/** Rewrite relative `<img src="...">` paths so sibling images render inside the webview. */
export function rewriteImageSrcs(
    html: string,
    resolveSrc: (src: string) => string
): string {
    return html.replace(
        /(<img\b[^>]*?\bsrc=["'])([^"']+)(["'])/gi,
        (full, prefix: string, src: string, suffix: string) => {
            if (/^(?:https?:|data:|vscode-webview-resource:|vscode-resource:|#|\/)/i.test(src)) {
                return full;
            }
            return `${prefix}${escapeAttribute(resolveSrc(src))}${suffix}`;
        }
    );
}

export function buildTodoPanelHtml(options: TodoPanelHtmlOptions): string {
    const { body, cspSource, nonce, styleUris, file, filters } = options;
    const styles = styleUris
        .map((uri) => `<link rel="stylesheet" href="${escapeAttribute(uri)}">`)
        .join("\n");
    return `<!DOCTYPE html>
<html>
<head>
<meta charset="UTF-8">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; img-src ${cspSource} https: data:; style-src ${cspSource} 'unsafe-inline'; script-src 'nonce-${nonce}';">
${styles}
</head>
<body class="todo-panel" data-file="${escapeAttribute(file)}" data-filters="${escapeAttribute(JSON.stringify(filters))}">
${body}
<script nonce="${nonce}">${PANEL_SCRIPT}</script>
</body>
</html>`;
}
