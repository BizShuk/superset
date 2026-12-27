import * as fs from "fs";
import * as path from "path";
import { describe, expect, it, vi } from "vitest";

const ROOT = path.resolve(__dirname, "..");
const SCRIPT_SOURCE = fs.readFileSync(
    path.join(ROOT, "pkg/resources/media/md-find.js"),
    "utf8"
);

interface FakeNode {
    nodeType: number;
    nodeValue: string | null;
    parentNode: FakeEl | null;
    parentElement: FakeEl | null;
}

interface FakeEl extends FakeNode {
    tagName: string;
    type: string;
    className: string;
    placeholder: string;
    value: string;
    hidden: boolean;
    disabled: boolean;
    tabIndex: number;
    isConnected: boolean;
    open: boolean;
    children: FakeNode[];
    textContent: string;
    classList: {
        add: (...names: string[]) => void;
        remove: (...names: string[]) => void;
        contains: (name: string) => boolean;
    };
    setAttribute: (k: string, v: string) => void;
    getAttribute: (k: string) => string | null;
    append: (...nodes: FakeNode[]) => void;
    appendChild: (node: FakeNode) => FakeNode;
    prepend: (...nodes: FakeNode[]) => void;
    replaceChild: (replacement: FakeNode, target: FakeNode) => void;
    normalize: () => void;
    focus: ReturnType<typeof vi.fn>;
    select: ReturnType<typeof vi.fn>;
    scrollIntoView: ReturnType<typeof vi.fn>;
    closest: (selector: string) => FakeEl | null;
    querySelector: (selector: string) => FakeEl | null;
    querySelectorAll: (selector: string) => FakeEl[];
    addEventListener: (type: string, cb: (e: unknown) => void) => void;
    dispatch: (type: string, event: unknown) => void;
}

function createTextNode(value: string): FakeNode {
    return {
        nodeType: 3,
        nodeValue: value,
        parentNode: null,
        parentElement: null,
    };
}

function matchesSimple(el: FakeEl, selector: string): boolean {
    const parts = selector
        .split(",")
        .map((s) => s.trim())
        .filter(Boolean);
    for (const part of parts) {
        if (part.startsWith(".")) {
            if (el.classList.contains(part.slice(1))) return true;
        } else if (part.includes(".")) {
            const [tag, cls] = part.split(".");
            if (
                el.tagName === tag!.toUpperCase() &&
                el.classList.contains(cls!)
            ) {
                return true;
            }
        } else if (el.tagName === part.toUpperCase()) {
            return true;
        }
    }
    return false;
}

function createEl(tag: string, className = ""): FakeEl {
    const listeners = new Map<string, Array<(e: unknown) => void>>();
    const attrs = new Map<string, string>();
    const classes = new Set<string>(
        className.split(/\s+/).filter(Boolean)
    );
    const el: FakeEl = {
        nodeType: 1,
        nodeValue: null,
        parentNode: null,
        parentElement: null,
        tagName: tag.toUpperCase(),
        type: "",
        get className() {
            return [...classes].join(" ");
        },
        set className(val: string) {
            classes.clear();
            for (const c of val.split(/\s+/).filter(Boolean)) classes.add(c);
        },
        placeholder: "",
        value: "",
        hidden: false,
        disabled: false,
        tabIndex: 0,
        isConnected: false,
        open: false,
        children: [],
        get textContent(): string {
            return el.children
                .map((c) =>
                    c.nodeType === 3 ? c.nodeValue || "" : (c as FakeEl).textContent
                )
                .join("");
        },
        set textContent(val: string) {
            el.children = val ? [createTextNode(val)] : [];
            if (el.children[0]) {
                el.children[0].parentNode = el;
                el.children[0].parentElement = el;
            }
        },
        classList: {
            add: (...names) => names.forEach((n) => classes.add(n)),
            remove: (...names) => names.forEach((n) => classes.delete(n)),
            contains: (n) => classes.has(n),
        },
        setAttribute: (k, v) => attrs.set(k, v),
        getAttribute: (k) => attrs.get(k) ?? null,
        append: (...nodes) => {
            for (const n of nodes) el.appendChild(n);
        },
        appendChild: (node) => {
            if (node.nodeType === 11) {
                const fragChildren = [...(node as FakeEl).children];
                for (const c of fragChildren) el.appendChild(c);
                return node;
            }
            node.parentNode = el;
            node.parentElement = el;
            if (node.nodeType === 1) {
                (node as FakeEl).isConnected = el.isConnected;
            }
            el.children.push(node);
            return node;
        },
        prepend: (...nodes) => {
            for (const n of nodes.reverse()) {
                n.parentNode = el;
                n.parentElement = el;
                if (n.nodeType === 1) {
                    (n as FakeEl).isConnected = el.isConnected;
                }
                el.children.unshift(n);
            }
        },
        replaceChild: (replacement, target) => {
            const idx = el.children.indexOf(target);
            if (idx < 0) return;
            target.parentNode = null;
            target.parentElement = null;
            if (replacement.nodeType === 11) {
                const fragChildren = [...(replacement as FakeEl).children];
                for (const c of fragChildren) {
                    c.parentNode = el;
                    c.parentElement = el;
                    if (c.nodeType === 1) (c as FakeEl).isConnected = el.isConnected;
                }
                el.children.splice(idx, 1, ...fragChildren);
            } else {
                replacement.parentNode = el;
                replacement.parentElement = el;
                if (replacement.nodeType === 1) {
                    (replacement as FakeEl).isConnected = el.isConnected;
                }
                el.children.splice(idx, 1, replacement);
            }
        },
        normalize: () => {
            const merged: FakeNode[] = [];
            for (const child of el.children) {
                const prev = merged[merged.length - 1];
                if (child.nodeType === 3 && prev && prev.nodeType === 3) {
                    prev.nodeValue = (prev.nodeValue || "") + (child.nodeValue || "");
                } else {
                    merged.push(child);
                }
            }
            el.children = merged;
        },
        focus: vi.fn(),
        select: vi.fn(),
        scrollIntoView: vi.fn(),
        closest: (selector: string) => {
            let cur: FakeEl | null = el;
            while (cur) {
                if (matchesSimple(cur, selector)) return cur;
                cur = cur.parentElement;
            }
            return null;
        },
        querySelector: (selector: string) => el.querySelectorAll(selector)[0] ?? null,
        querySelectorAll: (selector: string) => {
            const out: FakeEl[] = [];
            const walk = (node: FakeEl) => {
                for (const c of node.children) {
                    if (c.nodeType === 1) {
                        const childEl = c as FakeEl;
                        if (matchesSimple(childEl, selector)) out.push(childEl);
                        walk(childEl);
                    }
                }
            };
            walk(el);
            return out;
        },
        addEventListener: (type, cb) => {
            const list = listeners.get(type) ?? [];
            list.push(cb);
            listeners.set(type, list);
        },
        dispatch: (type, event) => {
            for (const cb of listeners.get(type) ?? []) cb(event);
        },
    };
    return el;
}

function setupHarness(platform = "MacIntel") {
    const body = createEl("body");
    body.isConnected = true;

    const mdBody = createEl("div", "markdown-body");
    const navPanel = createEl("nav", "md-nav-panel");
    const navLink = createEl("a", "md-nav-link");
    navLink.textContent = "Alpha heading";
    navPanel.appendChild(navLink);

    const sec = createEl("section", "sec");
    const p1 = createEl("p");
    p1.textContent = "Alpha first match and alpha second match";
    sec.appendChild(p1);

    const ul = createEl("ul");
    const li = createEl("li");
    li.textContent = "Nested beta item";
    ul.appendChild(li);

    mdBody.append(navPanel, sec, ul);
    body.appendChild(mdBody);

    const docListeners = new Map<string, Array<(e: unknown) => void>>();
    const winListeners = new Map<string, Array<(e: unknown) => void>>();

    const fakeDocument = {
        body,
        createElement: (tag: string) => createEl(tag),
        createTextNode: (text: string) => createTextNode(text),
        createDocumentFragment: () => {
            const frag = createEl("#fragment");
            frag.nodeType = 11;
            return frag;
        },
        getElementById: () => null,
        querySelector: (sel: string) => body.querySelector(sel),
        querySelectorAll: (sel: string) => body.querySelectorAll(sel),
        createTreeWalker: (
            root: FakeEl,
            _whatToShow: number,
            filter: { acceptNode: (n: FakeNode) => number }
        ) => {
            const nodes: FakeNode[] = [];
            const collect = (el: FakeEl) => {
                for (const c of el.children) {
                    if (c.nodeType === 3) {
                        if (filter.acceptNode(c) === 1) nodes.push(c);
                    } else if (c.nodeType === 1) {
                        collect(c as FakeEl);
                    }
                }
            };
            collect(root);
            let idx = -1;
            return {
                get currentNode() {
                    return nodes[idx];
                },
                nextNode() {
                    idx += 1;
                    return idx < nodes.length;
                },
            };
        },
        addEventListener: (type: string, cb: (e: unknown) => void) => {
            const list = docListeners.get(type) ?? [];
            list.push(cb);
            docListeners.set(type, list);
        },
    };

    const fakeWindow: Record<string, unknown> = {
        getSelection: () => null,
        addEventListener: (type: string, cb: (e: unknown) => void) => {
            const list = winListeners.get(type) ?? [];
            list.push(cb);
            winListeners.set(type, list);
        },
    };

    new Function(
        "document",
        "window",
        "navigator",
        "NodeFilter",
        SCRIPT_SOURCE
    )(
        fakeDocument,
        fakeWindow,
        { platform, userAgent: platform },
        { SHOW_TEXT: 4, FILTER_ACCEPT: 1, FILTER_REJECT: 2 }
    );

    const findBar = body.querySelector(".md-find-bar")!;
    const findInput = body.querySelector(".md-find-input")!;
    const findCount = body.querySelector(".md-find-count")!;

    const sendDocKey = (overrides: Record<string, unknown>) => {
        const event = {
            key: "",
            metaKey: false,
            ctrlKey: false,
            altKey: false,
            shiftKey: false,
            isComposing: false,
            keyCode: 0,
            target: body,
            preventDefault: vi.fn(),
            stopPropagation: vi.fn(),
            ...overrides,
        };
        for (const cb of docListeners.get("keydown") ?? []) cb(event);
        return event;
    };

    const sendInputKey = (overrides: Record<string, unknown>) => {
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
        findInput.dispatch("keydown", event);
        if (!event.stopPropagation.mock.calls.length) {
            for (const cb of docListeners.get("keydown") ?? []) cb(event);
        }
        return event;
    };

    const emitUpdateContent = () => {
        for (const cb of winListeners.get("vscode.markdown.updateContent") ?? []) {
            cb({});
        }
    };

    return {
        body,
        mdBody,
        navPanel,
        sec,
        li,
        findBar,
        findInput,
        findCount,
        sendDocKey,
        sendInputKey,
        emitUpdateContent,
    };
}

describe("Markdown preview DOM find bar", () => {
    it("registers md-find.css and md-find.js in package.json", () => {
        const pkg = JSON.parse(
            fs.readFileSync(path.join(ROOT, "package.json"), "utf8")
        );
        expect(pkg.contributes["markdown.previewStyles"]).toContain(
            "./pkg/resources/styles/md-find.css"
        );
        expect(pkg.contributes["markdown.previewScripts"]).toContain(
            "./pkg/resources/media/md-find.js"
        );
    });

    it("intercepts Cmd+F on macOS and opens the find bar without bubbling to VS Code", () => {
        const h = setupHarness("MacIntel");
        expect(h.findBar.hidden).toBe(true);

        const ev = h.sendDocKey({ key: "f", metaKey: true });
        expect(ev.preventDefault).toHaveBeenCalled();
        expect(ev.stopPropagation).toHaveBeenCalled();
        expect(h.findBar.hidden).toBe(false);
        expect(h.findInput.focus).toHaveBeenCalled();
        expect(h.findInput.select).toHaveBeenCalled();
    });

    it("intercepts Ctrl+F on non-macOS and `/` on the document", () => {
        const h = setupHarness("Linux x86_64");
        const ev = h.sendDocKey({ key: "f", ctrlKey: true });
        expect(ev.preventDefault).toHaveBeenCalled();
        expect(ev.stopPropagation).toHaveBeenCalled();
        expect(h.findBar.hidden).toBe(false);

        h.sendInputKey({ key: "Escape" });
        expect(h.findBar.hidden).toBe(true);

        const slash = h.sendDocKey({ key: "/" });
        expect(slash.preventDefault).toHaveBeenCalled();
        expect(h.findBar.hidden).toBe(false);
    });

    it("highlights matches, skips .md-nav-panel, cycles with Enter/Shift+Enter, and clears on Escape", () => {
        const h = setupHarness("MacIntel");
        h.sendDocKey({ key: "f", metaKey: true });

        h.findInput.value = "alpha";
        h.findInput.dispatch("input", {});

        const marks = h.mdBody.querySelectorAll("mark.md-find-hit");
        // Only the two matches in the paragraph — navPanel's "Alpha heading" is excluded.
        expect(marks).toHaveLength(2);
        expect(h.navPanel.querySelectorAll("mark.md-find-hit")).toHaveLength(0);
        expect(h.findCount.textContent).toBe("1/2");
        expect(marks[0]!.classList.contains("is-current")).toBe(true);
        expect(h.sec.classList.contains("has-find-hit")).toBe(true);

        h.sendInputKey({ key: "Enter" });
        expect(h.findCount.textContent).toBe("2/2");
        expect(marks[1]!.classList.contains("is-current")).toBe(true);

        h.sendInputKey({ key: "Enter", shiftKey: true });
        expect(h.findCount.textContent).toBe("1/2");
        expect(marks[0]!.classList.contains("is-current")).toBe(true);

        h.sendInputKey({ key: "Escape" });
        expect(h.findBar.hidden).toBe(true);
        expect(h.mdBody.querySelectorAll("mark.md-find-hit")).toHaveLength(0);
        expect(h.sec.classList.contains("has-find-hit")).toBe(false);
    });

    it("lets native clipboard/edit shortcuts bubble from the find input", () => {
        const h = setupHarness("MacIntel");
        h.sendDocKey({ key: "f", metaKey: true });

        for (const key of ["a", "c", "v", "x", "z"]) {
            const ev = h.sendInputKey({ key, metaKey: true });
            expect(ev.stopPropagation).not.toHaveBeenCalled();
            expect(ev.preventDefault).not.toHaveBeenCalled();
        }
    });

    it("refreshes active highlights on vscode.markdown.updateContent without scrolling", () => {
        const h = setupHarness("MacIntel");
        h.sendDocKey({ key: "f", metaKey: true });

        h.findInput.value = "beta";
        h.findInput.dispatch("input", {});
        expect(h.findCount.textContent).toBe("1/1");
        expect(h.li.classList.contains("has-find-hit")).toBe(true);

        const p2 = createEl("p");
        p2.textContent = "Another beta occurrence";
        h.mdBody.appendChild(p2);

        h.emitUpdateContent();
        expect(h.findCount.textContent).toBe("1/2");
        const marks = h.mdBody.querySelectorAll("mark.md-find-hit");
        expect(marks[0]!.scrollIntoView).not.toHaveBeenCalled();
    });
});
