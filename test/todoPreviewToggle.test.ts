import { beforeEach, describe, expect, it, vi } from "vitest";

class TabInputCustom {
    constructor(public uri: { path: string }, public viewType: string) {}
}

const state: { activeTab: unknown; activeTextEditor: unknown } = {
    activeTab: undefined,
    activeTextEditor: undefined,
};
const executeCommand = vi.fn(async () => undefined);
const close = vi.fn(async () => true);

vi.mock("vscode", () => ({
    TabInputCustom,
    Uri: class {},
    ViewColumn: { Active: -1 },
    commands: { executeCommand },
    window: {
        get activeTextEditor() {
            return state.activeTextEditor;
        },
        tabGroups: {
            get activeTabGroup() {
                return { activeTab: state.activeTab };
            },
            close,
        },
    },
}));

const { toggleTodoPreview, TODO_PREVIEW_EDITOR_VIEW_TYPE } = await import(
    "../src/todoPreview/toggle"
);

const todoUri = { path: "/repo/README.todo" };

describe("toggleTodoPreview", () => {
    beforeEach(() => {
        executeCommand.mockClear();
        close.mockClear();
        state.activeTab = undefined;
        state.activeTextEditor = undefined;
    });

    it("opens the TODO Preview custom editor from the README.todo source editor", async () => {
        state.activeTextEditor = { document: { uri: todoUri }, viewColumn: 2 };
        await toggleTodoPreview();
        expect(executeCommand).toHaveBeenCalledWith(
            "vscode.openWith",
            todoUri,
            TODO_PREVIEW_EDITOR_VIEW_TYPE,
            2
        );
        expect(close).not.toHaveBeenCalled();
    });

    it("returns to the source and closes the preview tab", async () => {
        const tab = {
            input: new TabInputCustom(todoUri, TODO_PREVIEW_EDITOR_VIEW_TYPE),
            group: { viewColumn: 1 },
        };
        state.activeTab = tab;
        await toggleTodoPreview();
        expect(executeCommand).toHaveBeenCalledWith(
            "vscode.openWith",
            todoUri,
            "default",
            1
        );
        expect(close).toHaveBeenCalledWith(tab);
    });

    it("opens the Custom Editor preview from a .md, .markdown, or .todo source editor", async () => {
        for (const filePath of [
            "/repo/README.md",
            "/repo/notes.markdown",
            "/repo/tasks.todo",
        ]) {
            executeCommand.mockClear();
            const uri = { path: filePath };
            state.activeTextEditor = { document: { uri }, viewColumn: 1 };
            await toggleTodoPreview();
            expect(executeCommand).toHaveBeenCalledWith(
                "vscode.openWith",
                uri,
                TODO_PREVIEW_EDITOR_VIEW_TYPE,
                1
            );
        }
    });

    it("ignores non-markdown/non-todo files", async () => {
        state.activeTextEditor = {
            document: { uri: { path: "/repo/index.ts" } },
            viewColumn: 1,
        };
        await toggleTodoPreview();
        expect(executeCommand).not.toHaveBeenCalled();
    });
});

describe("README.todo preview manifest", async () => {
    const { readFileSync } = await import("node:fs");
    const manifest = JSON.parse(readFileSync("package.json", "utf8"));

    it("leaves README.todo opening as source by default", () => {
        expect(
            manifest.contributes.configurationDefaults[
                "workbench.editorAssociations"
            ]["README.todo"]
        ).toBeUndefined();
    });

    it("registers superset.todoPreviewEditor as an optional custom editor for MD and TODO files", () => {
        expect(manifest.contributes.customEditors).toContainEqual({
            viewType: "superset.todoPreviewEditor",
            displayName: "Superset Markdown Preview",
            selector: [
                { filenamePattern: "README.todo" },
                { filenamePattern: "*.todo" },
                { filenamePattern: "*.md" },
                { filenamePattern: "*.markdown" },
            ],
            priority: "option",
        });
    });

    it("binds the left-hand Cmd+Shift+V toggle for README.todo, *.todo, *.md, *.markdown and the custom editor", () => {
        expect(manifest.contributes.keybindings).toContainEqual({
            command: "superset.todoTogglePreview",
            key: "shift+ctrl+v",
            mac: "shift+cmd+v",
            when: "resourceFilename == README.todo || resourceExtname == .todo || resourceExtname == .md || resourceExtname == .markdown || activeCustomEditorId == superset.todoPreviewEditor",
        });
    });
});
