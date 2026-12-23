// todoPreviewPlugin — `ExtensionPlugin` declaration for the
// `README.todo` markdown preview. The actual hook logic still lives
// in `./index.ts` as a plain `createTodoPreviewExtension()` factory
// (unchanged). This declaration exposes the same hook via
// `contributeMarkdownIt` so the `PluginManager` collects it
// alongside the `treePreview` plugin's hook and `activate()` returns
// the merged chain.

import {
    type ExtensionPlugin,
    type PluginContext,
} from "../plugin";
import { createTodoPreviewExtension } from "./index";
import { registerTodoTogglePreview } from "./toggle";

export const TODO_PREVIEW_PLUGIN_ID = "todoPreview";

export const todoPreviewPlugin: ExtensionPlugin = {
    id: TODO_PREVIEW_PLUGIN_ID,
    name: "Todo Preview",
    // The markdown-it hook is collected by the manager automatically via
    // `getMarkdownExtension()`; activate() only wires the preview toggle.
    activate(ctx: PluginContext): void {
        registerTodoTogglePreview(ctx);
        ctx.log("todoPreview: registered markdown-it hook and preview toggle");
    },
    contributeMarkdownIt: ((md: Parameters<ReturnType<typeof createTodoPreviewExtension>["extendMarkdownIt"]>[0]) => {
        // Delegate to the existing factory so the behaviour stays in
        // one place; the manager composes our return with other
        // plugins' contributions in activation order.
        return createTodoPreviewExtension().extendMarkdownIt(md);
    }) as NonNullable<ExtensionPlugin["contributeMarkdownIt"]>,
};
