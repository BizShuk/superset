import { describe, expect, it } from "vitest";
import { archiveDoneTasksInMarkdown } from "../src/todoPreview/archiveDone";
import { moveTaskBlockToH2 } from "../src/todoPreview/moveTask";
import { findTaskBlockEnd } from "../src/todoPreview/taskBlock";
import { extractTaskCopyTextFromMarkdown } from "../src/todoPreview/taskCopy";
import { removeTaskBlockInMarkdown } from "../src/todoPreview/taskRemove";

const DETAILS = [
    "    ```md",
    "    before",
    "",
    "    - [ ] sample",
    "    ```",
    "    note after fence",
];
const block = (mark: string) => [`- [${mark}] [P1] task`, ...DETAILS];
const doc = (mark: string) =>
    ["## Alpha", "", ...block(mark), "- [ ] [P2] next", "", "## Archive", ""].join(
        "\n"
    );
const REST = "## Alpha\n\n- [ ] [P2] next\n\n## Archive\n";

describe("task blocks whose details contain a fence with blank lines", () => {
    it("copies the whole block", () => {
        expect(extractTaskCopyTextFromMarkdown(doc(" "), 0)).toBe(
            ["[P1] task", ...DETAILS].join("\n")
        );
    });

    it("removes the whole block", () => {
        const result = removeTaskBlockInMarkdown(doc(" "), 0, false);
        expect(result?.updated).toBe(REST);
        expect(result?.removedLineCount).toBe(7);
    });

    it("moves the whole block", () => {
        expect(moveTaskBlockToH2(doc(" "), 0, "Archive", "P1")?.updated).toBe(
            `${REST}\n${block(" ").join("\n")}\n`
        );
    });

    it("archives the whole block, ignoring unchecked samples in the fence", () => {
        const result = archiveDoneTasksInMarkdown(doc("x"));
        expect(result?.archivedCount).toBe(1);
        expect(result?.updated).toBe(`${REST}\n${block("x").join("\n")}\n`);
    });
});

describe("findTaskBlockEnd", () => {
    it("still ends at a blank line outside a fence", () => {
        expect(findTaskBlockEnd(["- [ ] a", "    b", "", "    c"], 0)).toBe(2);
    });

    it("never swallows the next task or trailing blanks for an unclosed fence", () => {
        const lines = ["- [ ] a", "    ```", "    b", "", "- [ ] next"];
        expect(findTaskBlockEnd(lines, 0)).toBe(3);
        expect(findTaskBlockEnd(lines.slice(0, 4), 0)).toBe(3);
    });
});
