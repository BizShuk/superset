import { describe, expect, it } from "vitest";
import {
    extractTaskEditTextFromMarkdown,
    updateTaskTextInMarkdown,
} from "../src/todoPreview/taskEdit";

describe("extractTaskEditTextFromMarkdown", () => {
    it("extracts raw task text and checked state while skipping code fences", () => {
        const md = [
            "# TODO",
            "- plain list item skipped",
            "```md",
            "- [ ] inside fence",
            "```",
            "- [ ] [P1] [bug] Fix login — see [plan](plans/login.md)  ",
            "    - [x] child done",
            "1. [X] uppercase done",
            "- [ ]",
        ].join("\n");

        expect(extractTaskEditTextFromMarkdown(md, 0, false)).toEqual({
            text: "[P1] [bug] Fix login — see [plan](plans/login.md)",
            checked: false,
        });
        expect(extractTaskEditTextFromMarkdown(md, 1, true)).toEqual({
            text: "child done",
            checked: true,
        });
        expect(extractTaskEditTextFromMarkdown(md, 2, true)).toEqual({
            text: "uppercase done",
            checked: true,
        });
        expect(extractTaskEditTextFromMarkdown(md, 3, false)).toEqual({
            text: "",
            checked: false,
        });
    });

    it("refuses when expectedChecked does not match or taskIndex is invalid", () => {
        const md = "- [x] done task\n";
        expect(extractTaskEditTextFromMarkdown(md, 0, false)).toBeUndefined();
        expect(extractTaskEditTextFromMarkdown(md, -1)).toBeUndefined();
        expect(extractTaskEditTextFromMarkdown(md, 1)).toBeUndefined();
        expect(extractTaskEditTextFromMarkdown(md, 0.5)).toBeUndefined();
    });
});

describe("updateTaskTextInMarkdown", () => {
    it("updates only the matched checkbox task line while preserving indentation, checkbox, and children", () => {
        const md = [
            "# TODO",
            "```md",
            "- [ ] inside fence",
            "```",
            "- [ ] [P1] [bug] old text",
            "    - [x] child item",
            "- [x] second task",
        ].join("\n");

        const res = updateTaskTextInMarkdown(
            md,
            0,
            "  [P0] [feature] new text\nline2  ",
            false,
            "[P1] [bug] old text"
        );
        expect(res).toBeDefined();
        expect(res?.lineIndex).toBe(4);
        expect(res?.replacement).toBe(" [P0] [feature] new text line2");
        expect(md.split(/\r?\n/)[4]!.slice(res!.startCol, res!.endCol)).toBe(
            " [P1] [bug] old text"
        );
        expect(res?.updated).toBe(
            [
                "# TODO",
                "```md",
                "- [ ] inside fence",
                "```",
                "- [ ] [P0] [feature] new text line2",
                "    - [x] child item",
                "- [x] second task",
            ].join("\n")
        );
    });

    it("handles empty checkbox tasks with no trailing space and preserves CRLF", () => {
        const md = "# TODO\r\n  - [ ]\r\n";
        const res = updateTaskTextInMarkdown(md, 0, "filled in", false, "");
        expect(res?.startCol).toBe(7);
        expect(res?.endCol).toBe(7);
        expect(res?.replacement).toBe(" filled in");
        expect(res?.updated).toBe("# TODO\r\n  - [ ] filled in\r\n");
    });

    it("returns undefined for blank, unchanged, or stale updates", () => {
        const md = "- [ ] keep me\n";
        expect(updateTaskTextInMarkdown(md, 0, "   \n  ", false, "keep me")).toBeUndefined();
        expect(updateTaskTextInMarkdown(md, 0, "keep me", false, "keep me")).toBeUndefined();
        expect(updateTaskTextInMarkdown(md, 0, "new text", true, "keep me")).toBeUndefined();
        expect(updateTaskTextInMarkdown(md, 0, "new text", false, "wrong text")).toBeUndefined();
        expect(updateTaskTextInMarkdown(md, 2, "new text")).toBeUndefined();
    });
});
