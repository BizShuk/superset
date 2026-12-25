import { describe, expect, it } from "vitest";
import { highlightPriorityTokens } from "../src/todoPreview/priorityBadge";
import type { TokenFactory, TokenLike } from "../src/todoPreview/sectionWrap";

const make: TokenFactory = (type, tag, nesting) => ({
    type,
    tag,
    nesting,
    content: "",
    block: false,
});

describe("highlightPriorityTokens", () => {
    it("turns [P0], [P1], [P2] text tokens into styled badge spans", () => {
        const tokens: TokenLike[] = [
            {
                ...make("inline", "", 0),
                children: [
                    { ...make("text", "", 0), content: "[P0] urgent, [P1] next, [P2] later" },
                ],
            },
        ];

        highlightPriorityTokens(tokens, make);

        const html = tokens[0]!.children!.map((t) => t.content).join("");
        expect(html).toContain('<span class="todo-prio todo-prio-p0">P0</span>');
        expect(html).toContain('<span class="todo-prio todo-prio-p1">P1</span>');
        expect(html).toContain('<span class="todo-prio todo-prio-p2">P2</span>');
        expect(html).toContain(" urgent, ");
        expect(html).toContain(" later");
    });

    it("leaves code_inline, link text, and unknown tags untouched", () => {
        const tokens: TokenLike[] = [
            {
                ...make("inline", "", 0),
                children: [
                    { ...make("code_inline", "code", 0), content: "[P0]" },
                    make("link_open", "a", 1),
                    { ...make("text", "", 0), content: "[P1] doc" },
                    make("link_close", "a", -1),
                    { ...make("text", "", 0), content: "[P3] keep" },
                ],
            },
        ];

        highlightPriorityTokens(tokens, make);

        const children = tokens[0]!.children!;
        expect(children[0]!.content).toBe("[P0]");
        expect(children[2]!.content).toBe("[P1] doc");
        expect(children[4]!.content).toBe("[P3] keep");
    });
});
