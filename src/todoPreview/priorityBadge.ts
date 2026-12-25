// Pure markdown-it token transform that turns `[P0]`–`[P4]` markers
// inside `README.todo` prose into styled inline badge spans.
// Skips code, HTML, and link text tokens so URLs and code literals stay intact.
//
// Kept free of any `vscode` import so it can be unit-tested directly (see
// test/priorityBadge.test.ts).

import type { TokenFactory, TokenLike } from "./sectionWrap";

const PRIO_RE = /\[(P[0-4])\]/g;

function splitPriorityText(
    content: string,
    make: TokenFactory
): TokenLike[] | null {
    PRIO_RE.lastIndex = 0;
    if (!PRIO_RE.test(content)) {
        return null;
    }

    PRIO_RE.lastIndex = 0;
    const out: TokenLike[] = [];
    let cursor = 0;
    let match: RegExpExecArray | null;

    while ((match = PRIO_RE.exec(content)) !== null) {
        if (match.index > cursor) {
            const plain = make("text", "", 0);
            plain.content = content.slice(cursor, match.index);
            out.push(plain);
        }
        const level = match[1]!; // P0 | P1 | P2 | P3 | P4
        const badge = make("html_inline", "", 0);
        badge.content = `<span class="todo-prio todo-prio-${level.toLowerCase()}">${level}</span>`;
        out.push(badge);
        cursor = match.index + match[0].length;
    }

    if (cursor < content.length) {
        const tail = make("text", "", 0);
        tail.content = content.slice(cursor);
        out.push(tail);
    }

    return out;
}

export function highlightPriorityTokens(
    tokens: TokenLike[],
    make: TokenFactory
): void {
    for (const token of tokens) {
        if (token.type !== "inline" || !token.children) {
            continue;
        }
        const next: TokenLike[] = [];
        let linkDepth = 0;

        for (const child of token.children) {
            if (child.type === "link_open") {
                linkDepth++;
                next.push(child);
                continue;
            }
            if (child.type === "link_close") {
                linkDepth = Math.max(0, linkDepth - 1);
                next.push(child);
                continue;
            }
            if (child.type === "text" && linkDepth === 0 && child.content) {
                const replaced = splitPriorityText(child.content, make);
                if (replaced) {
                    next.push(...replaced);
                    continue;
                }
            }
            next.push(child);
        }

        token.children = next;
    }
}
