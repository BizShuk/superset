import { describe, expect, it } from "vitest";
import { listH2Sections, moveTaskBlockToH2 } from "../src/todoPreview/moveTask";
import { cycleTaskPriorityInMarkdown } from "../src/todoPreview/priorityCycle";
import { extractTaskCopyTextFromMarkdown } from "../src/todoPreview/taskCopy";
import { toggleTaskDoneInMarkdown } from "../src/todoPreview/taskDone";
import {
    extractTaskEditTextFromMarkdown,
    updateTaskTextInMarkdown,
} from "../src/todoPreview/taskEdit";
import { removeTaskBlockInMarkdown } from "../src/todoPreview/taskRemove";
import { cycleTaskTypeInMarkdown } from "../src/todoPreview/typeCycle";

// Every action shares the preview's task index, so all of them must skip the
// same code samples: here a nested fence and an unclosed-looking info string.
const SAMPLE = "- [ ] [P1] [bug] sample";
const REAL = "- [ ] [P1] [bug] real";
const HEAD = [
    "## Alpha",
    "",
    "````md",
    "```bash",
    SAMPLE,
    "```",
    SAMPLE,
    "## Fake",
    "````",
    "```text",
    "~~~",
    "```js",
    SAMPLE,
    "```",
    "",
];
const doc = (...task: string[]) =>
    [...HEAD, ...task, "", "## Beta", ""].join("\n");
const MD = doc(REAL);

describe("task actions around nested code fences", () => {
    it.each([
        ["d", () => toggleTaskDoneInMarkdown(MD, 0, false), "- [x] [P1] [bug] real"],
        ["p", () => cycleTaskPriorityInMarkdown(MD, 0, "P1"), "- [ ] [P2] [bug] real"],
        ["t", () => cycleTaskTypeInMarkdown(MD, 0, "bug"), "- [ ] [P1] [ui] real"],
        ["edit", () => updateTaskTextInMarkdown(MD, 0, "new", false), "- [ ] new"],
    ])("%s only changes the real task", (_key, run, expected) => {
        expect(run()?.updated).toBe(doc(expected));
    });

    it("r removes the real task", () => {
        const result = removeTaskBlockInMarkdown(MD, 0, false);
        expect(result?.removedText).toBe(REAL);
        expect(result?.updated.startsWith(HEAD.join("\n"))).toBe(true);
    });

    it("s lists real sections and moves the real task", () => {
        expect(listH2Sections(MD).map((s) => s.title)).toEqual(["Alpha", "Beta"]);
        const updated = moveTaskBlockToH2(MD, 0, "Beta", "P1")?.updated ?? "";
        expect(updated.startsWith(HEAD.join("\n"))).toBe(true);
        expect(updated.split("## Beta")[1]).toContain(REAL);
        expect(moveTaskBlockToH2(MD, 0, "Fake", "P1")).toBeUndefined();
    });

    it("copy and edit read the real task", () => {
        expect(extractTaskCopyTextFromMarkdown(MD, 0)).toBe("[P1] [bug] real");
        expect(extractTaskEditTextFromMarkdown(MD, 0)?.text).toBe("[P1] [bug] real");
    });
});
