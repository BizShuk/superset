import * as vscode from "vscode";
import type { ExtensionPlugin, PluginContext } from "../plugin";
import { clearCache, DEFAULT_MEDIA_CACHE_DIR, pruneCache } from "./cache";
import { MediaPreviewProvider } from "./provider";

export const MEDIA_PREVIEW_PLUGIN_ID = "mediaPreview";
export const ROTATE_RIGHT_COMMAND_ID = "superset.mediaPreviewRotateRight";
export const FLIP_HORIZONTAL_COMMAND_ID = "superset.mediaPreviewFlipHorizontal";

export const mediaPreviewPlugin: ExtensionPlugin = {
    id: MEDIA_PREVIEW_PLUGIN_ID,
    name: "Media Preview",
    activate(ctx: PluginContext): void {
        const provider = new MediaPreviewProvider(
            ctx.log,
            DEFAULT_MEDIA_CACHE_DIR
        );
        ctx.registerDisposable(provider);
        ctx.registerDisposable(
            vscode.commands.registerCommand(ROTATE_RIGHT_COMMAND_ID, () => {
                provider.postToActiveImage("rotateRight");
            })
        );
        ctx.registerDisposable(
            vscode.commands.registerCommand(FLIP_HORIZONTAL_COMMAND_ID, () => {
                provider.postToActiveImage("flipHorizontal");
            })
        );

        ctx.registerResetHandler(async () => {
            await clearCache(provider.cacheDir);
            ctx.log("mediaPreview: cleared transcode cache");
        });

        ctx.registerDiagnosticsProvider(() => ({
            "mediaPreview.openPreviews": provider.openPreviewCount,
        }));

        // Async startup maintenance (TTL/LRU + orphaned .tmp.* cleanup).
        void pruneCache(provider.cacheDir, { removeTmp: true }).catch((err) => {
            ctx.log(`mediaPreview startup prune failed: ${String(err)}`);
        });

        ctx.log(
            "mediaPreview: registered custom editors for images (default) and MP4 (option)"
        );
    },
};
