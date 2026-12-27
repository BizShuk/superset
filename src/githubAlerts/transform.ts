// Pure markdown-it token transform for GitHub-style Alerts (`> [!NOTE]`, etc.).
//
// Converts blockquotes whose first line is a standalone `[!TYPE]` marker
// (case-insensitive) into `<div class="markdown-alert markdown-alert-<type>">`
// blocks with an inline Octicon SVG header matching GitHub's rendering.
//
// Kept free of any `vscode` import so it can be unit-tested directly (see
// test/githubAlerts.test.ts).

export type AlertType = "note" | "tip" | "important" | "warning" | "caution";

export interface TokenLike {
    type: string;
    tag: string;
    nesting: number;
    content: string;
    block: boolean;
    children?: TokenLike[] | null;
}

export type TokenFactory = (
    type: string,
    tag: string,
    nesting: number
) => TokenLike;

const ALERT_TITLES: Record<AlertType, string> = {
    note: "Note",
    tip: "Tip",
    important: "Important",
    warning: "Warning",
    caution: "Caution",
};

const MARKER_RE = /^\[!(NOTE|TIP|IMPORTANT|WARNING|CAUTION)\][ \t]*(?:\r?\n([\s\S]*))?$/i;

// Icons are painted via CSS mask (`::before`) in pkg/resources/styles/markdown-preview.css so
// each alert symbol keeps its exact color even if a Markdown sanitizer strips
// inline <svg> tags or drops SVG fill inheritance.
function renderAlertHeader(type: AlertType): string {
    return (
        `<div class="markdown-alert markdown-alert-${type}">` +
        `<p class="markdown-alert-title">${ALERT_TITLES[type]}</p>`
    );
}

/**
 * Strip the leading `[!TYPE]` marker (and the immediately following line break)
 * from the first paragraph's inline token. Returns `true` if the paragraph now
 * has no visible content left and can be omitted.
 */
function stripMarkerFromInline(inline: TokenLike): boolean {
    const children = inline.children;
    if (children && children.length > 0) {
        const first = children[0];
        if (first.type === "text") {
            const match = first.content.match(
                /^\[!(NOTE|TIP|IMPORTANT|WARNING|CAUTION)\][ \t]*/i
            );
            if (match) {
                const rest = first.content.slice(match[0].length);
                if (rest.length > 0) {
                    first.content = rest;
                } else {
                    children.shift();
                    if (
                        children.length > 0 &&
                        (children[0].type === "softbreak" ||
                            children[0].type === "hardbreak")
                    ) {
                        children.shift();
                    }
                }
            }
        }
    }
    inline.content = inline.content.replace(MARKER_RE, "$2").trimStart();
    if (children) {
        return children.length === 0;
    }
    return inline.content.trim().length === 0;
}

/**
 * Rewrite matching `blockquote_open … blockquote_close` blocks into GitHub
 * alert containers. Nested blockquotes and non-alert blockquotes stay intact.
 */
export function transformAlerts(
    tokens: TokenLike[],
    make: TokenFactory
): TokenLike[] {
    const html = (content: string): TokenLike => {
        const t = make("html_block", "", 0);
        t.content = content;
        t.block = true;
        return t;
    };

    const out: TokenLike[] = [];
    const stack: Array<"blockquote" | "alert"> = [];

    for (let i = 0; i < tokens.length; i++) {
        const tok = tokens[i];

        if (
            tok.type === "blockquote_open" &&
            tokens[i + 1]?.type === "paragraph_open" &&
            tokens[i + 2]?.type === "inline" &&
            tokens[i + 3]?.type === "paragraph_close"
        ) {
            const inline = tokens[i + 2];
            const firstMatch = inline.content.match(MARKER_RE);
            if (firstMatch) {
                const type = firstMatch[1].toLowerCase() as AlertType;
                const isEmptyBody = stripMarkerFromInline(inline);
                out.push(html(renderAlertHeader(type)));
                stack.push("alert");

                if (!isEmptyBody) {
                    out.push(tokens[i + 1], inline, tokens[i + 3]);
                }
                i += 3;
                continue;
            }
        }

        if (tok.type === "blockquote_open") {
            stack.push("blockquote");
            out.push(tok);
            continue;
        }

        if (tok.type === "blockquote_close") {
            const kind = stack.pop();
            if (kind === "alert") {
                out.push(html("</div>"));
            } else {
                out.push(tok);
            }
            continue;
        }

        out.push(tok);
    }

    return out;
}
