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
    it("turns [P0] through [P4] text tokens into styled badge spans", () => {
        const tokens: TokenLike[] = [
            {
                ...make("inline", "", 0),
                children: [
                    {
                        ...make("text", "", 0),
                        content: "[P0] urgent, [P1] next, [P2] normal, [P3] low, [P4] backlog",
                    },
                ],
            },
        ];

        highlightPriorityTokens(tokens, make);

        const html = tokens[0]!.children!.map((t) => t.content).join("");
        for (const level of ["P0", "P1", "P2", "P3", "P4"]) {
            expect(html).toContain(
                `<span class="todo-prio todo-prio-${level.toLowerCase()}">${level}</span>`
            );
        }
        expect(html).toContain(" urgent, ");
        expect(html).toContain(" backlog");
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
                    { ...make("text", "", 0), content: "[P5] keep" },
                ],
            },
        ];

        highlightPriorityTokens(tokens, make);

        const children = tokens[0]!.children!;
        expect(children[0]!.content).toBe("[P0]");
        expect(children[2]!.content).toBe("[P1] doc");
        expect(children[4]!.content).toBe("[P5] keep");
    });
});
