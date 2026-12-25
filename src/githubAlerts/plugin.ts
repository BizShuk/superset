// githubAlertsPlugin — contributes the markdown-it core ruler that converts
// GitHub Alert blockquotes (`> [!NOTE]`, `[!TIP]`, `[!IMPORTANT]`, `[!WARNING]`,
// `[!CAUTION]`) into styled alert blocks for both the editor Markdown preview
// and the Secondary Side Bar `TODO Preview` panel.

import type { ExtensionPlugin, PluginContext } from "../plugin";
import { transformAlerts, type TokenFactory, type TokenLike } from "./transform";

export const GITHUB_ALERTS_PLUGIN_ID = "githubAlerts";

export const githubAlertsPlugin: ExtensionPlugin = {
    id: GITHUB_ALERTS_PLUGIN_ID,
    name: "GitHub Alerts",
    activate(ctx: PluginContext): void {
        ctx.log("githubAlerts: registered (markdown-it hook only)");
    },
    contributeMarkdownIt: ((md: any) => {
        md.core.ruler.push("superset_github_alerts", (state: any) => {
            const make: TokenFactory = (type, tag, nesting) =>
                new state.Token(type, tag, nesting) as TokenLike;
            state.tokens = transformAlerts(state.tokens as TokenLike[], make);
            return true;
        });
        return md;
    }) as NonNullable<ExtensionPlugin["contributeMarkdownIt"]>,
};
