import { describe, expect, it, vi } from "vitest";

vi.mock("vscode", () => ({
    workspace: {
        workspaceFolders: undefined,
        getWorkspaceFolder: () => undefined,
    },
    Uri: {
        parse: (v: string) => ({ toString: () => v }),
    },
}));

const { annotateCodeLines, buildCspMeta, injectPreviewHtml } = await import(
    "../src/htmlPreview/contentProvider"
);
const {
    ExtensionContentSecurityPolicyArbiter,
    HTMLPreviewSecurityLevel,
} = await import("../src/htmlPreview/security");

function createMemoryMemento() {
    const store = new Map<string, unknown>();
    return {
        keys: () => [...store.keys()],
        get: <T>(key: string, defaultValue?: T): T =>
            store.has(key) ? (store.get(key) as T) : (defaultValue as T),
        update: async (key: string, value: unknown) => {
            store.set(key, value);
        },
    };
}

describe("htmlPreview content helpers", () => {
    it("annotates block elements with code-line and data-line", () => {
        const html = [
            "<div>",
            '<p class="intro">Hello</p>',
            "<h1>Title</h1>",
            "</div>",
        ].join("\n");

        const annotated = annotateCodeLines(html);
        expect(annotated).toContain('<div class="code-line" data-line="1"');
        expect(annotated).toContain('class="intro code-line" data-line="2"');
        expect(annotated).toContain('<h1 class="code-line" data-line="3"');
    });

    it("injects head content and body classes into full HTML document", () => {
        const raw =
            '<!DOCTYPE html><html><head><title>Test</title></head><body class="main"><p>Hi</p></body></html>';
        const result = injectPreviewHtml(
            raw,
            '<meta charset="utf-8">',
            "vscode-body showEditorSelection"
        );

        expect(result).toContain('<head>\n<meta charset="utf-8"><title>Test</title>');
        expect(result).toContain(
            '<body class="main vscode-body showEditorSelection">'
        );
    });

    it("creates head when html tag exists without head", () => {
        const raw = "<html><body><p>Hi</p></body></html>";
        const result = injectPreviewHtml(
            raw,
            '<meta charset="utf-8">',
            "vscode-body"
        );

        expect(result).toContain("<html>\n<head>\n<meta charset=\"utf-8\">\n</head>");
        expect(result).toContain('<body class="vscode-body">');
    });

    it("prepends head when html fragment has no head or html tag", () => {
        const raw = "<p>Fragment</p>";
        const result = injectPreviewHtml(
            raw,
            '<meta charset="utf-8">',
            "vscode-body"
        );

        expect(result.startsWith("<head>\n<meta charset=\"utf-8\">\n</head>\n")).toBe(
            true
        );
        expect(result).toContain('class="code-line" data-line="1"');
    });

    it("builds CSP meta tags according to security level", () => {
        const expectedScriptSrc =
            "script-src 'unsafe-inline' https://example.vscode-cdn.net http://localhost:* http://127.0.0.1:* https://localhost:* https://127.0.0.1:*;";
        const expectedConnectSrc =
            "connect-src https://example.vscode-cdn.net http://localhost:* http://127.0.0.1:* https://localhost:* https://127.0.0.1:*;";

        const strict = buildCspMeta(
            HTMLPreviewSecurityLevel.Strict,
            "https://example.vscode-cdn.net",
            "123"
        );
        expect(strict).toContain(expectedScriptSrc);
        expect(strict).toContain(expectedConnectSrc);
        expect(strict).not.toContain("'nonce-123'");

        const local = buildCspMeta(
            HTMLPreviewSecurityLevel.AllowInsecureLocalContent,
            "https://example.vscode-cdn.net",
            "123"
        );
        expect(local).toContain(expectedScriptSrc);
        expect(local).toContain(expectedConnectSrc);
        expect(local).toContain("img-src https://example.vscode-cdn.net https: data: http://localhost:* http://127.0.0.1:*");

        const insecure = buildCspMeta(
            HTMLPreviewSecurityLevel.AllowInsecureContent,
            "https://example.vscode-cdn.net",
            "123"
        );
        expect(insecure).toContain(expectedScriptSrc);
        expect(insecure).toContain("img-src https://example.vscode-cdn.net http: https: data:");

        const disabled = buildCspMeta(
            HTMLPreviewSecurityLevel.AllowScriptsAndAllContent,
            "https://example.vscode-cdn.net",
            "123"
        );
        expect(disabled).toBe("");
    });
});

describe("ExtensionContentSecurityPolicyArbiter", () => {
    it("defaults to Strict and persists updated security levels", async () => {
        const globalState = createMemoryMemento();
        const workspaceState = createMemoryMemento();
        const arbiter = new ExtensionContentSecurityPolicyArbiter(
            globalState,
            workspaceState
        );
        const uri = { toString: () => "file:///tmp/index.html" } as never;

        expect(arbiter.getSecurityLevelForResource(uri)).toBe(
            HTMLPreviewSecurityLevel.Strict
        );
        expect(arbiter.shouldAllowSvgsForResource(uri)).toBe(false);

        await arbiter.setSecurityLevelForResource(
            uri,
            HTMLPreviewSecurityLevel.AllowInsecureContent
        );
        expect(arbiter.getSecurityLevelForResource(uri)).toBe(
            HTMLPreviewSecurityLevel.AllowInsecureContent
        );
        expect(arbiter.shouldAllowSvgsForResource(uri)).toBe(true);

        expect(arbiter.shouldDisableSecurityWarnings()).toBe(false);
        await arbiter.setShouldDisableSecurityWarning(true);
        expect(arbiter.shouldDisableSecurityWarnings()).toBe(true);
    });
});
