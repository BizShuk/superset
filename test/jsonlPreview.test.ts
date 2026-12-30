import { readFileSync } from "node:fs";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { assertPluginContract } from "./pluginContract.shared";

vi.mock("vscode", () => {
    class TabInputText {
        public constructor(public readonly uri: unknown) {}
    }
    class TabInputCustom {
        public constructor(
            public readonly uri: unknown,
            public readonly viewType: string
        ) {}
    }
    return {
        TabInputText,
        TabInputCustom,
        Uri: { joinPath: () => ({ toString: () => "file:///resource" }) },
        workspace: {
            onDidChangeTextDocument: () => ({ dispose: () => undefined }),
            onDidChangeConfiguration: () => ({ dispose: () => undefined }),
        },
        window: { tabGroups: { activeTabGroup: { activeTab: undefined } } },
        commands: { executeCommand: vi.fn(async () => undefined) },
    };
});

const vscode = await import("vscode");
const { JSONL_PREVIEW_PLUGIN_ID, jsonlPreviewPlugin, toggleJsonlPreview } =
    await import("../src/jsonlPreview/plugin");
const { JsonlPreviewProvider } = await import("../src/jsonlPreview/editorProvider");
const { MAX_STRING_LENGTH, prettifyJson, renderRecords } = await import(
    "../src/jsonlPreview/render"
);

const VIEW_TYPE = "superset.jsonlPreview";

function textOf(html: string): string {
    return html
        .replace(/<[^>]+>/g, "")
        .replace(/&quot;/g, '"')
        .replace(/&lt;/g, "<")
        .replace(/&gt;/g, ">")
        .replace(/&#39;/g, "'")
        .replace(/&amp;/g, "&");
}

function linesOf(text: string) {
    const lines = text.split("\n");
    return {
        lineCount: lines.length,
        lineAt: (line: number) => ({ text: lines[line] }),
    };
}

describe("prettifyJson", () => {
    it("indents like JSON.stringify", () => {
        const value = {
            a: [1, -2.5, { b: null }],
            "k:,{}": 'x "q" \\ {[,:]}\n',
            empty: {},
            none: [],
            ok: true,
        };
        expect(textOf(prettifyJson(JSON.stringify(value), 2))).toBe(
            JSON.stringify(value, null, 2)
        );
        expect(textOf(prettifyJson(" 42 ", 2))).toBe("42");
    });

    it("keeps numbers and duplicate keys as written", () => {
        expect(
            textOf(prettifyJson('{"id":12345678901234567890,"n":1.0,"n":1e3}', 2))
        ).toBe('{\n  "id": 12345678901234567890,\n  "n": 1.0,\n  "n": 1e3\n}');
    });

    it("decodes unicode escapes and escapes HTML", () => {
        expect(textOf(prettifyJson('"\\u4e2d\\u6587"', 2))).toBe('"中文"');
        expect(prettifyJson('{"<b>":"<script>"}', 2)).not.toMatch(/<b>|<script>/);
    });

    it("indents by the given tab size", () => {
        const value = { a: { b: [1] } };
        expect(textOf(prettifyJson(JSON.stringify(value), 4))).toBe(
            JSON.stringify(value, null, 4)
        );
    });

    it("makes every nested non-empty object and array foldable", () => {
        const html = prettifyJson('{"a":{"b":[1]},"c":{},"d":[2]}', 2);
        expect([...html.matchAll(/data-node="(\d+)"/g)].map((m) => m[1])).toEqual([
            "0",
            "1",
            "2",
        ]);
        expect(html.match(/<span/g)?.length).toBe(html.match(/<\/span>/g)?.length);
        expect(prettifyJson('{"a":1}', 2)).not.toContain("data-node");
    });

    it("cuts very long strings with a marker", () => {
        const html = prettifyJson(JSON.stringify("a".repeat(5_000_000)), 2);
        expect(html.length).toBeLessThan(MAX_STRING_LENGTH + 200);
        expect(html).toContain("characters)");
    });
});

describe("renderRecords", () => {
    const source = linesOf('{"a":1}\n\n{"a":<\n{"a":2}\n');

    it("labels records with source line numbers and skips blank lines", () => {
        const html = renderRecords(source, 0, 200, 2);
        expect([...html.matchAll(/data-line="(\d+)"/g)].map((m) => m[1])).toEqual([
            "1",
            "3",
            "4",
        ]);
    });

    it("shows an invalid line raw without dropping the others", () => {
        const html = renderRecords(source, 2, 3, 2);
        expect(html).toContain("Invalid JSON");
        expect(html).toContain("{&quot;a&quot;:&lt;");
    });

    it("renders only the requested lines", () => {
        expect(renderRecords(source, 3, 200, 2)).not.toContain('data-line="1"');
    });
});

describe("toggleJsonlPreview", () => {
    const uri = (p: string) => ({ toString: () => p }) as never;
    const file = uri("file:///a.jsonl");
    const openWith = vi.mocked(vscode.commands.executeCommand);
    const setInput = (input: unknown) => {
        (
            vscode.window.tabGroups.activeTabGroup as { activeTab: unknown }
        ).activeTab = { input };
    };

    beforeEach(() => openWith.mockClear());

    it("opens the preview from the text editor", async () => {
        setInput(new vscode.TabInputText(file));
        await toggleJsonlPreview();
        expect(openWith.mock.calls).toEqual([["vscode.openWith", file, VIEW_TYPE]]);
    });

    it("returns to the text editor from the hotkey and the title button", async () => {
        setInput(new vscode.TabInputCustom(file, VIEW_TYPE));
        await toggleJsonlPreview();
        await toggleJsonlPreview(file, { groupId: 1 });
        expect(openWith.mock.calls).toEqual([
            ["vscode.openWith", file, "default"],
            ["vscode.openWith", file, "default"],
        ]);
    });

    it("previews every file selected in the Explorer", async () => {
        const other = uri("file:///b.jsonl");
        setInput(undefined);
        await toggleJsonlPreview(file, [file, other]);
        expect(openWith.mock.calls.map((call) => call[1])).toEqual([file, other]);
    });
});

describe("fold all", () => {
    const execute = vi.mocked(vscode.commands.executeCommand);
    const KEY = "superset.jsonlPreview.foldAll";

    function openPanel(provider: InstanceType<typeof JsonlPreviewProvider>) {
        let receive: (message: unknown) => void = () => undefined;
        let viewState: () => void = () => undefined;
        const disposable = { dispose: () => undefined };
        const panel = {
            active: true,
            webview: {
                cspSource: "",
                asWebviewUri: (uri: unknown) => uri,
                postMessage: vi.fn(async () => true),
                onDidReceiveMessage: (listener: typeof receive) => {
                    receive = listener;
                    return disposable;
                },
            },
            onDidChangeViewState: (listener: typeof viewState) => {
                viewState = listener;
                return disposable;
            },
            onDidDispose: () => disposable,
        };
        provider.resolveCustomTextEditor({} as never, panel as never);
        return {
            post: panel.webview.postMessage,
            receive: (message: unknown) => receive(message),
            setActive: (active: boolean) => {
                panel.active = active;
                viewState();
            },
        };
    }

    it("targets the active preview and restores its icon on focus", () => {
        const provider = new JsonlPreviewProvider({} as never);
        const first = openPanel(provider);
        first.receive({ type: "foldAll", value: true });
        expect(execute).toHaveBeenLastCalledWith("setContext", KEY, true);

        const second = openPanel(provider);
        first.setActive(false);
        expect(execute).toHaveBeenLastCalledWith("setContext", KEY, false);
        provider.setFoldAll(true);
        expect(second.post).toHaveBeenCalledWith({ type: "setFoldAll", value: true });
        expect(first.post).not.toHaveBeenCalled();

        second.setActive(false);
        first.setActive(true);
        expect(execute).toHaveBeenLastCalledWith("setContext", KEY, true);
    });
});

describe("jsonlPreview contributions", () => {
    const manifest = JSON.parse(readFileSync("package.json", "utf8"));

    it("satisfies the ExtensionPlugin contract", () => {
        assertPluginContract(jsonlPreviewPlugin, {
            id: JSONL_PREVIEW_PLUGIN_ID,
            name: "JSONL Preview",
            markdownHook: "absent",
            deactivate: "absent",
        });
    });

    it("binds Cmd+Shift+V in both the source and the preview", () => {
        expect(manifest.contributes.keybindings).toContainEqual({
            command: "superset.jsonlTogglePreview",
            key: "shift+ctrl+v",
            mac: "shift+cmd+v",
            when: `editorLangId == jsonl || activeCustomEditorId == ${VIEW_TYPE}`,
        });
    });

    it("shows one collapse/unfold button on the preview title bar", () => {
        const entries = manifest.contributes.menus["editor/title"].filter(
            (item: { command: string }) => /jsonl(Unf|F)oldAll/.test(item.command)
        );
        const when = `activeCustomEditorId == ${VIEW_TYPE}`;
        expect(entries).toEqual([
            {
                command: "superset.jsonlFoldAll",
                when: `${when} && !superset.jsonlPreview.foldAll`,
                group: "navigation@2",
            },
            {
                command: "superset.jsonlUnfoldAll",
                when: `${when} && superset.jsonlPreview.foldAll`,
                group: "navigation@2",
            },
        ]);
    });

    it("stays an optional editor so JSONL files still open as text", () => {
        expect(manifest.contributes.customEditors).toContainEqual({
            viewType: VIEW_TYPE,
            displayName: "Superset JSONL Preview",
            selector: [
                { filenamePattern: "*.jsonl" },
                { filenamePattern: "*.ndjson" },
            ],
            priority: "option",
        });
        expect(manifest.activationEvents).toContain(`onCustomEditor:${VIEW_TYPE}`);
    });
});
