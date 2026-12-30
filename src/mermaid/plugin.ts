// mermaidPreviewPlugin — exposes a markdown-it fence hook that wraps
// ```mermaid code blocks in `.mermaid-block` containers so the shared
// `md-mermaid.js` preview script renders them as inline SVGs in both VS Code's
// built-in Markdown preview and Superset's `todoPreview` Webviews.

import type { ExtensionPlugin, MarkdownIt, PluginContext } from "../plugin";
import { isMermaidFenceInfo, renderMermaidFence } from "./fence";

export const MERMAID_PREVIEW_PLUGIN_ID = "mermaidPreview";

function buildFenceHook(): NonNullable<ExtensionPlugin["contributeMarkdownIt"]> {
    return (md: MarkdownIt) => {
        const defaultFence = md.renderer.rules.fence;
        const utils = md.utils;

        md.renderer.rules.fence = (
            tokens: unknown[],
            idx: number,
            options: unknown,
            env: unknown,
            self: unknown
        ): string => {
            const token = tokens[idx] as { info: string; content: string };
            if (isMermaidFenceInfo(token.info ?? "")) {
                return renderMermaidFence(
                    token.content ?? "",
                    (value) => utils.escapeHtml(value)
                );
            }
            if (defaultFence) {
                return (defaultFence as Function)(
                    tokens,
                    idx,
                    options,
                    env,
                    self
                );
            }
            return `<pre><code>${utils.escapeHtml(token.content ?? "")}</code></pre>`;
        };

        return md;
    };
}

export const mermaidPreviewPlugin: ExtensionPlugin = {
    id: MERMAID_PREVIEW_PLUGIN_ID,
    name: "Mermaid Preview",
    activate(ctx: PluginContext): void {
        ctx.log("mermaidPreview: registered (markdown-it hook only)");
    },
    contributeMarkdownIt: buildFenceHook(),
};
