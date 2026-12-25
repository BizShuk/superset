// Pure markdown-it token transform that adds a pure-CSS fold toggle
// (`<span class="fold-ctl"><input ...><label ...></span>`) to every list item
// that directly owns a nested `ul` or `ol`.
//
// Kept free of any `vscode` import so it can be unit-tested directly (see
// test/nestedListFold.test.ts).

export interface TokenLike {
    type: string;
    tag: string;
    nesting: number;
    content: string;
    block: boolean;
}

export type TokenFactory = (
    type: string,
    tag: string,
    nesting: number
) => TokenLike;

interface ItemFrame {
    readonly index: number;
    hasNestedList: boolean;
}

/**
 * Inject a `<span class="fold-ctl">` toggle directly after each `list_item_open`
 * that contains a nested bullet or ordered list. Leaf items stay untouched.
 */
export function addNestedListFolds(
    tokens: TokenLike[],
    make: TokenFactory
): TokenLike[] {
    const stack: ItemFrame[] = [];
    const foldableIndices = new Set<number>();

    for (let i = 0; i < tokens.length; i++) {
        const tok = tokens[i]!;
        if (tok.type === "list_item_open") {
            stack.push({ index: i, hasNestedList: false });
            continue;
        }
        if (
            (tok.type === "bullet_list_open" ||
                tok.type === "ordered_list_open") &&
            stack.length > 0
        ) {
            stack[stack.length - 1]!.hasNestedList = true;
            continue;
        }
        if (tok.type === "list_item_close") {
            const frame = stack.pop();
            if (frame?.hasNestedList) {
                foldableIndices.add(frame.index);
            }
        }
    }

    if (foldableIndices.size === 0) {
        return tokens;
    }

    const out: TokenLike[] = [];
    let counter = 0;

    for (let i = 0; i < tokens.length; i++) {
        const tok = tokens[i]!;
        out.push(tok);
        if (foldableIndices.has(i)) {
            counter++;
            const id = `fold-l-${counter}`;
            const html = make("html_inline", "", 0);
            html.content =
                `<span class="fold-ctl">` +
                `<input type="checkbox" class="fold-tgl" id="${id}">` +
                `<label class="fold-btn" for="${id}" title="Toggle nested list" aria-label="Toggle nested list"></label>` +
                `</span>`;
            html.block = false;
            out.push(html);
        }
    }

    return out;
}
