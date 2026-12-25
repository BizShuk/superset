// nestedListFoldPlugin — contributes a markdown-it core ruler that injects
// pure-CSS fold toggles on list items containing nested `ul` / `ol` lists.

import type { ExtensionPlugin, PluginContext } from "../plugin";
import {
    addNestedListFolds,
    type TokenFactory,
    type TokenLike,
} from "./transform";

export const NESTED_LIST_FOLD_PLUGIN_ID = "nestedListFold";

export const nestedListFoldPlugin: ExtensionPlugin = {
    id: NESTED_LIST_FOLD_PLUGIN_ID,
    name: "Nested List Fold",
    activate(ctx: PluginContext): void {
        ctx.log("nestedListFold: registered (markdown-it hook only)");
    },
    contributeMarkdownIt: ((md: any) => {
        md.core.ruler.push("superset_nested_list_fold", (state: any) => {
            const make: TokenFactory = (type, tag, nesting) =>
                new state.Token(type, tag, nesting) as TokenLike;
            state.tokens = addNestedListFolds(state.tokens as TokenLike[], make);
            return true;
        });
        return md;
    }) as NonNullable<ExtensionPlugin["contributeMarkdownIt"]>,
};
