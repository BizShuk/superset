// Pure markdown-it token transform that replaces `[type]` markers inside
// `README.todo` prose with compact icon spans (text replaced by CSS mask
// icons in `pkg/resources/styles/todo-preview.css`, with `title`/`aria-label` kept for
// hover tooltip and accessibility).
// Skips code, HTML, and link text tokens so URLs and code literals stay intact.
//
// Kept free of any `vscode` import so it can be unit-tested directly (see
// test/typeIcon.test.ts).

import type { TokenFactory, TokenLike } from "./sectionWrap";

export const TODO_TASK_TYPES = [
    "feature",
    "bug",
    "ui",
    "perf",
    "refactor",
    "docs",
    "test",
    "chore",
] as const;

export type TodoTaskType = (typeof TODO_TASK_TYPES)[number];

const TYPE_RE = new RegExp(`\\[(${TODO_TASK_TYPES.join("|")})\\]`, "g");

function splitTypeText(
    content: string,
    make: TokenFactory
): TokenLike[] | null {
    TYPE_RE.lastIndex = 0;
    if (!TYPE_RE.test(content)) {
        return null;
    }

    TYPE_RE.lastIndex = 0;
    const out: TokenLike[] = [];
    let cursor = 0;
    let match: RegExpExecArray | null;

    while ((match = TYPE_RE.exec(content)) !== null) {
        if (match.index > cursor) {
            const plain = make("text", "", 0);
            plain.content = content.slice(cursor, match.index);
            out.push(plain);
        }
        const type = match[1] as TodoTaskType;
        const icon = make("html_inline", "", 0);
        icon.content = `<span class="todo-type todo-type-${type}" role="img" aria-label="${type}" title="${type}"></span>`;
        out.push(icon);
        cursor = match.index + match[0].length;
    }

    if (cursor < content.length) {
        const tail = make("text", "", 0);
        tail.content = content.slice(cursor);
        out.push(tail);
    }

    return out;
}

export function highlightTypeTokens(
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
                const replaced = splitTypeText(child.content, make);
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
