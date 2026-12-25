import { describe, expect, it } from "vitest";
import {
    transformAlerts,
    type TokenFactory,
    type TokenLike,
} from "../src/githubAlerts/transform";

const make: TokenFactory = (type, tag, nesting) => ({
    type,
    tag,
    nesting,
    content: "",
    block: false,
});

function alertTokens(
    content: string,
    children?: TokenLike[]
): TokenLike[] {
    return [
        make("blockquote_open", "blockquote", 1),
        make("paragraph_open", "p", 1),
        { ...make("inline", "", 0), content, children },
        make("paragraph_close", "p", -1),
        make("blockquote_close", "blockquote", -1),
    ];
}

function renderHtml(tokens: TokenLike[]): string {
    return tokens.map((t) => (t.type === "html_block" ? t.content : `[${t.type}:${t.content}]`)).join("");
}

describe("transformAlerts", () => {
    it("leaves regular blockquotes untouched", () => {
        const tokens = alertTokens("Plain quote");
        expect(transformAlerts(tokens, make)).toEqual(tokens);
    });

    it.each([
        ["NOTE", "note", "Note"],
        ["TIP", "tip", "Tip"],
        ["IMPORTANT", "important", "Important"],
        ["WARNING", "warning", "Warning"],
        ["CAUTION", "caution", "Caution"],
        ["note", "note", "Note"],
    ])("transforms [!%s] into .markdown-alert-%s", (marker, cls, title) => {
        const tokens = alertTokens(`[${`!${marker}`}]\nBody text`, [
            { ...make("text", "", 0), content: `[!${marker}]` },
            make("softbreak", "br", 0),
            { ...make("text", "", 0), content: "Body text" },
        ]);
        const out = transformAlerts(tokens, make);
        const html = renderHtml(out);
        expect(html).toContain(`<div class="markdown-alert markdown-alert-${cls}">`);
        expect(html).toContain(`<p class="markdown-alert-title">${title}</p>`);
        expect(html).toContain("[inline:Body text]");
        expect(html.endsWith("</div>")).toBe(true);
        const inline = out.find((t) => t.type === "inline");
        expect(inline?.children).toHaveLength(1);
        expect(inline?.children?.[0].content).toBe("Body text");
    });

    it("omits the empty marker paragraph when the body is in a following block", () => {
        const tokens = [
            make("blockquote_open", "blockquote", 1),
            make("paragraph_open", "p", 1),
            {
                ...make("inline", "", 0),
                content: "[!TIP]",
                children: [{ ...make("text", "", 0), content: "[!TIP]" }],
            },
            make("paragraph_close", "p", -1),
            make("paragraph_open", "p", 1),
            { ...make("inline", "", 0), content: "Next paragraph" },
            make("paragraph_close", "p", -1),
            make("blockquote_close", "blockquote", -1),
        ];
        const out = transformAlerts(tokens, make);
        const paragraphs = out.filter((t) => t.type === "paragraph_open");
        expect(paragraphs).toHaveLength(1);
        expect(renderHtml(out)).toContain("[inline:Next paragraph]");
    });

    it("keeps nested regular blockquotes intact inside an alert", () => {
        const tokens = [
            make("blockquote_open", "blockquote", 1),
            make("paragraph_open", "p", 1),
            { ...make("inline", "", 0), content: "[!WARNING]\nOuter" },
            make("paragraph_close", "p", -1),
            ...alertTokens("Inner quote"),
            make("blockquote_close", "blockquote", -1),
        ];
        const out = transformAlerts(tokens, make);
        expect(out.filter((t) => t.type === "blockquote_open")).toHaveLength(1);
        expect(out.filter((t) => t.type === "blockquote_close")).toHaveLength(1);
        expect(renderHtml(out)).toContain("markdown-alert-warning");
        expect(renderHtml(out)).toContain("[inline:Inner quote]");
        expect(renderHtml(out).endsWith("</div>")).toBe(true);
    });
});
