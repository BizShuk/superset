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
}));

const { htmlPreviewPlugin, HTML_PREVIEW_PLUGIN_ID } = await import(
    "../src/htmlPreview/plugin"
);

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

    it("keeps every HTML preview command under the superset.html prefix", () => {
        const ids: string[] = manifest.contributes.commands.map(
            (c: { command: string }) => c.command
        );
        expect(ids.filter((id) => /^_?html\./.test(id))).toEqual([]);
    });
});
