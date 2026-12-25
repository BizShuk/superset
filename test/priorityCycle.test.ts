import { describe, expect, it } from "vitest";
import {
    cycleTaskPriorityInMarkdown,
    nextPriority,
} from "../src/todoPreview/priorityCycle";

describe("nextPriority", () => {
    it("cycles P0 -> P1 -> P2 -> P3 -> P4 -> P0", () => {
        expect(nextPriority("P0")).toBe("P1");
        expect(nextPriority("P1")).toBe("P2");
        expect(nextPriority("P2")).toBe("P3");
        expect(nextPriority("P3")).toBe("P4");
        expect(nextPriority("P4")).toBe("P0");
    });
});

describe("cycleTaskPriorityInMarkdown", () => {
    it("updates the targeted priority task while skipping code fences and untagged tasks", () => {
        const md = [
            "# TODO",
            "- [ ] untagged skipped",
            "```md",
            "- [ ] [P0] [bug] inside fence",
            "```",
            "- [ ] [P0] [bug] first",
            "    - [x] [P4] [chore] nested second",
        ].join("\n");

        const first = cycleTaskPriorityInMarkdown(md, 0, "P0");
        expect(first?.nextPriority).toBe("P1");
        expect(first?.updated).toContain("- [ ] [P1] [bug] first");

        const second = cycleTaskPriorityInMarkdown(md, 1, "P4");
        expect(second?.nextPriority).toBe("P0");
        expect(second?.updated).toContain("    - [x] [P0] [chore] nested second");
        expect(second?.updated).toContain("- [ ] [P0] [bug] inside fence");
    });

    it("refuses to edit when expectedPriority does not match", () => {
        const md = "- [ ] [P2] [ui] task\n";
        expect(cycleTaskPriorityInMarkdown(md, 0, "P0")).toBeUndefined();
    });

    it("returns exact line/column offsets for WorkspaceEdit", () => {
        const md = "# TODO\n  - [ ] [P1] [feature] demo\n";
        const res = cycleTaskPriorityInMarkdown(md, 0, "P1");
        expect(res?.lineIndex).toBe(1);
        expect(md.split("\n")[1]!.slice(res!.startCol, res!.endCol)).toBe("[P1]");
    });
});
