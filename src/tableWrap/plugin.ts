// tableWrapPlugin — wraps Markdown `<table>` output in `<div class="md-table-wrap">`
// so normal tables fill 100% width with a clean rounded hairline frame while
// wide tables scroll horizontally inside the container without floating shadows.

import type { ExtensionPlugin, MarkdownIt, PluginContext } from "../plugin";

export const TABLE_WRAP_PLUGIN_ID = "tableWrap";

function wrapTableRules(): NonNullable<ExtensionPlugin["contributeMarkdownIt"]> {
    return (md: MarkdownIt) => {
        const rules = md.renderer.rules as Record<string, Function | undefined>;
        const defaultOpen = rules.table_open;
        const defaultClose = rules.table_close;

        rules.table_open = (
            tokens: unknown[],
            idx: number,
            options: unknown,
            env: unknown,
            self: { renderToken: (tokens: unknown[], idx: number, options: unknown) => string }
        ): string => {
            const inner = defaultOpen
                ? defaultOpen(tokens, idx, options, env, self)
                : self.renderToken(tokens, idx, options);
            return `<div class="md-table-wrap">${inner}`;
        };

        rules.table_close = (
            tokens: unknown[],
            idx: number,
            options: unknown,
            env: unknown,
            self: { renderToken: (tokens: unknown[], idx: number, options: unknown) => string }
        ): string => {
            const inner = defaultClose
                ? defaultClose(tokens, idx, options, env, self)
                : self.renderToken(tokens, idx, options);
            return `${inner}</div>`;
        };

        return md;
    };
}

export const tableWrapPlugin: ExtensionPlugin = {
    id: TABLE_WRAP_PLUGIN_ID,
    name: "Table Wrap",
    activate(ctx: PluginContext): void {
        ctx.log("tableWrap: registered (markdown-it hook only)");
    },
    contributeMarkdownIt: wrapTableRules(),
};
