import { describe, expect, it } from "vitest";
import { archiveDoneTasksInMarkdown } from "../src/todoPreview/archiveDone";

describe("archiveDoneTasksInMarkdown", () => {
    it("moves completed tasks (with completed subtasks) into ## Archive and skips code fences", () => {
        const md = [
            "# TODO",
            "",
            "## Active",
            "",
            "- [x] [P1] [bug] done top-level",
            "    - [x] finished child",
            "- [ ] [P2] [feature] still open",
            "    - [x] done child under open parent",
            "- [x] [P0] parent with open child",
            "    - [ ] still open child",
            "```md",
            "- [x] inside fence",
            "```",
            "",
            "## Archive",
            "",
            "- [x] already archived",
            "",
        ].join("\n");

        const res = archiveDoneTasksInMarkdown(md);
        expect(res?.archivedCount).toBe(1);
        expect(res?.updated).toContain(
            "## Active\n\n- [ ] [P2] [feature] still open\n    - [x] done child under open parent\n- [x] [P0] parent with open child\n    - [ ] still open child"
        );
        expect(res?.updated).toContain("- [x] inside fence");
        expect(res?.updated).toContain(
            "## Archive\n\n- [x] already archived\n- [x] [P1] [bug] done top-level\n    - [x] finished child\n"
        );
    });

    it("creates ## Archive at EOF when absent and preserves CRLF", () => {
        const md = "# TODO\r\n\r\n- [X] done uppercase\r\n- [ ] open item\r\n";
        const res = archiveDoneTasksInMarkdown(md);
        expect(res?.archivedCount).toBe(1);
        expect(res?.updated).toBe(
            "# TODO\r\n\r\n- [ ] open item\r\n\r\n## Archive\r\n\r\n- [X] done uppercase\r\n"
        );
    });

    it("returns undefined when there are no archivable done tasks", () => {
        const md = [
            "# TODO",
            "- [ ] open",
            "## Archive",
            "- [x] already archived",
        ].join("\n");
        expect(archiveDoneTasksInMarkdown(md)).toBeUndefined();
    });

    it("keeps tasks after ## Archive when another H2 follows it", () => {
        const md = [
            "# TODO",
            "## Archive",
            "- [x] old done",
            "## Later",
            "- [x] new done",
            "",
        ].join("\n");
        const res = archiveDoneTasksInMarkdown(md);
        expect(res?.archivedCount).toBe(1);
        expect(res?.updated).toContain(
            "## Archive\n- [x] old done\n- [x] new done\n\n## Later"
        );
    });
});
