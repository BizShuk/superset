import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import * as path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const executeCommand = vi.fn(async (id: string, arg: unknown) =>
    id === "markdown.api.render" ? `<main>${arg}</main>` : undefined
);
const showQuickPick = vi.fn();
const watcherDispose = vi.fn();
const createFileSystemWatcher = vi.fn(() => ({
    onDidChange: () => ({ dispose() {} }),
    onDidCreate: () => ({ dispose() {} }),
    onDidDelete: () => ({ dispose() {} }),
    dispose: watcherDispose,
}));
const textDocuments: unknown[] = [];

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
    RelativePattern: class {},
    commands: { executeCommand },
    window: { showQuickPick, showErrorMessage: vi.fn() },
    workspace: {
        textDocuments,
        createFileSystemWatcher,
        onDidChangeTextDocument: () => ({ dispose() {} }),
        getConfiguration: () => ({ get: (_k: string, d: unknown) => d }),
    },
}));

const { TodoPreviewPanel } = await import("../src/todoPreview/panel");

function fakeView() {
    let onMessage: (m: unknown) => Promise<void> = async () => {};
    let onVisibility = () => {};
    return {
        visible: true,
        description: undefined as string | undefined,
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
    let panel: InstanceType<typeof TodoPreviewPanel>;

    beforeEach(async () => {
        vi.clearAllMocks();
        textDocuments.length = 0;
        root = await mkdtemp(path.join(tmpdir(), "todo-panel-"));
        await mkdir(path.join(root, "a"));
        await writeFile(path.join(root, "README.todo"), "ROOT");
        await writeFile(path.join(root, "a", "README.todo"), "CHILD");
        view = fakeView();
        panel = new TodoPreviewPanel({
            workspaceFolder: root,
            extensionUri: fileUri("/ext"),
            log: () => {},
        } as never);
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
        expect(view.description).toBe("README.todo");
    });

    it("prefers the unsaved text of an open document", async () => {
        textDocuments.push({
            uri: fileUri(path.join(root, "README.todo")),
            getText: () => "DIRTY",
        });
        resolve();
        await shows("<main>DIRTY</main>");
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
        await shows("No README.todo in this workspace");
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

    it("resolves relative links against the README.todo folder", async () => {
        resolve();
        await shows("ROOT");
        await view.send({ type: "openLink", href: "plans/a%20b.md#x" });
        expect(executeCommand).toHaveBeenLastCalledWith(
            "markdown.showPreview",
            expect.objectContaining({ fsPath: path.join(root, "plans/a b.md") })
        );
    });

    it("applies filters live and keeps them across refreshes", async () => {
        resolve();
        await shows("&quot;hideDone&quot;:true,&quot;foldAll&quot;:false");
        panel.setFilters({ hideDone: false });
        expect(view.webview.postMessage).toHaveBeenCalledWith({
            type: "filters",
            filters: { hideDone: false, foldAll: false },
        });
        expect(executeCommand).toHaveBeenCalledWith(
            "setContext",
            "superset.todoPreview.hideDone",
            false
        );
        view.setVisible(true);
        await shows("&quot;hideDone&quot;:false");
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

    it("drops its watcher while hidden", async () => {
        resolve();
        expect(createFileSystemWatcher).toHaveBeenCalledTimes(1);
        view.setVisible(false);
        expect(watcherDispose).toHaveBeenCalledTimes(1);
    });
});

describe("TODO Preview manifest", () => {
    const { contributes } = JSON.parse(readFileSync("package.json", "utf8"));

    it("adds a Secondary Side Bar button backed by a webview view", () => {
        expect(contributes.viewsContainers.secondarySidebar).toContainEqual({
            id: "todoPreview",
            title: "TODO Preview",
            icon: "pkg/resources/todo-preview.svg",
        });
        expect(contributes.views.todoPreview).toEqual([
            {
                type: "webview",
                id: "superset.todoPreview",
                name: "README.todo",
                contextualTitle: "TODO Preview",
            },
        ]);
    });

    it("puts filter and fold toggles in the view title", () => {
        const items = contributes.menus["view/title"].filter(
            (m: { when: string }) =>
                m.when.startsWith("view == superset.todoPreview ")
        );
        expect(items.map((m: { command: string }) => m.command)).toEqual([
            "superset.todoPreviewShowAll",
            "superset.todoPreviewHideDone",
            "superset.todoPreviewFoldAll",
            "superset.todoPreviewUnfoldAll",
        ]);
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
});
