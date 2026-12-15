import { describe, expect, it, vi } from "vitest";
import { assertPluginContract } from "./pluginContract.shared";

vi.mock("vscode", () => ({
    EventEmitter: class {
        public readonly event = () => ({ dispose() {} });
        public fire() {}
        public dispose() {}
    },
    Uri: {
        parse: (v: string) => ({ toString: () => v }),
        file: (v: string) => ({ fsPath: v, toString: () => `file://${v}` }),
        joinPath: (...parts: unknown[]) => ({ toString: () => parts.join("/") }),
    },
    ViewColumn: { Active: -1 },
    window: { activeTextEditor: undefined },
    commands: { executeCommand: vi.fn(async () => undefined) },
}));

const { htmlPreviewPlugin, HTML_PREVIEW_PLUGIN_ID, openDocumentLink } =
    await import("../src/htmlPreview/plugin");
const vscode = await import("vscode");

describe("htmlPreviewPlugin", () => {
    it("satisfies the ExtensionPlugin contract", () => {
        assertPluginContract(htmlPreviewPlugin, {
            id: HTML_PREVIEW_PLUGIN_ID,
            name: "HTML Preview",
            markdownHook: "absent",
            deactivate: "absent",
        });
    });
});

describe("htmlPreview manifest", async () => {
    const { readFileSync } = await import("node:fs");
    const manifest = JSON.parse(readFileSync("package.json", "utf8"));

    it("contributes an optional custom editor so it appears in Open With", () => {
        expect(manifest.contributes.customEditors).toContainEqual({
            viewType: "superset.htmlPreview",
            displayName: "Superset HTML Preview",
            selector: [{ filenamePattern: "*.html" }, { filenamePattern: "*.htm" }],
            priority: "option",
        });
        expect(manifest.activationEvents).toContain(
            "onCustomEditor:superset.htmlPreview"
        );
    });

    it("shows the checklist toggle only on the HTML Preview editor title", () => {
        expect(manifest.contributes.commands).toContainEqual({
            command: "superset.htmlToggleChecklist",
            title: "Superset: Toggle HTML Checklist",
            icon: "$(checklist)",
        });
        expect(manifest.contributes.menus["editor/title"]).toContainEqual({
            command: "superset.htmlToggleChecklist",
            when: "activeCustomEditorId == superset.htmlPreview",
            group: "navigation",
        });
    });

    it("shows the Done toggle only on the HTML Preview editor title", () => {
        expect(manifest.contributes.commands).toContainEqual({
            command: "superset.htmlToggleDone",
            title: "Superset: Toggle HTML Done",
            icon: "$(pass)",
        });
        expect(manifest.contributes.menus["editor/title"]).toContainEqual({
            command: "superset.htmlToggleDone",
            when: "activeCustomEditorId == superset.htmlPreview",
            group: "navigation",
        });
    });

    it("keeps every HTML preview command under the superset.html prefix", () => {
        const ids: string[] = manifest.contributes.commands.map(
            (c: { command: string }) => c.command
        );
        expect(ids.filter((id) => /^_?html\./.test(id))).toEqual([]);
    });
});

describe("htmlPreview local links", async () => {
    const { readFileSync } = await import("node:fs");
    const source = readFileSync("pkg/resources/htmlPreview/index.js", "utf8");
    const body = source.match(/function localLinkTarget\(href\) \{[\s\S]*?\n {4}\}\n/);
    const localLinkTarget = new Function(`${body?.[0]}; return localLinkTarget;`)() as (
        href: string
    ) => { path: string; fragment: string } | undefined;

    it("maps webview resource URLs back to local paths", () => {
        expect(
            localLinkTarget(
                "https://file+.vscode-resource.vscode-cdn.net/Users/me/a%20b/index.html#top"
            )
        ).toEqual({ path: "/Users/me/a%20b/index.html", fragment: "top" });
        expect(localLinkTarget("file:///Users/me/x.html#L3")).toEqual({
            path: "/Users/me/x.html",
            fragment: "L3",
        });
    });

    it("leaves external links to the default handler", () => {
        expect(localLinkTarget("https://example.com/index.html")).toBeUndefined();
        expect(localLinkTarget("mailto:someone@example.com")).toBeUndefined();
    });

    it("opens HTML targets in the Superset HTML preview", async () => {
        await openDocumentLink({ path: "/Users/me/a%20b/index.html", fragment: "" });
        expect(vscode.commands.executeCommand).toHaveBeenCalledWith(
            "vscode.openWith",
            expect.objectContaining({ fsPath: "/Users/me/a b/index.html" }),
            "superset.htmlPreview",
            -1
        );
    });
});
