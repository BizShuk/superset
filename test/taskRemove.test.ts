import { describe, expect, it } from "vitest";
import { removeTaskBlockInMarkdown } from "../src/todoPreview/taskRemove";

describe("removeTaskBlockInMarkdown", () => {
    it("removes the matched checkbox task and its indented children while skipping code fences", () => {
        const md = [
            "# TODO",
            "- plain list item kept",
            "```md",
            "- [ ] inside fence",
            "```",
            "- [ ] parent task",
            "    - [ ] child task",
            "    - note line",
            "- [x] sibling task",
        ].join("\n");

        const result = removeTaskBlockInMarkdown(md, 0, false);
        expect(result?.removedLineCount).toBe(3);
        expect(result?.removedText).toBe(
            ["- [ ] parent task", "    - [ ] child task", "    - note line"].join("\n")
        );
        expect(result?.updated).toBe(
            [
                "# TODO",
                "- plain list item kept",
                "```md",
                "- [ ] inside fence",
                "```",
                "- [x] sibling task",
            ].join("\n")
        );
    });

    it("collapses duplicate blank lines when removing the sole item in a section", () => {
        const md = "# TODO\n\n## Alpha\n\n- [ ] only task\n\n## Beta\n";
        const result = removeTaskBlockInMarkdown(md, 0, false);
        expect(result?.updated).toBe("# TODO\n\n## Alpha\n\n## Beta\n");
    });

    it("refuses to remove when expectedChecked does not match", () => {
        const md = "- [x] already done\n";
        expect(removeTaskBlockInMarkdown(md, 0, false)).toBeUndefined();
    });

    it("preserves CRLF line endings", () => {
        const md = "# TODO\r\n- [ ] first\r\n- [ ] second\r\n";
        const result = removeTaskBlockInMarkdown(md, 0, false);
        expect(result?.updated).toBe("# TODO\r\n- [ ] second\r\n");
    });

    it("returns undefined for out-of-range or invalid taskIndex", () => {
        const md = "- [ ] only one\n";
        expect(removeTaskBlockInMarkdown(md, -1)).toBeUndefined();
        expect(removeTaskBlockInMarkdown(md, 1)).toBeUndefined();
        expect(removeTaskBlockInMarkdown(md, 0.5)).toBeUndefined();
    });
});
