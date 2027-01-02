import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import * as path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const executeCommand = vi.fn(async (id: string, arg: unknown) =>
    id === "markdown.api.render" ? `<main>${arg}</main>` : undefined
);
const showQuickPick = vi.fn();
const showInformationMessage = vi.fn();
const watcherDispose = vi.fn();
let onWatcherChange: ((uri: unknown) => void) | undefined;
const createFileSystemWatcher = vi.fn(() => ({
    onDidChange: (cb: (uri: unknown) => void) => {
        onWatcherChange = cb;
        return { dispose() {} };
    },
    onDidCreate: () => ({ dispose() {} }),
    onDidDelete: () => ({ dispose() {} }),
    dispose: watcherDispose,
}));
const textDocuments: unknown[] = [];
const applyEdit = vi.fn(async () => true);
const clipboardWriteText = vi.fn(async () => {});
const copyImageDualToClipboard = vi.fn(async () => "/tmp/copied.png");

vi.mock("../src/todoPreview/imageClipboard", () => ({
    copyImageDualToClipboard,
}));

const fileUri = (p: string) => ({
    scheme: "file",
    path: p,
    fsPath: p,
    toString: () => `file://${p}`,
});
vi.mock("vscode", () => ({
    Uri: {
        file: fileUri,
        parse: (s: string) => ({ scheme: s.split(":")[0], path: s, fsPath: s }),
        joinPath: (base: { path: string }, ...parts: string[]) =>
            fileUri([base.path, ...parts].join("/")),
    },
    Range: class {
        constructor(
            public readonly start: unknown,
            public readonly end: unknown,
            public readonly endLine?: unknown,
            public readonly endCol?: unknown
        ) {}
    },
    WorkspaceEdit: class {
        public replace = vi.fn();
    },
    RelativePattern: class {},
    commands: { executeCommand },
    env: { clipboard: { writeText: clipboardWriteText } },
    window: { showQuickPick, showInformationMessage, showErrorMessage: vi.fn() },
    workspace: {
        textDocuments,
        applyEdit,
        createFileSystemWatcher,
        onDidChangeTextDocument: () => ({ dispose() {} }),
        getConfiguration: () => ({ get: (_k: string, d: unknown) => d }),
        getWorkspaceFolder: () => undefined,
    },
}));

const { TodoPreviewPanel } = await import("../src/todoPreview/panel");

function fakeView() {
    let onMessage: (m: unknown) => Promise<void> = async () => {};
    let onVisibility = () => {};
    return {
        visible: true,
        title: undefined as string | undefined,
        description: undefined as string | undefined,
        badge: undefined as { value: number; tooltip: string } | undefined,
        webview: {
            html: "",
            postMessage: vi.fn(),
            options: {},
            cspSource: "csp:",
            asWebviewUri: (uri: unknown) => uri,
            onDidReceiveMessage: (cb: typeof onMessage) => (onMessage = cb),
        },
        onDidChangeVisibility: (cb: () => void) => (onVisibility = cb),
        onDidDispose: () => {},
        send: (m: unknown) => onMessage(m),
        setVisible(v: boolean) {
            this.visible = v;
            onVisibility();
        },
    };
}

describe("TodoPreviewPanel", () => {
    let root: string;
    let view: ReturnType<typeof fakeView>;
    let badgeView: { badge: { value: number; tooltip: string } | undefined };
    let panel: InstanceType<typeof TodoPreviewPanel>;

    beforeEach(async () => {
        vi.clearAllMocks();
        onWatcherChange = undefined;
        textDocuments.length = 0;
        root = await mkdtemp(path.join(tmpdir(), "todo-panel-"));
        await mkdir(path.join(root, "a"));
        await writeFile(path.join(root, "README.todo"), "ROOT");
        await writeFile(path.join(root, "a", "README.todo"), "CHILD");
        view = fakeView();
        badgeView = { badge: undefined };
        panel = new TodoPreviewPanel(
            {
                workspaceFolder: root,
                extensionUri: fileUri("/ext"),
                log: () => {},
            } as never,
            badgeView
        );
    });
    afterEach(async () => {
        panel.dispose();
        await rm(root, { recursive: true });
    });

    const resolve = () => panel.resolveWebviewView(view as never);
    const shows = (text: string) =>
        vi.waitFor(() => expect(view.webview.html).toContain(text));

    it("renders the workspace root README.todo by default", async () => {
        resolve();
        await shows("<main>ROOT</main>");
        expect(view.title).toBe("Markdown Preview");
        expect(view.description).toBe("README.todo");
        expect(badgeView.badge).toBeUndefined();
        expect(view.badge).toBeUndefined();
    });

    it("shows the unfinished P0–P2 task count on the badge view before the webview resolves", async () => {
        const todoPath = path.join(root, "README.todo");
        await writeFile(
            todoPath,
            "# TODO\n- [ ] [P0] [bug] one\n- [x] [P2] [chore] done\n- [ ] [P1] [feature] two\n- [ ] [P3] [docs] low\n- [ ] [P4] [chore] backlog\n"
        );
        panel.start();
        await vi.waitFor(() =>
            expect(badgeView.badge).toEqual({
                value: 2,
                tooltip: "2 unfinished P0–P2 tasks",
            })
        );
        expect(view.badge).toBeUndefined();
        expect(executeCommand).not.toHaveBeenCalledWith(
            "markdown.api.render",
            expect.anything()
        );
    });

    it("shows the unfinished P0–P2 task count on the badge holder only", async () => {
        await writeFile(
            path.join(root, "README.todo"),
            "# TODO\n- [ ] [P0] [bug] one\n- [x] [P2] [chore] done\n- [ ] [P1] [feature] two\n- [ ] [P3] [docs] low\n- [ ] [P4] [chore] backlog\n"
        );
        resolve();
        await vi.waitFor(() =>
            expect(badgeView.badge).toEqual({
                value: 2,
                tooltip: "2 unfinished P0–P2 tasks",
            })
        );
        expect(view.badge).toBeUndefined();
    });

    it("prefers the unsaved text of an open document", async () => {
        textDocuments.push({
            uri: fileUri(path.join(root, "README.todo")),
            getText: () => "DIRTY",
        });
        resolve();
        await shows("<main>DIRTY</main>");
    });

    it("saves the open document after hotkey and click edits", async () => {
        const todoPath = path.join(root, "README.todo");
        const save = vi.fn(async () => true);
        const content =
            "# TODO\n\n## Alpha\n\n- [ ] [P1] [bug] task\n- [x] [P2] [chore] done\n\n## Archive\n\n";
        textDocuments.push({
            uri: fileUri(todoPath),
            getText: () => content,
            positionAt: (offset: number) => offset,
            save,
        });
        resolve();
        await shows("task");

        await view.send({ type: "cyclePriority", taskIndex: 0, expectedPriority: "P1" });
        await view.send({ type: "cycleTaskType", taskIndex: 0, expectedType: "bug" });
        await view.send({ type: "toggleTaskDone", taskIndex: 0, expectedChecked: false });
        showQuickPick.mockResolvedValueOnce({ label: "Archive" });
        await view.send({ type: "moveTaskPrompt", taskIndex: 0, expectedPriority: "P1" });
        await view.send({
            type: "editTaskText",
            taskIndex: 0,
            expectedChecked: false,
            expectedText: "[P1] [bug] task",
            newText: "[P1] [bug] renamed task",
        });
        await view.send({ type: "removeTask", taskIndex: 0, expectedChecked: false });
        await panel.archiveDone(fileUri(todoPath) as never);

        expect(applyEdit).toHaveBeenCalledTimes(7);
        expect(save).toHaveBeenCalledTimes(7);
    });

    it("switches to the picked file", async () => {
        resolve();
        await shows("ROOT");
        showQuickPick.mockImplementation(async (items) => items[1]);
        await panel.selectFile();
        await shows("<main>CHILD</main>");
    });

    it("shows an empty state without any README.todo", async () => {
        await rm(path.join(root, "README.todo"));
        await rm(path.join(root, "a"), { recursive: true });
        resolve();
        await shows("No <code>README.todo</code> found in the root folder.");
        expect(view.webview.html).toContain("todo-select-btn");
        expect(view.description).toBeUndefined();
    });

    it("does not auto-load subdirectory README.todo when root has none, and lets the user select one", async () => {
        await rm(path.join(root, "README.todo"));
        await writeFile(
            path.join(root, "a", "README.todo"),
            "# CHILD\n- [ ] [P0] [bug] urgent\n"
        );
        panel.start();
        resolve();
        await shows("No <code>README.todo</code> found in the root folder.");
        expect(view.webview.html).toContain("Select other README.todo");
        expect(view.description).toBeUndefined();
        expect(badgeView.badge).toBeUndefined();

        showQuickPick.mockImplementationOnce(async (items) => items[0]);
        await view.send({ type: "selectTodoFile" });
        expect(showQuickPick).toHaveBeenCalledWith(
            [{ label: path.join("a", "README.todo"), file: path.join(root, "a", "README.todo") }],
            { placeHolder: "Select a README.todo to preview" }
        );
        await shows("urgent");
        expect(view.description).toBe(path.join("a", "README.todo"));
        await vi.waitFor(() =>
            expect(badgeView.badge).toEqual({
                value: 1,
                tooltip: "1 unfinished P0–P2 task",
            })
        );
    });

    it("rewrites relative image src paths for the webview", async () => {
        await writeFile(
            path.join(root, "README.todo"),
            '<img src="sample-diagram.svg">'
        );
        resolve();
        await shows(
            `src="file://${path.join(root, "sample-diagram.svg")}"`
        );
    });

    it("cycles the focused task priority on cyclePriority message and updates badge", async () => {
        const todoPath = path.join(root, "README.todo");
        await writeFile(
            todoPath,
            "# TODO\n- [ ] [P2] [feature] upgrade me\n"
        );
        resolve();
        await vi.waitFor(() => expect(badgeView.badge?.value).toBe(1));

        await view.send({
            type: "cyclePriority",
            taskIndex: 0,
            expectedPriority: "P2",
        });

        expect(readFileSync(todoPath, "utf8")).toContain(
            "- [ ] [P3] [feature] upgrade me"
        );
        await vi.waitFor(() => expect(badgeView.badge).toBeUndefined());
    });

    it("toggles the focused task checkbox on toggleTaskDone message and updates badge", async () => {
        const todoPath = path.join(root, "README.todo");
        await writeFile(
            todoPath,
            "# TODO\n- [ ] plain item\n- [ ] [P1] [bug] finish me\n"
        );
        resolve();
        await vi.waitFor(() => expect(badgeView.badge?.value).toBe(1));

        await view.send({
            type: "toggleTaskDone",
            taskIndex: 1,
            expectedChecked: false,
        });

        expect(readFileSync(todoPath, "utf8")).toContain(
            "- [x] [P1] [bug] finish me"
        );
        await vi.waitFor(() => expect(badgeView.badge).toBeUndefined());

        await view.send({
            type: "toggleTaskDone",
            taskIndex: 1,
            expectedChecked: true,
        });

        expect(readFileSync(todoPath, "utf8")).toContain(
            "- [ ] [P1] [bug] finish me"
        );
        await vi.waitFor(() => expect(badgeView.badge?.value).toBe(1));
    });

    it("copies task text via clipboard and notifies the webview on copyTask", async () => {
        const todoPath = path.join(root, "README.todo");
        await writeFile(
            todoPath,
            [
                "# TODO",
                "- [ ] plain item",
                "    - detail note",
                "- [ ] [P1] [feature] ship copy — see [plan](plans/a.md)",
                "",
            ].join("\n")
        );
        resolve();
        await shows("ship copy");

        await view.send({ type: "copyTask", taskIndex: 0 });
        expect(clipboardWriteText).toHaveBeenLastCalledWith(
            "plain item\n    - detail note"
        );
        expect(view.webview.postMessage).toHaveBeenLastCalledWith({
            type: "copyTaskResult",
            taskIndex: 0,
            ok: true,
        });

        await view.send({ type: "copyTask", taskIndex: 1 });
        expect(clipboardWriteText).toHaveBeenLastCalledWith(
            "[P1] [feature] ship copy — see plan\nplans/a.md"
        );
        expect(view.webview.postMessage).toHaveBeenLastCalledWith({
            type: "copyTaskResult",
            taskIndex: 1,
            ok: true,
        });

        clipboardWriteText.mockClear();
        await view.send({ type: "copyTask", taskIndex: 99 });
        expect(clipboardWriteText).not.toHaveBeenCalled();
        expect(view.webview.postMessage).toHaveBeenLastCalledWith({
            type: "copyTaskResult",
            taskIndex: 99,
            ok: false,
        });
    });

    it("copies relative plan path via clipboard without modifying README.todo on copyPlanPath", async () => {
        const todoPath = path.join(root, "README.todo");
        const content = [
            "# TODO",
            "",
            "## Plans",
            "",
            "- [refresh](plans/2026-08-06-refresh.md)",
            "",
        ].join("\n");
        await writeFile(todoPath, content);
        resolve();
        await shows("2026-08-06-refresh");

        await view.send({
            type: "copyPlanPath",
            planIndex: 0,
            href: "plans/2026-08-06-refresh.md#goal",
        });
        expect(clipboardWriteText).toHaveBeenLastCalledWith(
            "plans/2026-08-06-refresh.md"
        );
        expect(view.webview.postMessage).toHaveBeenLastCalledWith({
            type: "copyPlanPathResult",
            planIndex: 0,
            ok: true,
        });
        expect(readFileSync(todoPath, "utf8")).toBe(content);

        // Non-plan href is rejected without touching clipboard.
        clipboardWriteText.mockClear();
        await view.send({
            type: "copyPlanPath",
            planIndex: 1,
            href: "docs/specs/not-a-plan.md",
        });
        expect(clipboardWriteText).not.toHaveBeenCalled();
        expect(view.webview.postMessage).toHaveBeenLastCalledWith({
            type: "copyPlanPathResult",
            planIndex: 1,
            ok: false,
        });
    });

    it("resolves nested README.todo plan paths relative to the workspace root", async () => {
        showQuickPick.mockImplementation(async (items) => items[1]);
        resolve();
        await shows("ROOT");
        await panel.selectFile();
        await shows("CHILD");

        await view.send({
            type: "copyPlanPath",
            planIndex: 0,
            href: "plans/nested.md",
        });
        expect(clipboardWriteText).toHaveBeenLastCalledWith("a/plans/nested.md");
        expect(view.webview.postMessage).toHaveBeenLastCalledWith({
            type: "copyPlanPathResult",
            planIndex: 0,
            ok: true,
        });
    });

    it("copies a full nested section with file:// image URLs on copySection", async () => {
        const todoPath = path.join(root, "README.todo");
        const imgPath = path.join(root, "assets", "diagram.png");
        await writeFile(
            todoPath,
            [
                "# TODO",
                "Intro",
                "",
                "## Section A",
                "Body A",
                "### Child A1",
                "![diag](assets/diagram.png)",
                "![web](https://example.com/a.png)",
                "",
                "## Section B",
                "Body B",
                "",
            ].join("\n")
        );
        resolve();
        await shows("Section A");

        await view.send({ type: "copySection", sectionIndex: 1 });
        expect(clipboardWriteText).toHaveBeenLastCalledWith(
            [
                "## Section A",
                "Body A",
                "### Child A1",
                `![diag](file://${imgPath})`,
                "![web](https://example.com/a.png)",
            ].join("\n")
        );
        expect(view.webview.postMessage).toHaveBeenLastCalledWith({
            type: "copySectionResult",
            sectionIndex: 1,
            ok: true,
        });

        clipboardWriteText.mockClear();
        await view.send({ type: "copySection", sectionIndex: 99 });
        expect(clipboardWriteText).not.toHaveBeenCalled();
        expect(view.webview.postMessage).toHaveBeenLastCalledWith({
            type: "copySectionResult",
            sectionIndex: 99,
            ok: false,
        });
    });

    it("delegates copyImage to dual-representation clipboard copy and notifies webview", async () => {
        const todoPath = path.join(root, "README.todo");
        await writeFile(todoPath, "# TODO\n![pic](assets/pic.png)\n");
        resolve();
        await shows("pic.png");

        copyImageDualToClipboard.mockClear();
        copyImageDualToClipboard.mockResolvedValueOnce(
            path.join(root, "assets", "pic.png")
        );
        await view.send({
            type: "copyImage",
            imgIndex: 0,
            src: "assets/pic.png",
        });
        expect(copyImageDualToClipboard).toHaveBeenCalledWith(
            "assets/pic.png",
            root
        );
        expect(view.webview.postMessage).toHaveBeenLastCalledWith({
            type: "copyImageResult",
            imgIndex: 0,
            ok: true,
        });

        copyImageDualToClipboard.mockRejectedValueOnce(new Error("boom"));
        await view.send({
            type: "copyImage",
            imgIndex: 1,
            src: "assets/missing.png",
        });
        expect(view.webview.postMessage).toHaveBeenLastCalledWith({
            type: "copyImageResult",
            imgIndex: 1,
            ok: false,
        });
    });

    it("copies code block text via clipboard and notifies the webview on copyCode", async () => {
        const todoPath = path.join(root, "README.todo");
        await writeFile(todoPath, "# TODO\n```ts\nconst x = 1;\n```\n");
        resolve();
        await shows("const x = 1;");

        clipboardWriteText.mockClear();
        await view.send({
            type: "copyCode",
            codeIndex: 0,
            text: "const x = 1;",
        });
        expect(clipboardWriteText).toHaveBeenLastCalledWith("const x = 1;");
        expect(view.webview.postMessage).toHaveBeenLastCalledWith({
            type: "copyCodeResult",
            codeIndex: 0,
            ok: true,
        });
    });

    it("supports inline task edit round-trip via context menu, beginEditTask, and editTaskText", async () => {
        const todoPath = path.join(root, "README.todo");
        await writeFile(
            todoPath,
            "# TODO\n- [ ] [P1] [bug] old task\n- [x] done task\n"
        );
        resolve();
        await shows("old task");

        panel.editTaskFromContext({
            webviewSection: "todoCheckboxTask",
            taskIndex: 0,
            expectedChecked: false,
        });
        expect(view.webview.postMessage).toHaveBeenLastCalledWith({
            type: "startEditTask",
            taskIndex: 0,
            expectedChecked: false,
        });

        await view.send({
            type: "beginEditTask",
            requestId: 7,
            taskIndex: 0,
            expectedChecked: false,
        });
        expect(view.webview.postMessage).toHaveBeenLastCalledWith({
            type: "taskEditData",
            requestId: 7,
            taskIndex: 0,
            ok: true,
            checked: false,
            text: "[P1] [bug] old task",
        });

        // Stale update notifies the webview to restore original DOM.
        await view.send({
            type: "editTaskText",
            taskIndex: 0,
            expectedChecked: false,
            expectedText: "wrong text",
            newText: "should not write",
        });
        expect(view.webview.postMessage).toHaveBeenLastCalledWith({
            type: "editTaskFailed",
            taskIndex: 0,
        });
        expect(readFileSync(todoPath, "utf8")).toContain("- [ ] [P1] [bug] old task");

        await view.send({
            type: "editTaskText",
            taskIndex: 0,
            expectedChecked: false,
            expectedText: "[P1] [bug] old task",
            newText: "[P0] [feature] updated task",
        });
        expect(readFileSync(todoPath, "utf8")).toBe(
            "# TODO\n- [ ] [P0] [feature] updated task\n- [x] done task\n"
        );
        await shows("updated task");
        expect(view.webview.html).toContain('data-refocus="true"');
    });

    it("removes the checkbox task block and updates badge on removeTask", async () => {
        const todoPath = path.join(root, "README.todo");
        await writeFile(
            todoPath,
            "# TODO\n- [ ] [P1] [bug] remove me\n    - [ ] child item\n- [ ] [P2] [docs] keep me\n"
        );
        resolve();
        await vi.waitFor(() => expect(badgeView.badge?.value).toBe(2));

        await view.send({
            type: "removeTask",
            taskIndex: 0,
            expectedChecked: false,
        });

        expect(readFileSync(todoPath, "utf8")).toBe(
            "# TODO\n- [ ] [P2] [docs] keep me\n"
        );
        await vi.waitFor(() => expect(badgeView.badge?.value).toBe(1));
        expect(view.webview.html).toContain('data-refocus="true"');
    });

    it("cycles the focused task type on cycleTaskType message", async () => {
        const todoPath = path.join(root, "README.todo");
        await writeFile(
            todoPath,
            "# TODO\n- [ ] [P1] [bug] fix me\n"
        );
        resolve();
        await shows("[bug] fix me");

        await view.send({
            type: "cycleTaskType",
            taskIndex: 0,
            expectedType: "bug",
        });

        expect(readFileSync(todoPath, "utf8")).toContain(
            "- [ ] [P1] [ui] fix me"
        );
        await shows("[ui] fix me");
    });

    it("archives done tasks from the given README.todo uri and refreshes preview", async () => {
        const todoPath = path.join(root, "README.todo");
        await writeFile(
            todoPath,
            "# TODO\n\n## Active\n\n- [x] [P1] [bug] done\n- [ ] [P2] [ui] open\n"
        );
        resolve();
        await shows("open");

        await panel.archiveDone(fileUri(todoPath) as never);

        const updated = readFileSync(todoPath, "utf8");
        expect(updated).toContain("## Active\n\n- [ ] [P2] [ui] open");
        expect(updated).toContain("## Archive\n\n- [x] [P1] [bug] done");
        expect(executeCommand).toHaveBeenCalledWith("markdown.preview.refresh");
        expect(showInformationMessage).toHaveBeenCalledWith(
            "Archived 1 done task."
        );
    });

    it("prompts with h2 sections and moves the focused task on moveTaskPrompt", async () => {
        const todoPath = path.join(root, "README.todo");
        await writeFile(
            todoPath,
            "# TODO\n\n## Alpha\n\n- [ ] [P1] [feature] move me\n\n## Archive\n\n"
        );
        resolve();
        await vi.waitFor(() => expect(badgeView.badge?.value).toBe(1));

        showQuickPick.mockResolvedValueOnce({ label: "Archive" });
        await view.send({
            type: "moveTaskPrompt",
            taskIndex: 0,
            expectedPriority: "P1",
        });

        expect(showQuickPick).toHaveBeenCalledWith(
            [{ label: "Alpha" }, { label: "Archive" }],
            { placeHolder: "Move task to section (## ...)" }
        );
        expect(readFileSync(todoPath, "utf8")).toContain(
            "## Archive\n\n- [ ] [P1] [feature] move me"
        );
        await vi.waitFor(() => expect(badgeView.badge).toBeUndefined());
        expect(view.webview.html).toContain('data-refocus="true"');
        expect(view.webview.html).toContain("restoreFocus");
        expect(view.webview.html).toContain("Math.min(saved.cursor, initialList.length - 1)");
        expect(executeCommand).toHaveBeenCalledWith("superset.todoPreview.focus");
        expect(view.webview.postMessage).toHaveBeenCalledWith({
            type: "restoreFocus",
        });
    });

    it("restores webview focus when moveTaskPrompt is cancelled", async () => {
        const todoPath = path.join(root, "README.todo");
        await writeFile(
            todoPath,
            "# TODO\n\n## Alpha\n\n- [ ] [P1] [feature] stay here\n"
        );
        resolve();
        await shows("stay here");
        executeCommand.mockClear();
        view.webview.postMessage.mockClear();

        showQuickPick.mockResolvedValueOnce(undefined);
        await view.send({
            type: "moveTaskPrompt",
            taskIndex: 0,
            expectedPriority: "P1",
        });

        expect(executeCommand).toHaveBeenCalledWith("superset.todoPreview.focus");
        expect(executeCommand).not.toHaveBeenCalledWith(
            "markdown.api.render",
            expect.anything()
        );
        expect(view.webview.postMessage).toHaveBeenCalledWith({
            type: "restoreFocus",
        });
    });

    it("resolves relative links against the README.todo folder", async () => {
        resolve();
        await shows("ROOT");
        await view.send({ type: "openLink", href: "plans/a%20b.md#x" });
        expect(executeCommand).toHaveBeenLastCalledWith(
            "vscode.openWith",
            expect.objectContaining({ fsPath: path.join(root, "plans/a b.md") }),
            "superset.todoPreviewEditor"
        );
    });

    it("applies filters live and keeps them across refreshes", async () => {
        resolve();
        await shows("&quot;hideDone&quot;:true,&quot;foldAll&quot;:false");
        panel.setFilters({ hideDone: false });
        expect(view.webview.postMessage).toHaveBeenCalledWith({
            type: "filters",
            filters: { hideDone: false, foldAll: false, themeAlt: false, wrap: true },
        });
        expect(executeCommand).toHaveBeenCalledWith(
            "setContext",
            "superset.todoPreview.hideDone",
            false
        );
        expect(executeCommand).toHaveBeenCalledWith("markdown.preview.refresh");
        executeCommand.mockClear();
        panel.setFilters({ wrap: false });
        expect(executeCommand).not.toHaveBeenCalledWith(
            "markdown.preview.refresh"
        );
        panel.setFilters({ themeAlt: true });
        expect(executeCommand).toHaveBeenCalledWith(
            "setContext",
            "superset.todoPreview.themeAlt",
            true
        );
        expect(executeCommand).toHaveBeenCalledWith(
            "setContext",
            "superset.todoPreview.wrap",
            false
        );
        expect(executeCommand).toHaveBeenCalledWith("markdown.preview.refresh");
        view.setVisible(true);
        await shows("&quot;hideDone&quot;:false");
        await shows("&quot;themeAlt&quot;:true,&quot;wrap&quot;:false");
        expect(view.webview.html).toContain('tabindex="-1"');
        expect(view.webview.html).toContain("ArrowDown");
        expect(view.webview.html).toContain("toggleTaskDone");
        expect(view.webview.html).toContain("cb.disabled = false");
        expect(view.webview.html).toContain("expectedChecked: Boolean(checkbox.defaultChecked)");
        // Ensure the inline webview script actually parses and has no missing
        // outer-module constants like TASK_CHECKBOX_SELECTOR.
        const scriptMatch = view.webview.html.match(
            /<script nonce="[^"]+">([\s\S]*)<\/script>/
        );
        expect(scriptMatch).not.toBeNull();
        expect(() => new Function(scriptMatch![1]!)).not.toThrow();
        expect(scriptMatch![1]).toContain("const TASK_CHECKBOX_SELECTOR =");
        expect(scriptMatch![1]).toContain("task-copy-btn");
        expect(scriptMatch![1]).toContain("plan-copy-btn");
        expect(scriptMatch![1]).toContain("sec-copy-btn");
        expect(scriptMatch![1]).toContain("img-copy-btn");
        expect(scriptMatch![1]).toContain("img-copy-wrap");
        expect(scriptMatch![1]).toContain("code-copy-wrap");
        expect(scriptMatch![1]).toContain("code-copy-head");
        expect(scriptMatch![1]).toContain("code-copy-lang");
        expect(scriptMatch![1]).toContain("code-copy-btn");
        expect(scriptMatch![1]).toContain("has-plan-copy");
        expect(scriptMatch![1]).toContain("ownPlanLinkEl");
        expect(scriptMatch![1]).toContain("copyTask");
        expect(scriptMatch![1]).toContain("copyTaskResult");
        expect(scriptMatch![1]).toContain("copyPlanPath");
        expect(scriptMatch![1]).toContain("copyPlanPathResult");
        expect(scriptMatch![1]).toContain("copySection");
        expect(scriptMatch![1]).toContain("copySectionResult");
        expect(scriptMatch![1]).toContain("copyImage");
        expect(scriptMatch![1]).toContain("copyImageResult");
        expect(scriptMatch![1]).toContain("copyCode");
        expect(scriptMatch![1]).toContain("copyCodeResult");
        expect(scriptMatch![1]).toContain("data-img-src");
        expect(scriptMatch![1]).toContain("is-pressed");
        expect(scriptMatch![1]).toContain("removeTask");
        expect(scriptMatch![1]).toContain("triggerCopyTask");
        expect(scriptMatch![1]).toContain("triggerCopyPlan");
        expect(scriptMatch![1]).toContain('"c", "C"');
        expect(scriptMatch![1]).toContain("todoCheckboxTask");
        expect(scriptMatch![1]).toContain("todoPlainItem");
        expect(scriptMatch![1]).toContain("todoTaskEditInput");
        expect(scriptMatch![1]).toContain("dblclick");
        expect(scriptMatch![1]).toContain("beginEditTask");
        expect(scriptMatch![1]).toContain("editTaskText");
        expect(scriptMatch![1]).toContain("editTaskFailed");
        expect(scriptMatch![1]).toContain("e.isComposing");
        expect(scriptMatch![1]).toContain('document.createElement("textarea")');
        expect(scriptMatch![1]).toContain("resizeInput");
        expect(scriptMatch![1]).toContain("todo-find-bar");
        expect(scriptMatch![1]).toContain("todo-find-input");
        expect(scriptMatch![1]).toContain("todo-find-hit");
        expect(scriptMatch![1]).toContain("openFind");
        expect(scriptMatch![1]).toContain("closeFind");
        expect(scriptMatch![1]).toContain("isFindShortcut");
        expect(scriptMatch![1]).toContain("isHiddenByDoneFilter");
        expect(scriptMatch![1]).toContain("has-find-hit");
        expect(scriptMatch![1]).toContain('key === "/"');
        expect(scriptMatch![1]).toContain("unwrapMarksIn");
        expect(view.webview.html).toContain("cycleTaskType");
        expect(view.webview.html).toContain(".fold-tgl");
        expect(view.webview.html).toContain("focusFirstH1");
    });

    it("lets clipboard and select-all hotkeys bubble out of the find input", async () => {
        resolve();
        await shows("ROOT");
        const scriptMatch = view.webview.html.match(
            /<script nonce="[^"]+">([\s\S]*)<\/script>/
        );
        expect(scriptMatch).not.toBeNull();

        const makeEl = (tag: string) => {
            const listeners = new Map<string, Array<(e: unknown) => void>>();
            const attrs = new Map<string, string>();
            const classes = new Set<string>();
            const el = {
                tagName: tag.toUpperCase(),
                type: "",
                className: "",
                placeholder: "",
                textContent: "",
                value: "",
                hidden: false,
                disabled: false,
                tabIndex: 0,
                dataset: {} as Record<string, string>,
                offsetParent: {},
                classList: {
                    add: (...names: string[]) => names.forEach((n) => classes.add(n)),
                    remove: (...names: string[]) => names.forEach((n) => classes.delete(n)),
                    toggle: (n: string, force?: boolean) =>
                        force ? classes.add(n) : classes.delete(n),
                    contains: (n: string) => classes.has(n),
                },
                setAttribute: (k: string, v: string) => attrs.set(k, v),
                getAttribute: (k: string) => attrs.get(k) ?? null,
                append: () => {},
                appendChild: () => {},
                prepend: () => {},
                focus: vi.fn(),
                select: vi.fn(),
                scrollIntoView: vi.fn(),
                closest: (sel: string) =>
                    sel === ".todo-find-bar" && classes.has("todo-find-input")
                        ? el
                        : null,
                addEventListener: (type: string, cb: (e: unknown) => void) => {
                    const list = listeners.get(type) ?? [];
                    list.push(cb);
                    listeners.set(type, list);
                },
                dispatch(type: string, event: unknown) {
                    for (const cb of listeners.get(type) ?? []) cb(event);
                },
            };
            return el;
        };

        const created: ReturnType<typeof makeEl>[] = [];
        const docListeners = new Map<string, Array<(e: unknown) => void>>();
        const body = makeEl("body");
        body.dataset = {
            file: path.join(root, "README.todo"),
            filters: JSON.stringify({
                hideDone: true,
                foldAll: false,
                themeAlt: false,
                wrap: true,
            }),
        };
        const fakeDocument = {
            body,
            createElement: (tag: string) => {
                const el = makeEl(tag);
                created.push(el);
                return el;
            },
            getElementById: () => null,
            querySelector: () => null,
            querySelectorAll: () => [],
            addEventListener: (type: string, cb: (e: unknown) => void) => {
                const list = docListeners.get(type) ?? [];
                list.push(cb);
                docListeners.set(type, list);
            },
        };
        const fakeWindow = {
            scrollY: 0,
            scrollTo: () => {},
            addEventListener: () => {},
        };
        const fakeApi = {
            getState: () => undefined,
            setState: () => {},
            postMessage: vi.fn(),
        };

        new Function(
            "document",
            "window",
            "navigator",
            "acquireVsCodeApi",
            "NodeFilter",
            scriptMatch![1]!
        )(
            fakeDocument,
            fakeWindow,
            { platform: "MacIntel", userAgent: "Mac" },
            () => fakeApi,
            { SHOW_TEXT: 4, FILTER_ACCEPT: 1, FILTER_REJECT: 2 }
        );

        const findInput = created.find((el) => el.className === "todo-find-input");
        expect(findInput).toBeDefined();
        findInput!.classList.add("todo-find-input");

        const sendKey = (overrides: Record<string, unknown>) => {
            const event = {
                key: "",
                metaKey: false,
                ctrlKey: false,
                altKey: false,
                shiftKey: false,
                isComposing: false,
                keyCode: 0,
                target: findInput,
                preventDefault: vi.fn(),
                stopPropagation: vi.fn(),
                ...overrides,
            };
            findInput!.dispatch("keydown", event);
            if (!event.stopPropagation.mock.calls.length) {
                for (const cb of docListeners.get("keydown") ?? []) cb(event);
            }
            return event;
        };

        for (const key of ["a", "c", "v", "x", "z"]) {
            const event = sendKey({ key, metaKey: true });
            expect(event.stopPropagation).not.toHaveBeenCalled();
            expect(event.preventDefault).not.toHaveBeenCalled();
        }
        const plainNavKey = sendKey({ key: "j" });
        expect(plainNavKey.stopPropagation).not.toHaveBeenCalled();
        expect(plainNavKey.preventDefault).not.toHaveBeenCalled();

        const findShortcut = sendKey({ key: "f", metaKey: true });
        expect(findShortcut.preventDefault).toHaveBeenCalled();
        expect(findShortcut.stopPropagation).toHaveBeenCalled();
        expect(findInput!.select).toHaveBeenCalled();

        const esc = sendKey({ key: "Escape" });
        expect(esc.preventDefault).toHaveBeenCalled();
        expect(esc.stopPropagation).toHaveBeenCalled();

        const enter = sendKey({ key: "Enter" });
        expect(enter.preventDefault).toHaveBeenCalled();
        expect(enter.stopPropagation).toHaveBeenCalled();
    });

    it("keeps keyboard-focused items centered when moving up/down and clamps near top/bottom", async () => {
        resolve();
        await shows("ROOT");
        const scriptMatch = view.webview.html.match(
            /<script nonce="[^"]+">([\s\S]*)<\/script>/
        );
        expect(scriptMatch).not.toBeNull();

        type TestEl = {
            tagName: string;
            type: string;
            className: string;
            placeholder: string;
            textContent: string;
            value: string;
            hidden: boolean;
            disabled: boolean;
            tabIndex: number;
            dataset: Record<string, string>;
            offsetParent: object;
            parentElement: TestEl | null;
            previousElementSibling: TestEl | null;
            classList: {
                add: (...names: string[]) => void;
                remove: (...names: string[]) => void;
                toggle: (n: string, force?: boolean) => void;
                contains: (n: string) => boolean;
            };
            setAttribute: (k: string, v: string) => void;
            getAttribute: (k: string) => string | null;
            append: () => void;
            appendChild: () => void;
            prepend: () => void;
            focus: ReturnType<typeof vi.fn>;
            select: ReturnType<typeof vi.fn>;
            scrollIntoView: ReturnType<typeof vi.fn>;
            getBoundingClientRect: () => { top: number; height: number };
            querySelector: (sel: string) => TestEl | null;
            querySelectorAll: () => TestEl[];
            closest: (sel: string) => TestEl | null;
            addEventListener: (type: string, cb: (e: unknown) => void) => void;
        };

        const makeEl = (
            tag: string,
            docTop = 0,
            height = 40,
            overrides: Partial<TestEl> = {}
        ): TestEl => {
            const attrs = new Map<string, string>();
            const classes = new Set<string>();
            const el: TestEl = {
                tagName: tag.toUpperCase(),
                type: "",
                className: "",
                placeholder: "",
                textContent: "",
                value: "",
                hidden: false,
                disabled: false,
                tabIndex: 0,
                dataset: {},
                offsetParent: {},
                parentElement: null,
                previousElementSibling: null,
                classList: {
                    add: (...names) => names.forEach((n) => classes.add(n)),
                    remove: (...names) => names.forEach((n) => classes.delete(n)),
                    toggle: (n, force) =>
                        force ? classes.add(n) : classes.delete(n),
                    contains: (n) => classes.has(n),
                },
                setAttribute: (k, v) => attrs.set(k, v),
                getAttribute: (k) => attrs.get(k) ?? null,
                append: () => {},
                appendChild: () => {},
                prepend: () => {},
                focus: vi.fn(),
                select: vi.fn(),
                scrollIntoView: vi.fn(),
                getBoundingClientRect: () => ({
                    top: docTop - fakeWindow.scrollY,
                    height,
                }),
                querySelector: () => null,
                querySelectorAll: () => [],
                closest: () => null,
                addEventListener: () => {},
                ...overrides,
            };
            return el;
        };

        const nearTop = makeEl("li", 80, 40);
        const middle = makeEl("li", 1200, 40);
        const ownP = makeEl("p", 1500, 30);
        const nestedLoose = makeEl("li", 1500, 600, {
            querySelector: (sel: string) =>
                sel === ":scope > p:first-child" ? ownP : null,
        });
        const ownCb = makeEl("input", 1900, 20);
        const nestedTight = makeEl("li", 1900, 500, {
            querySelector: (sel: string) =>
                sel.startsWith(":scope > input") ? ownCb : null,
        });
        const nestedPlain = makeEl("li", 2100, 700, {
            querySelector: (sel: string) =>
                sel === ":scope > ul, :scope > ol, :scope > details"
                    ? makeEl("ul")
                    : null,
        });
        const nearBottom = makeEl("li", 2920, 40);
        const items = [
            nearTop,
            middle,
            nestedLoose,
            nestedTight,
            nestedPlain,
            nearBottom,
        ];
        for (let i = 1; i < items.length; i++) {
            items[i]!.previousElementSibling = items[i - 1]!;
        }

        const docListeners = new Map<string, Array<(e: unknown) => void>>();
        const body = makeEl("body");
        body.dataset = {
            file: path.join(root, "README.todo"),
            filters: JSON.stringify({
                hideDone: true,
                foldAll: false,
                themeAlt: false,
                wrap: true,
            }),
        };
        const fakeDocument = {
            body,
            documentElement: { scrollHeight: 3000 },
            createElement: (tag: string) => makeEl(tag),
            getElementById: () => null,
            querySelector: () => null,
            querySelectorAll: (sel: string) =>
                sel.includes(".sec-head") ? items : [],
            addEventListener: (type: string, cb: (e: unknown) => void) => {
                const list = docListeners.get(type) ?? [];
                list.push(cb);
                docListeners.set(type, list);
            },
        };
        const scrollTo = vi.fn((x: number, y: number) => {
            fakeWindow.scrollX = x;
            fakeWindow.scrollY = y;
        });
        const fakeWindow = {
            scrollX: 12,
            scrollY: 0,
            innerHeight: 800,
            scrollTo,
            getComputedStyle: () => ({ lineHeight: "28px" }),
            addEventListener: () => {},
        };
        const fakeApi = {
            getState: () => undefined,
            setState: () => {},
            postMessage: vi.fn(),
        };

        new Function(
            "document",
            "window",
            "navigator",
            "acquireVsCodeApi",
            "NodeFilter",
            scriptMatch![1]!
        )(
            fakeDocument,
            fakeWindow,
            { platform: "MacIntel", userAgent: "Mac" },
            () => fakeApi,
            { SHOW_TEXT: 4, FILTER_ACCEPT: 1, FILTER_REJECT: 2 }
        );

        const press = (key: string) => {
            const event = {
                key,
                metaKey: false,
                ctrlKey: false,
                altKey: false,
                shiftKey: false,
                isComposing: false,
                keyCode: 0,
                target: body,
                preventDefault: vi.fn(),
                stopPropagation: vi.fn(),
            };
            for (const cb of docListeners.get("keydown") ?? []) cb(event);
        };

        // First ArrowDown focuses nearTop (docTop=80, h=40) -> clamped to 0.
        press("ArrowDown");
        expect(scrollTo).toHaveBeenLastCalledWith(12, 0);

        // Next focuses middle (docTop=1200, h=40) -> center 1220 - 400 = 820.
        press("ArrowDown");
        expect(scrollTo).toHaveBeenLastCalledWith(12, 820);

        // Next focuses nestedLoose (height 600) -> centers own <p> (1500, h=30) => 1115.
        press("j");
        expect(scrollTo).toHaveBeenLastCalledWith(12, 1115);

        // Next focuses nestedTight (height 500) -> centers own checkbox (1900, h=20) => 1510.
        press("j");
        expect(scrollTo).toHaveBeenLastCalledWith(12, 1510);

        // Next focuses nestedPlain (height 700, no <p>/checkbox) -> uses lineHeight (28) => 1714.
        press("j");
        expect(scrollTo).toHaveBeenLastCalledWith(12, 1714);

        // Next focuses nearBottom (docTop=2920, h=40) -> clamped to 3000 - 800 = 2200.
        press("ArrowDown");
        expect(scrollTo).toHaveBeenLastCalledWith(12, 2200);

        // Moving up back to middle re-centers it at 820.
        press("ArrowUp");
        press("ArrowUp");
        press("ArrowUp");
        press("k");
        expect(scrollTo).toHaveBeenLastCalledWith(12, 820);

        // Moving up to nearTop clamps back to 0.
        press("ArrowUp");
        expect(scrollTo).toHaveBeenLastCalledWith(12, 0);
    });

    it("updates focused element on click without resetting back to H1 on toggle/content/filter/copy clicks", async () => {
        resolve();
        await shows("ROOT");
        const scriptMatch = view.webview.html.match(
            /<script nonce="[^"]+">([\s\S]*)<\/script>/
        );
        expect(scriptMatch).not.toBeNull();

        type ClickEl = {
            tagName: string;
            type: string;
            className: string;
            placeholder: string;
            textContent: string;
            value: string;
            hidden: boolean;
            disabled: boolean;
            tabIndex: number;
            dataset: Record<string, string>;
            offsetParent: object;
            classList: {
                add: (...names: string[]) => void;
                remove: (...names: string[]) => void;
                toggle: (n: string, force?: boolean) => void;
                contains: (n: string) => boolean;
            };
            setAttribute: (k: string, v: string) => void;
            getAttribute: (k: string) => string | null;
            append: () => void;
            appendChild: () => void;
            prepend: () => void;
            focus: ReturnType<typeof vi.fn>;
            select: ReturnType<typeof vi.fn>;
            scrollIntoView: ReturnType<typeof vi.fn>;
            querySelector: (sel: string) => ClickEl | null;
            querySelectorAll: () => ClickEl[];
            closest: (sel: string) => ClickEl | null;
            addEventListener: () => void;
        };

        const makeEl = (
            tag: string,
            overrides: Partial<ClickEl> = {}
        ): ClickEl => {
            const attrs = new Map<string, string>();
            const classes = new Set<string>();
            return {
                tagName: tag.toUpperCase(),
                type: "",
                className: "",
                placeholder: "",
                textContent: "",
                value: "",
                hidden: false,
                disabled: false,
                tabIndex: 0,
                dataset: {},
                offsetParent: {},
                classList: {
                    add: (...names) => names.forEach((n) => classes.add(n)),
                    remove: (...names) => names.forEach((n) => classes.delete(n)),
                    toggle: (n, force) =>
                        force ? classes.add(n) : classes.delete(n),
                    contains: (n) => classes.has(n),
                },
                setAttribute: (k, v) => attrs.set(k, v),
                getAttribute: (k) => attrs.get(k) ?? null,
                append: () => {},
                appendChild: () => {},
                prepend: () => {},
                focus: vi.fn(),
                select: vi.fn(),
                scrollIntoView: vi.fn(),
                querySelector: () => null,
                querySelectorAll: () => [],
                closest: () => null,
                addEventListener: () => {},
                ...overrides,
            };
        };

        const h1Head = makeEl("label");
        const secBHead = makeEl("label");
        const liItem = makeEl("li");
        const secB = makeEl("section", {
            querySelector: (sel) => (sel === ":scope > .sec-head" ? secBHead : null),
        });
        const secBToggle = makeEl("input", {
            closest: (sel) => {
                if (sel === ".todo-preview .sec-tgl") return secBToggle;
                if (sel === ".todo-preview .sec" || sel === ".sec") return secB;
                return null;
            },
        });
        const secBHeading = makeEl("h2", {
            closest: (sel) => (sel.includes(".sec-head") ? secBHead : null),
        });
        const secBParagraph = makeEl("p", {
            closest: (sel) => (sel === ".todo-preview .sec" ? secB : null),
        });
        const secBCodeCopyBtn = makeEl("button", {
            dataset: { codeIndex: "0" },
            closest: (sel) => {
                if (sel === ".code-copy-btn") return secBCodeCopyBtn;
                if (sel === ".todo-preview .sec") return secB;
                return null;
            },
        });
        const liImgCopyBtn = makeEl("button", {
            dataset: { imgIndex: "0" },
            closest: (sel) => {
                if (sel === ".img-copy-btn") return liImgCopyBtn;
                if (sel.includes(".todo-preview li")) return liItem;
                return null;
            },
        });
        const liContent = makeEl("span", {
            closest: (sel) => (sel.includes(".todo-preview li") ? liItem : null),
        });
        const filterBtn = makeEl("label", {
            closest: (sel) => (sel.includes(".filter-bar") ? filterBtn : null),
        });
        const marginEl = makeEl("div");

        const navList = [h1Head, secBHead, liItem];
        const docListeners = new Map<string, Array<(e: unknown) => void>>();
        const body = makeEl("body");
        body.dataset = {
            file: path.join(root, "README.todo"),
            filters: JSON.stringify({
                hideDone: true,
                foldAll: false,
                themeAlt: false,
                wrap: true,
            }),
        };
        const fakeDocument = {
            body,
            createElement: (tag: string) => makeEl(tag),
            getElementById: () => null,
            querySelector: (sel: string) =>
                sel.includes(".sec-head") ? h1Head : null,
            querySelectorAll: (sel: string) =>
                sel.includes(".sec-head") && sel.includes(".todo-preview li")
                    ? navList
                    : [],
            addEventListener: (type: string, cb: (e: unknown) => void) => {
                const list = docListeners.get(type) ?? [];
                list.push(cb);
                docListeners.set(type, list);
            },
        };
        const scrollTo = vi.fn();
        const fakeWindow = {
            scrollX: 0,
            scrollY: 200,
            innerHeight: 800,
            scrollTo,
            addEventListener: () => {},
        };
        const fakeApi = {
            getState: () => undefined,
            setState: () => {},
            postMessage: vi.fn(),
        };

        new Function(
            "document",
            "window",
            "navigator",
            "acquireVsCodeApi",
            "NodeFilter",
            scriptMatch![1]!
        )(
            fakeDocument,
            fakeWindow,
            { platform: "MacIntel", userAgent: "Mac" },
            () => fakeApi,
            { SHOW_TEXT: 4, FILTER_ACCEPT: 1, FILTER_REJECT: 2 }
        );

        const click = (target: ClickEl) => {
            const event = {
                target,
                preventDefault: vi.fn(),
                stopPropagation: vi.fn(),
            };
            for (const cb of docListeners.get("click") ?? []) cb(event);
        };
        const focused = () => navList.find((el) => el.classList.contains("kb-focus"));

        expect(focused()).toBe(h1Head);

        // Clicking a section heading + the browser's synthetic click on sibling .sec-tgl keeps focus on secBHead.
        click(secBHeading);
        click(secBToggle);
        expect(focused()).toBe(secBHead);
        expect(scrollTo).not.toHaveBeenCalled();

        // Clicking a list item focuses that list item.
        click(liContent);
        expect(focused()).toBe(liItem);

        // Clicking a paragraph inside section B focuses section B's heading instead of resetting to H1.
        click(secBParagraph);
        expect(focused()).toBe(secBHead);

        // Clicking an image copy button inside a list item focuses that list item.
        click(liImgCopyBtn);
        expect(focused()).toBe(liItem);

        // Clicking a code copy button inside section B focuses section B's heading.
        click(secBCodeCopyBtn);
        expect(focused()).toBe(secBHead);

        // Clicking filter bar keeps current focus untouched.
        click(filterBtn);
        expect(focused()).toBe(secBHead);

        // Clicking empty margin outside .todo-preview keeps current focus untouched and does not scroll.
        click(marginEl);
        expect(focused()).toBe(secBHead);
        expect(scrollTo).not.toHaveBeenCalled();
    });

    it("copies plain list items, details blocks, and frontmatter with nested elements on c hotkey", async () => {
        resolve();
        await shows("ROOT");
        const scriptMatch = view.webview.html.match(
            /<script nonce="[^"]+">([\s\S]*)<\/script>/
        );
        expect(scriptMatch).not.toBeNull();

        type CopyNode = {
            nodeType: number;
            nodeValue?: string;
            tagName: string;
            type: string;
            className: string;
            placeholder: string;
            textContent: string;
            value: string;
            hidden: boolean;
            disabled: boolean;
            tabIndex: number;
            dataset: Record<string, string>;
            offsetParent: object;
            parentElement: CopyNode | null;
            childNodes: CopyNode[];
            children: CopyNode[];
            classList: {
                add: (...names: string[]) => void;
                remove: (...names: string[]) => void;
                toggle: (n: string, force?: boolean) => void;
                contains: (n: string) => boolean;
            };
            matches: (sel: string) => boolean;
            setAttribute: (k: string, v: string) => void;
            getAttribute: (k: string) => string | null;
            append: () => void;
            appendChild: () => void;
            prepend: () => void;
            focus: ReturnType<typeof vi.fn>;
            select: ReturnType<typeof vi.fn>;
            scrollIntoView: ReturnType<typeof vi.fn>;
            querySelector: (sel: string) => CopyNode | null;
            querySelectorAll: (sel: string) => CopyNode[];
            closest: (sel: string) => CopyNode | null;
            addEventListener: () => void;
        };

        const textNode = (text: string): CopyNode =>
            makeNode("#text", { nodeType: 3, nodeValue: text, textContent: text });

        const makeNode = (
            tag: string,
            overrides: Partial<CopyNode> = {}
        ): CopyNode => {
            const attrs = new Map<string, string>();
            const classes = new Set<string>();
            const children = overrides.children ?? [];
            const childNodes = overrides.childNodes ?? children;
            const node: CopyNode = {
                nodeType: 1,
                tagName: tag.toUpperCase(),
                type: "",
                className: "",
                placeholder: "",
                textContent: "",
                value: "",
                hidden: false,
                disabled: false,
                tabIndex: 0,
                dataset: {},
                offsetParent: {},
                parentElement: null,
                classList: {
                    add: (...names) => names.forEach((n) => classes.add(n)),
                    remove: (...names) => names.forEach((n) => classes.delete(n)),
                    toggle: (n, force) =>
                        force ? classes.add(n) : classes.delete(n),
                    contains: (n) => classes.has(n),
                },
                matches: (sel) =>
                    sel
                        .split(",")
                        .map((s) => s.trim())
                        .some((s) => s.startsWith(".") && classes.has(s.slice(1))),
                setAttribute: (k, v) => attrs.set(k, v),
                getAttribute: (k) => attrs.get(k) ?? null,
                append: () => {},
                appendChild: () => {},
                prepend: () => {},
                focus: vi.fn(),
                select: vi.fn(),
                scrollIntoView: vi.fn(),
                querySelector: () => null,
                querySelectorAll: () => [],
                closest: () => null,
                addEventListener: () => {},
                ...overrides,
                children,
                childNodes,
            };
            return node;
        };

        const foldChrome = makeNode("span");
        foldChrome.classList.add("fold-ctl");
        const childLi1 = makeNode("li", { childNodes: [textNode("Child 1")] });
        const childLi2 = makeNode("li", { childNodes: [textNode("Child 2")] });
        const nestedUl = makeNode("ul", { children: [childLi1, childLi2] });
        const parentLi = makeNode("li", {
            childNodes: [textNode("Parent "), foldChrome, nestedUl],
            children: [foldChrome, nestedUl],
        });
        parentLi.closest = (sel) => (sel.includes(".todo-preview li") ? parentLi : null);

        const summary = makeNode("summary", { childNodes: [textNode("Details Title")] });
        const detailsBodyP = makeNode("p", { childNodes: [textNode("Inside body")] });
        const nestedPre = makeNode("pre", {
            textContent: "const x = 1;\n",
            getAttribute: (k) => (k === "data-lang" ? "ts" : null),
        });
        const details = makeNode("details", {
            children: [summary, detailsBodyP, nestedPre],
        });
        summary.parentElement = details;
        summary.closest = (sel) => (sel.includes("summary") ? summary : null);

        const th1 = makeNode("th", { childNodes: [textNode("title")] });
        const td1 = makeNode("td", { childNodes: [textNode("My Doc")] });
        const tr1 = makeNode("tr", {
            querySelector: (sel) => (sel === "th" ? th1 : sel === "td" ? td1 : null),
        });
        const th2 = makeNode("th", { childNodes: [textNode("status")] });
        const td2 = makeNode("td", { childNodes: [textNode("draft")] });
        const tr2 = makeNode("tr", {
            querySelector: (sel) => (sel === "th" ? th2 : sel === "td" ? td2 : null),
        });
        const fmSec = makeNode("section", {
            querySelectorAll: (sel) =>
                sel === ".frontmatter-table tr" ? [tr1, tr2] : [],
        });
        const fmHead = makeNode("label", {
            closest: (sel) => {
                if (sel === ".sec--frontmatter") return fmSec;
                if (sel.includes(".sec-head")) return fmHead;
                return null;
            },
        });
        fmHead.classList.add("sec-head");

        const navList = [fmHead, parentLi, summary];
        const docListeners = new Map<string, Array<(e: unknown) => void>>();
        const body = makeNode("body");
        body.dataset = {
            file: path.join(root, "README.todo"),
            filters: JSON.stringify({
                hideDone: true,
                foldAll: false,
                themeAlt: false,
                wrap: true,
            }),
        };
        const fakeDocument = {
            body,
            createElement: (tag: string) => makeNode(tag),
            getElementById: () => null,
            querySelector: () => null,
            querySelectorAll: (sel: string) =>
                sel.includes(".sec-head") && sel.includes(".todo-preview li")
                    ? navList
                    : [],
            addEventListener: (type: string, cb: (e: unknown) => void) => {
                const list = docListeners.get(type) ?? [];
                list.push(cb);
                docListeners.set(type, list);
            },
        };
        const fakeApi = {
            getState: () => undefined,
            setState: () => {},
            postMessage: vi.fn(),
        };

        new Function(
            "document",
            "window",
            "navigator",
            "acquireVsCodeApi",
            "NodeFilter",
            scriptMatch![1]!
        )(
            fakeDocument,
            { scrollX: 0, scrollY: 0, innerHeight: 800, scrollTo: vi.fn(), addEventListener: () => {} },
            { platform: "MacIntel", userAgent: "Mac" },
            () => fakeApi,
            { SHOW_TEXT: 4, FILTER_ACCEPT: 1, FILTER_REJECT: 2 }
        );

        const click = (target: CopyNode) => {
            for (const cb of docListeners.get("click") ?? []) {
                cb({ target, preventDefault: vi.fn(), stopPropagation: vi.fn() });
            }
        };
        const press = (key: string) => {
            const event = {
                key,
                metaKey: false,
                ctrlKey: false,
                altKey: false,
                shiftKey: false,
                isComposing: false,
                keyCode: 0,
                target: body,
                preventDefault: vi.fn(),
                stopPropagation: vi.fn(),
            };
            for (const cb of docListeners.get("keydown") ?? []) cb(event);
            return event;
        };

        // No element focused yet -> pressing c does nothing and does not steal focus.
        press("c");
        expect(fakeApi.postMessage).not.toHaveBeenCalled();

        // Plain list item with nested ul copies item + nested items without .fold-ctl chrome.
        click(parentLi);
        press("c");
        expect(fakeApi.postMessage).toHaveBeenLastCalledWith({
            type: "copyText",
            text: "Parent\n  - Child 1\n  - Child 2",
        });

        // Details summary copies the whole details block including nested paragraph and code block.
        click(summary);
        press("C");
        expect(fakeApi.postMessage).toHaveBeenLastCalledWith({
            type: "copyText",
            text: "Details Title\n  Inside body\n  ```ts\n  const x = 1;\n  ```",
        });

        // Frontmatter heading copies key-value rows.
        click(fmHead);
        press("c");
        expect(fakeApi.postMessage).toHaveBeenLastCalledWith({
            type: "copyText",
            text: "title: My Doc\nstatus: draft",
        });

        // Host controller writes copyText payloads to clipboard.
        clipboardWriteText.mockClear();
        await view.send({ type: "copyText", text: "Parent\n  - Child 1" });
        expect(clipboardWriteText).toHaveBeenCalledWith("Parent\n  - Child 1");
    });

    it("opens the find bar when openFind is invoked while visible or hidden", async () => {
        resolve();
        await shows("ROOT");
        view.webview.postMessage.mockClear();

        await panel.openFind();
        expect(view.webview.postMessage).toHaveBeenCalledWith({
            type: "openFind",
        });

        view.setVisible(false);
        view.webview.postMessage.mockClear();
        executeCommand.mockClear();
        await panel.openFind();
        expect(executeCommand).toHaveBeenCalledWith(
            "superset.todoPreview.focus"
        );
    });

    it("toggles between focusing the view and closing the side bar", async () => {
        await panel.toggle();
        expect(executeCommand).toHaveBeenLastCalledWith(
            "superset.todoPreview.focus"
        );
        resolve();
        await shows("ROOT");
        await panel.toggle();
        expect(executeCommand).toHaveBeenLastCalledWith(
            "workbench.action.closeAuxiliaryBar"
        );
        view.setVisible(false);
        await panel.toggle();
        expect(executeCommand).toHaveBeenLastCalledWith(
            "superset.todoPreview.focus"
        );
    });

    it("keeps its watcher while hidden to sync the badge and disposes on panel dispose", async () => {
        const todoPath = path.join(root, "README.todo");
        panel.start();
        expect(createFileSystemWatcher).toHaveBeenCalledTimes(1);
        await vi.waitFor(() => expect(badgeView.badge).toBeUndefined());

        await writeFile(todoPath, "# TODO\n- [ ] [P0] urgent\n");
        executeCommand.mockClear();
        onWatcherChange?.(fileUri(todoPath));
        await vi.waitFor(() =>
            expect(badgeView.badge).toEqual({
                value: 1,
                tooltip: "1 unfinished P0–P2 task",
            })
        );
        expect(executeCommand).not.toHaveBeenCalledWith(
            "markdown.api.render",
            expect.anything()
        );

        panel.dispose();
        expect(watcherDispose).toHaveBeenCalledTimes(1);
    });
});

describe("TODO Preview manifest", () => {
    const { contributes } = JSON.parse(readFileSync("package.json", "utf8"));

    it("adds a Secondary Side Bar button backed by a webview view", () => {
        expect(contributes.viewsContainers.secondarySidebar).toContainEqual({
            id: "todoPreview",
            title: "Markdown Preview",
            icon: "pkg/resources/todo-preview.svg",
        });
        expect(contributes.views.todoPreview).toEqual([
            {
                type: "webview",
                id: "superset.todoPreview",
                name: "Markdown Preview",
                contextualTitle: "Markdown Preview",
            },
            {
                id: "superset.todoPreviewBadge",
                name: "Markdown Preview Badge",
                when: "false",
            },
        ]);
    });

    it("puts filter, fold, and prev/next navigation toggles in the view title", () => {
        const items = contributes.menus["view/title"].filter(
            (m: { when: string }) =>
                m.when.startsWith("view == superset.todoPreview ")
        );
        expect(items.map((m: { command: string }) => m.command)).toEqual([
            "superset.todoPreviewShowAll",
            "superset.todoPreviewHideDone",
            "superset.todoPreviewFoldAll",
            "superset.todoPreviewUnfoldAll",
            "superset.todoPreviewThemeAlt",
            "superset.todoPreviewThemeDefault",
            "superset.todoPreviewNoWrap",
            "superset.todoPreviewWrap",
            "superset.todoPreviewPrev",
            "superset.todoPreviewNext",
        ]);
    });

    it("puts filter, fold, theme, wrap, archive, and find actions in the README.todo custom editor title", () => {
        const items = contributes.menus["editor/title"].filter(
            (m: { when: string }) =>
                m.when.includes("activeCustomEditorId == superset.todoPreviewEditor") &&
                m.command.startsWith("superset.todoPreview")
        );
        expect(items.map((m: { command: string }) => m.command)).toEqual([
            "superset.todoPreviewShowAll",
            "superset.todoPreviewHideDone",
            "superset.todoPreviewFoldAll",
            "superset.todoPreviewUnfoldAll",
            "superset.todoPreviewThemeAlt",
            "superset.todoPreviewThemeDefault",
            "superset.todoPreviewNoWrap",
            "superset.todoPreviewWrap",
            "superset.todoPreviewArchiveDone",
            "superset.todoPreviewFind",
        ]);
    });

    it("adds Edit Task to the TODO Preview webview context menu", () => {
        expect(contributes.menus["webview/context"]).toContainEqual({
            command: "superset.todoPreviewEditTask",
            when: "(webviewId == superset.todoPreview || activeCustomEditorId == superset.todoPreviewEditor) && webviewSection == todoCheckboxTask",
            group: "1_edit@1",
        });
        expect(contributes.menus.commandPalette).toContainEqual({
            command: "superset.todoPreviewEditTask",
            when: "false",
        });
    });

    it("binds Cmd+F / Ctrl+F to find inside the TODO Preview panel and custom editor", () => {
        expect(contributes.commands).toContainEqual({
            command: "superset.todoPreviewFind",
            title: "Superset: Find in Markdown Preview",
            shortTitle: "Find",
            icon: "$(search)",
        });
        expect(contributes.keybindings).toContainEqual({
            command: "superset.todoPreviewFind",
            key: "ctrl+f",
            mac: "cmd+f",
            when: "focusedView == superset.todoPreview || activeCustomEditorId == superset.todoPreviewEditor",
        });
    });

    it("gives Ctrl+Shift+T to the panel only", () => {
        expect(
            contributes.keybindings.filter(
                (k: { key: string; mac?: string }) =>
                    (k.mac ?? k.key) === "ctrl+shift+t"
            )
        ).toEqual([
            {
                command: "superset.todoPreviewToggle",
                key: "ctrl+shift+alt+t",
                mac: "ctrl+shift+t",
            },
        ]);
    });

    it("binds Alt+Left and Alt+Right to previous/next README.todo when multiple exist", () => {
        expect(contributes.keybindings).toContainEqual({
            command: "superset.todoPreviewPrev",
            key: "alt+left",
            mac: "alt+left",
            when: "focusedView == superset.todoPreview && superset.todoPreview.hasMultiple",
        });
        expect(contributes.keybindings).toContainEqual({
            command: "superset.todoPreviewNext",
            key: "alt+right",
            mac: "alt+right",
            when: "focusedView == superset.todoPreview && superset.todoPreview.hasMultiple",
        });
    });

    it("handles Alt+ArrowLeft / Alt+ArrowRight navigation inside the webview only for README.todo", () => {
        const source = readFileSync(
            path.join(process.cwd(), "src/todoPreview/panelHtml.ts"),
            "utf8"
        );
        expect(source).toContain('if (!/(?:^|[\\\\/])README\\.todo$/.test(bodyFile)) return;');
        expect(source).toContain('type: "navigateTodoFile"');
        expect(source).toContain('delta: key === "ArrowLeft" ? -1 : 1');
    });
});

describe("TodoPreviewPanel file navigation", () => {
    let root: string;
    let view: ReturnType<typeof fakeView>;
    let panel: InstanceType<typeof TodoPreviewPanel>;

    beforeEach(async () => {
        vi.clearAllMocks();
        textDocuments.length = 0;
        root = await mkdtemp(path.join(tmpdir(), "todo-panel-nav-"));
        await mkdir(path.join(root, "a"));
        await mkdir(path.join(root, "b"));
        await writeFile(path.join(root, "README.todo"), "ROOT");
        await writeFile(path.join(root, "a", "README.todo"), "ALPHA");
        await writeFile(path.join(root, "b", "README.todo"), "BETA");
        view = fakeView();
        panel = new TodoPreviewPanel({
            workspaceFolder: root,
            extensionUri: fileUri("/ext"),
            log: () => {},
        } as never);
    });

    afterEach(async () => {
        panel.dispose();
        await rm(root, { recursive: true, force: true });
    });

    it("sets hasMultiple context to true when multiple README.todo files exist and wraps on next/prev", async () => {
        panel.resolveWebviewView(view as never);
        await vi.waitFor(() => expect(view.description).toBe("README.todo"));
        expect(executeCommand).toHaveBeenCalledWith(
            "setContext",
            "superset.todoPreview.hasMultiple",
            true
        );

        await panel.navigateFile(1);
        expect(view.description).toBe(path.join("a", "README.todo"));
        const expectedDisplayPath = `${path.basename(root)}/${path.join("a", "README.todo")}`;
        expect(view.webview.html).toContain(
            `<div class="todo-file-path" title="${expectedDisplayPath}">${expectedDisplayPath}</div>`
        );

        await panel.navigateFile(1);
        expect(view.description).toBe(path.join("b", "README.todo"));

        await panel.navigateFile(1);
        expect(view.description).toBe("README.todo");

        await panel.navigateFile(-1);
        expect(view.description).toBe(path.join("b", "README.todo"));
    });

    it("navigates on navigateTodoFile webview message", async () => {
        panel.resolveWebviewView(view as never);
        await vi.waitFor(() => expect(view.description).toBe("README.todo"));

        await view.send({ type: "navigateTodoFile", delta: 1 });
        expect(view.description).toBe(path.join("a", "README.todo"));

        await view.send({ type: "navigateTodoFile", delta: -1 });
        expect(view.description).toBe("README.todo");
    });

    it("sets hasMultiple context to false and ignores navigateFile when only one README.todo exists", async () => {
        await rm(path.join(root, "a"), { recursive: true, force: true });
        await rm(path.join(root, "b"), { recursive: true, force: true });

        panel.resolveWebviewView(view as never);
        await vi.waitFor(() => expect(view.description).toBe("README.todo"));
        expect(executeCommand).toHaveBeenCalledWith(
            "setContext",
            "superset.todoPreview.hasMultiple",
            false
        );

        await panel.navigateFile(1);
        expect(view.description).toBe("README.todo");
    });
});
