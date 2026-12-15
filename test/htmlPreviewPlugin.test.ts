import { describe, it, vi } from "vitest";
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
