// todoPreviewPlugin — `ExtensionPlugin` declaration for the
// `README.todo` markdown preview. The actual hook logic still lives
// in `./index.ts` as a plain `createTodoPreviewExtension()` factory
// (unchanged). This declaration exposes the same hook via
// `contributeMarkdownIt` so the `PluginManager` collects it
// alongside the `treePreview` plugin's hook and `activate()` returns
// the merged chain.

import * as vscode from "vscode";
import {
    type ExtensionPlugin,
    type PluginContext,
} from "../plugin";
import { createTodoPreviewExtension } from "./index";
import { registerTodoPreviewPanel } from "./panel";
import { extendWithSymlinkedImages } from "./symlinkedImages";
import { registerTodoTogglePreview } from "./toggle";

export const TODO_PREVIEW_PLUGIN_ID = "todoPreview";

export const todoPreviewPlugin: ExtensionPlugin = {
    id: TODO_PREVIEW_PLUGIN_ID,
    name: "Todo Preview",
    // The markdown-it hook is collected by the manager automatically via
    // `getMarkdownExtension()`; activate() wires the preview toggle
    // and the Secondary Side Bar panel.
    activate(ctx: PluginContext): void {
        registerTodoTogglePreview(ctx);
        registerTodoPreviewPanel(ctx);
        ctx.log("todoPreview: registered markdown-it hook, preview toggle and panel");
    },
    contributeMarkdownIt: ((md: Parameters<ReturnType<typeof createTodoPreviewExtension>["extendMarkdownIt"]>[0]) => {
        // Delegate to the existing factory so the behaviour stays in
        // one place; the manager composes our return with other
        // plugins' contributions in activation order.
        extendWithSymlinkedImages(
            md,
            (document) =>
                vscode.workspace.getWorkspaceFolder(document)?.uri.fsPath
        );
        return createTodoPreviewExtension().extendMarkdownIt(md);
    }) as NonNullable<ExtensionPlugin["contributeMarkdownIt"]>,
};
