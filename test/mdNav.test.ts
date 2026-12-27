import { describe, expect, it } from "vitest";
import {
    addMdNavPanel,
    extractHeadings,
    type TokenFactory,
    type TokenLike,
} from "../src/mdNav/transform";

const make: TokenFactory = (type, tag, nesting) => ({
    type,
    tag,
    nesting,
    content: "",
    block: false,
});

function heading(
    level: number,
    content: string,
    children?: TokenLike[]
): TokenLike[] {
    const open = make("heading_open", `h${level}`, 1);
    const inline = make("inline", "", 0);
    inline.content = content;
    if (children) {
        inline.children = children;
    }
    const close = make("heading_close", `h${level}`, -1);
    return [open, inline, close];
}

describe("mdNav transform", () => {
    it("adds outline nav to # TODO documents identically to other Markdown", () => {
        const tokens: TokenLike[] = [
            ...heading(1, "TODO"),
            ...heading(2, "Backlog"),
        ];
        const out = addMdNavPanel(tokens, make);
        expect(out[0]!.type).toBe("html_block");
        expect(out[0]!.content).toContain('id="md-nav-toggle"');
        expect(out[0]!.content).toContain(
            '<li class="md-nav-item md-nav-l1"><a class="md-nav-link" href="#md-nav-1" title="TODO">TODO</a></li>'
        );
    });

    it("leaves documents without headings untouched", () => {
        const p = make("paragraph_open", "p", 1);
        const inline = make("inline", "", 0);
        inline.content = "plain text";
        const close = make("paragraph_close", "p", -1);
        const tokens = [p, inline, close];
        expect(addMdNavPanel(tokens, make)).toBe(tokens);
    });

    it("skips empty headings when building outline", () => {
        const tokens: TokenLike[] = [
            ...heading(1, "   "),
            ...heading(2, "Section A"),
        ];
        const headings = extractHeadings(tokens);
        expect(headings).toHaveLength(1);
        expect(headings[0]!.text).toBe("Section A");
        expect(headings[0]!.id).toBe("md-nav-1");
        expect(headings[0]!.level).toBe(2);
    });

    it("extracts plain text from inline children and escapes HTML", () => {
        const childText = make("text", "", 0);
        childText.content = "Intro ";
        const childCode = make("code_inline", "code", 0);
        childCode.content = "<api>";
        const childTail = make("text", "", 0);
        childTail.content = " & Guide";

        const tokens: TokenLike[] = [
            ...heading(1, "Intro `<api>` & Guide", [
                childText,
                childCode,
                childTail,
            ]),
            ...heading(2, "Details"),
        ];

        const out = addMdNavPanel(tokens, make);
        expect(out[0]!.type).toBe("html_block");
        expect(out[0]!.content).toContain('id="md-nav-toggle"');
        expect(out[0]!.content).toContain(
            '<li class="md-nav-item md-nav-l1"><a class="md-nav-link" href="#md-nav-1" title="Intro &lt;api&gt; &amp; Guide">Intro &lt;api&gt; &amp; Guide</a></li>'
        );
        expect(out[0]!.content).toContain(
            '<li class="md-nav-item md-nav-l2"><a class="md-nav-link" href="#md-nav-2" title="Details">Details</a></li>'
        );

        const anchors = out.filter(
            (t) => t.type === "html_inline" && t.content.includes("md-nav-anchor")
        );
        expect(anchors).toHaveLength(2);
        expect(anchors[0]!.content).toContain('id="md-nav-1"');
        expect(anchors[1]!.content).toContain('id="md-nav-2"');
    });
});
