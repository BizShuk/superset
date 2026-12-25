import { describe, expect, it } from "vitest";
import {
    expandPlanLinksInHtml,
    extractPlanSummary,
    isLocalPlanHref,
} from "../src/todoPreview/planBrief";

describe("extractPlanSummary", () => {
    it("extracts the first H1 and the brief between H1 and the next heading", () => {
        const md = [
            "```bash",
            "# not a heading",
            "```",
            "# My Plan Title — 2026-12-25",
            "",
            "Status: `in progress`.",
            "Second line of brief.",
            "",
            "## Goal",
            "Details after next heading.",
        ].join("\n");

        expect(extractPlanSummary(md)).toEqual({
            title: "My Plan Title — 2026-12-25",
            brief: "Status: `in progress`.\nSecond line of brief.",
        });
    });

    it("returns undefined when no H1 exists", () => {
        expect(extractPlanSummary("## Only H2\nbody")).toBeUndefined();
    });
});

describe("isLocalPlanHref", () => {
    it("matches local **plans/*.md links and skips external or non-plan URLs", () => {
        expect(isLocalPlanHref("plans/2026-08-06-refresh.md")).toBe(true);
        expect(isLocalPlanHref("sub/plans/design.md#goal")).toBe(true);
        expect(isLocalPlanHref("../plans/a%20b.md")).toBe(true);
        expect(isLocalPlanHref("https://example.com/plans/a.md")).toBe(false);
        expect(isLocalPlanHref("docs/specs/a.md")).toBe(false);
    });
});

describe("expandPlanLinksInHtml", () => {
    it("replaces link text with first H1 and appends a collapsed brief block", async () => {
        const html =
            '<li>Task — see <a href="plans/demo.md">plans/demo.md</a> and <a href="https://example.com/plans/x.md">ext</a></li>';

        const out = await expandPlanLinksInHtml(
            html,
            "/ws",
            async (absPath) =>
                absPath === "/ws/plans/demo.md"
                    ? "# Demo Plan\n\nUses `cache` for speed.\n\n## Steps\n- one"
                    : undefined
        );

        expect(out).toContain('<a href="plans/demo.md">Demo Plan</a>');
        expect(out).toContain(
            '<details class="plan-brief"><summary>Brief</summary><div class="plan-brief-body"><p>Uses <code>cache</code> for speed.</p></div></details>'
        );
        expect(out).not.toContain('open');
        expect(out).toContain('<a href="https://example.com/plans/x.md">ext</a>');
    });

    it("omits the details block when a plan has no brief before the next heading", async () => {
        const html = '<a href="plans/empty.md">old</a>';
        const out = await expandPlanLinksInHtml(
            html,
            "/ws",
            async () => "# Title Only\n\n## Next\ntext"
        );
        expect(out).toBe('<a href="plans/empty.md">Title Only</a>');
    });
});
