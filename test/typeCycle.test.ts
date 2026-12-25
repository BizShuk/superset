import { describe, expect, it } from "vitest";
import {
    cycleTaskTypeInMarkdown,
    nextTaskType,
} from "../src/todoPreview/typeCycle";
import { TODO_TASK_TYPES } from "../src/todoPreview/typeIcon";

describe("nextTaskType", () => {
    it("cycles through all canonical task types and wraps back to feature", () => {
        for (let i = 0; i < TODO_TASK_TYPES.length; i++) {
            const current = TODO_TASK_TYPES[i]!;
            const expected = TODO_TASK_TYPES[(i + 1) % TODO_TASK_TYPES.length]!;
            expect(nextTaskType(current)).toBe(expected);
        }
    });
});

describe("cycleTaskTypeInMarkdown", () => {
    it("updates tagged tasks with or without priority while skipping code fences", () => {
        const md = [
            "# TODO",
            "- [ ] untagged skipped",
            "```md",
            "- [ ] [P0] [bug] inside fence",
            "```",
            "- [ ] [bug] first without priority",
            "    - [x] [P4] [chore] nested with priority",
        ].join("\n");

        const first = cycleTaskTypeInMarkdown(md, 0, "bug");
        expect(first?.nextType).toBe("ui");
        expect(first?.updated).toContain("- [ ] [ui] first without priority");

        const second = cycleTaskTypeInMarkdown(md, 1, "chore");
        expect(second?.nextType).toBe("feature");
        expect(second?.updated).toContain(
            "    - [x] [P4] [feature] nested with priority"
        );
        expect(second?.updated).toContain("- [ ] [P0] [bug] inside fence");
    });

    it("refuses to edit when expectedType does not match", () => {
        const md = "- [ ] [P2] [ui] task\n";
        expect(cycleTaskTypeInMarkdown(md, 0, "bug")).toBeUndefined();
    });

    it("returns exact line/column offsets for WorkspaceEdit and preserves CRLF", () => {
        const md = "# TODO\r\n  - [ ] [P1] [feature] demo\r\n";
        const res = cycleTaskTypeInMarkdown(md, 0, "feature");
        expect(res?.lineIndex).toBe(1);
        expect(md.split(/\r?\n/)[1]!.slice(res!.startCol, res!.endCol)).toBe(
            "[feature]"
        );
        expect(res?.updated).toBe("# TODO\r\n  - [ ] [P1] [bug] demo\r\n");
    });
});
