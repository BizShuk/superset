import { describe, expect, it } from "vitest";
import { countUnfinishedTasks } from "../src/todoPreview/unfinishedCount";

describe("countUnfinishedTasks", () => {
    it("counts only unchecked P0, P1, and P2 tasks including nested items", () => {
        const md = [
            "# TODO",
            "- [ ] [P0] [bug] first",
            "    - [ ] [P1] [ui] nested",
            "    - [x] [P2] [ui] done",
            "1. [ ] [P2] [test] ordered",
            "- [ ] [P3] [docs] ignored",
            "- [ ] [P4] [chore] ignored",
            "- [ ] untagged ignored",
            "* [x] [P0] [bug] finished",
        ].join("\n");

        expect(countUnfinishedTasks(md)).toBe(3);
    });

    it("ignores fenced code blocks and the Archive section", () => {
        const md = [
            "# TODO",
            "- [ ] [P1] [feature] active",
            "```md",
            "- [ ] [P0] [bug] sample inside fence",
            "```",
            "## Archive",
            "- [ ] [P0] [bug] archived unchecked",
            "### Old Sub",
            "- [ ] [P1] [feature] still inside archive",
            "## Next Active",
            "- [ ] [P2] [docs] counted again",
        ].join("\n");

        expect(countUnfinishedTasks(md)).toBe(2);
    });

    it("returns 0 when no unfinished P0–P2 tasks exist", () => {
        expect(
            countUnfinishedTasks(
                "# TODO\n- [ ] [P3] [docs] low\n- [ ] [P4] [chore] backlog\n- [x] [P0] [bug] done\n"
            )
        ).toBe(0);
    });
});
