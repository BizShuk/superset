import * as fs from "node:fs/promises";
import * as os from "node:os";
import * as path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
    clearCache,
    computeCacheKey,
    pruneCache,
    removeTmpFiles,
} from "../src/mediaPreview/cache";
import {
    renderErrorHtml,
    renderLoadingHtml,
    renderVideoHtml,
} from "../src/mediaPreview/html";
import {
    DIRECT_IMAGE_EXTENSIONS,
    renderInteractiveImageHtml,
} from "../src/mediaPreview/imageViewer";
import {
    classifyMp4Playback,
    parseProbeJson,
    probeMedia,
} from "../src/mediaPreview/probe";
import {
    MediaTranscoder,
    MissingToolError,
    type ExecFileFn,
} from "../src/mediaPreview/transcode";

describe("mediaPreview cache", () => {
    let dir: string;

    beforeEach(async () => {
        dir = await fs.mkdtemp(path.join(os.tmpdir(), "superset-mp-cache-"));
    });

    afterEach(async () => {
        await fs.rm(dir, { recursive: true, force: true });
    });

    it("produces deterministic keys that vary with size, mtime, and profile", () => {
        const base = computeCacheKey("/a/b.heic", 100, 1000, "heic-jpeg-q85");
        expect(base).toMatch(/^[0-9a-f]{16}$/);
        expect(computeCacheKey("/a/b.heic", 100, 1000, "heic-jpeg-q85")).toBe(
            base
        );
        expect(computeCacheKey("/a/b.heic", 101, 1000, "heic-jpeg-q85")).not.toBe(
            base
        );
        expect(computeCacheKey("/a/b.heic", 100, 1001, "heic-jpeg-q85")).not.toBe(
            base
        );
        expect(computeCacheKey("/a/b.heic", 100, 1000, "other")).not.toBe(base);
    });

    it("evicts expired entries, optional tmp files, and oldest files over byte cap", async () => {
        const nowMs = 10_000_000;
        const oldFile = path.join(dir, "expired.jpg");
        const older = path.join(dir, "older.jpg");
        const newer = path.join(dir, "newer.jpg");
        const tmpFile = path.join(dir, "abc.jpg.tmp.1.1.jpg");

        await fs.writeFile(oldFile, Buffer.alloc(10));
        await fs.writeFile(older, Buffer.alloc(60));
        await fs.writeFile(newer, Buffer.alloc(60));
        await fs.writeFile(tmpFile, Buffer.alloc(5));

        await fs.utimes(oldFile, (nowMs - 8000) / 1000, (nowMs - 8000) / 1000);
        await fs.utimes(older, (nowMs - 2000) / 1000, (nowMs - 2000) / 1000);
        await fs.utimes(newer, (nowMs - 1000) / 1000, (nowMs - 1000) / 1000);

        const result = await pruneCache(dir, {
            nowMs,
            ttlMs: 5000,
            maxBytes: 100,
            removeTmp: true,
        });

        expect(result.removedCount).toBe(3); // expired + tmp + older
        expect(result.remainingBytes).toBe(60);
        expect(await fs.readdir(dir)).toEqual(["newer.jpg"]);
    });

    it("removes only tmp files with removeTmpFiles and wipes dir with clearCache", async () => {
        await fs.writeFile(path.join(dir, "keep.jpg"), "ok");
        await fs.writeFile(path.join(dir, "x.jpg.tmp.12.1.jpg"), "partial");

        expect(await removeTmpFiles(dir)).toBe(1);
        expect(await fs.readdir(dir)).toEqual(["keep.jpg"]);

        await clearCache(dir);
        await expect(fs.stat(dir)).rejects.toThrow();
    });
});

describe("mediaPreview probe", () => {
    it("parses ffprobe json and classifies playback plans", () => {
        expect(
            classifyMp4Playback(
                parseProbeJson(
                    JSON.stringify({
                        streams: [
                            { codec_type: "video", codec_name: "h264" },
                            { codec_type: "audio", codec_name: "mp3" },
                        ],
                    })
                )
            )
        ).toBe("direct");

        expect(
            classifyMp4Playback(
                parseProbeJson(
                    JSON.stringify({
                        streams: [{ codec_type: "video", codec_name: "h264" }],
                    })
                )
            )
        ).toBe("direct");

        expect(
            classifyMp4Playback(
                parseProbeJson(
                    JSON.stringify({
                        streams: [
                            { codec_type: "video", codec_name: "h264" },
                            { codec_type: "audio", codec_name: "aac" },
                        ],
                    })
                )
            )
        ).toBe("audio-only");

        expect(
            classifyMp4Playback(
                parseProbeJson(
                    JSON.stringify({
                        streams: [
                            { codec_type: "video", codec_name: "av1" },
                            { codec_type: "audio", codec_name: "opus" },
                        ],
                    })
                )
            )
        ).toBe("direct");

        expect(
            classifyMp4Playback(
                parseProbeJson(
                    JSON.stringify({
                        streams: [
                            { codec_type: "video", codec_name: "av1" },
                            { codec_type: "audio", codec_name: "aac" },
                        ],
                    })
                )
            )
        ).toBe("audio-only");

        expect(
            classifyMp4Playback(
                parseProbeJson(
                    JSON.stringify({
                        streams: [{ codec_type: "video", codec_name: "vp9" }],
                    })
                )
            )
        ).toBe("direct");

        expect(
            classifyMp4Playback(
                parseProbeJson(
                    JSON.stringify({
                        streams: [{ codec_type: "video", codec_name: "vp8" }],
                    })
                )
            )
        ).toBe("direct");

        expect(
            classifyMp4Playback(
                parseProbeJson(
                    JSON.stringify({
                        streams: [
                            { codec_type: "video", codec_name: "hevc" },
                            { codec_type: "audio", codec_name: "aac" },
                        ],
                    })
                )
            )
        ).toBe("full");

        expect(classifyMp4Playback(parseProbeJson("not-json"))).toBe("unknown");
    });

    it("fails soft when ffprobe is missing", async () => {
        const result = await probeMedia("/tmp/a.mp4", {
            execFileFn: async () => {
                throw Object.assign(new Error("spawn ffprobe ENOENT"), {
                    code: "ENOENT",
                });
            },
        });
        expect(result).toBeUndefined();
    });
});

describe("mediaPreview MediaTranscoder", () => {
    let dir: string;

    beforeEach(async () => {
        dir = await fs.mkdtemp(path.join(os.tmpdir(), "superset-mp-tx-"));
    });

    afterEach(async () => {
        await fs.rm(dir, { recursive: true, force: true });
    });

    it("uses sips on darwin with safe array arguments and atomically writes dst", async () => {
        const calls: Array<{ file: string; args: readonly string[] }> = [];
        const execFileFn: ExecFileFn = async (file, args) => {
            calls.push({ file, args });
            const outIdx = args.indexOf("--out");
            await fs.writeFile(args[outIdx + 1], Buffer.from("jpeg-bytes"));
            return {};
        };

        const dst = path.join(dir, "out.jpg");
        const src = "/tmp/my photo '1'.heic";
        const transcoder = new MediaTranscoder();
        await transcoder.convertHeicToJpeg(src, dst, {
            platform: "darwin",
            execFileFn,
        });

        expect(calls).toHaveLength(1);
        expect(calls[0].file).toBe("/usr/bin/sips");
        expect(calls[0].args).toContain(src);
        expect(await fs.readFile(dst, "utf8")).toBe("jpeg-bytes");
        expect(await fs.readdir(dir)).toEqual(["out.jpg"]);
    });

    it("falls back to ffmpeg when sips fails on darwin", async () => {
        const calls: string[] = [];
        const execFileFn: ExecFileFn = async (file, args) => {
            calls.push(file);
            if (file.endsWith("sips")) {
                throw Object.assign(new Error("sips failed"), {
                    stderr: "Error 13: unknown format",
                });
            }
            await fs.writeFile(args[args.length - 1], Buffer.from("ffmpeg-jpeg"));
            return {};
        };

        const dst = path.join(dir, "fallback.jpg");
        const transcoder = new MediaTranscoder();
        await transcoder.convertHeicToJpeg("/tmp/a.heic", dst, {
            platform: "darwin",
            execFileFn,
        });

        expect(calls).toEqual(["/usr/bin/sips", "ffmpeg"]);
        expect(await fs.readFile(dst, "utf8")).toBe("ffmpeg-jpeg");
    });

    it("copies video stream and transcodes audio to mp3 for audio-only mp4 mode", async () => {
        let recordedArgs: readonly string[] = [];
        const execFileFn: ExecFileFn = async (_file, args) => {
            recordedArgs = args;
            await fs.writeFile(args[args.length - 1], Buffer.from("mp4-audio"));
            return {};
        };

        const dst = path.join(dir, "audio.mp4");
        const transcoder = new MediaTranscoder();
        await transcoder.transcodeMp4("/tmp/clip.mp4", dst, "audio-only", {
            platform: "darwin",
            execFileFn,
        });

        expect(recordedArgs).toContain("copy");
        expect(recordedArgs).toContain("libmp3lame");
        expect(recordedArgs).toContain("+faststart");
        expect(await fs.readFile(dst, "utf8")).toBe("mp4-audio");
    });

    it("tries h264_videotoolbox first on darwin and falls back to libx264 for full mp4 mode", async () => {
        const encoders: string[] = [];
        const execFileFn: ExecFileFn = async (_file, args) => {
            const codec = args[args.indexOf("-c:v") + 1];
            encoders.push(codec);
            if (codec === "h264_videotoolbox") {
                throw Object.assign(new Error("vt failed"), {
                    stderr: "videotoolbox unavailable",
                });
            }
            await fs.writeFile(args[args.length - 1], Buffer.from("mp4-x264"));
            return {};
        };

        const dst = path.join(dir, "full.mp4");
        const transcoder = new MediaTranscoder();
        await transcoder.transcodeMp4("/tmp/hevc.mp4", dst, "full", {
            platform: "darwin",
            execFileFn,
        });

        expect(encoders).toEqual(["h264_videotoolbox", "libx264"]);
        expect(await fs.readFile(dst, "utf8")).toBe("mp4-x264");
    });

    it("throws MissingToolError without retrying when ffmpeg is missing", async () => {
        const calls: string[] = [];
        const execFileFn: ExecFileFn = async (file) => {
            calls.push(file);
            throw Object.assign(new Error("spawn ffmpeg ENOENT"), {
                code: "ENOENT",
            });
        };

        const dst = path.join(dir, "missing.mp4");
        const transcoder = new MediaTranscoder();
        await expect(
            transcoder.transcodeMp4("/tmp/hevc.mp4", dst, "full", {
                platform: "darwin",
                execFileFn,
            })
        ).rejects.toBeInstanceOf(MissingToolError);
        expect(calls).toEqual(["ffmpeg"]);
    });

    it("cleans tmp file and fails when output is empty", async () => {
        const execFileFn: ExecFileFn = async (_file, args) => {
            const outIdx = args.indexOf("--out");
            const target = outIdx >= 0 ? args[outIdx + 1] : args[args.length - 1];
            await fs.writeFile(target, Buffer.alloc(0));
            return {};
        };

        const dst = path.join(dir, "empty.jpg");
        const transcoder = new MediaTranscoder();
        await expect(
            transcoder.convertHeicToJpeg("/tmp/a.heic", dst, {
                platform: "darwin",
                execFileFn,
            })
        ).rejects.toThrow(/empty output/i);
        expect(await fs.readdir(dir)).toEqual([]);
    });

    it("shares one in-flight conversion and only aborts when all callers cancel", async () => {
        let startCount = 0;
        let aborted = false;
        let release!: () => void;
        const gate = new Promise<void>((r) => {
            release = r;
        });

        const execFileFn: ExecFileFn = async (_file, args, options) => {
            startCount += 1;
            options.signal?.addEventListener("abort", () => {
                aborted = true;
            });
            await gate;
            const outIdx = args.indexOf("--out");
            const target = outIdx >= 0 ? args[outIdx + 1] : args[args.length - 1];
            await fs.writeFile(target, Buffer.from("shared"));
            return {};
        };

        const dst = path.join(dir, "shared.jpg");
        const transcoder = new MediaTranscoder();
        const c1 = new AbortController();
        const c2 = new AbortController();

        const p1 = transcoder.convertHeicToJpeg("/tmp/a.heic", dst, {
            platform: "darwin",
            signal: c1.signal,
            execFileFn,
        });
        const p2 = transcoder.convertHeicToJpeg("/tmp/a.heic", dst, {
            platform: "darwin",
            signal: c2.signal,
            execFileFn,
        });

        c1.abort();
        await expect(p1).rejects.toThrow(/aborted/i);
        expect(aborted).toBe(false);

        release();
        await p2;
        expect(startCount).toBe(1);
        expect(await fs.readFile(dst, "utf8")).toBe("shared");
    });

    it("enforces max concurrency of 2", async () => {
        let current = 0;
        let peak = 0;
        const execFileFn: ExecFileFn = vi.fn(async (_file, args) => {
            current += 1;
            peak = Math.max(peak, current);
            await new Promise((r) => setTimeout(r, 20));
            current -= 1;
            const outIdx = args.indexOf("--out");
            const target = outIdx >= 0 ? args[outIdx + 1] : args[args.length - 1];
            await fs.writeFile(target, Buffer.from("ok"));
            return {};
        });

        const transcoder = new MediaTranscoder(2);
        await Promise.all(
            [1, 2, 3, 4].map((i) =>
                transcoder.convertHeicToJpeg(
                    `/tmp/${i}.heic`,
                    path.join(dir, `${i}.jpg`),
                    {
                        platform: "darwin",
                        execFileFn,
                    }
                )
            )
        );
        expect(peak).toBe(2);
    });
});

describe("mediaPreview html", () => {
    it("escapes user strings and sets strict CSP with media-src and no scripts", () => {
        const videoHtml = renderVideoHtml(
            "vscode-resource://x/a.mp4",
            "vscode-webview://origin",
            "clip.mp4",
            "Audio <aac> -> mp3"
        );
        expect(videoHtml).toContain("default-src 'none'");
        expect(videoHtml).toContain("img-src vscode-webview://origin data:");
        expect(videoHtml).toContain("media-src vscode-webview://origin;");
        expect(videoHtml).toContain("<video class=\"preview\" controls preload=\"metadata\" src=\"vscode-resource://x/a.mp4\"></video>");
        expect(videoHtml).toContain("Audio &lt;aac&gt; -&gt; mp3");

        const loadHtml = renderLoadingHtml(
            "Preparing MP4 audio...",
            "a<b>.mp4",
            "vscode-webview://o"
        );
        expect(loadHtml).toContain("Preparing MP4 audio...");
        expect(loadHtml).toContain("a&lt;b&gt;.mp4");

        const errHtml = renderErrorHtml(
            "Fail <1>",
            "err & msg",
            "vscode-webview://o"
        );
        expect(errHtml).toContain("Fail &lt;1&gt;");
        expect(errHtml).toContain("err &amp; msg");
    });

    it("renders interactive image viewer with nonce CSP, zoom, pan, rotateRight, and flipHorizontal", () => {
        expect(DIRECT_IMAGE_EXTENSIONS.has(".jpg")).toBe(true);
        expect(DIRECT_IMAGE_EXTENSIONS.has(".jpeg")).toBe(true);
        expect(DIRECT_IMAGE_EXTENSIONS.has(".png")).toBe(true);
        expect(DIRECT_IMAGE_EXTENSIONS.has(".webp")).toBe(true);
        expect(DIRECT_IMAGE_EXTENSIONS.has(".heic")).toBe(false);

        const html = renderInteractiveImageHtml(
            "vscode-resource://x/a.jpg",
            "vscode-webview://origin",
            `photo"<script>.jpg`,
            "testnonce123"
        );
        expect(html).toContain("default-src 'none'");
        expect(html).toContain("img-src vscode-webview://origin data:");
        expect(html).toContain("script-src 'nonce-testnonce123';");
        expect(html).toContain(`<script nonce="testnonce123">`);
        expect(html).not.toContain("<script>.jpg");
        expect(html).toContain("photo&quot;&lt;script&gt;.jpg");
        expect(html).toContain("rotateRight");
        expect(html).toContain("flipHorizontal");
        expect(html).toContain("wheel");
        expect(html).toContain("pointerdown");
        expect(html).toContain(`e.ctrlKey && !e.metaKey && !e.altKey && e.key === "0"`);
    });
});
