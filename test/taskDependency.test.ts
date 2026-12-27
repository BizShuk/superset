import { describe, expect, it } from "vitest";
import { highlightDependencyTokens } from "../src/todoPreview/taskDependency";
import type { TokenFactory, TokenLike } from "../src/todoPreview/sectionWrap";

const make: TokenFactory = (type, tag, nesting) => ({
    type,
    tag,
    nesting,
    content: "",
    block: false,
});

function heading(tag: string, text: string): TokenLike[] {
    return [
        make("heading_open", tag, 1),
        {
            ...make("inline", "", 0),
            content: text,
            children: [{ ...make("text", "", 0), content: text }],
        },
        make("heading_close", tag, -1),
    ];
}

function item(children: TokenLike[]): TokenLike {
    return {
        ...make("inline", "", 0),
        content: children.map((c) => c.content).join(""),
        children,
    };
}

function textItem(text: string): TokenLike {
    return item([{ ...make("text", "", 0), content: text }]);
}

function rendered(token: TokenLike): string {
    return (token.children ?? []).map((c) => c.content).join("");
}

describe("highlightDependencyTokens", () => {
    it("renders same-section ID and dependency badges without cross-section markers", () => {
        const provider = textItem("[ ] [#auth-api] Design auth API");
        const dependent = textItem("[ ] [dep:#auth-api] Write auth tests");
        const tokens = [...heading("h2", "Backend"), provider, dependent];

        highlightDependencyTokens(tokens, make);

        const backendHeading = tokens[1]!;
        expect(rendered(provider)).toContain(
            '<span class="todo-dep-id" id="todo-dep-auth-api" title="Task ID: #auth-api">#auth-api</span>'
        );
        expect(rendered(provider)).not.toContain("is-cross-source");
        expect(rendered(provider)).not.toContain("todo-dep-out");

        expect(rendered(dependent)).toContain(
            '<a class="todo-dep todo-dep-same" id="todo-dep-from-1" href="#todo-dep-auth-api" title="Depends on #auth-api">↳ #auth-api</a>'
        );
        expect(rendered(dependent)).not.toContain("todo-dep-cross");
        expect(rendered(backendHeading)).not.toContain("todo-sec-dep");
    });

    it("annotates cross-section dependencies on both tasks and both section headings", () => {
        const provider = textItem("[ ] [#auth-api] Design auth API");
        const dependent = textItem("[ ] [dep:#auth-api] Build login page");
        const tokens = [
            ...heading("h2", "Backend"),
            provider,
            ...heading("h2", "Frontend"),
            dependent,
        ];

        highlightDependencyTokens(tokens, make);

        const backendHeading = tokens[1]!;
        const frontendHeading = tokens[5]!;

        expect(rendered(provider)).toContain(
            '<span class="todo-dep-id is-cross-source" id="todo-dep-auth-api" title="Task ID: #auth-api - required by: Frontend">#auth-api</span>'
        );
        expect(rendered(provider)).toContain(
            '<a class="todo-dep-out" href="#todo-dep-from-1" title="Required by 1 task in Frontend">↗ Frontend</a>'
        );
        expect(rendered(dependent)).toContain(
            '<a class="todo-dep todo-dep-cross" id="todo-dep-from-1" href="#todo-dep-auth-api" title="Cross-section dependency: #auth-api in &quot;Backend&quot;">'
        );
        expect(rendered(dependent)).toContain(
            '<span class="todo-dep-sec">Backend</span>'
        );

        // Heading text itself stays untouched; badges are appended as html_inline.
        expect(backendHeading.content).toBe("Backend");
        expect(frontendHeading.content).toBe("Frontend");
        expect(rendered(backendHeading)).toContain(
            '<span class="todo-sec-dep todo-sec-dep-out" title="Required by tasks in: Frontend">↗ Frontend</span>'
        );
        expect(rendered(frontendHeading)).toContain(
            '<span class="todo-sec-dep todo-sec-dep-in" title="Depends on tasks in: Backend">↙ Backend</span>'
        );
    });

    it("supports comma-separated deps and counts multiple refs from the same external section", () => {
        const apiTask = textItem("[ ] [#api] API");
        const dbTask = textItem("[ ] [#db] DB");
        const uiA = textItem("[ ] [dep:#api, #db] UI A");
        const uiB = textItem("[ ] [dep:#api] UI B");
        const tokens = [
            ...heading("h2", "Backend"),
            apiTask,
            dbTask,
            ...heading("h2", "Frontend"),
            uiA,
            uiB,
        ];

        highlightDependencyTokens(tokens, make);

        expect(rendered(apiTask)).toContain("↗ Frontend ×2");
        expect(rendered(dbTask)).toContain("↗ Frontend</a>");
        expect(rendered(uiA)).toContain("href=\"#todo-dep-api\"");
        expect(rendered(uiA)).toContain("href=\"#todo-dep-db\"");
        expect(rendered(tokens[1]!)).toContain("↗ Frontend ×3");
        expect(rendered(tokens[6]!)).toContain("↙ Backend ×3");
    });

    it("marks completed and archived dependency targets with is-done", () => {
        const doneCheckbox = item([
            {
                ...make("html_inline", "", 0),
                content:
                    '<input class="task-list-item-checkbox" checked="" disabled="" type="checkbox">',
            },
            { ...make("text", "", 0), content: " [#done-api] Old API" },
        ]);
        const archivedTask = textItem("[ ] [#old-spec] Old spec");
        const consumer = textItem("[ ] [dep:#done-api, #old-spec] Follow up");
        const tokens = [
            ...heading("h2", "Backend"),
            doneCheckbox,
            ...heading("h2", "Archive"),
            archivedTask,
            ...heading("h2", "Frontend"),
            consumer,
        ];

        highlightDependencyTokens(tokens, make);

        const html = rendered(consumer);
        expect(html).toContain('class="todo-dep todo-dep-cross is-done"');
        expect(html).toContain("✓ ");
        expect(html).toContain("(done)");
    });

    it("renders unresolved dependencies with todo-dep-missing", () => {
        const consumer = textItem("[ ] [dep:#missing] Wait on ghost");
        const tokens = [...heading("h2", "Frontend"), consumer];

        highlightDependencyTokens(tokens, make);

        expect(rendered(consumer)).toContain(
            '<span class="todo-dep todo-dep-missing" title="Unresolved dependency: #missing">? #missing</span>'
        );
    });

    it("keeps the first [#id] anchor unique and flags duplicates with is-dup", () => {
        const first = textItem("[ ] [#dup] First");
        const second = textItem("[ ] [#dup] Second");
        const tokens = [...heading("h2", "Tasks"), first, second];

        highlightDependencyTokens(tokens, make);

        expect(rendered(first)).toContain('id="todo-dep-dup"');
        expect(rendered(second)).toContain(
            '<span class="todo-dep-id is-dup" title="Duplicate task ID: #dup">#dup</span>'
        );
        expect(rendered(second)).not.toContain('id="todo-dep-dup"');
    });

    it("ignores code_inline, link text, and heading tokens", () => {
        const body = item([
            { ...make("code_inline", "code", 0), content: "[#code-id]" },
            { ...make("code_inline", "code", 0), content: "[dep:#code-id]" },
            make("link_open", "a", 1),
            { ...make("text", "", 0), content: "[#link-id] [dep:#link-id]" },
            make("link_close", "a", -1),
        ]);
        const tokens = [...heading("h2", "[#heading-id] Plan"), body];

        highlightDependencyTokens(tokens, make);

        expect(rendered(tokens[1]!)).toBe("[#heading-id] Plan");
        expect(body.children![0]!.content).toBe("[#code-id]");
        expect(body.children![1]!.content).toBe("[dep:#code-id]");
        expect(body.children![3]!.content).toBe("[#link-id] [dep:#link-id]");
    });

    it("escapes special HTML characters in cross-section titles", () => {
        const provider = textItem("[ ] [#x] Provider");
        const dependent = textItem("[ ] [dep:#x] Consumer");
        const tokens = [
            ...heading("h2", 'A & "B" <1>'),
            provider,
            ...heading("h2", "C > D"),
            dependent,
        ];

        highlightDependencyTokens(tokens, make);

        expect(rendered(dependent)).toContain("A &amp; &quot;B&quot; &lt;1&gt;");
        expect(rendered(provider)).toContain("C &gt; D");
    });

    it("returns tokens unchanged when no dependency markers exist", () => {
        const plain = textItem("[ ] [P1] [feature] Regular task");
        const tokens = [...heading("h2", "Tasks"), plain];

        highlightDependencyTokens(tokens, make);

        expect(rendered(plain)).toBe("[ ] [P1] [feature] Regular task");
        expect(rendered(tokens[1]!)).toBe("Tasks");
    });
});
