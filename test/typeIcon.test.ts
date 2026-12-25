import { describe, expect, it } from "vitest";
import {
    highlightTypeTokens,
    TODO_TASK_TYPES,
} from "../src/todoPreview/typeIcon";
import type { TokenFactory, TokenLike } from "../src/todoPreview/sectionWrap";

const make: TokenFactory = (type, tag, nesting) => ({
    type,
    tag,
    nesting,
    content: "",
    block: false,
});

describe("highlightTypeTokens", () => {
    it("replaces every canonical [type] text token with an icon span", () => {
        const tokens: TokenLike[] = [
            {
                ...make("inline", "", 0),
                children: [
                    {
                        ...make("text", "", 0),
                        content: TODO_TASK_TYPES.map((t) => `[${t}]`).join(" "),
                    },
                ],
            },
        ];

        highlightTypeTokens(tokens, make);

        const html = tokens[0]!.children!.map((t) => t.content).join("");
        for (const type of TODO_TASK_TYPES) {
            expect(html).toContain(
                `<span class="todo-type todo-type-${type}" role="img" aria-label="${type}" title="${type}"></span>`
            );
            expect(html).not.toContain(`[${type}]`);
        }
    });

    it("leaves code_inline, link text, and unknown or differently cased tags untouched", () => {
        const tokens: TokenLike[] = [
            {
                ...make("inline", "", 0),
                children: [
                    { ...make("code_inline", "code", 0), content: "[feature]" },
                    make("link_open", "a", 1),
                    { ...make("text", "", 0), content: "[bug] issue" },
                    make("link_close", "a", -1),
                    { ...make("text", "", 0), content: "[UI] [unknown] keep" },
                ],
            },
        ];

        highlightTypeTokens(tokens, make);

        const children = tokens[0]!.children!;
        expect(children[0]!.content).toBe("[feature]");
        expect(children[2]!.content).toBe("[bug] issue");
        expect(children[4]!.content).toBe("[UI] [unknown] keep");
    });

    it("preserves surrounding text when replacing a [type] marker", () => {
        const tokens: TokenLike[] = [
            {
                ...make("inline", "", 0),
                children: [
                    { ...make("text", "", 0), content: " [perf] Faster scan" },
                ],
            },
        ];

        highlightTypeTokens(tokens, make);

        expect(tokens[0]!.children!.map((t) => t.content)).toEqual([
            " ",
            '<span class="todo-type todo-type-perf" role="img" aria-label="perf" title="perf"></span>',
            " Faster scan",
        ]);
    });
});
