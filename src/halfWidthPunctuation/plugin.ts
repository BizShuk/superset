// halfWidthPunctuationPlugin — contributes a markdown-it core ruler that
// normalizes full-width CJK punctuation to half-width inside prose text tokens
// for both the editor Markdown preview and the `TODO Preview` side bar panel.

import type { ExtensionPlugin, PluginContext } from "../plugin";
import { normalizePunctuationTokens, type TokenLike } from "./normalize";

export const HALF_WIDTH_PUNCTUATION_PLUGIN_ID = "halfWidthPunctuation";

export const halfWidthPunctuationPlugin: ExtensionPlugin = {
    id: HALF_WIDTH_PUNCTUATION_PLUGIN_ID,
    name: "Half-Width Punctuation",
    activate(ctx: PluginContext): void {
        ctx.log("halfWidthPunctuation: registered (markdown-it hook only)");
    },
    contributeMarkdownIt: ((md: any) => {
        md.core.ruler.push("superset_half_width_punctuation", (state: any) => {
            normalizePunctuationTokens(state.tokens as TokenLike[]);
            return true;
        });
        return md;
    }) as NonNullable<ExtensionPlugin["contributeMarkdownIt"]>,
};
