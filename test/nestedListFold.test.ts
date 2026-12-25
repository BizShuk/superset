import { describe, expect, it } from "vitest";
import {
    addNestedListFolds,
    type TokenFactory,
    type TokenLike,
} from "../src/nestedListFold/transform";

const make: TokenFactory = (type, tag, nesting) => ({
    type,
    tag,
    nesting,
    content: "",
    block: false,
});

describe("addNestedListFolds", () => {
    it("leaves flat lists without nested items untouched", () => {
        const tokens: TokenLike[] = [
            make("bullet_list_open", "ul", 1),
            make("list_item_open", "li", 1),
            make("inline", "", 0),
            make("list_item_close", "li", -1),
            make("bullet_list_close", "ul", -1),
        ];
        expect(addNestedListFolds(tokens, make)).toBe(tokens);
    });

    it("adds fold toggles only to items owning a nested ul or ol", () => {
        const tokens: TokenLike[] = [
            make("bullet_list_open", "ul", 1),
            make("list_item_open", "li", 1),
            make("inline", "", 0),
            make("bullet_list_open", "ul", 1),
            make("list_item_open", "li", 1),
            make("inline", "", 0),
            make("list_item_close", "li", -1),
            make("bullet_list_close", "ul", -1),
            make("list_item_close", "li", -1),
            make("list_item_open", "li", 1),
            make("inline", "", 0),
            make("list_item_close", "li", -1),
            make("bullet_list_close", "ul", -1),
        ];

        const out = addNestedListFolds(tokens, make);
        const folds = out.filter((t) => t.type === "html_inline");
        expect(folds).toHaveLength(1);
        expect(folds[0]!.content).toContain('id="fold-l-1"');
        expect(folds[0]!.content).toContain('class="fold-ctl"');
        expect(folds[0]!.content).toContain('class="fold-tgl"');
    });

    it("assigns unique ids across multiple nested levels", () => {
        const tokens: TokenLike[] = [
            make("bullet_list_open", "ul", 1),
            make("list_item_open", "li", 1),
            make("ordered_list_open", "ol", 1),
            make("list_item_open", "li", 1),
            make("bullet_list_open", "ul", 1),
            make("list_item_open", "li", 1),
            make("list_item_close", "li", -1),
            make("bullet_list_close", "ul", -1),
            make("list_item_close", "li", -1),
            make("ordered_list_close", "ol", -1),
            make("list_item_close", "li", -1),
            make("bullet_list_close", "ul", -1),
        ];

        const folds = addNestedListFolds(tokens, make).filter(
            (t) => t.type === "html_inline"
        );
        expect(folds).toHaveLength(2);
        expect(folds[0]!.content).toContain('id="fold-l-1"');
        expect(folds[1]!.content).toContain('id="fold-l-2"');
    });
});
