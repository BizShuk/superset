// mdNavPlugin — contributes a markdown-it core ruler that injects a
// collapsible left-edge outline navigation panel for non-TODO Markdown files.

import type { ExtensionPlugin, PluginContext } from "../plugin";
import {
    addMdNavPanel,
    type TokenFactory,
    type TokenLike,
} from "./transform";

export const MD_NAV_PLUGIN_ID = "mdNav";

export const mdNavPlugin: ExtensionPlugin = {
    id: MD_NAV_PLUGIN_ID,
    name: "Markdown Outline Nav",
    activate(ctx: PluginContext): void {
        ctx.log("mdNav: registered (markdown-it hook only)");
    },
    contributeMarkdownIt: ((md: any) => {
        md.core.ruler.push("superset_md_nav", (state: any) => {
            const make: TokenFactory = (type, tag, nesting) =>
                new state.Token(type, tag, nesting) as TokenLike;
            state.tokens = addMdNavPanel(state.tokens as TokenLike[], make);
            return true;
        });
        return md;
    }) as NonNullable<ExtensionPlugin["contributeMarkdownIt"]>,
};
