import * as path from "node:path";
import { pathToFileURL } from "node:url";
import { describe, expect, it } from "vitest";
import {
    extractSectionCopyTextFromMarkdown,
    normalizeImageUrl,
} from "../src/todoPreview/sectionCopy";

describe("normalizeImageUrl", () => {
    const baseDir = path.resolve("/tmp/superset-doc-dir");

    it("converts relative local paths to file:// URLs and keeps suffixes", () => {
        expect(normalizeImageUrl("images/arch.png", baseDir)).toBe(
            pathToFileURL(path.join(baseDir, "images/arch.png")).href
        );
        expect(normalizeImageUrl("./my%20pic.png#center", baseDir)).toBe(
            `${pathToFileURL(path.join(baseDir, "my pic.png")).href}#center`
        );
        expect(normalizeImageUrl("shot.png?v=1", baseDir)).toBe(
            `${pathToFileURL(path.join(baseDir, "shot.png")).href}?v=1`
        );
    });

    it("converts absolute local paths to file:// URLs even without baseDir", () => {
        const abs = path.resolve("/tmp/some image.png");
        expect(normalizeImageUrl(abs)).toBe(pathToFileURL(abs).href);
    });

    it("preserves http, https, file, data, and blob URLs verbatim", () => {
        const urls = [
            "https://example.com/a.png?w=800",
            "http://localhost:3000/b.jpg",
            "file:///Users/demo/c.png",
            "data:image/png;base64,iVBORw0KGgo=",
            "blob:https://example.com/123",
            "#anchor",
        ];
        for (const url of urls) {
            expect(normalizeImageUrl(url, baseDir)).toBe(url);
        }
    });
});

describe("extractSectionCopyTextFromMarkdown", () => {
    const baseDir = path.resolve("/tmp/superset-section-test");
    const doc = [
        "# Root",
        "Intro text",
        "",
        "## Section A",
        "Line A",
        "",
        "### Nested A1",
        "![diagram](assets/arch.png)",
        "![titled](<assets/my shot.png> \"Title\")",
        "![parens](assets/fig(1).png)",
        "![remote](https://example.com/remote.png)",
        '<img src="assets/inline.jpg" alt="inline">',
        "Inline code: `![ignored](assets/code.png)` and `<img src=\"assets/code.jpg\">`",
        "",
        "```markdown",
        "# Fake Heading Inside Fence",
        "![fenced](assets/fenced.png)",
        "```",
        "",
        "~~~~md",
        "```",
        "## Still Inside Tilde Fence",
        "```",
        "~~~~",
        "",
        "## Section B",
        "Line B",
        "",
    ].join("\n");

    it("copies a top-level section including nested sub-sections until next equal/shallower heading", () => {
        const result = extractSectionCopyTextFromMarkdown(doc, 0, baseDir);
        expect(result).toBeDefined();
        expect(result!.startsWith("# Root\nIntro text")).toBe(true);
        expect(result).toContain("## Section A");
        expect(result).toContain("### Nested A1");
        expect(result).toContain("## Section B\nLine B");
        expect(result!.endsWith("\n")).toBe(false);
    });

    it("copies a middle section including its nested subsections and stops at sibling heading", () => {
        const result = extractSectionCopyTextFromMarkdown(doc, 1, baseDir);
        expect(result).toBeDefined();
        expect(result!.startsWith("## Section A\nLine A")).toBe(true);
        expect(result).toContain("### Nested A1");
        expect(result).toContain("# Fake Heading Inside Fence");
        expect(result).toContain("## Still Inside Tilde Fence");
        expect(result).not.toContain("## Section B");
    });

    it("normalizes local markdown and HTML image paths to file:// URLs outside code", () => {
        const result = extractSectionCopyTextFromMarkdown(doc, 2, baseDir)!;
        expect(result).toContain(
            `![diagram](${pathToFileURL(path.join(baseDir, "assets/arch.png")).href})`
        );
        expect(result).toContain(
            `![titled](<${pathToFileURL(path.join(baseDir, "assets/my shot.png")).href}> "Title")`
        );
        expect(result).toContain(
            `![parens](${pathToFileURL(path.join(baseDir, "assets/fig(1).png")).href})`
        );
        expect(result).toContain("![remote](https://example.com/remote.png)");
        expect(result).toContain(
            `<img src="${pathToFileURL(path.join(baseDir, "assets/inline.jpg")).href}" alt="inline">`
        );
        expect(result).toContain("`![ignored](assets/code.png)`");
        expect(result).toContain('`<img src="assets/code.jpg">`');
        expect(result).toContain("![fenced](assets/fenced.png)");
    });

    it("returns undefined for out-of-range or invalid section indices", () => {
        expect(extractSectionCopyTextFromMarkdown(doc, -1, baseDir)).toBeUndefined();
        expect(extractSectionCopyTextFromMarkdown(doc, 1.5, baseDir)).toBeUndefined();
        expect(extractSectionCopyTextFromMarkdown(doc, 4, baseDir)).toBeUndefined();
    });
});
