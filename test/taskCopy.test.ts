import { describe, expect, it } from "vitest";
import { extractTaskCopyTextFromMarkdown } from "../src/todoPreview/taskCopy";

describe("extractTaskCopyTextFromMarkdown", () => {
    it("extracts plain and link-bearing tasks with indented details while skipping code fences", () => {
        const md = [
            "# TODO",
            "- plain list item skipped",
            "```md",
            "- [ ] inside fence",
            "```",
            "- [ ] [P1] [bug] plain task",
            "    - [x] [P2] [docs] see [guide](plans/guide.md)",
            "1. [X] check https://example.com/item",
        ].join("\n");

        expect(extractTaskCopyTextFromMarkdown(md, 0)).toBe(
            [
                "[P1] [bug] plain task",
                "    - [x] [P2] [docs] see [guide](plans/guide.md)",
            ].join("\n")
        );
        expect(extractTaskCopyTextFromMarkdown(md, 1)).toBe(
            "[P2] [docs] see guide\nplans/guide.md"
        );
        expect(extractTaskCopyTextFromMarkdown(md, 2)).toBe(
            "check https://example.com/item"
        );
    });

    it("dedents detail lines relative to the task line and stops at blank or sibling lines", () => {
        const md = [
            "- [ ] parent",
            "  - [ ] nested task",
            "    - detail line 1",
            "      - sub-detail",
            "    - detail line 2",
            "",
            "    - not part of nested task after blank line",
            "  - [ ] sibling task",
        ].join("\n");

        expect(extractTaskCopyTextFromMarkdown(md, 1)).toBe(
            [
                "nested task",
                "  - detail line 1",
                "    - sub-detail",
                "  - detail line 2",
            ].join("\n")
        );
        expect(extractTaskCopyTextFromMarkdown(md, 2)).toBe("sibling task");
    });

    it("keeps link target before detail lines when the header has a link", () => {
        const md = [
            "- [ ] [P1] [feature] ship copy — see [plan](plans/a.md)",
            "    - include nested details",
        ].join("\n");

        expect(extractTaskCopyTextFromMarkdown(md, 0)).toBe(
            [
                "[P1] [feature] ship copy — see plan",
                "plans/a.md",
                "    - include nested details",
            ].join("\n")
        );
    });

    it("returns undefined for empty tasks or invalid indices", () => {
        const md = "- [ ]   \n- [ ] only real task\n";
        expect(extractTaskCopyTextFromMarkdown(md, 0)).toBeUndefined();
        expect(extractTaskCopyTextFromMarkdown(md, 1)).toBe("only real task");
        expect(extractTaskCopyTextFromMarkdown(md, -1)).toBeUndefined();
        expect(extractTaskCopyTextFromMarkdown(md, 2)).toBeUndefined();
        expect(extractTaskCopyTextFromMarkdown(md, 0.5)).toBeUndefined();
    });

    it("only closes a fence with a bare marker of the same kind and length", () => {
        const md = [
            "````md",
            "```bash",
            "- [ ] sample in nested fence",
            "```",
            "- [ ] still a sample",
            "````",
            "- [ ] first real task",
            "```text",
            "~~~",
            "```js",
            "- [ ] sample after info string",
            "```",
            "- [ ] second real task",
        ].join("\n");
        expect(extractTaskCopyTextFromMarkdown(md, 0)).toBe("first real task");
        expect(extractTaskCopyTextFromMarkdown(md, 1)).toBe("second real task");
        expect(extractTaskCopyTextFromMarkdown(md, 2)).toBeUndefined();
    });
});
