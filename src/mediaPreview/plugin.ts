import type { ExtensionPlugin, PluginContext } from "../plugin";
import { clearCache, DEFAULT_MEDIA_CACHE_DIR, pruneCache } from "./cache";
import { MediaPreviewProvider } from "./provider";

export const MEDIA_PREVIEW_PLUGIN_ID = "mediaPreview";

export const mediaPreviewPlugin: ExtensionPlugin = {
    id: MEDIA_PREVIEW_PLUGIN_ID,
    name: "Media Preview",
    activate(ctx: PluginContext): void {
        const provider = new MediaPreviewProvider(
            ctx.log,
            DEFAULT_MEDIA_CACHE_DIR
        );
        ctx.registerDisposable(provider);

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

        ctx.log("mediaPreview: registered custom editor for HEIC and MP4");
    },
};
