import * as fs from "node:fs/promises";
import * as path from "node:path";
import * as vscode from "vscode";
import {
    computeCacheKey,
    DEFAULT_MEDIA_CACHE_DIR,
    ensureCacheDir,
    fileExistsNonEmpty,
    MAX_AUTO_REENCODE_BYTES,
    MAX_SOURCE_BYTES,
    pruneCache,
    removeTmpFiles,
    touchFile,
} from "./cache";
import {
    renderErrorHtml,
    renderLoadingHtml,
    renderVideoHtml,
} from "./html";
import {
    DIRECT_IMAGE_EXTENSIONS,
    type ImageViewerCommand,
    renderInteractiveImageHtml,
} from "./imageViewer";
import { classifyMp4Playback, probeMedia } from "./probe";
import { MediaTranscoder, MissingToolError } from "./transcode";

export const MEDIA_PREVIEW_VIEW_TYPE = "superset.mediaPreview";
export const IMAGE_PREVIEW_VIEW_TYPE = "superset.imagePreview";
const HEIC_PROFILE = "heic-jpeg-q85";
const MP4_AUDIO_PROFILE = "mp4-vcopy-mp3-q4";
const MP4_FULL_PROFILE = "mp4-720p-h264-mp3";

function formatMegabytes(bytes: number): string {
    return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

function isAbortError(err: unknown): boolean {
    if (!err || typeof err !== "object") {
        return false;
    }
    const candidate = err as { name?: string; code?: string };
    return candidate.name === "AbortError" || candidate.code === "ABORT_ERR";
}

/**
 * Custom readonly editor for `superset.imagePreview` and `superset.mediaPreview`.
 * Supports common image formats (interactive zoom/pan/rotate/flip), `.heic`
 * (via `sips` / `ffmpeg`), and `.mp4` (direct when compatible, audio-only
 * copy+MP3 when video is H.264/AV1/VP9/VP8 with incompatible audio, or 720p
 * transcode under size cap).
 */
export class MediaPreviewProvider
    implements vscode.CustomReadonlyEditorProvider, vscode.Disposable
{
    private readonly transcoder = new MediaTranscoder();
    private readonly openPanels = new Set<vscode.WebviewPanel>();
    private readonly imagePanels = new Set<vscode.WebviewPanel>();
    private readonly activeControllers = new Set<AbortController>();
    private readonly disposables: vscode.Disposable[] = [];
    private activeImagePanel: vscode.WebviewPanel | undefined;

    constructor(
        private readonly log: (message: string) => void,
        public readonly cacheDir: string = DEFAULT_MEDIA_CACHE_DIR
    ) {
        this.disposables.push(
            vscode.window.registerCustomEditorProvider(
                IMAGE_PREVIEW_VIEW_TYPE,
                this
            ),
            vscode.window.registerCustomEditorProvider(
                MEDIA_PREVIEW_VIEW_TYPE,
                this
            )
        );
    }

    get openPreviewCount(): number {
        return this.openPanels.size;
    }

    postToActiveImage(type: ImageViewerCommand): boolean {
        const panel = this.activeImagePanel;
        if (!panel) {
            return false;
        }
        void panel.webview.postMessage({ type });
        return true;
    }

    openCustomDocument(uri: vscode.Uri): vscode.CustomDocument {
        return { uri, dispose: () => undefined };
    }

    async resolveCustomEditor(
        document: vscode.CustomDocument,
        panel: vscode.WebviewPanel,
        token: vscode.CancellationToken
    ): Promise<void> {
        const { webview } = panel;
        const srcPath = document.uri.fsPath;
        const ext = path.extname(srcPath).toLowerCase();
        const fileName = path.basename(srcPath);
        const controller = new AbortController();
        let disposed = false;

        this.openPanels.add(panel);
        this.activeControllers.add(controller);

        const cleanup = () => {
            if (disposed) {
                return;
            }
            disposed = true;
            controller.abort();
            this.activeControllers.delete(controller);
            this.openPanels.delete(panel);
        };

        const cancelSub = token.onCancellationRequested(() => {
            controller.abort();
        });
        const viewStateSub = panel.onDidChangeViewState((event) => {
            if (event.webviewPanel.active && this.imagePanels.has(panel)) {
                this.activeImagePanel = panel;
            } else if (this.activeImagePanel === panel && !event.webviewPanel.active) {
                this.activeImagePanel = undefined;
            }
        });
        panel.onDidDispose(() => {
            cancelSub.dispose();
            viewStateSub.dispose();
            this.imagePanels.delete(panel);
            if (this.activeImagePanel === panel) {
                this.activeImagePanel = undefined;
            }
            cleanup();
        });

        const isImage =
            ext === ".heic" || DIRECT_IMAGE_EXTENSIONS.has(ext);
        if (isImage) {
            this.imagePanels.add(panel);
            if (panel.active) {
                this.activeImagePanel = panel;
            }
        }

        webview.options = {
            enableScripts: isImage,
            localResourceRoots: [
                vscode.Uri.file(this.cacheDir),
                vscode.Uri.file(path.dirname(srcPath)),
            ],
        };

        try {
            const stat = await fs.stat(srcPath);
            if (!stat.isFile()) {
                webview.html = renderErrorHtml(
                    "Unable to preview file",
                    `${fileName} is not a regular file.`,
                    webview.cspSource
                );
                return;
            }
            if (stat.size > MAX_SOURCE_BYTES) {
                webview.html = renderErrorHtml(
                    "File exceeds preview limit",
                    `${fileName} (${formatMegabytes(stat.size)}) exceeds the ${formatMegabytes(MAX_SOURCE_BYTES)} limit. Open it with the system viewer instead.`,
                    webview.cspSource
                );
                return;
            }

            if (DIRECT_IMAGE_EXTENSIONS.has(ext)) {
                const src = webview.asWebviewUri(vscode.Uri.file(srcPath));
                webview.html = renderInteractiveImageHtml(
                    src.toString(),
                    webview.cspSource,
                    fileName
                );
                return;
            }

            if (ext === ".heic") {
                await this.resolveHeic(
                    srcPath,
                    fileName,
                    stat,
                    webview,
                    controller.signal,
                    () => disposed
                );
                return;
            }

            if (ext === ".mp4") {
                await this.resolveMp4(
                    srcPath,
                    fileName,
                    stat,
                    webview,
                    controller.signal,
                    () => disposed
                );
                return;
            }

            webview.html = renderErrorHtml(
                "Unsupported format",
                `Format "${ext || "(none)"}" is not yet supported by Superset Media Preview.`,
                webview.cspSource
            );
        } catch (err) {
            if (disposed || isAbortError(err)) {
                return;
            }
            const message = err instanceof Error ? err.message : String(err);
            this.log(`mediaPreview failed for ${fileName}: ${message}`);
            webview.html = renderErrorHtml(
                "Unable to preview media",
                message,
                webview.cspSource
            );
        }
    }

    private async resolveHeic(
        srcPath: string,
        fileName: string,
        stat: { size: number; mtimeMs: number },
        webview: vscode.Webview,
        signal: AbortSignal,
        isDisposed: () => boolean
    ): Promise<void> {
        await ensureCacheDir(this.cacheDir);
        const cacheKey = computeCacheKey(
            srcPath,
            stat.size,
            stat.mtimeMs,
            HEIC_PROFILE
        );
        const cachedJpegPath = path.join(this.cacheDir, `${cacheKey}.jpg`);

        if (await fileExistsNonEmpty(cachedJpegPath)) {
            void touchFile(cachedJpegPath);
            if (!isDisposed()) {
                const src = webview.asWebviewUri(
                    vscode.Uri.file(cachedJpegPath)
                );
                webview.html = renderInteractiveImageHtml(
                    src.toString(),
                    webview.cspSource,
                    fileName
                );
            }
            return;
        }

        webview.html = renderLoadingHtml(
            "Converting HEIC...",
            fileName,
            webview.cspSource
        );
        await this.transcoder.convertHeicToJpeg(srcPath, cachedJpegPath, {
            signal,
        });
        if (isDisposed()) {
            return;
        }
        const src = webview.asWebviewUri(vscode.Uri.file(cachedJpegPath));
        webview.html = renderInteractiveImageHtml(
            src.toString(),
            webview.cspSource,
            fileName
        );
        void pruneCache(this.cacheDir).catch((err) => {
            this.log(`mediaPreview prune failed: ${String(err)}`);
        });
    }

    private async resolveMp4(
        srcPath: string,
        fileName: string,
        stat: { size: number; mtimeMs: number },
        webview: vscode.Webview,
        signal: AbortSignal,
        isDisposed: () => boolean
    ): Promise<void> {
        const probe = await probeMedia(srcPath, { signal });
        if (isDisposed()) {
            return;
        }
        const plan = classifyMp4Playback(probe);

        if (plan === "direct" || plan === "unknown") {
            const note =
                plan === "unknown"
                    ? "ffprobe unavailable; playing source MP4 directly (AAC audio may be silent)."
                    : undefined;
            const src = webview.asWebviewUri(vscode.Uri.file(srcPath));
            webview.html = renderVideoHtml(
                src.toString(),
                webview.cspSource,
                fileName,
                note
            );
            return;
        }

        if (plan === "full" && stat.size > MAX_AUTO_REENCODE_BYTES) {
            const videoCodec = probe?.videoCodec ?? "unknown";
            const audioCodec = probe?.hasAudio
                ? probe?.audioCodec ?? "unknown"
                : "none";
            webview.html = renderErrorHtml(
                "Video re-encoding skipped",
                `${fileName} (${formatMegabytes(stat.size)}, ${videoCodec}/${audioCodec}) exceeds the ${formatMegabytes(MAX_AUTO_REENCODE_BYTES)} auto-transcode limit. Open it with the system player instead.`,
                webview.cspSource
            );
            return;
        }

        await ensureCacheDir(this.cacheDir);
        const profile = plan === "audio-only" ? MP4_AUDIO_PROFILE : MP4_FULL_PROFILE;
        const cacheKey = computeCacheKey(
            srcPath,
            stat.size,
            stat.mtimeMs,
            profile
        );
        const cachedMp4Path = path.join(this.cacheDir, `${cacheKey}.mp4`);
        const note =
            plan === "audio-only"
                ? `Audio transcoded (${probe?.audioCodec ?? "incompatible"} -> mp3); video stream copied untouched.`
                : `Transcoded ${probe?.videoCodec ?? "video"} to 720p H.264/MP3 preview.`;

        if (await fileExistsNonEmpty(cachedMp4Path)) {
            void touchFile(cachedMp4Path);
            if (!isDisposed()) {
                const src = webview.asWebviewUri(
                    vscode.Uri.file(cachedMp4Path)
                );
                webview.html = renderVideoHtml(
                    src.toString(),
                    webview.cspSource,
                    fileName,
                    note
                );
            }
            return;
        }

        webview.html = renderLoadingHtml(
            plan === "audio-only"
                ? "Preparing MP4 audio..."
                : "Transcoding MP4 preview...",
            fileName,
            webview.cspSource
        );
        try {
            await this.transcoder.transcodeMp4(srcPath, cachedMp4Path, plan, {
                signal,
            });
        } catch (err) {
            if (isDisposed() || isAbortError(err)) {
                return;
            }
            if (err instanceof MissingToolError && plan === "audio-only") {
                const src = webview.asWebviewUri(vscode.Uri.file(srcPath));
                webview.html = renderVideoHtml(
                    src.toString(),
                    webview.cspSource,
                    fileName,
                    "ffmpeg not found; playing original MP4 (audio may be silent). Install via brew install ffmpeg."
                );
                return;
            }
            throw err;
        }

        if (isDisposed()) {
            return;
        }
        const src = webview.asWebviewUri(vscode.Uri.file(cachedMp4Path));
        webview.html = renderVideoHtml(
            src.toString(),
            webview.cspSource,
            fileName,
            note
        );
        void pruneCache(this.cacheDir).catch((err) => {
            this.log(`mediaPreview prune failed: ${String(err)}`);
        });
    }

    dispose(): void {
        for (const controller of this.activeControllers) {
            controller.abort();
        }
        this.activeControllers.clear();
        this.openPanels.clear();
        this.imagePanels.clear();
        this.activeImagePanel = undefined;
        for (const d of this.disposables) {
            d.dispose();
        }
        this.disposables.length = 0;
        void removeTmpFiles(this.cacheDir);
    }
}
