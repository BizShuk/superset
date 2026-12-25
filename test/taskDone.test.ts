import { describe, expect, it } from "vitest";
import { toggleTaskDoneInMarkdown } from "../src/todoPreview/taskDone";

describe("toggleTaskDoneInMarkdown", () => {
    it("toggles unchecked and checked tasks while skipping code fences", () => {
        const md = [
            "# TODO",
            "- plain list item skipped",
            "```md",
            "- [ ] inside fence",
            "```",
            "- [ ] untagged task",
            "    - [x] [P1] [bug] nested done",
            "1. [X] uppercase done",
        ].join("\n");

        const first = toggleTaskDoneInMarkdown(md, 0, false);
        expect(first?.prevChecked).toBe(false);
        expect(first?.nextChecked).toBe(true);
        expect(first?.nextMarker).toBe("x");
        expect(first?.updated).toContain("- [x] untagged task");
        expect(first?.updated).toContain("- [ ] inside fence");

        const second = toggleTaskDoneInMarkdown(md, 1, true);
        expect(second?.prevChecked).toBe(true);
        expect(second?.nextChecked).toBe(false);
        expect(second?.nextMarker).toBe(" ");
        expect(second?.updated).toContain("    - [ ] [P1] [bug] nested done");

        const third = toggleTaskDoneInMarkdown(md, 2, true);
        expect(third?.nextMarker).toBe(" ");
        expect(third?.updated).toContain("1. [ ] uppercase done");
    });

    it("refuses to edit when expectedChecked does not match", () => {
        const md = "- [x] already done\n";
        expect(toggleTaskDoneInMarkdown(md, 0, false)).toBeUndefined();
    });

    it("returns exact line/column offsets for WorkspaceEdit and preserves CRLF", () => {
        const md = "# TODO\r\n  - [ ] [P0] [feature] demo\r\n";
        const res = toggleTaskDoneInMarkdown(md, 0, false);
        expect(res?.lineIndex).toBe(1);
        expect(md.split(/\r?\n/)[1]!.slice(res!.startCol, res!.endCol)).toBe("[ ]");
        expect(res?.updated).toBe("# TODO\r\n  - [x] [P0] [feature] demo\r\n");
    });

    it("returns undefined for out-of-range or invalid taskIndex", () => {
        const md = "- [ ] only one\n";
        expect(toggleTaskDoneInMarkdown(md, -1)).toBeUndefined();
        expect(toggleTaskDoneInMarkdown(md, 1)).toBeUndefined();
        expect(toggleTaskDoneInMarkdown(md, 0.5)).toBeUndefined();
    });
});
