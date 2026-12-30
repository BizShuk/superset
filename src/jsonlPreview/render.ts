/** Longest string value shown in full; longer ones are cut with a marker. */
export const MAX_STRING_LENGTH = 10_000;
const MAX_SUMMARY_LENGTH = 200;

const TOKEN_REGEX = /"[^"\\]*(?:\\.[^"\\]*)*"|[{}[\],:]|[^\s{}[\],:"]+/g;

/** The part of `vscode.TextDocument` the renderer reads. */
export interface LineSource {
    readonly lineCount: number;
    lineAt(line: number): { readonly text: string };
}

export function escapeHtml(text: string): string {
    return text
        .replace(/&/g, "&amp;")
        .replace(/</g, "&lt;")
        .replace(/>/g, "&gt;")
        .replace(/"/g, "&quot;")
        .replace(/'/g, "&#39;");
}

function span(kind: string, text: string): string {
    return `<span class="${kind}">${escapeHtml(text)}</span>`;
}

function renderString(token: string, kind: "key" | "string"): string {
    // Re-encoding decodes `\uXXXX` into readable text; newlines stay `\n`.
    const text = JSON.stringify(JSON.parse(token));
    if (text.length <= MAX_STRING_LENGTH) {
        return span(kind, text);
    }
    const hidden = text.length - MAX_STRING_LENGTH;
    return (
        span(kind, text.slice(0, MAX_STRING_LENGTH)) +
        span("note", `… (+${hidden} characters)`)
    );
}

/**
 * Formats one JSON text as indented, highlighted HTML. Works on the source
 * tokens instead of the parsed value, so big integers, number notation, key
 * order and duplicate keys are shown exactly as written.
 *
 * Every non-empty object or array below the root is a foldable `.node`; the
 * root itself is folded with its record. `data-node` numbers them in source
 * order so the webview can remember which ones are collapsed.
 *
 * @throws SyntaxError when `source` is not valid JSON.
 */
export function prettifyJson(source: string, tabSize: number): string {
    JSON.parse(source);
    const tokens = source.match(TOKEN_REGEX) ?? [];
    const out: string[] = [];
    let depth = 0;
    let nodes = 0;
    const newline = () => out.push("\n", " ".repeat(tabSize * depth));

    for (let i = 0; i < tokens.length; i++) {
        const token = tokens[i];
        switch (token) {
            case "{":
            case "[": {
                const close = token === "{" ? "}" : "]";
                if (tokens[i + 1] === close) {
                    out.push(token, close);
                    i++;
                } else {
                    if (depth > 0) {
                        out.push(
                            `<span class="node" data-node="${nodes++}">`,
                            '<button class="fold" aria-label="Toggle fold" aria-expanded="true"></button>',
                            token,
                            '<span class="ellipsis"></span><span class="children">'
                        );
                    } else {
                        out.push(token);
                    }
                    depth++;
                    newline();
                }
                break;
            }
            case "}":
            case "]":
                depth--;
                newline();
                out.push(depth > 0 ? `</span>${token}</span>` : token);
                break;
            case ",":
                out.push(token);
                newline();
                break;
            case ":":
                out.push(": ");
                break;
            default:
                if (token.startsWith('"')) {
                    out.push(
                        renderString(token, tokens[i + 1] === ":" ? "key" : "string")
                    );
                } else {
                    out.push(span(/^[tfn]/.test(token) ? "keyword" : "number", token));
                }
        }
    }
    return out.join("");
}

function renderRecord(source: string, lineNumber: number, tabSize: number): string {
    let body: string;
    let invalid = "";
    try {
        body = prettifyJson(source, tabSize);
    } catch (err) {
        invalid = " invalid";
        const message = err instanceof Error ? err.message : String(err);
        body = `${span("error", `Invalid JSON: ${message}`)}\n${escapeHtml(source.slice(0, MAX_STRING_LENGTH))}`;
        if (source.length > MAX_STRING_LENGTH) {
            body += span(
                "note",
                `… (+${source.length - MAX_STRING_LENGTH} characters)`
            );
        }
    }
    return (
        `<details class="record${invalid}" data-line="${lineNumber}" open>` +
        `<summary><span class="line">${lineNumber}</span>` +
        `<span class="brief">${escapeHtml(source.slice(0, MAX_SUMMARY_LENGTH))}</span></summary>` +
        `<pre>${body}</pre></details>`
    );
}

/** Renders the records on source lines `[start, end)`; blank lines are skipped. */
export function renderRecords(
    source: LineSource,
    start: number,
    end: number,
    tabSize: number
): string {
    const out: string[] = [];
    for (let i = start; i < Math.min(end, source.lineCount); i++) {
        const text = source.lineAt(i).text.trim();
        if (text) {
            out.push(renderRecord(text, i + 1, tabSize));
        }
    }
    return out.join("\n");
}
