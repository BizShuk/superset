// codeLangLabelPlugin — decorates non-`tree` fenced code blocks with
// `data-lang="<lang>"` so pkg/resources/styles/markdown-preview.css renders a subtle
// language label in the top-right corner.

import type { ExtensionPlugin, MarkdownIt, PluginContext } from "../plugin";
import { injectDataLang } from "./inject";

export const CODE_LANG_LABEL_PLUGIN_ID = "codeLangLabel";

function buildFenceDecorator(): NonNullable<ExtensionPlugin["contributeMarkdownIt"]> {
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
            const rendered = defaultFence
                ? (defaultFence as Function)(tokens, idx, options, env, self)
                : `<pre><code>${utils.escapeHtml(token.content)}</code></pre>`;
            return injectDataLang(String(rendered), token.info ?? "");
        };

        return md;
    };
}

export const codeLangLabelPlugin: ExtensionPlugin = {
    id: CODE_LANG_LABEL_PLUGIN_ID,
    name: "Code Language Label",
    activate(ctx: PluginContext): void {
        ctx.log("codeLangLabel: registered (markdown-it hook only)");
    },
    contributeMarkdownIt: buildFenceDecorator(),
};
