import { describe, expect, it } from "vitest";
import { listH2Sections, moveTaskBlockToH2 } from "../src/todoPreview/moveTask";

describe("listH2Sections", () => {
    it("lists only top-level ## headings outside code fences", () => {
        const md = [
            "# TODO",
            "## Alpha",
            "### Sub",
            "```md",
            "## Not a section",
            "```",
            "## Architecture",
            "## Archive",
        ].join("\n");

        expect(listH2Sections(md).map((s) => s.title)).toEqual([
            "Alpha",
            "Architecture",
            "Archive",
        ]);
    });
});

describe("moveTaskBlockToH2", () => {
    it("moves a task and its indented children to another h2 section", () => {
        const md = [
            "# TODO",
            "",
            "## Alpha",
            "",
            "- [ ] [P1] [feature] Parent",
            "    - [ ] [P2] [ui] Child",
            "- [ ] [P2] [docs] Stay",
            "",
            "## Archive",
            "",
        ].join("\n");

        const res = moveTaskBlockToH2(md, 0, "Archive", "P1");
        expect(res).toBeDefined();
        expect(res!.updated).toBe(
            [
                "# TODO",
                "",
                "## Alpha",
                "",
                "- [ ] [P2] [docs] Stay",
                "",
                "## Archive",
                "",
                "- [ ] [P1] [feature] Parent",
                "    - [ ] [P2] [ui] Child",
                "",
            ].join("\n")
        );
    });

    it("returns undefined when already in target section or priority mismatches", () => {
        const md = "# TODO\n\n## Alpha\n\n- [ ] [P1] [bug] One\n\n## Beta\n";
        expect(moveTaskBlockToH2(md, 0, "Alpha", "P1")).toBeUndefined();
        expect(moveTaskBlockToH2(md, 0, "Beta", "P0")).toBeUndefined();
    });

    it("moves only the single focused child task and leaves its parent and sibling intact", () => {
        const md = [
            "# TODO",
            "",
            "## Alpha",
            "",
            "- [ ] [P1] [feature] Parent",
            "    - [ ] [P2] [ui] Move only me",
            "    - [ ] [P2] [docs] Stay with parent",
            "",
            "## Beta",
            "",
        ].join("\n");

        const res = moveTaskBlockToH2(md, 1, "Beta", "P2");
        expect(res).toBeDefined();
        expect(res!.updated).toBe(
            [
                "# TODO",
                "",
                "## Alpha",
                "",
                "- [ ] [P1] [feature] Parent",
                "    - [ ] [P2] [docs] Stay with parent",
                "",
                "## Beta",
                "",
                "- [ ] [P2] [ui] Move only me",
                "",
            ].join("\n")
        );
    });

    it("preserves clean blank line separation when moving into an empty section before another h2", () => {
        const md = [
            "# TODO",
            "",
            "## Alpha",
            "",
            "- [ ] [P0] [bug] Move me",
            "",
            "## Beta",
            "",
            "## Gamma",
            "",
            "- [ ] [P2] [chore] Keep",
        ].join("\n");

        const res = moveTaskBlockToH2(md, 0, "Beta", "P0");
        expect(res!.updated).toContain("## Beta\n\n- [ ] [P0] [bug] Move me\n\n## Gamma");
    });
});
