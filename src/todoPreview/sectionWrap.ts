// Pure markdown-it token transform for the README.todo preview.
//
// Wraps every heading-led section into a `<section class="sec">` container
// (with a hidden checkbox + clickable `<label>` head) and injects a sticky
// filter bar at the top. All interactivity is then pure CSS (see
// pkg/resources/styles/todo-preview.css) — no preview JS, so CSP and re-render are non-issues.
//
// Kept free of any `vscode` import so it can be unit-tested directly (see
// test/todoPreview.test.ts). The markdown-it `Token` constructor is injected
// via the `make` factory, mirroring the injection style used elsewhere
// (renderLine's escapeHtml, mDNS registry's clock).

export interface TokenLike {
    type: string;
    tag: string;
    nesting: number;
    content: string;
    block: boolean;
    children?: TokenLike[] | null;
}

export type TokenFactory = (
    type: string,
    tag: string,
    nesting: number
) => TokenLike;

export interface TodoFilterState {
    readonly hideDone: boolean;
    readonly foldAll: boolean;
    readonly themeAlt: boolean;
}

export const DEFAULT_TODO_FILTERS: TodoFilterState = {
    hideDone: true,
    foldAll: false,
    themeAlt: false,
};

function buildFilterBar(filters: TodoFilterState): string {
    const checked = (on: boolean) => (on ? " checked" : "");
    return (
        '<div class="filter-bar">' +
        `<input type="checkbox" id="hide-done" class="fbox"${checked(filters.hideDone)}>` +
        '<label for="hide-done" class="fbtn hide-done"></label>' +
        `<input type="checkbox" id="fold-all" class="fbox"${checked(filters.foldAll)}>` +
        '<label for="fold-all" class="fbtn fold-all"></label>' +
        `<input type="checkbox" id="theme-alt" class="fbox"${checked(filters.themeAlt)}>` +
        '<label for="theme-alt" class="fbtn theme-switch"></label>' +
        "</div>"
    );
}

// Attribute-escape a heading's text for the `data-title` attribute.
function escAttr(s: string): string {
    return s
        .replace(/&/g, "&amp;")
        .replace(/"/g, "&quot;")
        .replace(/</g, "&lt;")
        .replace(/>/g, "&gt;");
}

// Wrap every Markdown document's heading-led sections in `<section class="sec">`
// containers (with a hidden checkbox + clickable `<label>` head) and inject a
// sticky filter bar at the top. Driven purely by Markdown syntax — no `# TODO`
// document gate.
export function wrapSections(
    tokens: TokenLike[],
    make: TokenFactory,
    filters?: Partial<TodoFilterState>
): TokenLike[] {
    const resolvedFilters: TodoFilterState = {
        ...DEFAULT_TODO_FILTERS,
        ...filters,
    };

    const html = (content: string): TokenLike => {
        const t = make("html_block", "", 0);
        t.content = content;
        t.block = true;
        return t;
    };

    const out: TokenLike[] = [];
    out.push(html('<div class="todo-preview">'));
    out.push(html(buildFilterBar(resolvedFilters)));

    const openLevels: number[] = [];
    let counter = 0;

    for (let i = 0; i < tokens.length; i++) {
        const tok = tokens[i];
        if (tok.type === "heading_open") {
            const level = Number(tok.tag.slice(1)) || 1;
            // Close every open section at the same or deeper level so sub-headings
            // stay nested inside their parent's `.sec-body` and fold together.
            while (
                openLevels.length > 0 &&
                openLevels[openLevels.length - 1]! >= level
            ) {
                openLevels.pop();
                out.push(html("</div></section>"));
            }
            counter++;
            const id = `sec-${counter}`;
            const inline = tokens[i + 1];
            const rawTitle = (inline?.content ?? "").trim();
            const title = escAttr(rawTitle);
            // Use a class (guaranteed to survive VSCode's preview sanitizer —
            // task lists rely on class names) rather than a data-attribute to
            // flag the Archive section for the hide-done filter.
            const isArchive = /^archive$/i.test(rawTitle);
            const cls = isArchive ? "sec sec--archive" : "sec";
            const tglChecked = isArchive ? " checked" : "";
            out.push(
                html(
                    `<section class="${cls}" data-title="${title}">` +
                        `<input type="checkbox" class="sec-tgl" id="${id}"${tglChecked}>` +
                        `<label class="sec-head" for="${id}">`
                )
            );
            // Re-emit the heading tokens (heading_open … inline … heading_close)
            // so markdown-it still renders the real <hN> inside the label.
            out.push(tok);
            let j = i + 1;
            while (j < tokens.length && tokens[j].type !== "heading_close") {
                out.push(tokens[j]);
                j++;
            }
            if (j < tokens.length) out.push(tokens[j]); // heading_close
            out.push(html('</label><div class="sec-body">'));
            openLevels.push(level);
            i = j;
            continue;
        }
        out.push(tok);
    }

    while (openLevels.length > 0) {
        openLevels.pop();
        out.push(html("</div></section>"));
    }
    out.push(html("</div>"));
    return out;
}
