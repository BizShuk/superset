import { readFileSync } from "node:fs";
import * as path from "node:path";
import vm from "node:vm";
import { describe, it, expect } from "vitest";
import {
    extractFrontmatterEntries,
    isImagePath,
    transformFrontmatter,
} from "../src/todoPreview/frontmatter";
import {
    wrapSections,
    type TokenFactory,
    type TokenLike,
} from "../src/todoPreview/sectionWrap";

const make: TokenFactory = (type, tag, nesting) => ({
    type,
    tag,
    nesting,
    content: "",
    block: false,
});

function preambleTokens(pairs: ReadonlyArray<readonly [string, string]>): TokenLike[] {
    const tokens: TokenLike[] = [
        { ...make("preamble_open", "table", 1), block: true },
        make("preamble_thead_open", "thead", 1),
        make("preamble_tr_open", "tr", 1),
    ];
    for (const [key] of pairs) {
        tokens.push(make("preamble_th_open", "th", 1));
        tokens.push({ ...make("inline", "", 0), content: key, children: [] });
        tokens.push(make("preamble_th_close", "th", -1));
    }
    tokens.push(
        make("preamble_tr_close", "tr", -1),
        make("preamble_thead_close", "thead", -1),
        make("preamble_tbody_open", "tbody", 1),
        make("preamble_tr_open", "tr", 1)
    );
    for (const [, value] of pairs) {
        tokens.push(make("preamble_td_open", "td", 1));
        tokens.push({ ...make("inline", "", 0), content: value, children: [] });
        tokens.push(make("preamble_td_close", "td", -1));
    }
    tokens.push(
        make("preamble_tr_close", "tr", -1),
        make("preamble_tbody_close", "tbody", -1),
        { ...make("preamble_close", "table", -1), block: true }
    );
    return tokens;
}

function heading(tag: string, text: string): TokenLike[] {
    return [
        make("heading_open", tag, 1),
        { ...make("inline", "", 0), content: text },
        make("heading_close", tag, -1),
    ];
}

describe("transformFrontmatter", () => {
    it("returns tokens unchanged when no preamble is present", () => {
        const tokens = heading("h1", "README");
        expect(transformFrontmatter(tokens, make)).toBe(tokens);
    });

    it("returns tokens unchanged for malformed preamble without close or headers", () => {
        const unclosed = [{ ...make("preamble_open", "table", 1), block: true }];
        expect(transformFrontmatter(unclosed, make)).toBe(unclosed);

        const empty = [
            { ...make("preamble_open", "table", 1), block: true },
            { ...make("preamble_close", "table", -1), block: true },
        ];
        expect(transformFrontmatter(empty, make)).toBe(empty);
    });

    it("extracts key-value pairs and defaults missing values to empty string", () => {
        const tokens: TokenLike[] = [
            { ...make("preamble_open", "table", 1), block: true },
            make("preamble_thead_open", "thead", 1),
            make("preamble_th_open", "th", 1),
            { ...make("inline", "", 0), content: "title" },
            make("preamble_th_close", "th", -1),
            make("preamble_th_open", "th", 1),
            { ...make("inline", "", 0), content: "draft" },
            make("preamble_th_close", "th", -1),
            make("preamble_thead_close", "thead", -1),
            make("preamble_tbody_open", "tbody", 1),
            make("preamble_td_open", "td", 1),
            { ...make("inline", "", 0), content: "Hello" },
            make("preamble_td_close", "td", -1),
            make("preamble_tbody_close", "tbody", -1),
            { ...make("preamble_close", "table", -1), block: true },
        ];
        expect(extractFrontmatterEntries(tokens, 0, tokens.length - 1)).toEqual([
            { key: "title", value: "Hello" },
            { key: "draft", value: "" },
        ]);
    });

    it("converts a horizontal preamble table into a collapsed vertical key-value table section", () => {
        const tokens = [
            ...preambleTokens([
                ["title", "Superset Spec"],
                ["tags", "vscode,markdown"],
                ["note", '<script>"&\''],
            ]),
            ...heading("h1", "Overview"),
        ];

        const transformed = transformFrontmatter(tokens, make);
        expect(transformed).toHaveLength(1 + 3);
        expect(transformed[0]!.type).toBe("html_block");

        const html = transformed[0]!.content;
        expect(html).toContain(
            '<section class="sec sec--frontmatter" data-title="Frontmatter">'
        );
        expect(html).toContain(
            '<input type="checkbox" class="sec-tgl" id="sec-frontmatter" checked>'
        );
        expect(html).toContain(
            '<label class="sec-head" for="sec-frontmatter"><span class="frontmatter-title">Frontmatter</span></label>'
        );
        expect(html).toContain('<div class="md-table-wrap"><table class="frontmatter-table"><tbody>');
        expect(html).toContain(
            '<tr><th scope="row">title</th><td>Superset Spec</td></tr>'
        );
        expect(html).toContain(
            '<tr><th scope="row">tags</th><td><span class="fm-tags"><span class="fm-tag">vscode</span> <span class="fm-tag">markdown</span></span></td></tr>'
        );
        expect(html).toContain(
            '<tr><th scope="row">note</th><td>&lt;script&gt;&quot;&amp;&#39;</td></tr>'
        );
        expect(html).not.toContain("<thead>");
        expect(html).not.toContain("<script>");

        // When passed through wrapSections, Frontmatter stays a top-level sibling
        // before the first heading section.
        const wrappedHtml = wrapSections(transformed, make)
            .filter((t) => t.type === "html_block")
            .map((t) => t.content)
            .join("");
        const fmPos = wrappedHtml.indexOf('class="sec sec--frontmatter"');
        const h1Pos = wrappedHtml.indexOf('data-title="Overview"');
        expect(fmPos).toBeGreaterThan(-1);
        expect(h1Pos).toBeGreaterThan(fmPos);
        expect(wrappedHtml.slice(fmPos, h1Pos)).toContain("</section>");
    });

    it("highlights quoted values softly and renders backtick values as inline code", () => {
        const tokens = preambleTokens([
            ["command", "run `pnpm test` with \"watch\" and 'fast'"],
            ["nested", "`say \"hi\"` and \"it's ok\""],
            ["prose", "don't break it's fine"],
            ["xss", "'<b>x</b>' and `<img src=x>`"],
        ]);

        const html = transformFrontmatter(tokens, make)[0]!.content;
        expect(html).toContain(
            '<tr><th scope="row">command</th><td>run <code>pnpm test</code> with <span class="fm-quote">&quot;watch&quot;</span> and <span class="fm-quote">&#39;fast&#39;</span></td></tr>'
        );
        expect(html).toContain(
            '<tr><th scope="row">nested</th><td><code>say &quot;hi&quot;</code> and <span class="fm-quote">&quot;it&#39;s ok&quot;</span></td></tr>'
        );
        expect(html).toContain(
            '<tr><th scope="row">prose</th><td>don&#39;t break it&#39;s fine</td></tr>'
        );
        expect(html).toContain(
            '<tr><th scope="row">xss</th><td><span class="fm-quote">&#39;&lt;b&gt;x&lt;/b&gt;&#39;</span> and <code>&lt;img src=x&gt;</code></td></tr>'
        );
    });

    it("highlights tags subtly and ignores commas and empty entries", () => {
        const tokens = preambleTokens([
            ["Tags", " alpha , , beta,gamma , "],
            ["tags", " , "],
            ["other", "a,b"],
        ]);

        const html = transformFrontmatter(tokens, make)[0]!.content;
        expect(html).toContain(
            '<tr><th scope="row">Tags</th><td><span class="fm-tags"><span class="fm-tag">alpha</span> <span class="fm-tag">beta</span> <span class="fm-tag">gamma</span></span></td></tr>'
        );
        expect(html).toContain('<tr><th scope="row">tags</th><td></td></tr>');
        expect(html).toContain('<tr><th scope="row">other</th><td>a,b</td></tr>');
    });

    it("renders frontmatter image paths as thumbnails", () => {
        expect(isImagePath("./assets/cover.png")).toBe(true);
        expect(isImagePath("../photo.JPG")).toBe(true);
        expect(isImagePath("https://example.com/pic.webp?w=400#top")).toBe(true);
        expect(isImagePath("javascript:alert(1).png")).toBe(false);
        expect(isImagePath("data:image/png;base64,abc.png")).toBe(false);
        expect(isImagePath("notes/readme.md")).toBe(false);
        expect(isImagePath("see cover.png for details")).toBe(false);

        const tokens = preambleTokens([
            ["cover", "./assets/cover.png"],
            ["quoted", '"images/banner.webp"'],
            ["gallery", "a.png, `b.svg`"],
            ["remote", "https://example.com/pic.jpg?size=sm"],
            ["note", "see a.png, b.png"],
            ["unsafe", "javascript:alert(1).png"],
        ]);

        const html = transformFrontmatter(tokens, make)[0]!.content;
        expect(html).toContain(
            '<tr><th scope="row">cover</th><td><span class="fm-images"><img class="fm-thumb" src="./assets/cover.png" alt="./assets/cover.png" title="./assets/cover.png" loading="lazy" decoding="async"></span></td></tr>'
        );
        expect(html).toContain(
            '<tr><th scope="row">quoted</th><td><span class="fm-images"><img class="fm-thumb" src="images/banner.webp" alt="images/banner.webp" title="images/banner.webp" loading="lazy" decoding="async"></span></td></tr>'
        );
        expect(html).toContain(
            '<tr><th scope="row">gallery</th><td><span class="fm-images"><img class="fm-thumb" src="a.png" alt="a.png" title="a.png" loading="lazy" decoding="async"> <img class="fm-thumb" src="b.svg" alt="b.svg" title="b.svg" loading="lazy" decoding="async"></span></td></tr>'
        );
        expect(html).toContain(
            '<tr><th scope="row">remote</th><td><span class="fm-images"><img class="fm-thumb" src="https://example.com/pic.jpg?size=sm" alt="https://example.com/pic.jpg?size=sm" title="https://example.com/pic.jpg?size=sm" loading="lazy" decoding="async"></span></td></tr>'
        );
        expect(html).toContain(
            '<tr><th scope="row">note</th><td>see a.png, b.png</td></tr>'
        );
        expect(html).toContain(
            '<tr><th scope="row">unsafe</th><td>javascript:alert(1).png</td></tr>'
        );
    });
});

describe("md-frontmatter.js hotkey", () => {
    const ROOT = path.resolve(__dirname, "..");
    const SCRIPT = readFileSync(
        path.join(ROOT, "pkg/resources/media/md-frontmatter.js"),
        "utf8"
    );

    function mountScript(hasToggle: boolean, initialChecked = true) {
        const listeners = new Map<string, Array<(e: unknown) => void>>();
        const dispatched: string[] = [];
        const toggle = hasToggle
            ? {
                  type: "checkbox",
                  checked: initialChecked,
                  dispatchEvent(event: { type?: string }) {
                      if (event.type) dispatched.push(event.type);
                  },
              }
            : null;

        const doc = {
            getElementById(id: string) {
                return id === "sec-frontmatter" ? toggle : null;
            },
            addEventListener(type: string, fn: (e: unknown) => void) {
                const list = listeners.get(type) ?? [];
                list.push(fn);
                listeners.set(type, list);
            },
        };
        const win: Record<string, unknown> = {};
        class FakeEvent {
            type: string;
            bubbles: boolean;
            constructor(type: string, init?: { bubbles?: boolean }) {
                this.type = type;
                this.bubbles = Boolean(init?.bubbles);
            }
        }

        vm.runInNewContext(SCRIPT, {
            window: win,
            document: doc,
            Event: FakeEvent,
        });

        const press = (overrides: Record<string, unknown> = {}) => {
            let prevented = false;
            let stopped = false;
            const event = {
                key: "f",
                metaKey: false,
                ctrlKey: false,
                altKey: false,
                isComposing: false,
                keyCode: 70,
                target: { tagName: "BODY" },
                preventDefault() {
                    prevented = true;
                },
                stopPropagation() {
                    stopped = true;
                },
                ...overrides,
            };
            for (const fn of listeners.get("keydown") ?? []) {
                fn(event);
            }
            return { prevented, stopped };
        };

        return { toggle, dispatched, press };
    }

    it("toggles #sec-frontmatter and dispatches change on f / F", () => {
        const { toggle, dispatched, press } = mountScript(true, true);
        const first = press({ key: "f" });
        expect(first).toEqual({ prevented: true, stopped: true });
        expect(toggle!.checked).toBe(false);
        expect(dispatched).toEqual(["change"]);

        const second = press({ key: "F" });
        expect(second).toEqual({ prevented: true, stopped: true });
        expect(toggle!.checked).toBe(true);
        expect(dispatched).toEqual(["change", "change"]);
    });

    it("ignores modified shortcuts, IME composition, editable targets, and missing toggle", () => {
        const { toggle, dispatched, press } = mountScript(true, true);
        expect(press({ metaKey: true }).prevented).toBe(false);
        expect(press({ ctrlKey: true }).prevented).toBe(false);
        expect(press({ altKey: true }).prevented).toBe(false);
        expect(press({ isComposing: true }).prevented).toBe(false);
        expect(press({ target: { tagName: "INPUT" } }).prevented).toBe(false);
        expect(
            press({
                target: {
                    tagName: "DIV",
                    closest: () => ({}),
                },
            }).prevented
        ).toBe(false);
        expect(toggle!.checked).toBe(true);
        expect(dispatched).toEqual([]);

        const missing = mountScript(false);
        expect(missing.press({ key: "f" }).prevented).toBe(false);
    });

    it("is registered in package.json markdown.previewScripts", () => {
        const pkg = JSON.parse(
            readFileSync(path.join(ROOT, "package.json"), "utf8")
        );
        expect(pkg.contributes["markdown.previewScripts"]).toContain(
            "./pkg/resources/media/md-frontmatter.js"
        );
    });

    it("keeps symmetric top and bottom padding on frontmatter content in both preview and panel stylesheets", () => {
        const previewCss = readFileSync(
            path.join(ROOT, "pkg/resources/styles/todo-preview.css"),
            "utf8"
        );
        const panelCss = readFileSync(
            path.join(ROOT, "pkg/resources/styles/todo-panel.css"),
            "utf8"
        );
        expect(previewCss).toMatch(
            /\.todo-preview \.sec--frontmatter > \.sec-body\s*\{\s*padding:\s*0\.45em 0;/
        );
        expect(panelCss).toMatch(
            /\.todo-panel \.todo-preview \.sec--frontmatter > \.sec-body\s*\{\s*padding:\s*0\.45em 0;/
        );
    });
});
