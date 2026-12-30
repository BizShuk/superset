import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import vm from "node:vm";
import { describe, expect, it, vi } from "vitest";
import { assertPluginContract } from "./pluginContract.shared";
import {
    isMermaidFenceInfo,
    renderMermaidFence,
} from "../src/mermaid/fence";
import {
    mermaidPreviewPlugin,
    MERMAID_PREVIEW_PLUGIN_ID,
} from "../src/mermaid/plugin";

const escapeHtml = (s: string) =>
    s
        .replace(/&/g, "&amp;")
        .replace(/</g, "&lt;")
        .replace(/>/g, "&gt;")
        .replace(/"/g, "&quot;");

describe("mermaid fence helpers", () => {
    it("matches mermaid fence info case-insensitively and ignores other languages", () => {
        expect(isMermaidFenceInfo("mermaid")).toBe(true);
        expect(isMermaidFenceInfo("MERMAID")).toBe(true);
        expect(isMermaidFenceInfo("mermaid title=flow")).toBe(true);
        expect(isMermaidFenceInfo("  mermaid  ")).toBe(true);
        expect(isMermaidFenceInfo("mermaidjs")).toBe(false);
        expect(isMermaidFenceInfo("tree")).toBe(false);
        expect(isMermaidFenceInfo("typescript")).toBe(false);
        expect(isMermaidFenceInfo("")).toBe(false);
    });

    it("wraps escaped mermaid source without trailing newline", () => {
        expect(renderMermaidFence("graph TD\n  A[<b>hi</b>] --> B\n", escapeHtml)).toBe(
            '<div class="mermaid-block"><pre class="mermaid"><code>graph TD\n  A[&lt;b&gt;hi&lt;/b&gt;] --&gt; B</code></pre></div>\n'
        );
    });
});

describe("mermaidPreviewPlugin", () => {
    it("satisfies the ExtensionPlugin contract", () => {
        assertPluginContract(mermaidPreviewPlugin, {
            id: MERMAID_PREVIEW_PLUGIN_ID,
            name: "Mermaid Preview",
            markdownHook: "function",
            deactivate: "absent",
        });
    });

    it("renders mermaid fences and delegates other fences", () => {
        const defaultFence = vi.fn(() => "<default>");
        const md = {
            renderer: { rules: { fence: defaultFence } },
            utils: { escapeHtml },
        };
        const out = mermaidPreviewPlugin.contributeMarkdownIt!(md as never);
        expect(out).toBe(md);

        const mermaidHtml = md.renderer.rules.fence!(
            [{ info: "mermaid", content: "graph LR\nA-->B\n" }],
            0,
            {},
            {},
            {}
        );
        expect(mermaidHtml).toContain('class="mermaid-block"');
        expect(mermaidHtml).toContain('class="mermaid"');
        expect(mermaidHtml).toContain("A--&gt;B");
        expect(defaultFence).not.toHaveBeenCalled();

        const otherHtml = md.renderer.rules.fence!(
            [{ info: "ts", content: "const x = 1;\n" }],
            0,
            {},
            {},
            {}
        );
        expect(otherHtml).toBe("<default>");
        expect(defaultFence).toHaveBeenCalledTimes(1);
    });
});

describe("md-mermaid.js browser script", () => {
    interface FakeEl {
        className: string;
        textContent: string;
        innerHTML: string;
        dataset: Record<string, string>;
        isConnected: boolean;
        parentNode: FakeEl | null;
        firstChild: FakeEl | null;
        children: FakeEl[];
        classList: {
            add(c: string): void;
            remove(c: string): void;
            contains(c: string): boolean;
        };
        querySelector(sel: string): FakeEl | null;
        insertBefore(node: FakeEl, ref: FakeEl | null): FakeEl;
        removeChild(node: FakeEl): FakeEl;
    }

    function makeEl(className = "", textContent = ""): FakeEl {
        const classes = new Set(className.split(/\s+/).filter(Boolean));
        const el: FakeEl = {
            get className() {
                return [...classes].join(" ");
            },
            set className(v: string) {
                classes.clear();
                for (const c of v.split(/\s+/).filter(Boolean)) classes.add(c);
            },
            textContent,
            innerHTML: "",
            dataset: {},
            isConnected: true,
            parentNode: null,
            firstChild: null,
            children: [],
            classList: {
                add: (c) => classes.add(c),
                remove: (c) => classes.delete(c),
                contains: (c) => classes.has(c),
            },
            querySelector(sel: string) {
                if (sel === ":scope > pre.mermaid > code") {
                    const pre = el.children.find((c) => c.classList.contains("mermaid"));
                    return pre?.children[0] ?? null;
                }
                if (sel === ":scope > pre.mermaid") {
                    return el.children.find((c) => c.classList.contains("mermaid")) ?? null;
                }
                const match = sel.match(/^:scope > \.(.+)$/);
                if (match) {
                    return el.children.find((c) => c.classList.contains(match[1]!)) ?? null;
                }
                return null;
            },
            insertBefore(node, ref) {
                node.parentNode = el;
                const idx = ref ? el.children.indexOf(ref) : -1;
                if (idx >= 0) el.children.splice(idx, 0, node);
                else el.children.push(node);
                el.firstChild = el.children[0] ?? null;
                return node;
            },
            removeChild(node) {
                const idx = el.children.indexOf(node);
                if (idx >= 0) el.children.splice(idx, 1);
                node.parentNode = null;
                el.firstChild = el.children[0] ?? null;
                return node;
            },
        };
        return el;
    }

    function runScript(options: {
        bodyClass: string;
        blocks: FakeEl[];
        themeAltChecked?: boolean;
        renderImpl: (id: string, source: string) => Promise<{ svg: string }>;
        elementsById?: Record<string, FakeEl>;
    }) {
        const scriptPath = fileURLToPath(
            new URL("../pkg/resources/media/md-mermaid.js", import.meta.url)
        );
        const code = readFileSync(scriptPath, "utf8");
        const listeners: Record<string, Array<(ev: unknown) => void>> = {};
        const docListeners: Record<string, Array<(ev: unknown) => void>> = {};
        const body = makeEl(options.bodyClass);
        const elementsById: Record<string, FakeEl> = { ...(options.elementsById ?? {}) };
        if (options.themeAltChecked !== undefined) {
            const themeAlt = makeEl();
            (themeAlt as unknown as { checked: boolean }).checked = options.themeAltChecked;
            elementsById["theme-alt"] = themeAlt;
        }
        const initialize = vi.fn();
        const render = vi.fn(options.renderImpl);
        const windowObj: Record<string, unknown> = {
            mermaid: { initialize, render },
            addEventListener: (type: string, cb: (ev: unknown) => void) => {
                (listeners[type] ??= []).push(cb);
            },
        };
        let observerCb: (() => void) | undefined;
        class FakeMutationObserver {
            constructor(cb: () => void) {
                observerCb = cb;
            }
            observe() {}
        }
        const context = vm.createContext({
            window: windowObj,
            globalThis: windowObj,
            document: {
                readyState: "complete",
                body,
                querySelectorAll: (sel: string) =>
                    sel === ".mermaid-block" ? options.blocks : [],
                getElementById: (id: string) => elementsById[id] ?? null,
                createElement: () => makeEl(),
                addEventListener: (type: string, cb: (ev: unknown) => void) => {
                    (docListeners[type] ??= []).push(cb);
                },
            },
            MutationObserver: FakeMutationObserver,
        });
        vm.runInContext(code, context);
        return {
            initialize,
            render,
            body,
            fireUpdate: () => listeners["vscode.markdown.updateContent"]?.forEach((fn) => fn({})),
            fireThemeMutation: () => observerCb?.(),
        };
    }

    function makeMermaidBlock(source: string): FakeEl {
        const block = makeEl("mermaid-block");
        const pre = makeEl("mermaid");
        const code = makeEl("", source);
        pre.insertBefore(code, null);
        block.insertBefore(pre, null);
        return block;
    }

    const flush = () => new Promise((resolve) => setTimeout(resolve, 10));

    it("renders SVG with dark theme in dark mode and skips unchanged rerenders", async () => {
        const block = makeMermaidBlock("graph TD\nA-->B\n");
        const env = runScript({
            bodyClass: "vscode-dark",
            blocks: [block],
            renderImpl: async (_id, src) => ({ svg: `<svg>${src}</svg>` }),
        });
        await flush();

        expect(env.initialize).toHaveBeenCalledWith(
            expect.objectContaining({
                startOnLoad: false,
                securityLevel: "strict",
                suppressErrorRendering: true,
                theme: "dark",
            })
        );
        expect(env.render).toHaveBeenCalledTimes(1);
        expect(block.classList.contains("is-rendered")).toBe(true);
        expect(block.querySelector(":scope > .mermaid-diagram")?.innerHTML).toBe(
            "<svg>graph TD\nA-->B</svg>"
        );

        env.fireUpdate();
        await flush();
        expect(env.render).toHaveBeenCalledTimes(1);
    });

    it("re-renders with default theme when switching to light mode or theme-alt", async () => {
        const block = makeMermaidBlock("graph LR\nX-->Y");
        const env = runScript({
            bodyClass: "vscode-dark",
            blocks: [block],
            themeAltChecked: true,
            renderImpl: async () => ({ svg: "<svg/>" }),
        });
        await flush();
        expect(env.initialize).toHaveBeenLastCalledWith(
            expect.objectContaining({ theme: "default" })
        );
    });

    it("shows error banner, keeps source visible, and cleans up temp error element", async () => {
        const block = makeMermaidBlock("not valid mermaid");
        const tempNode = makeEl();
        const bodyContainer = makeEl();
        bodyContainer.insertBefore(tempNode, null);
        const env = runScript({
            bodyClass: "vscode-light",
            blocks: [block],
            elementsById: { "dsuperset-mermaid-1": tempNode },
            renderImpl: async () => {
                throw new Error("Parse error");
            },
        });
        await flush();

        expect(env.initialize).toHaveBeenCalledWith(
            expect.objectContaining({ theme: "default" })
        );
        expect(block.classList.contains("is-error")).toBe(true);
        expect(block.classList.contains("is-rendered")).toBe(false);
        expect(block.querySelector(":scope > .mermaid-error")?.textContent).toContain(
            "Parse error"
        );
        expect(block.querySelector(":scope > pre.mermaid")).not.toBeNull();
        expect(tempNode.parentNode).toBeNull();
    });
});

describe("mermaid preview manifest wiring", () => {
    it("loads mermaid.min.js before md-mermaid.js and includes mermaid.css", () => {
        const pkgPath = fileURLToPath(new URL("../package.json", import.meta.url));
        const pkg = JSON.parse(readFileSync(pkgPath, "utf8")) as {
            contributes: Record<string, string[]>;
        };
        expect(pkg.contributes["markdown.previewStyles"]).toContain(
            "./pkg/resources/styles/mermaid.css"
        );
        const scripts = pkg.contributes["markdown.previewScripts"]!;
        const libIdx = scripts.indexOf("./pkg/resources/media/mermaid.min.js");
        const glueIdx = scripts.indexOf("./pkg/resources/media/md-mermaid.js");
        expect(libIdx).toBeGreaterThanOrEqual(0);
        expect(glueIdx).toBeGreaterThan(libIdx);
    });
});
